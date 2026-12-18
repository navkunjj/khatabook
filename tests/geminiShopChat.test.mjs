import test from 'node:test';
import assert from 'node:assert/strict';
import { generateShopConversation } from '../server/services/telegramConversation.js';

test('chat uses catalog facts and returns the Gemini reply', async () => {
  let request;
  const reply = await generateShopConversation({
    text: 'Bhai kya milta hai?', context: { topic: 'product', product: 'Rice' }, customerName: 'Test User', shopName: 'Test Shop',
    catalog: [{ name: 'Rice', sellingPrice: 60, availableStock: 4, unit: 'kg', privateField: 'not needed' }],
    provider: { generateJson: async (input) => { request = input; return JSON.stringify({ reply: 'Ji, chawal milta hai!' }); } },
  });
  assert.equal(reply, 'Ji, chawal milta hai!');
  const prompt = JSON.parse(request.userPrompt);
  assert.equal(prompt.catalog[0].sellingPrice, 60);
  assert.equal(prompt.catalog[0].privateField, undefined);
  assert.equal(prompt.previousProduct, 'Rice');
  assert.equal(prompt.customerName, 'Test User');
  assert.equal(prompt.shopName, 'Test Shop');
});

test('invalid or unavailable AI replies are not treated as success', async () => {
  await assert.rejects(generateShopConversation({ provider: { isConfigured: () => false } }));
  await assert.rejects(generateShopConversation({ provider: { generateJson: async () => '{"reply":""}' } }));
});
