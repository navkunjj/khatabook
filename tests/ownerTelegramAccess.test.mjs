import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerTelegramConfig, registerOwnerWebhook } from '../server/services/ownerTelegramWebhook.js';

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

test('owner registration sends only the separate owner webhook and its secret', async () => {
  const config = ownerTelegramConfig(env, true);
  const domain = 'https://shop.example.com/';
  const calls = [];
  const result = await registerOwnerWebhook(config, domain, async (url, options) => {
    calls.push({ method: url.split('/').at(-1), options });
    return Response.json({ ok: true, result: { url: '' } });
  });
  assert.deepEqual(result, { status: 'registered' });
  assert.deepEqual(calls.map(({method}) => method), ['getWebhookInfo', 'setWebhook']);
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    url: 'https://shop.example.com/api/telegram/owner/webhook',
    secret_token: config.secret,
    allowed_updates: ['message', 'callback_query'],
  });
});

test('owner registration never replaces another webhook', async () => {
  const config = ownerTelegramConfig(env, true);
  let calls = 0;
  const result = await registerOwnerWebhook(config, 'shop.example.com', async () => {
    calls++;
    return Response.json({ ok: true, result: { url: 'https://other.example.com/hooks' } });
  });
  assert.deepEqual(result, { status: 'existing_webhook' });
  assert.equal(calls, 1);
});

test('unconfigured and failing owner registration do not throw or leak details', async () => {
  const config = ownerTelegramConfig(env, true);
  let calls = 0;
  const request = async () => { calls++; throw new Error('sensitive diagnostic'); };
  assert.deepEqual(await registerOwnerWebhook(config, '', request), { status: 'not_configured' });
  assert.deepEqual(await registerOwnerWebhook(config, 'http://shop.example.com', request), { status: 'not_configured' });
  assert.deepEqual(await registerOwnerWebhook(config, 'https://shop.example.com/private', request), { status: 'not_configured' });
  assert.equal(calls, 0);
  assert.deepEqual(await registerOwnerWebhook(config, 'shop.example.com', request), { status: 'failed' });
  assert.equal(calls, 1);
});
