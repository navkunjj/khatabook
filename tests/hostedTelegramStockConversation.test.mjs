import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramBot } from '../server/services/telegramBot.js';
import { createHostedCatalogParser } from '../server/services/hostedTelegramCatalog.js';

const rice = { productId: 'fixture-rice', name: 'Rice', aliases: ['chawal'], unit: '1kg',
  availableStock: 9, sellingPrice: 65 };
const secondRice = { ...rice, productId: 'fixture-2', name: 'Basmati Rice', unit: '5kg' };

function fixture(initial = [rice]) {
  let catalog = initial;
  const messages = [], quotes = [], attempts = [], confirmations = [];
  const context = new Map();
  const parseMessage = createHostedCatalogParser({ listCatalog: async () => catalog });
  const bot = createTelegramBot({
    token: ['1', 'not_a_real_test_fixture_'.repeat(2)].join(':'),
    fetchImpl: async (url, options) => {
      if (url.endsWith('/sendMessage')) messages.push(JSON.parse(options.body));
      return Response.json({ ok: true, result: { message_id: 42 } });
    },
    parseMessage,
    listCatalog: async () => catalog,
    checkDuplicateUpdate: async () => false,
    interpretConversation: async () => null,
    shoppingMemoryEnabled: false,
    authorizeCallbackOrder: async ({ chatId }) => chatId === '101',
    chatContext: {
      async get(key) { return context.get(key) || {}; },
      async set(key, row) { context.set(key, row); },
    },
    lookupProducts: async ([query]) => [{
      status: 'found', matches: catalog.filter((p) => p.name === query.name),
    }],
    async matchInventory(items) {
      attempts.push(items);
      const product = catalog.find((p) => p.name === items[0].name);
      if (!product || !product.availableStock) {
        return { allAvailable: false, matched: [], ambiguous: [],
          unavailable: [{ reason: 'out_of_stock', productName: product?.name || 'Rice', unit: '1kg' }] };
      }
      return { allAvailable: true, ambiguous: [], matched: [{ name: product.name, unit: product.unit,
        quantity: Number(items[0].quantity), unitPrice: product.sellingPrice, subtotal: 130 }], totalAmount: 130 };
    },
    async createQuote(data) {
      quotes.push(data);
      return { orderId: 'ORD-FIXTURE', items: data.quotationItems, quotation: { totalAmount: data.totalAmount } };
    },
    async confirmQuote(orderId) {
      confirmations.push(orderId);
      return { outcome: 'confirmed', order: { orderId, items: [] } };
    },
    logger: { error() {}, warn() {} },
  });
  let id = 0;
  const send = (text, chatId = 101) => bot.handleUpdate({ update_id: ++id, message: {
    text, message_id: id, from: { id: chatId, is_bot: false }, chat: { id: chatId, type: 'private' },
  } });
  const confirm = (chatId) => bot.handleUpdate({ update_id: ++id, callback_query: {
    id: 'fixture-' + id, data: 'confirm:ORD-FIXTURE', from: { id: chatId, is_bot: false },
    message: { message_id: 42, chat: { id: chatId, type: 'private' } },
  } });
  return { send, confirm, context, messages, quotes, confirmations, attempts, replaceCatalog(next) { catalog = next; } };
}

test('answers both stock spellings, keeps slash commands, and only quotes after exact Hinglish follow-up', async () => {
  const t = fixture();
  for (const input of ['\\chawal h kya', 'chawal hai kya', '/chawal h kya']) {
    assert.equal((await t.send(input)).status, 'stock_inquiry_sent', input);
    assert.match(t.messages.at(-1).text, /Haan ji, Rice stock mein hai.*1kg pack ka daam ₹65.*Kitna chahiye/);
    assert.equal(t.quotes.length, 0);
    assert.equal(t.attempts.length, 0);
  }
  assert.equal((await t.send('haan, 2 kilo de do')).status, 'quotation_sent');
  assert.deepEqual(t.attempts[0], [{ name: 'Rice', quantity: '2', unit: 'kg' }]);
  assert.equal(t.quotes.length, 1);
  assert.equal(t.confirmations.length, 0);
  assert.deepEqual(t.messages.at(-1).reply_markup.inline_keyboard[0][0],
    { text: 'Confirm Order', callback_data: 'confirm:ORD-FIXTURE' });
  assert.equal((await t.confirm(202)).status, 'callback_not_owned');
  assert.equal(t.confirmations.length, 0);
  assert.equal((await t.confirm(101)).status, 'confirmed');
  assert.deepEqual(t.confirmations, ['ORD-FIXTURE']);
  assert.equal((await t.send('/products')).status, 'catalog_sent');
});

test('no reference, ambiguity, unknown or unavailable stock never quotes or reuses a stale product', async () => {
  const t = fixture();
  assert.equal((await t.send('haan, 2 kilo de do')).status, 'clarification_required');
  assert.equal((await t.send('hai kya')).status, 'stock_inquiry_sent');
  assert.match(t.messages.at(-1).text, /kaunsa samaan/);
  await t.send('chawal hai kya');
  t.replaceCatalog([rice, secondRice]);
  assert.equal((await t.send('chawal h kya')).status, 'stock_inquiry_sent');
  assert.match(t.messages.at(-1).text, /kaunsa chahiye.*Rice.*Basmati Rice/);
  assert.equal((await t.send('haan, 2 kilo de do')).status, 'clarification_required');
  assert.equal((await t.send('not a product hai kya')).status, 'stock_inquiry_sent');
  assert.match(t.messages.at(-1).text, /catalog mein nahi mila/);
  t.replaceCatalog([{ ...rice, availableStock: 0 }]);
  assert.equal((await t.send('chawal hai kya')).status, 'stock_inquiry_sent');
  assert.match(t.messages.at(-1).text, /stock mein nahi hai.*₹65/);
  assert.equal((await t.send('haan, 2 kilo de do')).status, 'clarification_required');
  assert.equal(t.quotes.length, 0);
});

test('private context stays isolated and stock changing after the inquiry cannot generate a quote', async () => {
  const t = fixture();
  await t.send('chawal h kya', 101);
  assert.equal((await t.send('haan, 2 kilo de do', 202)).status, 'clarification_required');
  assert.equal(t.attempts.length, 0);
  t.replaceCatalog([{ ...rice, availableStock: 0 }]);
  assert.equal((await t.send('haan, 2 kilo de do', 101)).status, 'unavailable');
  assert.deepEqual(t.attempts[0], [{ name: 'Rice', quantity: '2', unit: 'kg' }]);
  assert.equal(t.quotes.length, 0);
  assert.equal(t.confirmations.length, 0);
});
