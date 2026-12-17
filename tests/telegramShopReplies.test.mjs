import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramBot } from '../server/services/telegramBot.js';

function setup(overrides = {}) {
  const sent = [];
  let sequence = 0;
  const bot = createTelegramBot({
    token: 'FAKE_TOKEN_NO_NETWORK',
    fetchImpl: async (url, init) => {
      assert.ok(url.endsWith('/sendMessage'));
      sent.push(JSON.parse(init.body));
      return Response.json({ ok: true, result: { message_id: 1 } });
    },
    parseMessage: async () => { throw new Error('Must not call parser'); },
    checkDuplicateUpdate: async () => false,
    logger: { error() {}, warn() {} },
    ...overrides,
  });
  const send = (text, chat = { id: 10, type: 'private' }, firstName = 'Priya') =>
    bot.handleUpdate({
      update_id: ++sequence,
      message: { message_id: sequence, chat, from: { id: 10, first_name: firstName }, text },
    });
  return { send, sent };
}

test('welcomes a customer by first name in English, Hinglish, Hindi and Bengali without the parser', async () => {
  const { send, sent } = setup();
  assert.equal((await send('Hello! 👋')).status, 'greeted');
  assert.match(sent.at(-1).text, /Hi Priya! Welcome to our shop/);
  assert.equal((await send('Namaste ji')).status, 'greeted');
  assert.match(sent.at(-1).text, /Namaste Priya ji/);
  assert.equal((await send('नमस्ते!')).status, 'greeted');
  assert.match(sent.at(-1).text, /हमारी दुकान में आपका स्वागत/);
  assert.equal((await send('নমস্কার')).status, 'greeted');
  assert.match(sent.at(-1).text, /আমাদের দোকানে আপনাকে স্বাগতম/);
});

test('answers ordering and payment questions without inventing policies', async () => {
  const { send, sent } = setup();
  assert.equal((await send('How do I place an order?')).status, 'shop_help_sent');
  assert.match(sent.at(-1).text, /check stock and send a quote/);
  assert.equal((await send('UPI chalega?')).status, 'shop_help_sent');
  assert.match(sent.at(-1).text, /dukandaar se confirm/);
  assert.equal((await send('Do you offer delivery?')).status, 'shop_help_sent');
  assert.match(sent.at(-1).text, /don’t have confirmed delivery areas or fees/);
});

test('reads only the sender’s private chat order; neither updates an order nor echoes internal notes', async () => {
  const lookups = [];
  const { send, sent } = setup({
    getLatestChatOrder: async (id, options) => {
      lookups.push({ id, ...options });
      return { orderId: 'ORD-ABC', status: 'accepted', notes: 'PRIVATE_NOTE' };
    },
  });
  assert.equal((await send('Where is my order?', { type: 'group', id: -111 })).status, 'private_status_only');
  assert.match(sent.at(-1).text, /directly/);
  assert.equal(lookups.length, 0);
  assert.equal((await send('Where is my order?')).status, 'order_status_sent');
  assert.deepEqual(lookups.map(({ id }) => id), ['10']);
  assert.ok(lookups[0].statuses.includes('accepted'));
  assert.match(sent.at(-1).text, /ORD-ABC.*accepted/);
  assert.doesNotMatch(sent.at(-1).text, /PRIVATE_NOTE/);
});

test('price and stock responses use the existing catalog results, not guesses', async () => {
  const { send, sent } = setup({
    parseMessage: async () => ({ intent: 'price_inquiry', language: 'hinglish', items: [{ name: 'Rice' }] }),
    lookupProducts: async (items) => {
      assert.deepEqual(items, [{ name: 'Rice' }]);
      return [{ status: 'found', matches: [{ name: 'Rice', unit: '1kg', availableStock: 4, sellingPrice: 65 }] }];
    },
  });
  assert.equal((await send('Hi, rice ka price?')).status, 'price_inquiry_sent');
  assert.match(sent.at(-1).text, /Maine catalog check kiya/);
  assert.match(sent.at(-1).text, /Rice \(1kg\): ₹65 [-–—] In stock \(4\)/);
});

test('a greeting before an order does not bypass the quotation and confirmation flow', async () => {
  const order = { orderId: 'ORD-NEW', items: [], quotation: { totalAmount: 80 } };
  const { send, sent } = setup({
    parseMessage: async (message) => {
      assert.equal(message, 'Hi, 2 kg rice please');
      return { intent: 'create_order', items: [{ name: 'rice', quantity: '2', unit: 'kg' }], notes: '' };
    },
    matchInventory: async () => ({ allAvailable: true, ambiguous: [], matched: [], totalAmount: 80 }),
    createQuote: async () => order,
  });
  assert.equal((await send('Hi, 2 kg rice please')).status, 'quotation_sent');
  assert.equal(sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data, 'confirm:ORD-NEW');
});
