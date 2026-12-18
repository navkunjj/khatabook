import crypto from 'node:crypto';
import { Customer } from '../models/Customer.js';
import { LedgerTransaction } from '../models/LedgerTransaction.js';
import { formatIndiaDateTime, indiaBusinessDate } from '../../src/utils/businessTime.js';

export function orderTotalPaise(order) {
  const paise = Math.round(Number(order.quotation?.totalAmount) * 100);
  return Number.isSafeInteger(paise) && paise > 0 ? paise : 0;
}

export function parseOrderPayment(body, totalPaise) {
  const valid = (statusCode, message) => Object.assign(new Error(message), { statusCode });
  const payment = body?.payment;
  if (payment == null) throw valid(400, 'Choose Paid, Partial or Udhaar before completing the order.');
  if (typeof payment !== 'object') throw valid(400, 'Choose a valid payment status.');
  if (payment.mode === 'paid') return totalPaise;
  if (payment.mode === 'udhaar') return 0;
  if (payment.mode !== 'partial') throw valid(400, 'Choose Paid, Partial or Udhaar.');
  const raw = String(payment.amount ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw valid(400, 'Enter a valid partial amount (up to two decimal places).');
  const amount = Math.round(Number(raw) * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount >= totalPaise) {
    throw valid(400, 'Partial payment must be more than zero and less than the order total.');
  }
  return amount;
}

export function parseOrderPaymentMethod(body, paidPaise, fallback = 'unknown', required = false) {
  const method = body?.payment?.method ?? fallback;
  if (!['cash', 'upi', 'unknown'].includes(method) || (required && paidPaise > 0 && method === 'unknown')) {
    throw Object.assign(new Error('Choose Cash or UPI for the amount received.'), { statusCode: 400 });
  }
  return paidPaise > 0 ? method : 'unknown';
}

async function putOrderTransaction(order, { receiptAt, receiptReclassification, ...fields }) {
  const filter = { idempotencyKey: fields.idempotencyKey };
  try {
    return await LedgerTransaction.findOneAndUpdate(filter, {
      $setOnInsert: {
        transactionId: `LTX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
        customerId: order.customerId, relatedOrderId: order.orderId,
        audit: {
          orderLedgerVersion: 2, source: order.source, revision: order.settlement.revision,
          ...(receiptAt ? { receiptAt } : {}), ...(receiptReclassification ? { receiptReclassification: true } : {}),
        },
        ...fields,
      },
    }, { upsert: true, new: true }).lean();
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const existing = await LedgerTransaction.findOne(filter).lean();
    if (!existing) throw error;
    return existing;
  }
}

async function receiptAdjustments(order) {
  const s = order.settlement;
  const method = s.paymentMethod || 'unknown';
  const previousMethod = s.previousPaymentMethod || 'unknown';
  const previousPaid = s.previousPaidPaise || 0;
  const delta = s.paidPaise - previousPaid;

  // Old in-flight settlements must retain their original deterministic posting keys.
  if (s.receiptVersion !== 2) {
    return method === previousMethod ? [{ delta, method, suffix: '' }] :
      [{ delta: -previousPaid, method: previousMethod, suffix: ':reverse' },
       { delta: s.paidPaise, method, suffix: '' }];
  }
  if (previousPaid === 0 || s.paidPaise === 0 || previousMethod === method) {
    return [{ delta, method: s.paidPaise === 0 ? previousMethod : method, suffix: '', receiptAt: s.recordedAt }];
  }

  const [prior, customer] = await Promise.all([
    LedgerTransaction.find({
      customerId: order.customerId, relatedOrderId: order.orderId, type: { $in: ['PAYMENT', 'REVERSAL'] },
      'audit.orderLedgerVersion': 2, 'audit.revision': { $lt: s.revision },
    }).select('transactionId amountPaise paymentMethod createdAt audit.receiptAt').lean(),
    Customer.findOne({ id: order.customerId }).select('history.id history.ts').lean(),
  ]);
  const projectedTimes = new Map((customer?.history || []).map((row) => [row.id, row.ts]));
  const days = new Map();
  for (const row of prior) {
    if ((row.paymentMethod || 'unknown') !== previousMethod) continue;
    const at = projectedTimes.get(row.transactionId);
    const receiptAt = Number.isFinite(at) ? new Date(at) : row.audit?.receiptAt || row.createdAt;
    const day = indiaBusinessDate(receiptAt);
    if (!day) throw new Error('The prior payment date could not be confirmed.');
    const existing = days.get(day) || { amount: 0, receiptAt };
    existing.amount -= row.amountPaise;
    days.set(day, existing);
  }
  if ([...days.values()].reduce((n, day) => n + day.amount, 0) !== previousPaid) {
    throw new Error('The prior recorded payments do not match the saved settlement.');
  }
  const adjustments = [];
  for (const [day, { amount, receiptAt }] of days) {
    // A method change reallocates the original business day's receipts. It does not create fresh cash or debt.
    adjustments.push(
      { delta: -amount, method: previousMethod, suffix: `:reclass:${day}:from`, receiptAt, receiptReclassification: true },
      { delta: amount, method, suffix: `:reclass:${day}:to`, receiptAt, receiptReclassification: true },
    );
  }
  adjustments.push({ delta, method, suffix: '', receiptAt: s.recordedAt });
  return adjustments;
}

/** Sync the saved settlement; retrying uses identical keys and never double-posts. */
export async function postCompletedOrderToKhata(order) {
  const s = order.settlement;
  if (!s || !order.customerId || order.status !== 'completed') return;
  const purchase = await putOrderTransaction(order, {
    type: 'PURCHASE', amountPaise: s.totalPaise,
    description: `Completed order ${order.orderId}`, items: order.quotation?.priceSnapshot || [],
    createdBy: 'automatic-system', idempotencyKey: `order-completed:${order.orderId}`,
  });
  const pending = [purchase];
  for (const { delta, method, suffix, receiptAt, receiptReclassification } of await receiptAdjustments(order)) {
    if (!delta) continue;
    pending.push(await putOrderTransaction(order, {
      type: delta > 0 ? 'PAYMENT' : 'REVERSAL', amountPaise: -delta, paymentMethod: method,
      description: (receiptReclassification ? `Payment method corrected for order ${order.orderId}` :
        s.revision === 1 ? `Payment for order ${order.orderId}` :
          `Payment correction for order ${order.orderId}${s.note ? ': ' + s.note : ''}`).slice(0, 500),
      createdBy: s.revision === 1 ? 'automatic-system' : 'shopkeeper',
      idempotencyKey: `order-payment:${order.orderId}:${s.revision}${suffix}`,
      receiptAt, receiptReclassification,
    }));
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const customer = await Customer.findOne({ id: order.customerId }).select('history.id').lean();
    if (!customer) throw new Error('The linked customer no longer exists.');
    const ids = new Set((customer.history || []).map((x) => x.id));
    const missing = pending.filter((x) => !ids.has(x.transactionId));
    if (!missing.length) return;
    const entries = missing.map((x) => {
      const receipt = x.type === 'PAYMENT' || x.type === 'REVERSAL';
      const date = new Date((receipt && (x.audit?.receiptAt || s.recordedAt)) || x.createdAt || s.recordedAt);
      return { id: x.transactionId, date: formatIndiaDateTime(date), ts: date.getTime(),
        type: x.amountPaise > 0 ? 'udhaar' : 'jama', amount: Math.abs(x.amountPaise) / 100, note: x.description,
        ...(receipt ? { paymentMethod: x.paymentMethod || 'unknown', receiptPaise: -x.amountPaise } : {}),
        ...(x.audit?.receiptReclassification ? { receiptReclassification: true } : {}),
        isToday: indiaBusinessDate(date) === indiaBusinessDate(new Date()) };
    }).reverse();
    // The old completion handler already counted legacy purchases in balance, but did not show them in history.
    const net = missing.reduce((sum, x) => sum + (x.audit?.orderLedgerVersion === 2 ? x.amountPaise : 0), 0);
    const result = await Customer.updateOne({
      id: order.customerId, 'history.id': { $nin: missing.map((x) => x.transactionId) },
    }, {
      $inc: { balance: net / 100 },
      $push: { history: { $each: entries, $position: 0 } },
      $set: { lastTx: entries[0].note },
    });
    if (result.modifiedCount === 1) return;
  }
  throw new Error('The customer khata changed during posting. Retry the update.');
}

export async function recordManualLedgerEntry({ customerId, type, amountPaise, description, paymentMethod = '', relatedOrderId = '', createdBy = 'shopkeeper' }) {
  if (!customerId || !Number.isInteger(amountPaise) || amountPaise === 0) throw Object.assign(new Error('A customer and non-zero paise amount are required.'), { statusCode: 400 });
  const signs = { PURCHASE: 1, PAYMENT: -1, RETURN: -1, REFUND: -1, DEBT_ADJUSTMENT: 1, OPENING_BALANCE: 1 };
  if (!(type in signs)) throw Object.assign(new Error('Unsupported ledger transaction type.'), { statusCode: 400 });
  const signedPaise = Math.abs(amountPaise) * signs[type];
  const tx = await LedgerTransaction.create({ transactionId: `LTX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`, customerId, type, amountPaise: signedPaise, description: String(description || type).slice(0, 500), paymentMethod, relatedOrderId, createdBy, idempotencyKey: `manual:${crypto.randomUUID()}` });
  await Customer.updateOne({ id: customerId }, { $inc: { balance: signedPaise / 100 } });
  return tx.toObject();
}

export async function getCustomerLedger(customerId) {
  return LedgerTransaction.find({ customerId }).sort({ createdAt: -1 }).lean();
}
