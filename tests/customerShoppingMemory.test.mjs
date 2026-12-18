import test from 'node:test';
import assert from 'node:assert/strict';
import { createCustomerShoppingMemory } from '../server/services/customerShoppingMemory.js';
import { createTelegramBot } from '../server/services/telegramBot.js';

const first = { chatId: '1001001', userId: '1001001' };
const second = { chatId: '2002002', userId: '2002002' };
const firstInternalId = 'not-for-geniffy:customer-one';
const start = Date.parse('2026-12-18T00:00:00Z');
const catalog = [
  { productId: 'not-for-geniffy:sku-milk', category: 'Dairy & Eggs', name: 'Fresh milk' },
  { productId: 'not-for-geniffy:sku-rice', category: 'Grains & Flour', name: 'Basmati rice' },
  { productId: 'not-for-geniffy:custom', category: 'A custom private label', name: 'Internal only' },
];

function setup() {
  let now = start;
  let sequence = 0;
  let remoteDown = false;
  let noKey = false;
  const local = new Map(), remote = new Map(), sent = [], lookups = [], orders = new Map();
  const internalIds = new Map([[first.chatId, firstInternalId], [second.chatId, 'not-for-geniffy:customer-two']]);
  const store = {
    async findLinked({ chatId, userId }) {
      assert.equal(chatId, userId);
      const id = internalIds.get(chatId);
      return id ? { id } : null;
    },
    async get(id) { return structuredClone(local.get(id)); },
    async createIfMissing(id, draft) {
      if (!local.has(id)) local.set(id, draft);
      return structuredClone(local.get(id));
    },
    async change(id, fields) {
      const updated = { ...local.get(id), ...fields };
      local.set(id, updated);
      return structuredClone(updated);
    },
    async remove(id) { local.delete(id); },
    async recentOrders(scope) {
      lookups.push(scope);
      return (orders.get(scope.customerId) || []).filter((order) => order.when >= scope.since.getTime());
    },
    async catalogProducts(ids) {
      return catalog.filter((p) => ids.includes(p.productId));
    },
  };
  const client = {
    space(space) {
      assert.match(space, /^shopper_[0-9a-f-]+$/);
      return {
        memories: { async add(payload) {
          sent.push({ operation: 'add', space, payload });
          if (remoteDown) throw new Error('Fake timeout');
          remote.set(space, { status: 'learned', labels: payload.labels, id: 'source-demo' });
          return remote.get(space);
        } },
        sources: { async get(key) {
          sent.push({ operation: 'get', space, key });
          if (remoteDown) throw new Error('Fake timeout');
          return remote.get(space);
        } },
      };
    },
    async forgetSpace(space) {
      sent.push({ operation: 'forget', space });
      if (remoteDown) throw new Error('Fake timeout');
      remote.delete(space);
    },
  };
  const service = createCustomerShoppingMemory({
    store,
    getClient: () => noKey ? null : client,
    clock: () => now,
    uuid: () => '12345678-1234-4321-8234-' + String(++sequence).padStart(12, '0'),
  });
  return {
    service, local, remote, sent, lookups,
    addOrder(identity, products, when = now) {
      const id = internalIds.get(identity.chatId);
      if (!orders.has(id)) orders.set(id, []);
      orders.get(id).unshift({
        when,
        // Ensure extra values on a test fixture can't cross the outbound boundary.
        customerName: 'Private person',
        balance: 20,
        items: products.map((productId) => ({ productId, quantity: 3, subtotal: 9800 })),
        notes: 'private note not allowed outside Mongo',
      });
    },
    down(value = true) { remoteDown = value; },
    disableRemoteConfig() { noKey = true; },
    elapse(ms) { now += ms; },
  };
}

test('requires a linked private sender and explicit opt-in; no remote reads or writes otherwise', async () => {
  const { service, sent, lookups } = setup();
  assert.equal((await service.enable({ chatId: '-123', userId: first.userId })).status, 'not_linked');
  assert.equal((await service.enable({ chatId: '999', userId: '999' })).status, 'not_linked');
  assert.equal((await service.recall(first)).status, 'disabled');
  assert.equal((await service.refresh(first)).status, 'disabled');
  assert.equal((await service.setPreference(first, 'dairy')).status, 'disabled');
  assert.deepEqual(lookups, []);
  assert.deepEqual(sent, []);
});

test('infers only repeat post-consent approved categories and keeps exact picks local', async () => {
  const f = setup();
  f.addOrder(first, [catalog[1].productId], start - 1);
  f.addOrder(first, [catalog[1].productId], start - 2);
  await f.service.enable(first);
  f.addOrder(first, [catalog[0].productId, catalog[0].productId, catalog[2].productId]);
  assert.equal((await f.service.refresh(first)).status, 'no_preference');
  f.addOrder(first, [catalog[0].productId, catalog[2].productId]);
  const refreshed = await f.service.refresh(first);
  assert.equal(refreshed.category, 'dairy');
  assert.deepEqual(f.lookups[0], {
    customerId: firstInternalId, ...first, since: new Date(start),
  });
  assert.deepEqual(f.sent[0].payload, {
    text: 'Preferred grocery category: Dairy.',
    title: 'Shopping category preference',
    externalId: 'shopping-category-preference',
    labels: { app: 'khatabook', scope: 'shopping-category', category: 'dairy' },
  });
  assert.doesNotMatch(JSON.stringify(f.sent), /1001001|not-for-geniffy|Private person|private note|9800|Fresh milk/i);
  assert.equal((await f.service.recall(first)).source, 'geniffy');
  assert.deepEqual((await f.service.recall(first)).products, [{ name: 'Fresh milk' }]);
  await f.service.refresh(first);
  assert.equal(f.sent.filter((event) => event.operation === 'add').length, 1);
});

test('provides independent spaces for different customers and validates explicit category inputs', async () => {
  const f = setup();
  await f.service.enable(first);
  await f.service.enable(second);
  assert.equal((await f.service.setPreference(first, 'private@example.test')).status, 'unsupported_category');
  const saved = await f.service.setPreference(first, 'Dairy & Eggs');
  assert.equal(saved.category, 'dairy');
  assert.equal(saved.source, 'geniffy');
  assert.equal((await f.service.setPreference(second, 'grains')).category, 'grains');
  assert.notEqual(f.sent[0].space, f.sent[1].space);
  assert.equal((await f.service.recall(first)).category, 'dairy');
  assert.equal((await f.service.recall(second)).category, 'grains');
  const customerOne = await f.service.conversationPreference(first);
  const customerTwo = await f.service.conversationPreference(second);
  assert.equal(customerOne.category, 'dairy');
  assert.equal(customerTwo.category, 'grains');
  assert.equal(customerOne.source, 'geniffy');
  assert.equal(customerTwo.source, 'geniffy');
  assert.deepEqual(customerOne.products, []);
  await f.service.disable(first);
  assert.equal((await f.service.conversationPreference(first)).enabled, false);
  assert.equal((await f.service.conversationPreference(second)).category, 'grains');
  assert.equal(f.local.size, 2);
});

test('turning memory off makes no further remote calls; re-enabling does not remember an earlier window', async () => {
  const f = setup();
  await f.service.enable(first);
  await f.service.setPreference(first, 'dairy');
  const sentBefore = f.sent.length;
  assert.equal((await f.service.disable(first)).enabled, false);
  assert.equal((await f.service.recall(first)).status, 'disabled');
  assert.equal((await f.service.refresh(first)).status, 'disabled');
  assert.equal(f.sent.length, sentBefore);
  f.elapse(1);
  await f.service.enable(first);
  assert.equal((await f.service.recall(first)).status, 'no_preference');
  assert.equal(f.sent.length, sentBefore);
});

test('falls back locally and reports erase pending until the isolated remote space is deleted', async () => {
  const f = setup();
  await f.service.enable(first);
  await f.service.setPreference(first, 'dairy');
  f.down();
  assert.equal((await f.service.recall(first)).source, 'local');
  assert.equal((await f.service.forget(first)).erased, false);
  assert.equal((await f.service.enable(first)).status, 'erase_pending');
  assert.equal((await f.service.recall(first)).enabled, false);
  f.down(false);
  const result = await f.service.forget(first);
  assert.equal(result.status, 'forgotten');
  assert.equal(result.erased, true);
  assert.equal(f.remote.size, 0);
  assert.equal(f.local.size, 0);
});

test('rejects remote categories from stale or unrelated notes and falls back when unavailable', async () => {
  const f = setup();
  await f.service.enable(first);
  await f.service.setPreference(first, 'dairy');
  const space = f.sent[0].space;
  const saved = f.remote.get(space);
  for (const note of [
    { ...saved, labels: { ...saved.labels, category: 'grains' } },
    { ...saved, labels: { ...saved.labels, scope: 'owner' } },
    { ...saved, labels: { ...saved.labels, category: 'raw-message' } },
    { ...saved, status: 'reading' },
    undefined,
  ]) {
    f.remote.set(space, note);
    const result = await f.service.conversationPreference(first);
    assert.equal(result.categoryLabel, 'Dairy');
    assert.equal(result.source, 'local');
  }
  f.down();
  assert.equal((await f.service.conversationPreference(first)).source, 'local');
});

test('Telegram sends only the private opted-in customer category to the Gemini-facing handler', async () => {
  const f = setup();
  await f.service.enable(first);
  await f.service.enable(second);
  await f.service.setPreference(first, 'dairy');
  await f.service.setPreference(second, 'grains');
  const input = [];
  const catalog = [{ name: 'Milk', sellingPrice: 60, availableStock: 5, unit: 'litre' }];
  const bot = createTelegramBot({
    token: 'TEST_NO_NETWORK',
    fetchImpl: async () => Response.json({ ok: true, result: { message_id: 1 } }),
    shoppingMemoryEnabled: true,
    shoppingMemory: f.service,
    listCatalog: async () => catalog,
    checkDuplicateUpdate: async () => false,
    parseMessage: async () => ({ intent: 'not_an_order', language: 'en' }),
    interpretConversation: async () => ({ route: 'shop_only', language: 'en', tone: 'warm' }),
    generateConversation: async (args) => { input.push(args); return 'How can I help?'; },
    logger: { error() {}, warn() {} },
  });
  let serial = 0;
  const chat = (who) => bot.handleUpdate({
    update_id: ++serial,
    message: { message_id: serial, from: { id: who.userId }, chat: { id: who.chatId, type: 'private' }, text: 'What do you recommend?' },
  });
  f.sent.length = 0;
  assert.equal((await chat(first)).status, 'conversation_sent');
  assert.equal((await chat(second)).status, 'conversation_sent');
  assert.deepEqual(input.map((args) => args.shoppingPreference), ['Dairy', 'Grains & Flour']);
  assert.deepEqual(f.sent.map(({ operation, space }) => ({ operation, space })), [...f.remote.keys()].map((space) => ({ operation: 'get', space })));
  assert.deepEqual(input[0].catalog, catalog);
  await f.service.disable(first);
  f.sent.length = 0;
  assert.equal((await chat(first)).status, 'conversation_sent');
  assert.equal(input.at(-1).shoppingPreference, null);
  assert.deepEqual(f.sent, []);
  f.down();
  assert.equal((await chat(second)).status, 'conversation_sent');
  assert.equal(input.at(-1).shoppingPreference, 'Grains & Flour');
});

test('customer can erase a local-only preference without calling Geniffy', async () => {
  const f = setup();
  f.disableRemoteConfig();
  await f.service.enable(first);
  await f.service.setPreference(first, 'dairy');
  assert.equal((await f.service.recall(first)).source, 'local');
  assert.equal((await f.service.forget(first)).erased, true);
  assert.deepEqual(f.sent, []);
});
