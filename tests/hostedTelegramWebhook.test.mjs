import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createTelegramBot } from '../server/services/telegramBot.js';
import {
  createCatalogDemoParser, createHostedTelegramWebhook, stripHostedTelegramFields,
} from '../server/services/hostedTelegramWebhook.js';

const owner = 1900000102;
const alias = '9007199254740990';
const fixtureSecret = 'synthetic-webhook-test-secret-only-2026';
const env = {
  DEMO_TELEGRAM_WEBHOOK_ENABLED: '1',
  DEMO_TELEGRAM_CHAT_ID: String(owner),
  DEMO_TELEGRAM_WEBHOOK_SECRET: fixtureSecret,
  TELEGRAM_BOT_TOKEN: ['1', 'synthetic_fixture_'.repeat(2)].join(':'),
};
const quoted = { name: 'Rice', quantity: '2', unit: '1kg', unitPrice: 65, subtotal: 130 };
const product = { name: 'Rice', unit: '1kg', sellingPrice: 65, availableStock: 9, aliases: ['Chawal'] };
const orderId = 'ORD-DEMO123';

test('disabled unless explicitly enabled; enabled config must be complete', () => {
  assert.equal(createHostedTelegramWebhook({ env: {} }), null);
  assert.throws(() => createHostedTelegramWebhook({ env: { ...env, DEMO_TELEGRAM_CHAT_ID: '-999' } }),
    /DEMO_TELEGRAM_CHAT_ID/);
  assert.throws(() => createHostedTelegramWebhook({ env: { ...env, DEMO_TELEGRAM_WEBHOOK_SECRET: 'short' } }),
    /DEMO_TELEGRAM_WEBHOOK_SECRET/);
});

test('catalog parser resolves quantities and discards free-form text', async () => {
  const parse = createCatalogDemoParser({ listCatalog: async () => [product] });
  assert.deepEqual(await parse('2 kg chawal'), {
    intent: 'create_order', language: 'en', notes: '', items: [{ name: 'Rice', quantity: '2', unit: 'kg' }],
  });
  assert.equal((await parse('2 kg rice; deliver to Private Address')).intent, 'needs_clarification');
});

test('real webhook HTTP route requires secret, owner private chat, and deduplicates order creation', async () => {
  let ordersCreated = 0;
  let confirmed = 0;
  let savedCustomer;
  let register;
  const sent = [];
  const integration = createHostedTelegramWebhook({
    env, listCatalog: async () => [product], registerNotifier: (fn) => { register = fn; },
    fetchImpl: async (url, options) => {
      sent.push({ method: url.split('/').at(-1), body: JSON.parse(options.body) });
      return Response.json({ ok: true, result: { message_id: 1 } });
    },
    botFactory: (opts) => createTelegramBot({
      ...opts,
      checkDuplicateUpdate: async () => false,
      matchInventory: async (items) => {
        assert.equal(items[0].name, 'Rice');
        return { allAvailable: true, matched: [quoted], totalAmount: 130, ambiguous: [] };
      },
      createQuote: async (data) => {
        ordersCreated += 1;
        savedCustomer = data;
        return { orderId, items: [quoted], quotation: { totalAmount: 130 } };
      },
      confirmQuote: async (id) => {
        assert.equal(id, orderId);
        confirmed += 1;
        return { outcome: 'confirmed', order: { orderId: id, items: [quoted] } };
      },
    }),
  });
  const app = express();
  app.use('/api/telegram/webhook', integration.router);
  // The dashboard gate deliberately rejects everything else, including Origin-less POST.
  app.use((_req, res) => res.sendStatus(403));
  const server = await new Promise((done) => {
    const listener = app.listen(0, '127.0.0.1', () => done(listener));
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/telegram/webhook';
  const update = (id, options = {}) => ({ update_id: id, message: {
    chat: { id: options.chat ?? owner, type: options.type ?? 'private', first_name: 'NeverPersist' },
    from: { id: options.from ?? owner, is_bot: false, username: 'PrivateUsername', first_name: 'NeverPersist' },
    message_id: 42, text: '2 kg rice',
  } });
  const post = (body, secret = fixtureSecret) => fetch(base, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  try {
    assert.equal((await post(update(10), 'wrong')).status, 403);
    assert.equal((await post(update(11, { from: 50101 }))).status, 200);
    assert.equal((await post(update(12, { chat: -2, type: 'group' }))).status, 200);
    assert.equal((await post(update(13), fixtureSecret)).status, 200);
    assert.equal((await post(update(13), fixtureSecret)).status, 200);
    assert.equal(ordersCreated, 1);
    assert.equal(savedCustomer.customerName, 'Telegram Customer');
    assert.equal(savedCustomer.telegram.chatId, alias);
    assert.equal(savedCustomer.telegram.userId, alias);
    assert.equal(savedCustomer.telegram.username, '');
    assert.doesNotMatch(JSON.stringify(savedCustomer), new RegExp(String(owner) + '|NeverPersist|PrivateUsername'));
    assert.equal(sent[0].body.chat_id, String(owner));
    assert.equal(sent[0].body.reply_markup.inline_keyboard[0][0].callback_data, 'confirm:' + orderId);
    const callback = {
      update_id: 14, callback_query: {
        id: 'callback-fixture', from: { id: owner, is_bot: false },
        message: { chat: { id: owner, type: 'private' }, message_id: 43 },
        data: 'confirm:' + orderId,
      },
    };
    assert.equal((await post(callback)).status, 200);
    assert.equal((await post(callback)).status, 200);
    assert.equal(confirmed, 1);
    assert.ok(sent.some((call) => call.method === 'sendMessage' && /Order Request Received/.test(call.body.text)));

    integration.attachStatusNotifier();
    assert.equal(await register({
      source: 'telegram', orderId, status: 'accepted',
      telegram: { userId: alias, chatId: alias }, statusHistory: [{ note: 'Anonymous note must not leave' }],
    }), true);
    assert.match(sent.at(-1).body.text, /Accepted by the demo shop/);
    assert.doesNotMatch(sent.at(-1).body.text, /Anonymous/);
    assert.equal(sent.at(-1).body.chat_id, String(owner));
    const count = sent.length;
    assert.equal(await register({ source: 'telegram', orderId, status: 'accepted',
      telegram: { chatId: String(owner), userId: String(owner) },
    }), false);
    assert.equal(sent.length, count);

    const huge = await post({ update_id: 15, ignored: 'x'.repeat(33 * 1024) });
    assert.equal(huge.status, 413);
  } finally {
    await new Promise((done) => server.close(done));
  }
});

test('public serialization relabels only known legacy seed accounts without mutating storage', () => {
  const old = [
    { id: 'demo-customer', name: 'Demo Customer', lastTx: 'Synthetic demo account' },
    { customerName: 'Demo Telegram Customer', telegram: { chatId: alias, username: 'private' } },
    { id: 'visitor-1', name: 'Demo Customer' },
    { id: 'demo-customer', name: 'Edited name', lastTx: 'Payment received' },
  ];
  assert.deepEqual(stripHostedTelegramFields(old), [
    { id: 'demo-customer', name: 'Walk-in Customer', lastTx: 'Sample account opened' },
    { customerName: 'Telegram Customer' },
    { id: 'visitor-1', name: 'Demo Customer' },
    { id: 'demo-customer', name: 'Edited name', lastTx: 'Payment received' },
  ]);
  assert.equal(old[0].name, 'Demo Customer');
  assert.equal(old[1].telegram.username, 'private');
});

test('public serialization removes nested Telegram metadata including Mongo docs', () => {
  const payload = { orders: [{ orderId, source: 'telegram', telegram: { chatId: 'private' } }],
    customer: { toObject: () => ({ name: 'Demo', telegramChatId: 'private', telegramUsername: 'private' }) } };
  assert.deepEqual(stripHostedTelegramFields(payload), {
    orders: [{ source: 'telegram', orderId }], customer: { name: 'Demo' },
  });
});
