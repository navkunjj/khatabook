import test from 'node:test';
import assert from 'node:assert/strict';
import { correctTelegramProductNames } from '../server/services/telegramProductSpelling.js';

const parsed = { intent: 'create_order', items: [{ name: 'sugr', quantity: '2', unit: 'kg' }] };
const catalog = [{ productId: 'sugar', name: 'Sugar', unit: '1kg', active: true }];
const run = (reply, products = catalog) => correctTelegramProductNames(parsed, {
  lookupProducts: async () => [{ status: 'not_found' }], listCatalog: async () => products,
  provider: { generateJson: async () => JSON.stringify(reply) },
});

test('corrects a typo to a real catalog item without changing quantity', async () => {
  const result = await run({ matches: [{ index: 0, productIds: ['sugar'] }] });
  assert.deepEqual(result.items, [{ name: 'Sugar', quantity: '2', unit: 'kg' }]);
});

test('does not invent products and asks when multiple catalog options match', async () => {
  assert.deepEqual(await run({ matches: [{ index: 0, productIds: ['fake'] }] }), parsed);
  const result = await run({ matches: [{ index: 0, productIds: ['sugar', 'brown'] }] }, [...catalog, { productId: 'brown', name: 'Brown Sugar', unit: '1kg', active: true }]);
  assert.equal(result.intent, 'needs_clarification');
  assert.match(result.clarificationQuestion, /Sugar.*Brown Sugar/);
});

test('keeps the original request if Gemini is unavailable', async () => {
  const result = await correctTelegramProductNames(parsed, { lookupProducts: async () => { throw new Error('unavailable'); }, listCatalog: async () => catalog, provider: {} });
  assert.deepEqual(result, parsed);
});
