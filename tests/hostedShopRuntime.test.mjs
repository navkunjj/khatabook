import assert from 'node:assert/strict';
import test from 'node:test';
import { createHostedAccess } from '../server/services/hostedAccess.js';
import { getHostedShopDatabase, createOwnerDemandNotifier } from '../server/services/hostedShopRuntime.js';

test('shop database accepts Atlas and rejects invalid configurations', () => {
  assert.deepEqual(getHostedShopDatabase({ MONGODB_URI: 'mongodb://127.0.0.1:27017/khatabook_shop' }), {
    uri: 'mongodb://127.0.0.1:27017/khatabook_shop', name: 'khatabook_shop',
  });
  assert.equal(getHostedShopDatabase({ MONGODB_URI: 'mongodb+srv://example.test/khatabook' }).name, 'khatabook');
  assert.throws(() => getHostedShopDatabase({ MONGODB_URI: 'mongodb+srv://example.test/' }), /database name/);
  for (const bad of ['', 'mongodb://127.0.0.1:27017/khatabook_demo', 'mongodb://example.test:27017/khatabook_shop',
    'mongodb://127.0.0.1:27017/khatabook_shop?replicaSet=one']) {
    assert.throws(() => getHostedShopDatabase({ MONGODB_URI: bad }), /dedicated local MongoDB/);
  }
});

test('hosted private access rejects missing dashboard credentials before startup', () => {
  assert.throws(() => createHostedAccess({ env: { NODE_ENV: 'production', APP_ORIGIN: 'https://shop.example.test' } }), /DASHBOARD_USERNAME/);
});

test('stock alert sends only bounded Telegram display identity to a verified private owner', async () => {
  const calls = [];
  const env = { SHOPKEEPER_TELEGRAM_CHAT_ID: '12345', TELEGRAM_BOT_TOKEN: ['1', 'synthetic_fixture_'.repeat(2)].join(':') };
  const notify = createOwnerDemandNotifier({ env, fetchImpl: async (url, opt) => {
    const method = url.split('/').at(-1);
    calls.push({ method, body: JSON.parse(opt.body) });
    return { ok: true, json: async () => ({ ok: true, result: { type: 'private', id: 12345 } }) };
  } });
  assert.equal(await notify({ productName: 'Tea', uniqueCustomers: 3,
    requester: { name: 'Sona\n\u202eShopper', username: 'fixture_user', id: 'private-id' } }), true);
  assert.deepEqual(calls.map((call) => [call.method, call.body.chat_id]), [['getChat', '12345'], ['sendMessage', '12345']]);
  assert.equal(calls[1].body.text, 'Stock request: Tea\nCustomers interested: 3\nPriority: High demand\nRequested by: Sona Shopper (@fixture_user)');
  assert.ok(!JSON.stringify(calls).includes('private-id'));
  assert.equal(await notify({ productName: 'Tea', uniqueCustomers: 0 }), false);
  assert.equal(calls.length, 2);
});

test('stock alert withholds identity if Telegram cannot verify the exact private chat', async () => {
  const env = { SHOPKEEPER_TELEGRAM_CHAT_ID: '12345', TELEGRAM_BOT_TOKEN: ['1', 'synthetic_fixture_'.repeat(2)].join(':') };
  for (const result of [{ type: 'supergroup', id: 12345 }, { type: 'private', id: 54321 }, undefined]) {
    const calls = [];
    const notify = createOwnerDemandNotifier({ env, fetchImpl: async (url, opt) => {
      calls.push([url.split('/').at(-1), JSON.parse(opt.body)]);
      return { ok: true, json: async () => ({ ok: true, result }) };
    } });
    assert.equal(await notify({ productName: 'Tea', uniqueCustomers: 1, requester: { name: 'Synthetic Shopper' } }), false);
    assert.deepEqual(calls, [['getChat', { chat_id: '12345' }]]);
  }
});

test('no owner channel disables notifications without disabling the aggregate service', () => {
  assert.equal(createOwnerDemandNotifier({ env: {} }), null);
});
