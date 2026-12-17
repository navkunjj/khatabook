import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramBot } from '../server/services/telegramBot.js';
import { repeatOrderIntent } from '../server/services/telegramRepeatMemory.js';

function setup(overrides = {}) {
  const sent = [], quotes = [], calls = [];
  let seq = 0;
  const inventory = {
    allAvailable: true, matched: [{ productId: 'P-RICE', name: 'Rice', quantity: '2',
      numericQuantity: 2, unit: 'kg', unitPrice: 65, subtotal: 130, availableStockAtQuote: 4 }],
    unavailable: [], ambiguous: [], totalAmount: 130,
  };
  const bot = createTelegramBot({
    token: 'MOCK_NO_NETWORK',
    fetchImpl: async (url, data) => {
      assert.ok(url.endsWith('/sendMessage'));
      sent.push(JSON.parse(data.body));
      return Response.json({ ok: true, result: { message_id: sent.length } });
    },
    checkDuplicateUpdate: async () => false,
    parseMessage: async () => { throw new Error('Repeat and privacy commands must not reach AI'); },
    repeatCart: async (identity) => {
      calls.push(['cart', identity]);
      return { status: 'ready', inventoryCheck: inventory };
    },
    shoppingMemory: {
      enable: async (identity) => { calls.push(['enable', identity]); return { enabled: true, status: 'enabled' }; },
      disable: async (identity) => { calls.push(['disable', identity]); return { enabled: false, status: 'disabled' }; },
      forget: async (identity) => { calls.push(['forget', identity]); return { enabled: false, status: 'erase_pending', erased: false }; },
      recall: async (identity) => { calls.push(['recall', identity]); return {
        enabled: true, status: 'saved', categoryLabel: 'Grains', products: [{ name: 'Rice' }],
      }; },
      refresh: async () => {},
    },
    lookupProducts: async () => [{ status: 'found', matches: [
      { name: 'Rice', unit: 'kg', sellingPrice: 72, availableStock: 4 },
      { name: 'Other Rice', unit: 'kg', sellingPrice: 100, availableStock: 10 },
    ] }],
    createQuote: async (input) => {
      quotes.push(input);
      return { orderId: 'ORD-NEW', items: input.quotationItems, quotation: { totalAmount: input.totalAmount } };
    },
    logger: { warn() {}, error() {} },
    ...overrides,
  });
  async function send(text, user = 10, type = 'private', chat = user) {
    const sequence = ++seq;
    return bot.handleUpdate({ update_id: sequence, message: {
      message_id: sequence, chat: { id: chat, type }, from: { id: user, first_name: 'Test' }, text,
    } });
  }
  return { send, sent, quotes, calls };
}

test('repeat phrase creates exactly one fresh confirmation quote, never a finalized order', async () => {
  const { send, sent, quotes, calls } = setup();
  const r = await send('last tym jo order kiya tha waps vohi order kr do');
  assert.equal(r.status, 'repeat_quotation_sent');
  assert.deepEqual(calls, [['cart', { chatId: '10', userId: '10' }]]);
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0].notes, '');
  assert.equal(quotes[0].totalAmount, 130);
  assert.equal(sent.at(-1).reply_markup.inline_keyboard[0][0].callback_data, 'confirm:ORD-NEW');
  assert.equal(repeatOrderIntent("Don't repeat my last order"), '');
});

test('groups cannot read past carts, and edits require an updated list', async () => {
  const { send, sent, quotes, calls } = setup();
  assert.equal((await send('/repeat', 10, 'group', -100)).status, 'repeat_private_only');
  assert.equal((await send('repeat my last order plus 1 milk')).status, 'repeat_needs_review');
  assert.match(sent.at(-1).text, /updated item names and quantities/);
  assert.deepEqual(calls, []);
  assert.equal(quotes.length, 0);
});

test('an unavailable repeat never silently creates a partial quote', async () => {
  const { send, sent, quotes } = setup({ repeatCart: async () => ({
    status: 'unavailable', inventoryCheck: { allAvailable: false, matched: [], unavailable: [
      { reason: 'out_of_stock', requestedName: 'Rice', productName: 'Rice', unit: 'kg' },
    ] },
  }) });
  assert.equal((await send('/repeat')).status, 'repeat_unavailable');
  assert.match(sent.at(-1).text, /Rice: Out of stock/);
  assert.equal(quotes.length, 0);
});

test('optional memory is private, requires same-chat consent, and confirms erasure honestly', async () => {
  const { send, sent, calls } = setup();
  assert.equal((await send('/memory_yes')).status, 'memory_no_consent');
  await send('/memory_on');
  assert.match(sent.at(-1).text, /only a broad product-category/);
  assert.equal((await send('/memory_yes', 11)).status, 'memory_no_consent');
  assert.equal((await send('/memory_yes', 10, 'group', -100)).status, 'memory_private_only');
  assert.equal((await send('/memory_yes')).status, 'memory_enabled');
  assert.equal((await send('/memory_forget_yes')).status, 'memory_no_consent');
  await send('/memory_forget');
  assert.equal((await send('/memory_forget_yes')).status, 'memory_erase_pending');
  assert.match(sent.at(-1).text, /did not confirm deletion/);
  assert.deepEqual(calls.map(c => c[0]), ['enable', 'forget']);
});

test('usuals show only exact remembered catalog items and current MongoDB prices', async () => {
  const { send, sent, quotes, calls } = setup();
  assert.equal((await send('/usual')).status, 'memory_usual_sent');
  assert.match(sent.at(-1).text, /Grains.*Rice \(kg\).*72/s);
  assert.doesNotMatch(sent.at(-1).text, /Other Rice/);
  assert.deepEqual(calls, [['recall', { chatId: '10', userId: '10' }]]);
  assert.equal(quotes.length, 0);
});
