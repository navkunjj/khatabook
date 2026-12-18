import { Router } from 'express';
import { Customer } from '../models/Customer.js';
import { Order } from '../models/Order.js';
import { LedgerTransaction } from '../models/LedgerTransaction.js';

export function buildPaymentData(orders, customers, ledger) {
  const names = new Map(customers.map((c) => [c.id, c.name]));
  const orderPayments = orders.map((order) => ({
    orderId: order.orderId, customerId: order.customerId || '', customerName: names.get(order.customerId) || order.customerName || 'Customer',
    completedAt: order.completedAt, items: order.quotation?.priceSnapshot?.length ? order.quotation.priceSnapshot : order.items || [],
    quoteTotalPaise: Number.isFinite(Number(order.quotation?.totalAmount)) ? Math.round(Number(order.quotation.totalAmount) * 100) : null,
    settlement: order.settlement ? { totalPaise: order.settlement.totalPaise, paidPaise: order.settlement.paidPaise,
      paymentMethod: order.settlement.paymentMethod, revision: order.settlement.revision, synced: order.settlement.synced } : null,
  }));
  const receipts = [];
  const seen = new Set();
  for (const customer of customers) for (const entry of customer.history || []) {
    if (entry.receiptReclassification || /^opening balance\b/i.test(entry.note || '')) continue;
    const amountPaise = Number.isSafeInteger(entry.receiptPaise) ? entry.receiptPaise : entry.type === 'jama' ? Math.round(Number(entry.amount) * 100) : 0;
    if (!amountPaise) continue;
    seen.add(entry.id);
    receipts.push({ id: entry.id, customerName: customer.name, customerId: customer.id, amountPaise,
      date: entry.ts ? new Date(entry.ts) : null, paymentMethod: entry.paymentMethod || 'unknown', note: entry.note || '',
      orderId: String(entry.note || '').match(/\bORD-[A-Z0-9-]+/i)?.[0] || '' });
  }
  for (const tx of ledger) {
    if (seen.has(tx.transactionId) || tx.audit?.receiptReclassification || !['PAYMENT', 'REVERSAL'].includes(tx.type)) continue;
    const amountPaise = -Number(tx.amountPaise || 0);
    if (!amountPaise) continue;
    receipts.push({ id: tx.transactionId, customerName: names.get(tx.customerId) || 'Customer', customerId: tx.customerId,
      amountPaise, date: tx.audit?.receiptAt || tx.createdAt, paymentMethod: tx.paymentMethod || 'unknown', note: tx.description || '', orderId: tx.relatedOrderId || '' });
  }
  receipts.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  return { orders: orderPayments, receipts };
}

export function createPaymentsRouter({ orders = Order, customers = Customer, ledger = LedgerTransaction } = {}) {
  const router = Router();
  router.get('/', async (_req, res, next) => {
    try {
      const [orderRows, customerRows, ledgerRows] = await Promise.all([
        orders.find({ shopKey: 'primary', status: 'completed' }).sort({ completedAt: -1 }).lean(),
        customers.find({}).select('id name history').lean(),
        ledger.find({ type: { $in: ['PAYMENT', 'REVERSAL'] } }).lean(),
      ]);
      res.set('Cache-Control', 'no-store').json(buildPaymentData(orderRows, customerRows, ledgerRows));
    } catch (error) { next(error); }
  });
  return router;
}
