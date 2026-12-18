import assert from 'node:assert/strict';
import test from 'node:test';
import { createHostedAccess } from '../server/services/hostedAccess.js';
import { getHostedShopDatabase, createOwnerDemandNotifier } from '../server/services/hostedShopRuntime.js';

test('private shop configuration rejects the sample and all external databases', () => {
  assert.deepEqual(getHostedShopDatabase({ MONGODB_URI: 'mongodb://127.0.0.1:27017/khatabook_shop' }), {
    uri: 'mongodb://127.0.0.1:27017/khatabook_shop', name: 'khatabook_shop',
  });
  for (const bad of ['', 'mongodb://127.0.0.1:27017/khatabook_demo', 'mongodb://example.test:27017/khatabook_shop',
    'mongodb://127.0.0.1:27017/khatabook_shop?replicaSet=one']) {
    assert.throws(() => getHostedShopDatabase({ MONGODB_URI: bad }), /dedicated local MongoDB/);
  }
});

test('hosted private access rejects missing dashboard credentials before startup', () => {
  assert.throws(() => createHostedAccess({ env: { NODE_ENV: 'production', APP_ORIGIN: 'https://shop.example.test' } }), /DASHBOARD_USERNAME/);
});

test('stock alert goes only to the owner and contains no customer details', async () => {
  const calls = [];
  const env = { SHOPKEEPER_TELEGRAM_CHAT_ID: '12345', TELEGRAM_BOT_TOKEN: ['1', 'synthetic_fixture_'.repeat(2)].join(':') };
  const notify = createOwnerDemandNotifier({ env, fetchImpl: async (_url, opt) => {
    calls.push(JSON.parse(opt.body));
    return { ok: true, json: async () => ({ ok: true }) };
  } });
  assert.equal(await notify({ productName: 'Tea', uniqueCustomers: 3, customerId: 'private-id', username: 'private_handle' }), true);
  assert.equal(calls[0].chat_id, '12345');
  assert.equal(calls[0].text, 'Stock request: Tea\nCustomers interested: 3');
  assert.ok(!JSON.stringify(calls).includes('private'));
  assert.equal(await notify({ productName: 'Tea', uniqueCustomers: 0 }), false);
  assert.equal(calls.length, 1);
});

test('no owner channel disables notifications without disabling the aggregate service', () => {
  assert.equal(createOwnerDemandNotifier({ env: {} }), null);
});
