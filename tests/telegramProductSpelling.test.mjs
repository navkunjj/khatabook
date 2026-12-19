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

test('passes Hinglish typo and customer message to Gemini and uses only a catalog ID', async () => {
  let prompt;
  const result = await correctTelegramProductNames({ intent: 'price_inquiry', items: [{ name: 'chwal', quantity: '', unit: '' }] }, {
    message: 'chwal hai kya?', lookupProducts: async () => [{ status: 'not_found' }],
    listCatalog: async () => [{ productId: 'rice', name: 'Rice', unit: '1kg', active: true }],
    provider: { generateJson: async (request) => { prompt = request; return { matches: [{ index: 0, productIds: ['rice'] }] }; } },
  });
  assert.match(prompt.systemPrompt, /chwal/);
  assert.equal(JSON.parse(prompt.userPrompt).message, 'chwal hai kya?');
  assert.equal(result.items[0].name, 'Rice');
});

test('resolves a named product when Gemini asks for its missing quantity', async () => {
  const result = await correctTelegramProductNames({ intent: 'needs_clarification', clarificationQuestion: 'Kitna chahiye?', items: [{ name: 'चावल', quantity: '', unit: '' }] }, {
    lookupProducts: async () => [{ status: 'not_found' }], listCatalog: async () => [{ productId: 'rice', name: 'Rice', unit: '1kg' }],
    provider: { generateJson: async () => ({ matches: [{ index: 0, productIds: ['rice'] }] }) },
  });
  assert.equal(result.intent, 'needs_clarification');
  assert.equal(result.items[0].name, 'Rice');
});
