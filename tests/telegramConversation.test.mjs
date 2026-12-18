import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramBot } from '../server/services/telegramBot.js';
import { createChatContext, interpretShopQuestion } from '../server/services/telegramConversation.js';

function setup(overrides = {}) {
  const messages = [];
  const lookups = [];
  let serial = 0;
  let price = 65;
  const bot = createTelegramBot({
    token: 'TEST_NO_NETWORK',
    fetchImpl: async (url, init) => {
      assert.ok(url.endsWith('/sendMessage'));
      messages.push(JSON.parse(init.body));
      return Response.json({ ok: true, result: { message_id: messages.length } });
    },
    parseMessage: async (text) => text === 'Rice ka price?'
      ? { intent: 'price_inquiry', language: 'hinglish', items: [{ name: 'Rice' }] }
      : { intent: 'not_an_order', language: 'en' },
    interpretConversation: async ({ text }) => /stock/.test(text)
      ? { route: 'last_product', language: 'hinglish', tone: 'warm' }
      : { route: 'status', language: 'en', tone: 'reassuring' },
    lookupProducts: async (items) => {
      lookups.push(items);
      return [{ status: 'found', matches: [{ name: 'Rice', unit: 'kg', sellingPrice: price, availableStock: 4 }] }];
    },
    getLatestChatOrder: async (id) => ({ orderId: 'ORD-' + id, status: 'accepted', notes: 'NEVER ECHO' }),
    checkDuplicateUpdate: async () => false,
    logger: { error() {}, warn() {} },
    ...overrides,
  });
  async function send(text, sender = 10, chatId = sender, type = 'private') {
    return bot.handleUpdate({ update_id: ++serial, message: { message_id: serial,
      text, from: { id: sender, first_name: 'Test' }, chat: { id: chatId, type } } });
  }
  return { send, messages, lookups, changePrice: (next) => { price = next; } };
}

test('missing catalog inquiries and order items create demand events', async () => {
  const events = [];
  const { send } = setup({
    parseMessage: async (text) => text === 'price'
      ? { intent: 'price_inquiry', language: 'en', items: [{ name: 'Saffron' }] }
      : { intent: 'create_order', language: 'en', items: [{ name: 'Saffron', quantity: '2', unit: 'g' }] },
    lookupProducts: async () => [{ query: 'Saffron', status: 'not_found', matches: [] }],
    matchInventory: async () => ({ allAvailable: false, ambiguous: [], unavailable: [{ reason: 'not_found', requestedName: 'Saffron', requestedQuantity: '2', unit: 'g' }] }),
    onProductDemand: async (event) => events.push(event),
  });
  await send('price');
  await send('order');
  assert.equal(events.length, 2);
  assert.equal(events[0].items[0].name, 'Saffron');
  assert.equal(events[1].items[0].reason, 'unknown_product');
});

test('private conversation sends generated AI reply and reports failure honestly', async () => {
  const { send, messages } = setup({
    interpretConversation: async () => ({ route: 'shop_only', language: 'hinglish', tone: 'warm' }),
    listCatalog: async () => [],
    generateConversation: async ({ text }) => {
      if (text === 'fail') throw new Error('provider unavailable');
      return 'Bilkul bhai, batao kya chahiye?';
    },
  });
  assert.equal((await send('Kaise ho bhai?')).status, 'conversation_sent');
  assert.match(messages.at(-1).text, /batao kya chahiye/);
  assert.equal((await send('fail')).status, 'conversation_unavailable');
  assert.match(messages.at(-1).text, /available nahi/);
});

test('natural follow-up uses the same catalog item but pulls fresh price and stock', async () => {
  const { send, messages, lookups, changePrice } = setup();
  await send('Rice ka price?');
  assert.match(messages.at(-1).text, /65/);
  changePrice(72);
  assert.equal((await send('Aur uska stock?')).status, 'price_inquiry_sent');
  assert.match(messages.at(-1).text, /Bilkul ji/);
  assert.match(messages.at(-1).text, /Rice.*72.*In stock \(4\)/);
  assert.deepEqual(lookups, [[{ name: 'Rice' }], [{ name: 'Rice' }]]);
});

test('conversation context is isolated per private sender and expires', async () => {
  let clock = 0;
  const { send, messages, lookups } = setup({ chatContext: createChatContext({ now: () => clock, ttlMs: 1000 }) });
  await send('Rice ka price?', 10);
  await send('Aur uska stock?', 11);
  assert.match(messages.at(-1).text, /Kaunsa samaan/);
  assert.doesNotMatch(messages.at(-1).text, /Rice/);
  clock = 1001;
  await send('Aur uska stock?', 10);
  assert.match(messages.at(-1).text, /Kaunsa samaan/);
  assert.equal(lookups.length, 1);
});

test('read-only AI status follows the private sender and never leaks internal notes', async () => {
  const { send, messages } = setup();
  assert.equal((await send('Just checking if you reviewed my request yet')).status, 'order_status_sent');
  assert.match(messages.at(-1).text, /ORD-10.*accepted/);
  assert.doesNotMatch(messages.at(-1).text, /NEVER ECHO/);
  await send('Just checking if you reviewed my request yet', 10, -100, 'group');
  assert.doesNotMatch(messages.at(-1).text, /ORD-10/);
});

test('fake model orders or guesses never authorize confirmation or cancellation', async () => {
  let writes = 0;
  const { send, messages } = setup({
    parseMessage: async (text) => ({ intent: /cancel/.test(text) ? 'cancel_order' : 'confirm_order' }),
    confirmQuote: async () => { writes++; },
    cancelOrder: async () => { writes++; },
  });
  assert.equal((await send('okay thanks')).status, 'explicit_confirmation_required');
  assert.equal((await send('Can I cancel this?')).status, 'explicit_cancellation_required');
  assert.equal(writes, 0);
  assert.match(messages.at(-1).text, /Cancel Order/);
});

test('the AI receives no catalog contents or private metadata and cannot generate a fact', async () => {
  let calls = 0;
  const provider = { async generateJson({ userPrompt }) {
    calls++;
    assert.deepEqual(JSON.parse(userPrompt), {
      question: 'Aur uska stock?', lastTopic: 'product', hasPreviousProduct: true, preferredLanguage: 'hinglish',
    });
    return JSON.stringify({ route: 'last_product', language: 'hinglish', tone: 'warm', answer: 'Made-up price' });
  } };
  const context = { product: 'Rice', topic: 'product', customer: 'Do not send', chatId: '10', price: 65 };
  assert.equal(await interpretShopQuestion({ provider, context, text: 'Aur uska stock?', language: 'hinglish' }), null);
  assert.equal(await interpretShopQuestion({ provider, context, text: 'Email me at example@example.test' }), null);
  assert.equal(calls, 1);
});

test('the bot still resolves safe follow-ups when the model is unavailable', async () => {
  const { send, messages } = setup({ interpretConversation: async () => { throw new Error('offline'); } });
  await send('Rice ka price?');
  assert.equal((await send('Is there enough of that left?')).status, 'price_inquiry_sent');
  assert.match(messages.at(-1).text, /Rice/);
});
