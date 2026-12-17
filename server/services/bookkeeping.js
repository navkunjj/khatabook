import crypto from 'node:crypto';
import { Customer } from '../models/Customer.js';
import { LedgerTransaction } from '../models/LedgerTransaction.js';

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

export function parseOrderPaymentMethod(body, paidPaise, fallback = 'unknown') {
  const method = body?.payment?.method ?? fallback;
  if (!['cash', 'upi', 'unknown'].includes(method)) {
    throw Object.assign(new Error('Choose Cash, UPI or Not recorded.'), { statusCode: 400 });
  }
  return paidPaise > 0 ? method : 'unknown';
}

async function putOrderTransaction(order, fields) {
  const filter = { idempotencyKey: fields.idempotencyKey };
  try {
    return await LedgerTransaction.findOneAndUpdate(filter, {
      $setOnInsert: {
        transactionId: `LTX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
        customerId: order.customerId, relatedOrderId: order.orderId,
        audit: { orderLedgerVersion: 2, source: order.source, revision: order.settlement.revision },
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

/** Sync the saved settlement; retrying uses identical keys and never double-posts. */
export async function postCompletedOrderToKhata(order) {
  const s = order.settlement;
  if (!s || !order.customerId || order.status !== 'completed') return;
  const purchase = await putOrderTransaction(order, {
    type: 'PURCHASE', amountPaise: s.totalPaise,
    description: `Completed order ${order.orderId}`, items: order.quotation?.priceSnapshot || [],
    createdBy: 'automatic-system', idempotencyKey: `order-completed:${order.orderId}`,
  });
  const paymentMethod = s.paymentMethod || 'unknown';
  const previousMethod = s.previousPaymentMethod || 'unknown';
  const previousPaid = s.previousPaidPaise || 0;
  const pending = [purchase];
  const adjustments = paymentMethod === previousMethod
    ? [{ delta: s.paidPaise - previousPaid, method: paymentMethod, suffix: '' }]
    : [{ delta: -previousPaid, method: previousMethod, suffix: ':reverse' },
       { delta: s.paidPaise, method: paymentMethod, suffix: '' }];
  for (const { delta, method, suffix } of adjustments) {
    if (!delta) continue;
    pending.push(await putOrderTransaction(order, {
    type: delta > 0 ? 'PAYMENT' : 'REVERSAL', amountPaise: -delta, paymentMethod: method,
    description: (s.revision === 1 ? `Payment for order ${order.orderId}` :
      `Payment correction for order ${order.orderId}${s.note ? ': ' + s.note : ''}`).slice(0, 500),
    createdBy: s.revision === 1 ? 'automatic-system' : 'shopkeeper',
    idempotencyKey: `order-payment:${order.orderId}:${s.revision}${suffix}`,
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
      const date = new Date((receipt && s.recordedAt) || x.createdAt || s.recordedAt);
      return { id: x.transactionId, date: new Intl.DateTimeFormat('en-IN', {
        day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit',
      }).format(date), ts: date.getTime(), type: x.amountPaise > 0 ? 'udhaar' : 'jama',
      amount: Math.abs(x.amountPaise) / 100, note: x.description,
      ...(receipt ? { paymentMethod: x.paymentMethod || 'unknown', receiptPaise: -x.amountPaise } : {}),
      isToday: date.toDateString() === new Date().toDateString() };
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
