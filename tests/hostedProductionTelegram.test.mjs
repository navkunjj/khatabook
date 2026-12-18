import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createTelegramBot } from '../server/services/telegramBot.js';
import { createHostedTelegramWebhook } from '../server/services/hostedTelegramWebhook.js';
import { createHostedCatalogParser } from '../server/services/hostedTelegramCatalog.js';
import { createHostedTelegramContext } from '../server/services/hostedTelegramContext.js';

const products = [
  { name: 'Rice', aliases: ['chawal'], unit: '1kg', sellingPrice: 65, availableStock: 9 },
  { name: 'Mustard Oil', aliases: ['oil', 'tel'], unit: '1L', sellingPrice: 120, availableStock: 9 },
];
const listCatalog = async () => products;

test('local parser handles colloquial, Hindi and Bengali quantities without converting incompatible units', async () => {
  const parse = createHostedCatalogParser({ listCatalog });
  for (const [text, expected, unit] of [
    ['2 kg oil dena', 'Mustard Oil', 'kg'],
    ['2 किलो चावल दीजिए', 'Rice', 'kg'],
    ['২ কেজি চাল দিন', 'Rice', 'kg'],
    ['তেল ২ লিটার দিন', 'Mustard Oil', 'litre'],
  ]) {
    const parsed = await parse(text);
    assert.equal(parsed.intent, 'create_order', text);
    assert.deepEqual(parsed.items, [{ name: expected, quantity: '2', unit }]);
    assert.equal(parsed.notes, '');
  }
  const ambiguous = createHostedCatalogParser({ listCatalog: async () => [...products, { name: 'Sunflower Oil', aliases: ['oil'] }] });
  assert.equal((await ambiguous('2 L oil dena')).intent, 'needs_clarification');
  assert.deepEqual((await parse('2 kg butter')).demandItems,
    [{ name: 'Butter', quantity: '2', unit: 'kg', reason: 'unknown_product' }]);
  assert.equal((await parse('2 kg unfamiliar product')).demandItems[0].name, 'unfamiliar product');
});

test('durable context writes only hashed key and bounded catalog reference, expires, and erases', async () => {
  let captured;
  let removed;
  const chat = '1012003';
  const clock = () => 10_000;
  const context = createHostedTelegramContext({ key: 'fake-unit-key', clock, contextModel: {
    async updateOne(filter, update) { captured = { filter, fields: update.$set }; },
    async deleteOne(filter) { removed = filter; },
    findOne(query) {
      assert.equal(query.expiresAt.$gt.valueOf(), clock());
      assert.equal(query._id, captured.filter._id);
      return { select() { return { async lean() { return { product: 'Rice', topic: 'product', language: 'hi' }; } }; } };
    },
  } });
  await context.set(chat, { topic: 'product', language: 'hi', product: 'Rice', raw: 'Not stored' });
  assert.match(captured.filter._id, /^[a-f0-9]{64}$/);
  assert.notEqual(captured.filter._id, chat);
  assert.deepEqual(captured.fields, { topic: 'product', language: 'hi', product: 'Rice',
    expiresAt: new Date(clock() + 48 * 60 * 60 * 1000) });
  assert.equal((await context.get(chat)).product, 'Rice');
  await context.clear(chat);
  assert.deepEqual(removed, captured.filter);
});

test('production webhook isolates real private senders, authenticates callbacks, and ignores retry deliveries', async () => {
  const secret = 'production-fixture-only-secret-not-real';
  const env = {
    TELEGRAM_WEBHOOK_ENABLED: '1',
    TELEGRAM_WEBHOOK_SECRET: secret,
    TELEGRAM_BOT_TOKEN: ['1', 'fake_only_fixture_'.repeat(2)].join(':'),
  };
  const first = 1100001001;
  const second = 2200002002;
  const orderId = 'ORD-TESTABC';
  const receipts = new Set();
  const context = new Map();
  const delivered = [];
  const quotes = [];
  const demand = [];
  const reminderPreferences = [];
  let confirmations = 0;
  let notifier;
  const integration = createHostedTelegramWebhook({
    mode: 'production', env, listCatalog,
    onProductDemand: async (event) => { demand.push(event); },
    updateReminderPreference: async (prefs) => {
      reminderPreferences.push(prefs);
      return prefs.chatId === String(first);
    },
    receiptStore: {
      async claim(id) {
        if (receipts.has(id)) return false;
        receipts.add(id);
        return true;
      },
      async release(id) { receipts.delete(id); },
    },
    contextStore: {
      async get(id) { return context.get(id) || {}; },
      async set(id, row) { context.set(id, row); },
      async clear(id) { context.delete(id); },
    },
    ownsOrder: async ({ orderId: id, chatId }) => id === orderId && chatId === String(first),
    knownCustomer: async ({ customerId, chatId }) => customerId === 'fixture-customer' && chatId === String(first),
    registerNotifier: (fn) => { notifier = fn; },
    fetchImpl: async (url, init) => {
      delivered.push({ method: url.split('/').at(-1), ...JSON.parse(init.body) });
      return Response.json({ ok: true, result: { message_id: 1 } });
    },
    botFactory: (opts) => createTelegramBot({
      ...opts,
      checkDuplicateUpdate: async () => false,
      lookupProducts: async () => [{ status: 'found', matches: [products[1]] }],
      matchInventory: async (items) => {
        if (items[0].unit === 'kg') return { allAvailable: false, ambiguous: [], matched: [], unavailable: [{
          reason: 'unit_mismatch', productName: 'Mustard Oil', requestedUnit: 'kg', unit: '1L', availableStock: 9,
        }] };
        return { allAvailable: true, ambiguous: [], matched: [{ name: 'Mustard Oil', quantity: '2', unit: '1L' }], totalAmount: 240 };
      },
      async createQuote(fields) {
        quotes.push(fields);
        return { orderId, items: fields.quotationItems, quotation: { totalAmount: 240 } };
      },
      async confirmQuote() {
        confirmations += 1;
        return { outcome: 'confirmed', order: { orderId, items: [] } };
      },
    }),
  });
  const app = express();
  app.use('/api/telegram/webhook', integration.router);
  const server = await new Promise((done) => {
    const listener = app.listen(0, '127.0.0.1', () => done(listener));
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/telegram/webhook';
  const sender = (id) => ({ id, is_bot: false, first_name: 'Synthetic', last_name: 'Shopper', username: 'fixture_user' });
  const message = (id, chatId, text, type = 'private') => ({ update_id: id, message: {
    chat: { id: chatId, type }, message_id: id, from: sender(chatId), text,
  } });
  const callback = (id, chatId) => ({ update_id: id, callback_query: {
    from: sender(chatId), id: 'synthetic-' + id, message: { chat: { id: chatId, type: 'private' }, message_id: id },
    data: 'confirm:' + orderId,
  } });
  const post = (body, key = secret) => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': key },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  try {
    assert.equal((await post(message(1, first, '/products'), 'wrong')).status, 403);
    assert.equal((await post(message(2, first, '/products', 'group'))).status, 200);
    assert.deepEqual(delivered, []);
    assert.equal((await post(message(3, first, 'oil price'))).status, 200);
    assert.equal(context.get(String(first)).product, 'Mustard Oil');
    assert.equal(context.get(String(second)), undefined);
    assert.equal((await post(message(4, first, '2 kg oil dena'))).status, 200);
    assert.match(delivered.at(-1).text, /Sold in 1L/);
    assert.equal(quotes.length, 0);
    assert.equal((await post(message(5, first, '2 L oil dena'))).status, 200);
    assert.equal((await post(message(5, first, '2 L oil dena'))).status, 200);
    assert.equal(quotes.length, 1);
    assert.equal(quotes[0].customerName, 'Synthetic Shopper');
    assert.equal(quotes[0].telegram.username, 'fixture_user');
    assert.equal(delivered.at(-1).chat_id, String(first));
    assert.equal((await post(callback(6, second))).status, 200);
    assert.equal(confirmations, 0);
    assert.equal((await post(callback(7, first))).status, 200);
    assert.equal(confirmations, 1);
    assert.equal((await post(message(8, first, '/forget_context'))).status, 200);
    assert.equal(context.has(String(first)), false);
    assert.equal((await post(message(9, first, '2 kg butter'))).status, 200);
    assert.deepEqual(demand, [{ chatId: String(first), updateId: '9', requester: { name: 'Synthetic Shopper', username: 'fixture_user' },
      items: [{ name: 'Butter', quantity: '2', unit: 'kg', reason: 'unknown_product' }] }]);
    assert.equal((await post(message(10, first, '/stop_reminders'))).status, 200);
    assert.match(delivered.at(-1).text, /reminders are off/);
    assert.equal((await post(message(11, first, '/start_reminders'))).status, 200);
    assert.match(delivered.at(-1).text, /reminders are on/);
    assert.equal((await post(message(12, second, '/stop_reminders'))).status, 200);
    assert.match(delivered.at(-1).text, /not linked/);
    assert.deepEqual(reminderPreferences, [
      { chatId: String(first), userId: String(first), optOut: true },
      { chatId: String(first), userId: String(first), optOut: false },
      { chatId: String(second), userId: String(second), optOut: true },
    ]);
    integration.attachStatusNotifier();
    assert.equal(await notifier({ source: 'telegram', orderId, customerId: 'fixture-customer', status: 'accepted',
      telegram: { chatId: String(first), userId: String(first) }, statusHistory: [{ note: 'Internal-only note' }],
    }), true);
    assert.match(delivered.at(-1).text, /Accepted by the shop/);
    assert.doesNotMatch(delivered.at(-1).text, /demo|Internal-only note/i);
    assert.equal(await notifier({ source: 'telegram', orderId, customerId: 'fixture-customer', status: 'accepted',
      telegram: { chatId: String(second), userId: String(second) },
    }), false);
  } finally {
    await new Promise((done) => server.close(done));
  }
});
