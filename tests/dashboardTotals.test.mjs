import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardTotals, dailyReceipts } from '../src/utils/dashboardTotals.js';

const now = new Date('2026-12-18T06:30:00Z');
const earlier = Date.parse('2026-12-17T18:29:59Z');
const today = Date.parse('2026-12-17T18:30:00Z');

test('IST cash excludes sales, opening balances, UPI, old receipts and unknown methods', () => {
  const result = dashboardTotals([{ balance: 180 }, { balance: -25.5 }], [
    { ts: today, type: 'udhaar', amount: 120, note: 'Completed order A' },
    { ts: today, type: 'jama', amount: 300, note: 'Opening balance' },
    { ts: today, type: 'jama', amount: 60, note: 'Payment for order B' },
    { ts: today, type: 'jama', paymentMethod: 'cash', receiptPaise: 10000 },
    { ts: today, type: 'jama', paymentMethod: 'upi', receiptPaise: 2500 },
    { ts: earlier, type: 'jama', paymentMethod: 'cash', receiptPaise: 9000, isToday: true },
  ], now);
  assert.deepEqual(result, {
    receivablePaise: 18000, payablePaise: 2550, receivableCount: 1, payableCount: 1,
    cashPaise: 10000, upiPaise: 2500, unknownPaise: 6000, totalReceivedPaise: 18500, hasUnknownMethod: true,
  });
});

test('signed corrections change the right bucket without counting a second payment', () => {
  const result = dashboardTotals([], [
    { ts: today, type: 'jama', paymentMethod: 'cash', receiptPaise: 10000 },
    { ts: today, type: 'udhaar', paymentMethod: 'cash', receiptPaise: -10000 },
    { ts: today, type: 'jama', paymentMethod: 'upi', receiptPaise: 10000 },
  ], now);
  assert.equal(result.cashPaise, 0);
  assert.equal(result.upiPaise, 10000);
  assert.equal(result.totalReceivedPaise, 10000);
});

test('calendar and dashboard agree across IST midnight and preserve earlier days', () => {
  const transactions = [
    { ts: earlier, type: 'jama', receiptPaise: 2500, paymentMethod: 'cash' },
    { ts: today, type: 'jama', receiptPaise: 10000, paymentMethod: 'cash' },
    { ts: today, type: 'udhaar', receiptPaise: -2000, paymentMethod: 'cash' },
    { ts: today, type: 'jama', amount: 30, paymentMethod: 'upi' },
    { ts: today, type: 'jama', amount: 500, note: 'Opening balance' },
    { ts: today, type: 'udhaar', amount: 50, note: 'Credit given' },
  ];
  const days = dailyReceipts(transactions);
  assert.equal(days['2026-12-17'].totalPaise, 2500);
  assert.equal(days['2026-12-18'].totalPaise, 11000);
  assert.equal(days['2026-12-18'].cashPaise, 8000);
  assert.equal(days['2026-12-18'].upiPaise, 3000);
  assert.equal(days['2026-12-18'].totalPaise, dashboardTotals([], transactions, now).totalReceivedPaise);
  assert.equal(dashboardTotals([], transactions, new Date('2026-12-18T18:30:00Z')).totalReceivedPaise, 0);
  assert.equal(days['2026-12-18'].transactions.length, 3);
});
