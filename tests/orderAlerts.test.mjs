import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrderAlertTracker } from '../src/utils/orderAlerts.js';

test('new pending orders alert once, with initial orders as the baseline', () => {
  const tracker = createOrderAlertTracker();
  const old = { orderId: 'old', status: 'pending' };
  const quote = { orderId: 'quote', status: 'awaiting_confirmation' };
  assert.deepEqual(tracker.observe([old, quote]), []);
  const latest = { orderId: 'new', status: 'pending' };
  assert.deepEqual(tracker.observe([latest, old, quote]), [latest]);
  assert.deepEqual(tracker.observe([latest, old, quote]), []);
  assert.deepEqual(tracker.observe([{ ...quote, status: 'pending' }, latest]), [{ ...quote, status: 'pending' }]);
  assert.deepEqual(tracker.observe([{ ...quote, status: 'pending' }, latest]), []);
});

test('invalid polls do not establish a baseline and locally created orders stay quiet', () => {
  const tracker = createOrderAlertTracker();
  assert.deepEqual(tracker.observe(null), []);
  assert.deepEqual(tracker.observe([{ orderId: 'first', status: 'pending' }]), []);
  tracker.markSeen('local');
  assert.deepEqual(tracker.observe([{ orderId: 'local', status: 'pending' }]), []);
  assert.deepEqual(tracker.observe([{ orderId: 'completed', status: 'completed' }]), []);
});
