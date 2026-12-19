import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createWebsiteAssistantRouter, createWebsiteStatsStore, createWebsiteChangeStore, parseWebsiteChange } from '../server/services/websiteAssistant.js';

test('assistant changes require a fresh confirmation and cannot be replayed', async () => {
  let saved; let writes = 0;
  const product = { productId: 'PRD-1', name: 'Rice', sellingPrice: 60, totalStock: 10, reservedStock: 3 };
  const drafts = { create: async (draft) => { saved = draft; }, findOneAndUpdate: (filter, update) => ({ lean: async () => {
    if (!saved || saved._id !== filter._id || saved.status !== 'pending') return null;
    saved.status = update.$set.status; return saved;
  } }) };
  const products = { find: () => ({ limit: () => ({ lean: async () => [product] }) }), findOneAndUpdate: (filter, update) => ({ lean: async () => {
    if (filter.sellingPrice !== product.sellingPrice) return null;
    writes++; product.sellingPrice = update.$set.sellingPrice; return product;
  } }) };
  const changes = createWebsiteChangeStore({ drafts, products });
  const at = new Date();
  const draft = await changes.preview(parseWebsiteChange('Rice ka price 70 kar do'), at);
  assert.equal(writes, 0);
  assert.match(await changes.finish(draft._id, 'confirm', at), /70/);
  assert.equal(await changes.finish(draft._id, 'confirm', at), null);
  assert.equal(writes, 1);
  assert.equal(parseWebsiteChange('Rice ka price 70 mat kar do'), null);
  assert.equal(await changes.preview(parseWebsiteChange('Rice ka stock 2 kar do'), at), null);
});

test('website payment and pending questions use distinct current shop data', async () => {
  let aiCalls = 0;
  const app = express(); app.use(express.json());
  app.use(createWebsiteAssistantRouter({ memory: null,
    statsStore: { receivedToday: async () => ({ totalReceivedPaise: 43800, cashPaise: 16800, upiPaise: 1000, unknownPaise: 26000 }), pendingOrders: async () => 3 },
    store: { summary: async () => ({ salesPaise: 0, completed: 0, customerCount: 0, openOrders: 7, lowStock: 0 }) },
    interpret: async () => { aiCalls++; return { kind: 'sales' }; },
  }));
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const ask = async (message) => (await (await fetch(`http://127.0.0.1:${server.address().port}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }) })).json()).reply;
  try {
    assert.match(await ask('aj kitna payment mila'), /438/);
    assert.match(await ask('recieved kitna hau'), /438/);
    assert.match(await ask('kitne orders pending hai'), /pending orders: 3/i);
    assert.match(await ask('kitne open orders hai'), /open orders: 7/i);
    assert.equal(aiCalls, 0);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('ambiguous khata amount asks whether it is credit or payment without creating an entry', async () => {
  const app = express(); app.use(express.json());
  app.use(createWebsiteAssistantRouter({ memory: null, interpret: async () => assert.fail('Ambiguous entry must be clarified') }));
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'harsh ka khata me 500 ad kro' }) });
    const data = await response.json();
    assert.match(data.reply, /udhaar.*payment/i);
    assert.equal(data.confirmation, undefined);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('received totals match dashboard accounting and pending excludes accepted orders', async () => {
  const queries = [];
  const store = createWebsiteStatsStore({
    customers: { find: () => ({ select: () => ({ lean: async () => [{ history: [
      { type: 'jama', ts: Date.parse('2026-12-19T08:00:00Z'), amount: 100, paymentMethod: 'cash' },
      { type: 'jama', ts: Date.parse('2026-12-18T08:00:00Z'), amount: 500 },
      { type: 'udhaar', ts: Date.parse('2026-12-19T08:00:00Z'), amount: 20, note: 'Payment correction for order 1' },
    ] }] }) }) },
    orders: { countDocuments: async (query) => { queries.push(query); return 2; } },
  });
  const totals = await store.receivedToday(new Date('2026-12-19T10:00:00Z'));
  assert.equal(totals.totalReceivedPaise, 8000);
  assert.equal(totals.cashPaise, 10000);
  assert.equal(await store.pendingOrders(), 2);
  assert.deepEqual(queries, [{ shopKey: 'primary', status: 'pending' }]);
});

test('website assistant uses owner AI context and requires confirmation before an entry', async () => {
  const prompts = []; let savedDraft; let writes = 0;
  const store = {
    summary: async () => ({ salesPaise: 5000, completed: 1, customerCount: 2, openOrders: 1, lowStock: 0 }),
    findCustomers: async () => [{ _id: 'fixture', name: 'Rohan Kumar', balance: 100 }],
    preview: async (id, draft) => { savedDraft = { _id: id, ...draft }; return savedDraft; },
    claim: async (id) => id === savedDraft?._id ? savedDraft : null,
    post: async () => { writes++; return { customer: { name: 'Rohan Kumar', balance: 300 } }; },
  };
  const app = express(); app.use(express.json());
  app.use(createWebsiteAssistantRouter({ store, memory: null, statsStore: { receivedToday: async () => ({ totalReceivedPaise: 2000 }) }, interpret: async (text, _provider, context) => { prompts.push({ text, context }); return { kind: 'chat', reply: 'Bilkul bhai.' }; } }));
  const listener = await new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); });
  const base = `http://127.0.0.1:${listener.address().port}`;
  const post = async (path, body) => { const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, data: await response.json() }; };
  try {
    const summary = await post('/chat', { message: 'shop status' });
    assert.match(summary.data.reply, /50/);
    assert.match(summary.data.reply, /received payment \(dashboard\):.*20/i);
    assert.match(summary.data.reply, /completed orders ki value:.*50/i);
    assert.equal(summary.data.lastRead, 'summary');
    const chat = await post('/chat', { message: 'aur batao', history: [{ message: 'hello', reply: 'hi' }], lastRead: 'summary' });
    assert.equal(chat.data.reply, 'Bilkul bhai.');
    assert.equal(prompts[0].context.lastRead, 'summary');
    assert.equal(prompts[0].context.history.length, 1);
    const preview = await post('/chat', { message: 'Rohan Kumar ka 200 rs udhar add kr do' });
    assert.match(preview.data.confirmation, /^[a-f0-9]{32}$/);
    assert.equal(writes, 0);
    const confirmed = await post('/confirm', { id: preview.data.confirmation, action: 'confirm' });
    assert.match(confirmed.data.reply, /Saved/);
    assert.equal(writes, 1);
  } finally { await new Promise(resolve => listener.close(resolve)); }
});

import { parseWebsiteCompletion, createWebsiteCompletionLookup } from '../server/services/websiteAssistant.js';

test('website assistant finds only one explicitly requested accepted order or offers a choice', async () => {
  const queries = [];
  const fixture = { orderId: 'ORD-TEST-01', customerName: 'Nitin Fixture', quotation: { totalAmount: 150 } };
  const find = createWebsiteCompletionLookup({ orders: { find(filter) {
    queries.push(filter);
    return { select: () => ({ sort: () => ({ limit: () => ({ lean: async () => [fixture] }) }) }) };
  } } });
  assert.deepEqual(parseWebsiteCompletion('Complete order ORD-TEST-01'), { kind: 'order_id', value: 'ORD-TEST-01' });
  assert.deepEqual(parseWebsiteCompletion('complete all orders'), { kind: 'single_only' });
  assert.equal(parseWebsiteCompletion('Example ka order complete mat kar do'), null);
  assert.equal(parseWebsiteCompletion('tum kr do na'), null);
  const input = 'thik hai ek nitin wala order ko complete kr do';
  assert.deepEqual(parseWebsiteCompletion(input), { kind: 'customer', value: 'nitin' });
  const app = express(); app.use(express.json());
  app.use(createWebsiteAssistantRouter({ memory: null, findCompletableOrders: find,
    interpret: async () => assert.fail('This request should not be sent to Gemini'),
    changeStore: { preview() { assert.fail('Order settlement is reviewed in the existing UI'); } },
  }));
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  try {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: input }),
    });
    assert.equal(res.status, 200);
    const response = await res.json();
    assert.equal(response.confirmation, undefined);
    assert.deepEqual(response.orderChoices, [{ id: fixture.orderId, name: fixture.customerName, total: 150 }]);
    assert.equal(queries[0].shopKey, 'primary');
    assert.equal(queries[0].status, 'accepted');
    assert.equal(queries[0].customerName.test(fixture.customerName), true);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
