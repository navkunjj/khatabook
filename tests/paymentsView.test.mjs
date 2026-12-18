import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPaymentData } from '../server/services/payments.js';

test('order settlements, separate receipts and payment corrections stay distinct', () => {
  const orders = [{ orderId: 'ORD-ONE', customerId: 'c1', customerName: 'Customer', items: [], quotation: {}, settlement: { totalPaise: 10000, paidPaise: 4000, revision: 1, synced: true } },
    { orderId: 'ORD-OLD', customerId: 'c1', quotation: {}, items: [] }];
  const customers = [{ id: 'c1', name: 'Test', history: [
    { id: 't1', type: 'jama', amount: 40, receiptPaise: 4000, note: 'Payment for order ORD-ONE', ts: 200 },
    { id: 't2', type: 'jama', amount: 15, note: 'Manual payment', ts: 300 },
    { id: 'opening', type: 'jama', amount: 20, note: 'Opening balance', ts: 100 },
  ] }];
  const ledger = [{ transactionId: 't1', customerId: 'c1', type: 'PAYMENT', amountPaise: -4000 },
    { transactionId: 't3', customerId: 'c1', type: 'PAYMENT', amountPaise: -500, description: 'Ledger payment', createdAt: new Date(400) }];
  const result = buildPaymentData(orders, customers, ledger);
  assert.equal(result.orders[0].settlement.totalPaise - result.orders[0].settlement.paidPaise, 6000);
  assert.equal(result.orders[1].settlement, null);
  assert.deepEqual(result.receipts.map((r) => r.id), ['t3', 't2', 't1']);
  assert.equal(result.receipts.find((r) => r.id === 't1').orderId, 'ORD-ONE');
});
