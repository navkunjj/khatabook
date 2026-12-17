import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Order } from '../server/models/Order.js';
import {
  createLlmProvider,
  getLlmProviderStatus,
  registerLlmProvider,
} from '../server/services/llmProvider.js';
import {
  createOrderParser,
  OrderParserError,
  processTelegramOrderMessage,
  validateParsedOrderOutput,
} from '../server/services/orderParser.js';

const TEST_MONGO_URI =
  process.env.TEST_PARSER_MONGODB_URI || 'mongodb://127.0.0.1:27017/khatabook_order_parser_test';

before(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await Order.syncIndexes();
});

beforeEach(async () => {
  await Order.deleteMany({});
});

after(async () => {
  await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
});

describe('Order Parser Provider & Validation', () => {
  it('stays unconfigured and makes no AI calls when provider credentials are absent', async () => {
    const emptyEnv = {};
    const status = getLlmProviderStatus(emptyEnv);
    assert.deepEqual(status, {
      configured: false,
      provider: 'unconfigured',
      model: '',
    });

    const parser = createOrderParser({ env: emptyEnv });
    assert.equal(parser.isConfigured(), false);

    await assert.rejects(
      () => parser.parseMessage('2 kg atta bhej do'),
      (err) => err instanceof OrderParserError && err.code === 'AI_NOT_CONFIGURED'
    );
  });

  it('supports replaceable registered provider adapters without changing parser logic', async () => {
    registerLlmProvider('test_stub_provider', () => ({
      name: 'test_stub_provider',
      isConfigured: () => true,
      async generateJson() {
        return JSON.stringify({
          intent: 'create_order',
          language: 'hi',
          items: [{ name: 'सरसों का तेल', quantity: '1', unit: 'L' }],
          notes: 'शाम को भेजना',
          clarificationQuestion: '',
          ambiguities: [],
          confidence: 0.94,
        });
      },
    }));

    const provider = createLlmProvider({
      env: { ORDER_PARSER_PROVIDER: 'test_stub_provider', ORDER_PARSER_API_KEY: 'dummy-test-only' },
    });
    const parser = createOrderParser({ provider });
    const parsed = await parser.parseMessage('मुझे 1 लीटर सरसों का तेल शाम को भेजना');

    assert.equal(parsed.intent, 'create_order');
    assert.equal(parsed.language, 'hi');
    assert.deepEqual(parsed.items, [{ name: 'सरसों का तेल', quantity: '1', unit: 'L' }]);
    assert.equal(parsed.notes, 'शाम को भेजना');
  });

  it('rejects malformed, incomplete, or decision/price-inventing AI outputs', () => {
    assert.throws(
      () => validateParsedOrderOutput('not json at all'),
      (err) => err instanceof OrderParserError && err.code === 'MALFORMED_AI_OUTPUT'
    );

    assert.throws(
      () =>
        validateParsedOrderOutput({
          intent: 'create_order',
          language: 'en',
          items: [],
          notes: '',
        }),
      (err) => err instanceof OrderParserError && err.code === 'INCOMPLETE_AI_OUTPUT'
    );

    assert.throws(
      () =>
        validateParsedOrderOutput({
          intent: 'create_order',
          language: 'en',
          items: [{ name: 'Atta', quantity: '' }],
          notes: '',
        }),
      (err) => err instanceof OrderParserError && err.code === 'INCOMPLETE_AI_OUTPUT'
    );

    // Must not allow AI to accept/reject orders or invent prices/availability
    assert.throws(
      () =>
        validateParsedOrderOutput({
          intent: 'create_order',
          language: 'en',
          status: 'accepted',
          items: [{ name: 'Milk', quantity: '2', unit: 'L' }],
          notes: '',
        }),
      (err) => err instanceof OrderParserError && err.code === 'FORBIDDEN_AI_FIELD'
    );

    assert.throws(
      () =>
        validateParsedOrderOutput({
          intent: 'create_order',
          language: 'en',
          items: [{ name: 'Milk', quantity: '2', unit: 'L', price: 120 }],
          notes: '',
        }),
      (err) => err instanceof OrderParserError && err.code === 'FORBIDDEN_AI_FIELD'
    );
  });

  it('forces clarification when AI marks create_order with vague quantities or product names', () => {
    const result = validateParsedOrderOutput(
      '```json\n{"intent":"create_order","language":"hinglish","items":[{"name":"Chini","quantity":"thoda","unit":""}],"notes":"","clarificationQuestion":"","ambiguities":[]}\n```'
    );

    assert.equal(result.intent, 'needs_clarification');
    assert.ok(result.clarificationQuestion.length > 0);
    assert.ok(result.ambiguities.some((a) => a.includes('Chini')));
  });

  it('runs Telegram message -> AI Parser -> Validation -> createOrderRequest -> MongoDB pipeline safely', async () => {
    const hinglishProvider = {
      name: 'mock-hinglish',
      isConfigured: () => true,
      async generateJson() {
        return {
          intent: 'create_order',
          language: 'hinglish',
          items: [
            { name: 'Aashirvaad Atta', quantity: '2', unit: '5kg' },
            { name: 'Amul Doodh', quantity: '3', unit: 'packet' },
          ],
          notes: 'Ghar pe bhej dena',
          clarificationQuestion: '',
          ambiguities: [],
        };
      },
    };

    const createdResult = await processTelegramOrderMessage(
      {
        text: '2 packet 5kg Aashirvaad atta aur 3 packet Amul doodh ghar pe bhej dena',
        customerName: 'Rahul TG',
        customerPhone: '+91 98112 45320',
        telegram: { userId: '777001', chatId: '777001', username: 'rahul_k', updateId: '3001' },
      },
      { provider: hinglishProvider }
    );

    assert.equal(createdResult.outcome, 'created');
    assert.equal(createdResult.order.status, 'pending');
    assert.equal(createdResult.order.source, 'telegram');
    assert.equal(createdResult.order.telegram.userId, '777001');
    assert.equal(createdResult.order.items.length, 2);

    // Clarification flow must NOT create an order in MongoDB
    const clarifyProvider = {
      name: 'mock-clarify',
      isConfigured: () => true,
      async generateJson() {
        return {
          intent: 'needs_clarification',
          language: 'hinglish',
          items: [{ name: 'Chawal', quantity: '', unit: '' }],
          notes: '',
          clarificationQuestion: 'Kitne kg chawal chahiye?',
          ambiguities: ['Quantity missing for Chawal'],
        };
      },
    };

    const clarifyResult = await processTelegramOrderMessage(
      {
        text: 'Chawal bhej do',
        customerName: 'Rahul TG',
        telegram: { userId: '777001', chatId: '777001' },
      },
      { provider: clarifyProvider }
    );

    assert.equal(clarifyResult.outcome, 'clarification_required');
    assert.equal(clarifyResult.clarificationQuestion, 'Kitne kg chawal chahiye?');
    assert.equal(clarifyResult.order, null);

    // Malformed AI output must NEVER create an order
    const brokenProvider = {
      name: 'mock-broken',
      isConfigured: () => true,
      async generateJson() {
        return '{broken json';
      },
    };

    await assert.rejects(
      () =>
        processTelegramOrderMessage(
          {
            text: '1 kg dal',
            customerName: 'Rahul TG',
            telegram: { userId: '777001', chatId: '777001' },
          },
          { provider: brokenProvider }
        ),
      (err) => err instanceof OrderParserError && err.code === 'MALFORMED_AI_OUTPUT'
    );

    // Only the 1 valid order exists, and no Khata collections were touched
    const count = await Order.countDocuments();
    assert.equal(count, 1);
    const collections = (await mongoose.connection.db.listCollections().toArray()).map((c) => c.name);
    assert.deepEqual(collections, ['orders']);
  });

  it('formats official Gemini REST requests with compatible responseSchema and handles API errors gracefully', async () => {
    const originalFetch = globalThis.fetch;
    let capturedUrl = '';
    let capturedInit = null;

    globalThis.fetch = async (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      intent: 'create_order',
                      language: 'hinglish',
                      items: [{ name: 'Toor Dal', quantity: '2', unit: 'kg' }],
                      notes: '',
                      clarificationQuestion: '',
                      ambiguities: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    try {
      const geminiProvider = createLlmProvider({
        env: {
          ORDER_PARSER_PROVIDER: 'gemini',
          ORDER_PARSER_API_KEY: 'dummy-gemini-key',
          ORDER_PARSER_MODEL: 'gemini-3.5-flash-lite',
        },
      });
      const parser = createOrderParser({ provider: geminiProvider });
      const parsed = await parser.parseMessage('2 kg toor dal bhej do');

      assert.equal(
        capturedUrl,
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
      );
      assert.equal(capturedInit.headers['x-goog-api-key'], 'dummy-gemini-key');
      const reqBody = JSON.parse(capturedInit.body);
      assert.equal(reqBody.generationConfig.responseMimeType, 'application/json');
      assert.equal(reqBody.generationConfig.responseSchema.type, 'OBJECT');
      assert.equal('additionalProperties' in reqBody.generationConfig.responseSchema, false);
      assert.equal(parsed.intent, 'create_order');
      assert.deepEqual(parsed.items, [{ name: 'Toor Dal', quantity: '2', unit: 'kg' }]);

      // Graceful HTTP error handling
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: { message: 'API key not valid' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      await assert.rejects(
        () => parser.parseMessage('2 kg dal'),
        (err) => err.name === 'LlmProviderError' && err.code === 'PROVIDER_HTTP_ERROR'
      );

      // Graceful blocked response handling
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      await assert.rejects(
        () => parser.parseMessage('test'),
        (err) => err.name === 'LlmProviderError' && err.code === 'PROVIDER_BLOCKED'
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
