import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerTelegramConfig } from '../server/services/ownerTelegramWebhook.js';

const env = {
  OWNER_TELEGRAM_ENABLED: '1',
  OWNER_TELEGRAM_BOT_TOKEN: '5551234:' + 'testfixture'.repeat(3),
  OWNER_TELEGRAM_WEBHOOK_SECRET: 'synthetic-owner-hook-secret-1234567890',
  OWNER_TELEGRAM_USER_ID: '576400101',
  TELEGRAM_BOT_TOKEN: '5554567:' + 'testfixture'.repeat(3),
  TELEGRAM_WEBHOOK_SECRET: 'synthetic-customer-hook-secret-1234567890',
};

test('owner webhook is opt-in and only available on the private shop', () => {
  assert.equal(ownerTelegramConfig(env, false), null);
  assert.equal(ownerTelegramConfig({ ...env, OWNER_TELEGRAM_ENABLED: '' }, true), null);
  assert.equal(ownerTelegramConfig(env, true).ownerId, env.OWNER_TELEGRAM_USER_ID);
});

test('cannot share the customer bot ID, secret or accept a group owner target', () => {
  for (const overrides of [
    { OWNER_TELEGRAM_BOT_TOKEN: '5554567:' + 'rotatedfixture'.repeat(3) },
    { OWNER_TELEGRAM_WEBHOOK_SECRET: env.TELEGRAM_WEBHOOK_SECRET },
    { OWNER_TELEGRAM_USER_ID: '-1005551234' },
    { OWNER_TELEGRAM_WEBHOOK_SECRET: 'too-short' },
    { OWNER_TELEGRAM_BOT_TOKEN: '' },
  ]) {
    assert.throws(() => ownerTelegramConfig({ ...env, ...overrides }, true), /separate bot/);
  }
});
