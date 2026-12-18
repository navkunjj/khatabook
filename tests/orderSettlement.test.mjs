import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Order } from '../server/models/Order.js';
import { Customer } from '../server/models/Customer.js';
import { LedgerTransaction } from '../server/models/LedgerTransaction.js';
import { transitionOrderStatus, updateCompletedOrderPayment } from '../server/orders.js';
import { parseOrderPayment, postCompletedOrderToKhata } from '../server/services/bookkeeping.js';
import { dashboardTotals } from '../src/utils/dashboardTotals.js';
import { formatIndiaDateTime, indiaBusinessDate } from '../src/utils/businessTime.js';

const dbName = 'khatabook_settlement_test_' + randomUUID().replaceAll('-', '');
before(async () => {
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 4000 });
  await Promise.all([Customer.init(), Order.init(), LedgerTransaction.init()]);
});
after(async () => {
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) {
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
});
async function fixture() {
  const orderId = 'TEST-' + randomUUID().slice(0, 8);
  const customerId = 'C-' + orderId;
  await Customer.create({ id: customerId, name: 'Synthetic customer', balance: 20 });
  await Order.create({ orderId, customerId, customerName: 'Synthetic customer', source: 'telegram',
    status: 'accepted', items: [{ name: 'Test item', quantity: '1' }], quotation: { totalAmount: 100 } });
  return { orderId, customerId };
}
const payment = (mode, amount) => ({ payment: { mode, amount, method: mode === 'udhaar' ? 'unknown' : 'cash' } });
for (const [mode, amount, paid, due] of [['paid', undefined, 100, 0], ['partial', '40.25', 40.25, 59.75], ['udhaar', undefined, 0, 100]]) {
  test(mode + ' posts the purchase and payment once; repeat completion is safe', async () => {
    const { orderId, customerId } = await fixture();
    const [order] = await Promise.all([transitionOrderStatus(orderId, 'completed', payment(mode, amount))]);
    assert.equal(order.settlement.synced, true);
    await transitionOrderStatus(orderId, 'completed', payment(mode, amount));
    const customer = await Customer.findOne({ id: customerId }).lean();
    assert.equal(customer.balance, 20 + due);
    assert.deepEqual(customer.history.map(x => [x.type, x.amount]), paid ? [['jama', paid], ['udhaar', 100]] : [['udhaar', 100]]);
    assert.equal(await LedgerTransaction.countDocuments({ relatedOrderId: orderId }), paid ? 2 : 1);
  });
}
test('corrections append deltas and reject conflicting revisions', async () => {
  const { orderId, customerId } = await fixture();
  await transitionOrderStatus(orderId, 'completed', payment('partial', '40'));
  await updateCompletedOrderPayment(orderId, { ...payment('paid'), revision: 1 });
  await updateCompletedOrderPayment(orderId, { ...payment('partial', '60'), revision: 2 });
  await assert.rejects(updateCompletedOrderPayment(orderId, { ...payment('udhaar'), revision: 2 }), /Payment changed/);
  const customer = await Customer.findOne({ id: customerId }).lean();
  assert.equal(customer.balance, 60);
  assert.deepEqual(customer.history.map(x => [x.type, x.amount]), [['udhaar', 40], ['jama', 60], ['jama', 40], ['udhaar', 100]]);
});
test('interrupted posting can be retried without duplicating the purchase', async () => {
  const { orderId, customerId } = await fixture();
  const original = Customer.updateOne;
  let failed = false;
  Customer.updateOne = function (filter, ...args) {
    if (filter.id === customerId && filter['history.id'] && !failed) {
      failed = true;
      return Promise.reject(new Error('Synthetic write failure'));
    }
    return original.call(this, filter, ...args);
  };
  try {
    await assert.rejects(transitionOrderStatus(orderId, 'completed', payment('partial', '40')), { code: 'KHATA_SYNC_PENDING' });
  } finally {
    Customer.updateOne = original;
  }
  const synced = await updateCompletedOrderPayment(orderId, { retry: true });
  assert.equal(synced.settlement.synced, true);
  const customer = await Customer.findOne({ id: customerId }).lean();
  assert.equal(customer.balance, 80);
  assert.equal(customer.history.length, 2);
});
test('invalid amounts never post to the ledger', async () => {
  const { orderId, customerId } = await fixture();
  assert.throws(() => parseOrderPayment(payment('partial','1e2'), 10000), /valid partial amount/);
  await assert.rejects(transitionOrderStatus(orderId, 'completed', payment('partial', '100')), /less than the order total/);
  assert.equal((await Order.findOne({ orderId }).lean()).status, 'accepted');
  assert.equal((await Customer.findOne({ id: customerId }).lean()).balance, 20);
});

test('cash/UPI receipts and method-only corrections are tracked in signed paise', async () => {
  const { orderId, customerId } = await fixture();
  const cashPayment = { payment: { mode: 'partial', amount: '40.25', method: 'cash' } };
  const completion = await transitionOrderStatus(orderId, 'completed', cashPayment);
  assert.equal(completion.settlement.paymentMethod, 'cash');
  const adjusted = await updateCompletedOrderPayment(orderId, { revision: 1,
    payment: { mode: 'partial', amount: '40.25', method: 'upi' } });
  assert.equal(adjusted.settlement.revision, 2);
  assert.equal(adjusted.settlement.paymentMethod, 'upi');
  await updateCompletedOrderPayment(orderId, { retry: true });
  const unchanged = await updateCompletedOrderPayment(orderId, { revision: 2,
    payment: { mode: 'partial', amount: '40.25' } });
  assert.equal(unchanged.settlement.revision, 2);
  const customer = await Customer.findOne({ id: customerId }).lean();
  assert.equal(customer.balance, 79.75);
  assert.deepEqual(customer.history.map(x => [x.paymentMethod, x.receiptPaise]),
    [['upi', 4025], ['cash', -4025], ['cash', 4025], [undefined, undefined]]);
});
test('new positive settlements require an explicit Cash or UPI selection', async () => {
  const { orderId, customerId } = await fixture();
  for (const method of [undefined, 'unknown', 'free']) {
    await assert.rejects(transitionOrderStatus(orderId, 'completed', { payment: { mode: 'paid', method } }), /Choose Cash/);
  }
  assert.equal((await Order.findOne({ orderId }).lean()).status, 'accepted');
  const completed = await transitionOrderStatus(orderId, 'completed', { payment: { mode: 'paid', method: 'upi' } });
  assert.equal(completed.settlement.paymentMethod, 'upi');
  const customer = await Customer.findOne({ id: customerId }).lean();
  assert.equal(customer.history[0].receiptPaise, 10000);
  assert.equal(customer.history[0].paymentMethod, 'upi');
});

test('classification preserves an existing unmarked receipt and its original India business day', async () => {
  const { orderId, customerId } = await fixture();
  const receiptDate = new Date('2025-02-01T20:10:00.000Z');
  const legacy = await Order.findOneAndUpdate({ orderId }, { $set: {
    status: 'completed', completedAt: receiptDate,
    settlement: { revision: 1, totalPaise: 10000, paidPaise: 10000, previousPaidPaise: 0,
      paymentMethod: 'unknown', previousPaymentMethod: 'unknown', synced: true, recordedAt: receiptDate },
  } }, { new: true }).lean();
  await postCompletedOrderToKhata(legacy);
  const before = await Customer.findOne({ id: customerId }).lean();
  assert.equal(dashboardTotals([before], before.history, receiptDate).unknownPaise, 10000);
  assert.equal(indiaBusinessDate(receiptDate), '2025-02-02');
  assert.match(formatIndiaDateTime(receiptDate), /02 Feb 2025.*1:40.*am IST/i);

  await updateCompletedOrderPayment(orderId, { revision: 1, payment: { mode: 'paid', method: 'cash' } });
  await updateCompletedOrderPayment(orderId, { retry: true });
  const after = await Customer.findOne({ id: customerId }).lean();
  assert.equal(after.balance, before.balance);
  assert.equal(after.history.filter(row => row.receiptReclassification).length, 2);
  const past = dashboardTotals([after], after.history, receiptDate);
  assert.equal(past.cashPaise, 10000);
  assert.equal(past.totalReceivedPaise, 10000);
  assert.equal(past.unknownPaise, 0);
  const now = dashboardTotals([after], after.history);
  assert.equal(now.totalReceivedPaise, 0);
  assert.equal(now.cashPaise, 0);
});
