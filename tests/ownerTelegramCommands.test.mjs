import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOwnerTelegramCommand as parse } from '../server/services/ownerTelegramCommands.js';

const credit = (customerName, amountPaise) => ({ kind: 'add_credit', customerName, amountPaise, paymentMethod: 'unknown' });
const payment = (customerName, amountPaise, paymentMethod = 'unknown') => ({ kind: 'receive_payment', customerName, amountPaise, paymentMethod });

test('accepts the owner’s exact Hinglish examples as separate instructions', () => {
  assert.deepEqual(parse('Rohan Kumar ka 200 rs udhar add kr do'), credit('Rohan Kumar', 20000));
  assert.deepEqual(parse('Rohan Kumar se ₹200 cash mila'), payment('Rohan Kumar', 20000, 'cash'));
});

test('accepts bounded English/Hinglish equivalents and preserves the exact lookup name', () => {
  assert.deepEqual(parse("Add ₹1,500.50 credit to Rohan Kumar’s tab."), credit('Rohan Kumar', 150050));
  assert.deepEqual(parse('Add Rs. 0.01 credit for S. O’Neil'), credit('S. O’Neil', 1));
  assert.deepEqual(parse('Rohan Kumar ka 1,00,000 rs udhaar likh kar do'), credit('Rohan Kumar', 10000000));
  assert.deepEqual(parse('Received ₹200 from Rohan Kumar via UPI'), payment('Rohan Kumar', 20000, 'upi'));
  assert.deepEqual(parse('Received 250 cash from Rohan Kumar'), payment('Rohan Kumar', 25000, 'cash'));
  assert.deepEqual(parse('Record a ₹200 payment from Rohan Kumar'), payment('Rohan Kumar', 20000));
  assert.deepEqual(parse('Rohan Kumar paid 200.05 INR'), payment('Rohan Kumar', 20005));
  assert.deepEqual(parse('Rohan Kumar se 200 rupees mila'), payment('Rohan Kumar', 20000));
});

test('balance and help are read-only forms, not payment commands', () => {
  const lookup = { kind: 'balance', customerName: 'Rohan Kumar' };
  assert.deepEqual(parse('Rohan Kumar ka balance bata do'), lookup);
  assert.deepEqual(parse('Rohan Kumar ka udhar kitna hai?'), lookup);
  assert.deepEqual(parse('What is the balance for Rohan Kumar?'), lookup);
  assert.deepEqual(parse('Check Rohan Kumar’s balance'), lookup);
  assert.deepEqual(parse('/help@khatabook_test_bot'), { kind: 'help' });
  assert.deepEqual(parse('What can you do?'), { kind: 'help' });
});

test('rejects negatives, zero, extra decimals, over-limit or malformed amounts', () => {
  for (const value of ['-200', '−200', '+200', '0', '0.00', '.01', '0.001', '1e2', '100000.01', '1,000,001', '12,34', '1,2,000', '2,,000']) {
    assert.deepEqual(parse('Add ₹' + value + ' credit for Rohan Kumar'), { kind: 'unsupported' }, value);
  }
});

test('rejects ambiguous, compound, destructive, or unsafe instructions', () => {
  for (const input of [
    'Add ₹200 credit for R', 'Add ₹200 credit for Rohan2', 'Add ₹200 credit for @rohan',
    'Add ₹200 credit for Rohan and Priya', 'Add ₹200 credit for Rohan aur Priya',
    'Add ₹200 credit for Rohan Kumar and then record payment', 'Add ₹200 credit for Rohan Kumar; remove old entries',
    'Add ₹200 credit for Rohan Kumar\nReceived ₹10 from Rohan Kumar',
    'Rohan Kumar se ₹200 cash UPI mila', 'Rohan Kumar se ₹200 cash ya upi mila',
    'Delete Rohan Kumar’s last entry', 'Edit Rohan Kumar ka 200 rs udhar', 'Confirm',
    'Could you check Rohan Kumar?', 'Rohan Kumar se ₹200 cash mila; also give ₹30 credit',
    'Rohan Kumar se ₹200 cash mila please', '',
  ]) {
    assert.deepEqual(parse(input), { kind: 'unsupported' }, input);
  }
});
