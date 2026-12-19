import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostedTelegramWebhook } from '../server/services/hostedTelegramWebhook.js';
import { registerLlmProvider } from '../server/services/llmProvider.js';

test('hosted bot sends Hinglish typo and follow-up context to AI, then checks the catalog', async () => {
  const calls = [];
  registerLlmProvider('fixture_hinglish', () => ({
    isConfigured: () => true,
    generateJson: async ({ systemPrompt, userPrompt }) => {
      calls.push({ systemPrompt, userPrompt });
      if (/Match customer product names/.test(systemPrompt)) return { matches: [{ index: 0, productIds: ['rice-id'] }] };
      if (/2 kilo/.test(userPrompt)) return { intent: 'create_order', language: 'hinglish', items: [{ name: 'Rice', quantity: '99', unit: 'kg' }], notes: '', clarificationQuestion: '', ambiguities: [] };
      return { intent: 'price_inquiry', language: 'hinglish', items: [{ name: 'chwal', quantity: '', unit: '' }], notes: '', clarificationQuestion: '', ambiguities: [] };
    },
  }));
  let botOptions;
  const product = { productId: 'rice-id', name: 'Rice', unit: '1kg', active: true, aliases: [] };
  createHostedTelegramWebhook({ mode: 'production', env: { TELEGRAM_WEBHOOK_ENABLED: '1', TELEGRAM_WEBHOOK_SECRET: 'fixture_webhook_secret_12345678901234567890', TELEGRAM_BOT_TOKEN: '123456:fixture_token_12345678901234567890', ORDER_PARSER_PROVIDER: 'fixture_hinglish', ORDER_PARSER_API_KEY: 'fixture' },
    listCatalog: async () => [product], lookupCatalogProducts: async () => [{ status: 'not_found' }], contextStore: {}, receiptStore: {},
    botFactory: options => { botOptions = options; return {}; },
  });
  const first = await botOptions.parseMessage('chwal hai kya?', {});
  assert.equal(first.items[0].name, 'Rice');
  const followUp = await botOptions.parseMessage('haan, 2 kilo de do', { context: { topic: 'product', product: 'Rice', language: 'hinglish' } });
  assert.deepEqual(followUp.items, [{ name: 'Rice', quantity: '2', unit: 'kg' }]);
  assert.ok(calls.some(call => call.userPrompt.includes('chwal hai kya?')));
  assert.ok(calls.some(call => call.userPrompt.includes('Previous verified product') && call.userPrompt.includes('Rice')));
});
