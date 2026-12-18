import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createOwnerTelegramWebhook } from '../server/services/ownerTelegramWebhook.js';

test('owner can read status and ledger writes require a confirmation', async () => {
  const config = { ownerId: '123456', token: 'synthetic-token', secret: 'synthetic-owner-secret-for-testing-123456' };
  const messages = [];
  const prompts = [];
  let draft; let posted = 0; const searched = [];
  const store = {
    summary: async () => ({ customerCount: 2, completed: 1, salesPaise: 5000, openOrders: 0, lowStock: 0 }),
    searchCustomerNames: async (name) => { searched.push(name); return name.toLowerCase() === 'rohan' ? [{ name: 'Rohan Kumar' }] : []; },
    findCustomers: async () => [{ _id: 'fixture', name: 'Rohan Kumar', balance: 0 }],
    preview: async (id, value) => (draft = { ...value, _id: id }),
    claim: async () => draft,
    post: async () => { posted++; return { customer: { name: 'Rohan Kumar', balance: 200 }, alreadyPosted: false }; },
  };
  const app = express();
  app.use(createOwnerTelegramWebhook({ config, store, interpretQuestion: async (text, _provider, { history }) => {
      prompts.push({ text, history });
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
