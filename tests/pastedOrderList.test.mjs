import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrderParser } from '../server/services/orderParser.js';
import { createHostedCatalogParser } from '../server/services/hostedTelegramCatalog.js';

test('Gemini parser receives the complete pasted list and returns all items', async () => {
  const text = 'Please send:\n' + '2 kg rice\n'.repeat(55) + '1 kg sugar';
  let request;
  const parser = createOrderParser({ provider: { generateJson: async (value) => {
    request = value;
    return { intent: 'create_order', language: 'en', items: [
      { name: 'rice', quantity: '2', unit: 'kg' }, { name: 'sugar', quantity: '1', unit: 'kg' },
    ], notes: '', clarificationQuestion: '', ambiguities: [] };
  } } });
  const result = await parser.parseMessage(text);
  assert.ok(text.length > 500);
  assert.ok(request.userPrompt.includes('1 kg sugar'));
  assert.match(request.systemPrompt, /one item per line/i);
  assert.deepEqual(result.items.map((item) => item.name), ['rice', 'sugar']);
});

test('catalog fallback handles newline-separated items', async () => {
  const parse = createHostedCatalogParser({ listCatalog: async () => [
    { name: 'Rice', unit: 'kg', aliases: [] }, { name: 'Sugar', unit: 'kg', aliases: [] },
  ] });
  const result = await parse('2 kg rice\n1 kg sugar');
  assert.equal(result.intent, 'create_order');
  assert.deepEqual(result.items.map((item) => item.name), ['Rice', 'Sugar']);
});

test('Gemini receives the last verified product as context for a follow-up', async () => {
  let prompt;
  const parser = createOrderParser({ provider: { generateJson: async (request) => {
    prompt = request.userPrompt;
    return { intent: 'create_order', language: 'hinglish', items: [{ name: 'Rice', quantity: '2', unit: 'kg' }], notes: '', clarificationQuestion: '', ambiguities: [] };
  } } });
  await parser.parseMessage('2 kilo de do', { context: { topic: 'product', product: 'Rice', customerName: 'do not send' } });
  assert.match(prompt, /2 kilo de do/);
  assert.match(prompt, /Previous verified product.*Rice/);
  assert.doesNotMatch(prompt, /do not send/);
});
