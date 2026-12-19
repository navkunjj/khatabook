import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createOwnerTelegramWebhook } from '../server/services/ownerTelegramWebhook.js';

test('owner can read status and ledger writes require a confirmation', async () => {
  const config = { ownerId: '123456', token: 'synthetic-token', secret: 'synthetic-owner-secret-for-testing-123456' };
  const messages = [];
  const prompts = [];
  let draft; let posted = 0; const searched = []; const pages = []; let shopReads = 0;
  const store = {
    summary: async () => ({ customerCount: 2, completed: 1, salesPaise: 5000, openOrders: 0, lowStock: 0 }),
    searchCustomerNames: async (name) => { searched.push(name); return name.toLowerCase() === 'rohan' ? [{ name: 'Rohan Kumar' }] : []; },
    findCustomers: async (name) => name.toLowerCase() === 'rohan kumar'
      ? [{ _id: 'fixture', name: 'Rohan Kumar', balance: 200, orderCount: 4, phone: '0000000123', telegramUsername: 'fixture_handle' }] : [],
    listCustomers: async (page) => {
      pages.push(page);
      return page === 1
        ? Array.from({ length: 11 }, (_, i) => ({ name: 'Fixture ' + (i + 1), balance: i + 1, orderCount: 4, phone: 'MUST NOT LIST' }))
        : [{ name: 'Fixture 11', balance: 11, orderCount: 4 }];
    },
    preview: async (id, value) => (draft = { ...value, _id: id }),
    claim: async () => draft,
    post: async () => { posted++; return { customer: { name: 'Rohan Kumar', balance: 200 }, alreadyPosted: false }; },
  };
  const app = express();
  app.use(createOwnerTelegramWebhook({ config, store, memory: null,
    loadShop: async () => { shopReads++; return { shopName: 'Fixture Kirana Store' }; }, interpretQuestion: async (text, _provider, { history }) => {
      prompts.push({ text, history });
      if (text === 'Please lay out who is on my books') return { kind: 'customer_list' };
      if (text === 'can you chat?') return { kind: 'chat_unavailable' };
      return { kind: 'chat', reply: 'Keep everyday items near the front.' };
    },
    fetchImpl: async (_url, options) => { messages.push(JSON.parse(options.body)); return Response.json({ ok: true }); } }));
  const listener = await new Promise((resolve) => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); });
  const url = `http://127.0.0.1:${listener.address().port}/`;
  const post = (body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': config.secret }, body: JSON.stringify(body) });
  const message = (id, sender, text) => ({ update_id: id, message: { from: { id: sender, is_bot: false }, chat: { id: sender, type: 'private' }, text } });
  try {
    await post(message(1, 555, 'shop status'));
    assert.equal(messages.length, 0);
    assert.equal(prompts.length, 0);
    await post(message(100, 555, 'customers ki list do'));
    await post({ ...message(101, 123456, 'customers ki list do'), message: {
      ...message(101, 123456, 'customers ki list do').message, chat: { id: 123456, type: 'group' },
    } });
    assert.deepEqual(pages, []);
    assert.equal(messages.length, 0);
    for (const [i, text] of ['dukan ka nam ky ahai', 'dukan ka nam btao', 'dukan ka nam btao muje'].entries()) {
      assert.equal((await post(message(102 + i, 123456, text))).status, 200);
      assert.match(messages.at(-1).text, /Fixture Kirana Store/);
      assert.doesNotMatch(messages.at(-1).text, /sales/);
    }
    assert.equal(shopReads, 3);
    assert.equal(prompts.length, 0);
    await post(message(106, 123456, 'customers ki list do'));
    assert.match(messages.at(-1).text, /Fixture 1.*Orders: 4/);
    assert.match(messages.at(-1).text, /\/customers 2/);
    assert.doesNotMatch(messages.at(-1).text, /Fixture 11|MUST NOT LIST/);
    await post(message(107, 123456, '/customers 2'));
    assert.match(messages.at(-1).text, /Fixture 11/);
    await post(message(108, 123456, 'Please lay out who is on my books'));
    assert.deepEqual(pages, [1, 2, 1]);
    assert.doesNotMatch(JSON.stringify(prompts), /Fixture 11|MUST NOT LIST/);
    await post(message(109, 123456, 'Rohan ki details'));
    assert.match(messages.at(-1).text, /Rohan Kumar[\s\S]*fixture_handle[\s\S]*Orders: 4/);
    assert.equal(posted, 0);
    searched.length = 0;
    await post(message(9, 123456, 'hey'));
    assert.match(messages.at(-1).text, /Namaste/);
    assert.doesNotMatch(messages.at(-1).text, /Try:|Confirm dabane/);
    await post(message(10, 123456, 'rohan nam se koi hai kya customer'));
    assert.match(messages.at(-1).text, /Rohan Kumar.*listed/);
    await post(message(11, 123456, 'harsh nam ka hai?'));
    assert.match(messages.at(-1).text, /nahi mila/);
    assert.deepEqual(searched, ['rohan', 'harsh']);
    assert.equal(posted, 0);
    await post(message(12, 123456, 'can you chat?'));
    assert.match(messages.at(-1).text, /Gemini se reply nahi/);
    prompts.length = 0;
    await post(message(13, 123456, '/reset'));
    await post(message(2, 123456, 'shop status'));
    assert.match(messages.at(-1).text, /Total|sales/i);
    await post(message(3, 123456, 'Rohan Kumar ka 200 rs udhar add kr do'));
    assert.equal(posted, 0);
    const callback = messages.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
    await post({ update_id: 4, callback_query: { id: 'fixture', data: callback, from: { id: 123456, is_bot: false }, message: { message_id: 2, chat: { id: 123456, type: 'private' } } } });
    assert.equal(posted, 1);
    await post(message(5, 123456, 'How should I organize my shelves?'));
    assert.match(messages.at(-1).text, /everyday items/);
    assert.equal(prompts[0].history.length, 0);
    await post(message(6, 123456, 'Explain that simply'));
    assert.equal(prompts.at(-1).history[0].message, 'How should I organize my shelves?');
    await post(message(7, 123456, '/reset'));
    await post(message(8, 123456, 'Hello again'));
    assert.equal(prompts.at(-1).history.length, 0);
    assert.equal(posted, 1);
  } finally { await new Promise((resolve) => listener.close(resolve)); }
});

test('owner preferences and recent read context reach Gemini without sending raw chat to Geniffy', async () => {
  const config = { ownerId: '123456', token: 'synthetic-token', secret: 'synthetic-owner-secret-for-testing-123456' };
  const saved = []; const prompts = [];
  const memory = { recall: async () => ({ tone: 'friendly' }), save: async (key, value) => { saved.push([key, value]); return true; } };
  const app = express();
  app.use(createOwnerTelegramWebhook({ config, memory,
    store: { summary: async () => ({ customerCount: 0, completed: 0, salesPaise: 0, openOrders: 0, lowStock: 0 }) },
    interpretQuestion: async (_text, _provider, context) => { prompts.push(context); return { kind: 'chat', reply: 'Bilkul bhai!' }; },
    fetchImpl: async () => Response.json({ ok: true }),
  }));
  const listener = await new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); });
  const url = `http://127.0.0.1:${listener.address().port}/`;
  const post = (id, text) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': config.secret }, body: JSON.stringify({ update_id: id, message: { from: { id: 123456, is_bot: false }, chat: { id: 123456, type: 'private' }, text } }) });
  try {
    await post(1, 'Hinglish me baat karo');
    assert.deepEqual(saved, [['language', 'hinglish']]);
    assert.equal(prompts[0].preferences.language, 'hinglish');
    await post(2, 'shop status');
    await post(3, 'aur ab?');
    assert.equal(prompts.at(-1).lastRead, 'summary');
    assert.equal(prompts.at(-1).history[0].message, 'Hinglish me baat karo');
    assert.deepEqual(saved, [['language', 'hinglish']]);
  } finally { await new Promise(resolve => listener.close(resolve)); }
});
