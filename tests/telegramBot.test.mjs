import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { Order } from '../server/models/Order.js';
import { setOrderStatusNotifier, transitionOrderStatus } from '../server/orders.js';
import { processTelegramOrderMessage } from '../server/services/orderParser.js';
import { createTelegramBot } from '../server/services/telegramBot.js';

const TEST_MONGO_URI =
  process.env.TEST_TELEGRAM_MONGODB_URI || 'mongodb://127.0.0.1:27017/khatabook_telegram_bot_test';

before(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await Order.syncIndexes();
});

beforeEach(async () => {
  await Order.deleteMany({});
  setOrderStatusNotifier(null);
});

after(async () => {
  setOrderStatusNotifier(null);
  await mongoose.connection.dropDatabase().catch(() => {});
  await mongoose.disconnect();
});

describe('Phase 2 Telegram Incoming Order Listener', () => {
  it('processes valid Telegram order update, saves to MongoDB, sends confirmation, and skips duplicates even across restarts', async () => {
    const sentMessages = [];
    let aiCallCount = 0;

    const mockFetch = async (url, init) => {
      if (url.endsWith('/sendMessage')) {
        sentMessages.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 500 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const mockProvider = {
      name: 'mock-gemini',
      isConfigured: () => true,
      async generateJson() {
        aiCallCount += 1;
        return {
          intent: 'create_order',
          language: 'hinglish',
          items: [
            { name: 'Aashirvaad Atta', quantity: '2', unit: 'kg' },
            { name: 'Amul Doodh', quantity: '1', unit: 'packet' },
          ],
          notes: 'Sham ko bhej dena',
          clarificationQuestion: '',
          ambiguities: [],
        };
      },
    };

    const bot = createTelegramBot({
      token: '123456:TEST_BOT_TOKEN_DO_NOT_LEAK',
      fetchImpl: mockFetch,
      processOrder: (payload) => processTelegramOrderMessage(payload, { provider: mockProvider }),
    });

    const update = {
      update_id: 91001,
      message: {
        message_id: 17,
        from: {
          id: 88001122,
          is_bot: false,
          first_name: 'Suresh',
          last_name: 'Verma',
          username: 'suresh_v',
        },
        chat: { id: 88001122, type: 'private' },
        text: '2 kg Aashirvaad atta aur 1 packet Amul doodh sham ko bhej dena',
      },
    };

    const first = await bot.handleUpdate(update);
    assert.equal(first.status, 'created');
    assert.match(first.orderId, /^ORD-/);
    assert.equal(aiCallCount, 1);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].chat_id, '88001122');
    assert.match(sentMessages[0].text, /Order Request Received/);
    assert.match(sentMessages[0].text, /Pending shopkeeper confirmation/);

    // Duplicate in same bot instance -> skipped without calling AI or sending reply
    const dupInMemory = await bot.handleUpdate(update);
    assert.equal(dupInMemory.status, 'duplicate_skipped');
    assert.equal(aiCallCount, 1);
    assert.equal(sentMessages.length, 1);

    // Simulate fresh bot instance after server restart -> persistent DB dedupe skips it
    const restartedBot = createTelegramBot({
      token: '123456:TEST_BOT_TOKEN_DO_NOT_LEAK',
      fetchImpl: mockFetch,
      processOrder: (payload) => processTelegramOrderMessage(payload, { provider: mockProvider }),
    });
    const dupAfterRestart = await restartedBot.handleUpdate(update);
    assert.equal(dupAfterRestart.status, 'duplicate_skipped');
    assert.equal(aiCallCount, 1);
    assert.equal(sentMessages.length, 1);

    const dbOrder = await Order.findOne({ orderId: first.orderId }).lean();
    assert.equal(dbOrder.status, 'pending');
    assert.equal(dbOrder.customerName, 'Suresh Verma');
    assert.equal(dbOrder.telegram.userId, '88001122');
    assert.equal(dbOrder.telegram.username, 'suresh_v');
  });

  it('requests clarification for ambiguous messages and handles /start without creating orders', async () => {
    const sentMessages = [];
    let aiCallCount = 0;

    const mockFetch = async (_url, init) => {
      sentMessages.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 501 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const clarifyProvider = {
      name: 'mock-gemini',
      isConfigured: () => true,
      async generateJson() {
        aiCallCount += 1;
        return {
          intent: 'needs_clarification',
          language: 'hinglish',
          items: [{ name: 'Chini', quantity: 'thoda', unit: '' }],
          notes: '',
          clarificationQuestion: 'Kripya batayein aapko kitne kg chini chahiye?',
          ambiguities: ['Quantity missing for Chini'],
        };
      },
    };

    const bot = createTelegramBot({
      token: '123456:TEST_BOT_TOKEN',
      fetchImpl: mockFetch,
      processOrder: (payload) => processTelegramOrderMessage(payload, { provider: clarifyProvider }),
    });

    const startRes = await bot.handleUpdate({
      update_id: 91002,
      message: {
        message_id: 1,
        from: { id: 77001, is_bot: false, first_name: 'Priya' },
        chat: { id: 77001, type: 'private' },
        text: '/start',
      },
    });
    assert.equal(startRes.status, 'command');
    assert.equal(aiCallCount, 0);

    const clarRes = await bot.handleUpdate({
      update_id: 91003,
      message: {
        message_id: 2,
        from: { id: 77001, is_bot: false, first_name: 'Priya' },
        chat: { id: 77001, type: 'private' },
        text: 'Thodi chini bhej do',
      },
    });
    assert.equal(clarRes.status, 'clarification_required');
    assert.equal(aiCallCount, 1);
    assert.equal(sentMessages.length, 2);
    assert.match(sentMessages[1].text, /kitne kg chini/);
    assert.equal(await Order.countDocuments(), 0);
  });

  it('sends Telegram status notifications when shopkeeper accepts or rejects an order, and stops polling gracefully', async () => {
    const sentMessages = [];
    let pollResolved = false;

    const mockFetch = async (url, init) => {
      if (url.endsWith('/getUpdates')) {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            pollResolved = true;
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      if (url.endsWith('/sendMessage')) {
        sentMessages.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 600 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const bot = createTelegramBot({
      token: '123456:TEST_BOT_TOKEN',
      fetchImpl: mockFetch,
      logger: { log() {}, warn() {}, error() {} },
    });

    assert.equal(bot.start(), true);
    assert.equal(bot.isRunning(), true);

    await Order.create({
      orderId: 'ORD-20261217-AA11BB',
      customerName: 'Mohan TG',
      items: [{ name: 'Toor Dal', quantity: '2', unit: 'kg' }],
      status: 'pending',
      source: 'telegram',
      telegram: { userId: '991122', chatId: '991122', messageId: '10', updateId: '92001' },
      statusHistory: [{ status: 'pending', changedBy: 'telegram-customer', note: 'Received' }],
    });

    await Order.create({
      orderId: 'ORD-20261217-CC22DD',
      customerName: 'Geeta TG',
      items: [{ name: 'Paneer', quantity: '500', unit: 'g' }],
      status: 'pending',
      source: 'telegram',
      telegram: { userId: '991133', chatId: '991133', messageId: '11', updateId: '92002' },
      statusHistory: [{ status: 'pending', changedBy: 'telegram-customer', note: 'Received' }],
    });

    await transitionOrderStatus('ORD-20261217-AA11BB', 'accepted', { note: 'Ready in 15 mins' });
    await transitionOrderStatus('ORD-20261217-CC22DD', 'rejected', { note: 'Out of stock today' });

    assert.equal(sentMessages.length, 2);
    assert.equal(sentMessages[0].chat_id, '991122');
    assert.match(sentMessages[0].text, /ACCEPTED/);
    assert.match(sentMessages[0].text, /Ready in 15 mins/);

    assert.equal(sentMessages[1].chat_id, '991133');
    assert.match(sentMessages[1].text, /REJECTED/);
    assert.match(sentMessages[1].text, /Out of stock today/);

    await bot.stop();
    assert.equal(bot.isRunning(), false);
    assert.equal(pollResolved, true);
  });
});
