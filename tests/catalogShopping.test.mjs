import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { Customer } from '../server/models/Customer.js';
import { Order } from '../server/models/Order.js';
import { Product } from '../server/models/Product.js';
import {
  createOrderRouter,
  listOrders,
  setOrderStatusNotifier,
} from '../server/orders.js';
import {
  createInventoryRouter,
  ensureStarterCatalog,
} from '../server/services/inventory.js';
import { createOrderParser } from '../server/services/orderParser.js';
import { createTelegramBot } from '../server/services/telegramBot.js';

const TEST_MONGO_URI =
  process.env.TEST_CATALOG_MONGODB_URI || 'mongodb://127.0.0.1:27017/khatabook_catalog_test';

let server;
let apiRoot;

async function api(path, options = {}) {
  const { headers, ...rest } = options;
  const res = await fetch(`${apiRoot}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

before(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await Promise.all([Product.syncIndexes(), Order.syncIndexes(), Customer.syncIndexes()]);

  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/products', createInventoryRouter());
  app.use('/api/orders', createOrderRouter());
  app.use((error, _req, res, _next) => {
    const status = error.statusCode || error.status || 500;
    res.status(status).json({
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.order ? { order: error.order } : {}),
    });
  });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      apiRoot = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });
});

beforeEach(async () => {
  setOrderStatusNotifier(null);
  await Promise.all([Product.deleteMany({}), Order.deleteMany({}), Customer.deleteMany({})]);
});

after(async () => {
  setOrderStatusNotifier(null);
  await mongoose.connection.dropDatabase().catch(() => {});
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
});

describe('Starter Catalog & Telegram Shopping Assistant Flow', () => {
  it('seeds all 15 starter products once, prevents duplicates, and never overwrites edited prices', async () => {
    const first = await ensureStarterCatalog();
    assert.equal(first.seeded, true);
    assert.equal(first.inserted, 15);
    assert.equal(await Product.countDocuments(), 15);

    const atta = await Product.findOne({ name: 'Atta' }).lean();
    assert.equal(atta.unit, '5kg');
    assert.equal(atta.sellingPrice, 220);

    // Shopkeeper edits Atta price via admin API
    const editRes = await api(`/products/${atta.productId}`, {
      method: 'PUT',
      body: JSON.stringify({ sellingPrice: 235 }),
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.product.sellingPrice, 235);

    // Repeated/concurrent initialization does NOT re-seed or overwrite edited price
    const [r1, r2] = await Promise.all([ensureStarterCatalog(), ensureStarterCatalog()]);
    assert.equal(r1.seeded, false);
    assert.equal(r2.seeded, false);
    assert.equal(await Product.countDocuments(), 15);

    const attaAfter = await Product.findOne({ name: 'Atta' }).lean();
    assert.equal(attaAfter.sellingPrice, 235);
  });

  it('supports catalog browsing, single/multi-product Hindi & Hinglish price lookups, unknown and out-of-stock handling', async () => {
    await ensureStarterCatalog();
    await Product.updateOne({ name: 'Bread' }, { $set: { totalStock: 0 } });

    const sent = [];
    const mockFetch = async (url, init) => {
      if (url.endsWith('/getUpdates')) {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      sent.push({ method: url.split('/').pop(), payload: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const routes = new Map([
      [
        'Products dikhao',
        JSON.stringify({
          intent: 'browse_catalog',
          language: 'hinglish',
          items: [],
          notes: '',
          clarificationQuestion: '',
          ambiguities: [],
        }),
      ],
      [
        'Rice ka price?',
        JSON.stringify({
          intent: 'price_inquiry',
          language: 'hinglish',
          items: [{ name: 'Rice', quantity: '', unit: '' }],
          notes: '',
          clarificationQuestion: '',
          ambiguities: [],
        }),
      ],
      [
        'Bhai chini aur chawal ka rate kya hai?',
        JSON.stringify({
          intent: 'price_inquiry',
          language: 'hinglish',
          items: [
            { name: 'chini', quantity: '', unit: '' },
            { name: 'chawal', quantity: '', unit: '' },
          ],
          notes: '',
          clarificationQuestion: '',
          ambiguities: [],
        }),
      ],
      [
        '2 bread bhej do',
        JSON.stringify({
          intent: 'create_order',
          language: 'hinglish',
          items: [{ name: 'bread', quantity: '2', unit: 'packet' }],
          notes: '',
          clarificationQuestion: '',
          ambiguities: [],
        }),
      ],
      [
        '1 kg chocolate ice cream bhej do',
        JSON.stringify({
          intent: 'create_order',
          language: 'hinglish',
          items: [{ name: 'chocolate ice cream', quantity: '1', unit: 'kg' }],
          notes: '',
          clarificationQuestion: '',
          ambiguities: [],
        }),
      ],
    ]);

    const parser = createOrderParser({
      provider: {
        name: 'stub',
        isConfigured: () => true,
        async generateJson({ userPrompt }) {
          for (const [key, val] of routes.entries()) {
            if (userPrompt.includes(key)) return val;
          }
          throw new Error(`Unexpected prompt: ${userPrompt}`);
        },
      },
    });

    const bot = createTelegramBot({
      token: '123456:TEST_TOKEN',
      fetchImpl: mockFetch,
      parseMessage: (text) => parser.parseMessage(text),
      logger: { log() {}, warn() {}, error() {} },
    });

    // 1. "Products dikhao"
    const catRes = await bot.handleUpdate({
      update_id: 201,
      message: { message_id: 1, from: { id: 4001, first_name: 'Aman' }, chat: { id: 4001 }, text: 'Products dikhao' },
    });
    assert.equal(catRes.status, 'catalog_sent');
    assert.match(sent.at(-1).payload.text, /Atta – 5kg – ₹220/);
    assert.match(sent.at(-1).payload.text, /Onion – 1kg – ₹40/);
    assert.match(sent.at(-1).payload.text, /Bread – 1 packet – ₹40 \[Out of stock\]/);

    // 2. "Rice ka price?"
    const riceRes = await bot.handleUpdate({
      update_id: 202,
      message: { message_id: 2, from: { id: 4001, first_name: 'Aman' }, chat: { id: 4001 }, text: 'Rice ka price?' },
    });
    assert.equal(riceRes.status, 'price_inquiry_sent');
    assert.match(sent.at(-1).payload.text, /Rice \(1kg\): ₹60/);

    // 3. "Bhai chini aur chawal ka rate kya hai?"
    const multiPriceRes = await bot.handleUpdate({
      update_id: 203,
      message: {
        message_id: 3,
        from: { id: 4001, first_name: 'Aman' },
        chat: { id: 4001 },
        text: 'Bhai chini aur chawal ka rate kya hai?',
      },
    });
    assert.equal(multiPriceRes.status, 'price_inquiry_sent');
    assert.match(sent.at(-1).payload.text, /Sugar \(1kg\): ₹48/);
    assert.match(sent.at(-1).payload.text, /Rice \(1kg\): ₹60/);

    // 4. Out-of-stock item
    const oosRes = await bot.handleUpdate({
      update_id: 204,
      message: { message_id: 4, from: { id: 4001, first_name: 'Aman' }, chat: { id: 4001 }, text: '2 bread bhej do' },
    });
    assert.equal(oosRes.status, 'unavailable');
    assert.match(sent.at(-1).payload.text, /Out of stock/);

    // 5. Unknown item
    const unknownRes = await bot.handleUpdate({
      update_id: 205,
      message: {
        message_id: 5,
        from: { id: 4001, first_name: 'Aman' },
        chat: { id: 4001 },
        text: '1 kg chocolate ice cream bhej do',
      },
    });
    assert.equal(unknownRes.status, 'unavailable');
    assert.match(sent.at(-1).payload.text, /Not found in shop inventory/);

    // None of the browsing/inquiry/unavailable messages created an order
    assert.equal(await Order.countDocuments(), 0);
  });

  it('calculates multi-product quotations, supports conversational total/confirm/cancel, handles expiry/price change/duplicate callbacks, and notifies on accept/reject', async () => {
    await ensureStarterCatalog();

    const sent = [];
    const mockFetch = async (url, init) => {
      if (url.endsWith('/getUpdates')) {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      sent.push({ method: url.split('/').pop(), payload: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    let stubOutput = null;
    const parser = createOrderParser({
      provider: {
        name: 'stub',
        isConfigured: () => true,
        async generateJson() {
          return stubOutput;
        },
      },
    });

    const bot = createTelegramBot({
      token: '123456:TEST_TOKEN',
      fetchImpl: mockFetch,
      parseMessage: (text) => parser.parseMessage(text),
      logger: { log() {}, warn() {}, error() {} },
    });
    bot.start();

    // 1. "2 kg rice aur 1 milk packet bhej do." -> Quotation ₹150
    stubOutput = {
      intent: 'create_order',
      language: 'hinglish',
      items: [
        { name: 'rice', quantity: '2', unit: 'kg' },
        { name: 'milk', quantity: '1', unit: 'packet' },
      ],
      notes: '',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const qRes = await bot.handleUpdate({
      update_id: 301,
      message: {
        message_id: 10,
        from: { id: 5001, first_name: 'Neha', username: 'neha_s' },
        chat: { id: 5001 },
        text: '2 kg rice aur 1 milk packet bhej do.',
      },
    });
    assert.equal(qRes.status, 'quotation_sent');
    const quoteText = sent.at(-1).payload.text;
    assert.match(quoteText, /Rice: 2 × 1kg × ₹60 = ₹120/);
    assert.match(quoteText, /Milk: 1 × 500ml × ₹30 = ₹30/);
    assert.match(quoteText, /Total Quotation: ₹150/);
    assert.equal((await listOrders()).orders.length, 0);

    // 2. "Mera total kitna hua?" -> returns active quotation & total
    stubOutput = {
      intent: 'check_total',
      language: 'hinglish',
      items: [],
      notes: '',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const totalRes = await bot.handleUpdate({
      update_id: 302,
      message: { message_id: 11, from: { id: 5001, first_name: 'Neha' }, chat: { id: 5001 }, text: 'Mera total kitna hua?' },
    });
    assert.equal(totalRes.status, 'total_sent');
    assert.match(sent.at(-1).payload.text, /Total Quotation: ₹150/);

    // 3. "Cancel kar do" -> cancels quotation cleanly
    stubOutput = {
      intent: 'cancel_order',
      language: 'hinglish',
      items: [],
      notes: '',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const cancelTextRes = await bot.handleUpdate({
      update_id: 303,
      message: { message_id: 12, from: { id: 5001, first_name: 'Neha' }, chat: { id: 5001 }, text: 'Cancel kar do' },
    });
    assert.equal(cancelTextRes.status, 'cancelled');
    assert.equal((await listOrders()).orders.length, 0);

    // 4. "2 atta aur 1 oil bhej do" -> Quotation (2 * ₹220 + 1 * ₹160 = ₹600)
    stubOutput = {
      intent: 'create_order',
      language: 'hinglish',
      items: [
        { name: 'atta', quantity: '2', unit: '' },
        { name: 'oil', quantity: '1', unit: '' },
      ],
      notes: '',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const q2Res = await bot.handleUpdate({
      update_id: 304,
      message: { message_id: 13, from: { id: 5001, first_name: 'Neha' }, chat: { id: 5001 }, text: '2 atta aur 1 oil bhej do' },
    });
    assert.equal(q2Res.status, 'quotation_sent');
    assert.match(sent.at(-1).payload.text, /Total Quotation: ₹600/);

    // 5. Price changes before customer confirms -> sends updated quotation for reconfirmation!
    await Product.updateOne({ name: 'Atta' }, { $set: { sellingPrice: 230 } });
    const firstConfirm = await bot.handleUpdate({
      update_id: 305,
      callback_query: {
        id: 'cb-q2-1',
        from: { id: 5001, first_name: 'Neha' },
        message: { message_id: 13, chat: { id: 5001 } },
        data: `confirm:${q2Res.orderId}`,
      },
    });
    assert.equal(firstConfirm.status, 'price_changed');
    assert.match(sent.at(-1).payload.text, /Reconfirmation Needed/);
    assert.match(sent.at(-1).payload.text, /Total Quotation: ₹620/);

    // 6. Customer confirms updated quotation -> order created as pending for shopkeeper
    const secondConfirm = await bot.handleUpdate({
      update_id: 306,
      callback_query: {
        id: 'cb-q2-2',
        from: { id: 5001, first_name: 'Neha' },
        message: { message_id: 14, chat: { id: 5001 } },
        data: `confirm:${q2Res.orderId}`,
      },
    });
    assert.equal(secondConfirm.status, 'confirmed');
    assert.match(sent.at(-1).payload.text, /Pending shopkeeper confirmation/);

    // Duplicate callback ignored
    const dupCb = await bot.handleUpdate({
      update_id: 307,
      callback_query: {
        id: 'cb-q2-2',
        from: { id: 5001, first_name: 'Neha' },
        message: { message_id: 14, chat: { id: 5001 } },
        data: `confirm:${q2Res.orderId}`,
      },
    });
    assert.equal(dupCb.status, 'duplicate_callback');

    // Shopkeeper sees pending order on website & accepts it -> Telegram customer notified!
    const websiteOrders = await api('/orders?status=pending');
    assert.equal(websiteOrders.status, 200);
    assert.equal(websiteOrders.body.orders.length, 1);
    assert.equal(websiteOrders.body.orders[0].quotation.totalAmount, 620);

    const acceptRes = await api(`/orders/${q2Res.orderId}/accept`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'Delivering in 30 mins' }),
    });
    assert.equal(acceptRes.status, 200);
    assert.match(sent.at(-1).payload.text, /ACCEPTED/);
    assert.match(sent.at(-1).payload.text, /Delivering in 30 mins/);

    // 7. New order rejected by shopkeeper -> stock released & customer notified
    stubOutput = {
      intent: 'create_order',
      language: 'hinglish',
      items: [{ name: 'sugar', quantity: '1', unit: 'kg' }],
      notes: '',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const q3Res = await bot.handleUpdate({
      update_id: 308,
      message: { message_id: 15, from: { id: 5001, first_name: 'Neha' }, chat: { id: 5001 }, text: '1 kg chini chahiye' },
    });
    stubOutput = {
      intent: 'confirm_order',
      language: 'hinglish',
      items: [],
      notes: '',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const textConfirm = await bot.handleUpdate({
      update_id: 309,
      message: { message_id: 16, from: { id: 5001, first_name: 'Neha' }, chat: { id: 5001 }, text: 'Order confirm karo' },
    });
    assert.equal(textConfirm.status, 'confirmed');

    const rejectRes = await api(`/orders/${q3Res.orderId}/reject`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'Counter closed' }),
    });
    assert.equal(rejectRes.status, 200);
    assert.match(sent.at(-1).payload.text, /REJECTED/);
    assert.match(sent.at(-1).payload.text, /Counter closed/);

    // 8. Expired quotation rejected on confirm
    stubOutput = {
      intent: 'create_order',
      language: 'hinglish',
      items: [{ name: 'salt', quantity: '1', unit: 'kg' }],
      notes: '',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const q4Res = await bot.handleUpdate({
      update_id: 310,
      message: { message_id: 17, from: { id: 5001, first_name: 'Neha' }, chat: { id: 5001 }, text: '1 kg namak' },
    });
    await Order.updateOne(
      { orderId: q4Res.orderId },
      { $set: { 'quotation.expiresAt': new Date(Date.now() - 1000) } }
    );
    const expRes = await bot.handleUpdate({
      update_id: 311,
      callback_query: {
        id: 'cb-q4-exp',
        from: { id: 5001, first_name: 'Neha' },
        message: { message_id: 18, chat: { id: 5001 } },
        data: `confirm:${q4Res.orderId}`,
      },
    });
    assert.equal(expRes.status, 'expired');
    assert.match(sent.at(-1).payload.text, /expired/);

    await bot.stop();
  });
});
