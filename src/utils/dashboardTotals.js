import { indiaBusinessDate } from './businessTime.js';

export const OPEN_ORDER_STATUSES = ['awaiting_confirmation', 'pending', 'accepted'];



const paise = (value) => {
  const amount = Math.round(Number(value) * 100);
  return Number.isSafeInteger(amount) ? amount : 0;
};

function legacyReceipt(tx) {
  const note = String(tx.note || '');
  if (/^opening balance\b/i.test(note)) return 0;
  if (tx.type === 'jama') return Math.max(0, paise(tx.amount));
  if (tx.type === 'udhaar' && /^payment correction for order\b/i.test(note)) return -Math.max(0, paise(tx.amount));
  return 0;
}

export function receiptAmountPaise(tx) {
  return Number.isSafeInteger(tx.receiptPaise) ? tx.receiptPaise : legacyReceipt(tx);
}

export function dailyReceipts(transactions) {
  const days = {};
  for (const tx of transactions) {
    if (!Number.isFinite(tx.ts)) continue;
    const day = indiaBusinessDate(tx.ts);
    const amount = receiptAmountPaise(tx);
    if (!day || !amount) continue;
    const entry = days[day] ||= { totalPaise: 0, cashPaise: 0, upiPaise: 0, unknownPaise: 0, transactions: [] };
    entry.totalPaise += amount;
    const bucket = tx.paymentMethod === 'cash' ? 'cashPaise' : tx.paymentMethod === 'upi' ? 'upiPaise' : 'unknownPaise';
    entry[bucket] += amount;
    entry.transactions.push({ ...tx, amountPaise: amount });
  }
  return days;
}

export function dashboardTotals(customers, transactions, now = new Date()) {
  const result = { receivablePaise: 0, payablePaise: 0, receivableCount: 0, payableCount: 0,
    cashPaise: 0, upiPaise: 0, unknownPaise: 0, totalReceivedPaise: 0, hasUnknownMethod: false };
  for (const customer of customers) {
    const balance = paise(customer.balance);
    if (balance > 0) {
      result.receivablePaise += balance;
      result.receivableCount += 1;
    } else if (balance < 0) {
      result.payablePaise -= balance;
      result.payableCount += 1;
    }
  }
  const today = indiaBusinessDate(now);
  for (const tx of transactions) {
    if (!Number.isFinite(tx.ts)) continue;
    const when = new Date(tx.ts);
    if (!Number.isFinite(when.getTime()) || indiaBusinessDate(when) !== today) continue;
    const amount = receiptAmountPaise(tx);
    if (!amount) continue;
    if (tx.paymentMethod === 'cash') result.cashPaise += amount;
    else if (tx.paymentMethod === 'upi') result.upiPaise += amount;
    else {
      result.unknownPaise += amount;
      result.hasUnknownMethod = true;
    }
    result.totalReceivedPaise += amount;
  }
  return result;
}
