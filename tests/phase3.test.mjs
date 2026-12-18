import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { Customer } from '../server/models/Customer.js';
import { Order } from '../server/models/Order.js';
import { Product } from '../server/models/Product.js';
import {
  confirmOrderQuotation,
  createOrderRouter,
  createQuotationOrder,
  listOrders,
  setOrderStatusNotifier,
  transitionOrderStatus,
} from '../server/orders.js';
import { upsertTelegramCustomerForOrder } from '../server/services/customerDirectory.js';
import { createInventoryRouter } from '../server/services/inventory.js';
import { createTelegramBot } from '../server/services/telegramBot.js';

const TEST_MONGO_URI =
  process.env.TEST_PHASE3_MONGODB_URI || 'mongodb://127.0.0.1:27017/khatabook_phase3_test';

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

describe('Phase 3 — Inventory, Quotation, Reservation & Customer Integration', () => {
  it('supports product CRUD, price updates, stock adjustments, and prevents negative stock', async () => {
    const created = await api('/products', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Aashirvaad Atta',
        category: 'Grains & Flour',
        description: 'Whole wheat atta',
        sellingPrice: 52,
        unit: 'kg',
        totalStock: 20,
        lowStockThreshold: 5,
        aliases: ['aata', 'wheat flour'],
      }),
    });
    assert.equal(created.status, 201);
    const id = created.body.product.productId;
    assert.equal(created.body.product.availableStock, 20);

    const dup = await api('/products', {
      method: 'POST',
      body: JSON.stringify({ name: 'Aashirvaad Atta', sellingPrice: 50, unit: 'kg', totalStock: 5 }),
    });
    assert.equal(dup.status, 409);

    const updated = await api(`/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ sellingPrice: 55, lowStockThreshold: 8 }),
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.product.sellingPrice, 55);

    const adjPlus = await api(`/products/${id}/stock`, {
      method: 'PATCH',
      body: JSON.stringify({ delta: 5 }),
    });
    assert.equal(adjPlus.status, 200);
    assert.equal(adjPlus.body.product.totalStock, 25);

    const adjNegative = await api(`/products/${id}/stock`, {
      method: 'PATCH',
      body: JSON.stringify({ delta: -30 }),
    });
    assert.equal(adjNegative.status, 409);

    const listRes = await api('/products');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.summary.totalActiveProducts, 1);
    assert.equal(listRes.body.summary.totalStock, 25);
  });

  it('generates Telegram quotation with inline Confirm/Cancel buttons, handles insufficient stock, reserves on confirm, and deducts on accept', async () => {
    const atta = (
      await api('/products', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Aashirvaad Atta',
          sellingPrice: 50,
          unit: 'kg',
          totalStock: 10,
          lowStockThreshold: 3,
          aliases: ['aata'],
        }),
      })
    ).body.product;

    const milk = (
      await api('/products', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Amul Doodh',
          sellingPrice: 30,
          unit: 'packet',
          totalStock: 2,
          lowStockThreshold: 2,
        }),
      })
    ).body.product;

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
      const payload = JSON.parse(init.body);
      sent.push({ method: url.split('/').pop(), payload });
      return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    let nextParsed = null;
    const bot = createTelegramBot({
      token: '123456:TEST_TOKEN',
      fetchImpl: mockFetch,
      parseMessage: async () => nextParsed,
      logger: { log() {}, warn() {}, error() {} },
    });
    bot.start();

    // 1. Insufficient stock message -> informs customer, creates NO order
    nextParsed = {
      intent: 'create_order',
      language: 'hinglish',
      items: [{ name: 'Amul Doodh', quantity: '5', unit: 'packet' }],
      notes: '',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const lowRes = await bot.handleUpdate({
      update_id: 101,
      message: {
        message_id: 1,
        from: { id: 501, is_bot: false, first_name: 'Ravi', username: 'ravi_k' },
        chat: { id: 501 },
        text: '5 packet Amul doodh bhej do',
      },
    });
    assert.equal(lowRes.status, 'unavailable');
    assert.match(sent.at(-1).payload.text, /only 2 packet available/);
    assert.equal(await Order.countDocuments(), 0);

    // 2. Valid order with unit conversion (500 gram -> 0.5 kg) -> sends quotation with inline buttons
    nextParsed = {
      intent: 'create_order',
      language: 'hinglish',
      items: [
        { name: 'aata', quantity: '500', unit: 'gram' },
        { name: 'Amul Doodh', quantity: '2', unit: 'packet' },
      ],
      notes: 'Evening delivery',
      clarificationQuestion: '',
      ambiguities: [],
    };
    const quoteRes = await bot.handleUpdate({
      update_id: 102,
      message: {
        message_id: 2,
        from: { id: 501, is_bot: false, first_name: 'Ravi', username: 'ravi_k' },
        chat: { id: 501 },
        text: '500 gram aata aur 2 packet Amul doodh',
      },
    });
    assert.equal(quoteRes.status, 'quotation_sent');
    const quoteMsg = sent.at(-1).payload;
    assert.match(quoteMsg.text, /Order Quotation/);
    assert.match(quoteMsg.text, /Total Quotation: ₹85/);
    assert.equal(quoteMsg.reply_markup.inline_keyboard[0][0].text, 'Confirm Order');
    assert.equal(quoteMsg.reply_markup.inline_keyboard[0][1].text, 'Cancel Order');

    // Before customer confirmation: NOT in shopkeeper Order Requests and NOT reserved
    const visibleBefore = await listOrders();
    assert.equal(visibleBefore.orders.length, 0);
    const attaBefore = await Product.findOne({ productId: atta.productId }).lean();
    assert.equal(attaBefore.reservedStock, 0);

    // 3. Customer clicks Confirm Order -> reserves stock, visible in Order Requests, creates Customer
    const confirmUpdate = {
      update_id: 103,
      callback_query: {
        id: 'cb-confirm-1',
        from: { id: 501, first_name: 'Ravi' },
        message: { message_id: 10, chat: { id: 501 } },
        data: `confirm:${quoteRes.orderId}`,
      },
    };
    const confirmRes = await bot.handleUpdate(confirmUpdate);
    assert.equal(confirmRes.status, 'confirmed');

    // Duplicate callback replay -> ignored cleanly
    const dupCallback = await bot.handleUpdate({
      update_id: 104,
      callback_query: { ...confirmUpdate.callback_query },
    });
    assert.equal(dupCallback.status, 'duplicate_callback');

    const attaReserved = await Product.findOne({ productId: atta.productId }).lean();
    const milkReserved = await Product.findOne({ productId: milk.productId }).lean();
    assert.equal(attaReserved.reservedStock, 0.5);
    assert.equal(milkReserved.reservedStock, 2);

    const visibleAfter = await listOrders();
    assert.equal(visibleAfter.orders.length, 1);
    assert.equal(visibleAfter.orders[0].status, 'pending');
    assert.equal(visibleAfter.orders[0].quotation.totalAmount, 85);

    const customer = await Customer.findOne({ telegramChatId: '501' }).lean();
    assert.equal(customer.name, 'Ravi');
    assert.equal(customer.balance, 0);
    assert.equal(customer.history.length, 0);
    assert.equal(customer.orderCount, 1);

    // 4. Shopkeeper accepts -> deducts totalStock, clears reservedStock, sends Telegram confirmation
    const acceptRes = await api(`/orders/${quoteRes.orderId}/accept`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'Ready for pickup' }),
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.order.status, 'accepted');

    const attaAfterAccept = await Product.findOne({ productId: atta.productId }).lean();
    const milkAfterAccept = await Product.findOne({ productId: milk.productId }).lean();
    assert.equal(attaAfterAccept.totalStock, 9.5);
    assert.equal(attaAfterAccept.reservedStock, 0);
    assert.equal(milkAfterAccept.totalStock, 0);
    assert.equal(milkAfterAccept.reservedStock, 0);
    assert.match(sent.at(-1).payload.text, /ACCEPTED/);

    // 5. Cancel accepted order later -> restores totalStock safely
    const cancelAccepted = await api(`/orders/${quoteRes.orderId}/cancel`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'Customer called to cancel' }),
    });
    assert.equal(cancelAccepted.status, 200);
    const milkRestored = await Product.findOne({ productId: milk.productId }).lean();
    assert.equal(milkRestored.totalStock, 2);

    await bot.stop();
  });

  it('prevents concurrent overselling and releases stock on rejection, cancellation, and expiry', async () => {
    const sugar = (
      await api('/products', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Sugar',
          sellingPrice: 44,
          unit: 'kg',
          totalStock: 3,
          lowStockThreshold: 1,
        }),
      })
    ).body.product;

    // Two concurrent customers both quote 2 kg when only 3 kg total exists
    const q1 = await createQuotationOrder({
      customerName: 'Cust One',
      telegram: { userId: '601', chatId: '601' },
      quotationItems: [
        {
          productId: sugar.productId,
          name: 'Sugar',
          quantity: '2',
          numericQuantity: 2,
          unit: 'kg',
          unitPrice: 44,
          subtotal: 88,
          availableStockAtQuote: 3,
        },
      ],
      totalAmount: 88,
    });

    const q2 = await createQuotationOrder({
      customerName: 'Cust Two',
      telegram: { userId: '602', chatId: '602' },
      quotationItems: [
        {
          productId: sugar.productId,
          name: 'Sugar',
          quantity: '2',
          numericQuantity: 2,
          unit: 'kg',
          unitPrice: 44,
          subtotal: 88,
          availableStockAtQuote: 3,
        },
      ],
      totalAmount: 88,
    });

    const [r1, r2] = await Promise.all([
      confirmOrderQuotation(q1.orderId, { callbackId: 'cb-race-1' }),
      confirmOrderQuotation(q2.orderId, { callbackId: 'cb-race-2' }),
    ]);

    const outcomes = [r1.outcome, r2.outcome].sort();
    assert.deepEqual(outcomes, ['confirmed', 'insufficient_stock']);

    const sugarMid = await Product.findOne({ productId: sugar.productId }).lean();
    assert.equal(sugarMid.reservedStock, 2);
    assert.ok(sugarMid.totalStock - sugarMid.reservedStock >= 0);

    // Reject confirmed order -> releases reservedStock back to 0
    const winnerId = r1.outcome === 'confirmed' ? q1.orderId : q2.orderId;
    const rej = await transitionOrderStatus(winnerId, 'rejected', { note: 'Shop closing' });
    assert.equal(rej.status, 'rejected');

    const sugarAfterReject = await Product.findOne({ productId: sugar.productId }).lean();
    assert.equal(sugarAfterReject.reservedStock, 0);
    assert.equal(sugarAfterReject.totalStock, 3);

    // Expired quotation cannot be confirmed
    const expiredQuote = await createQuotationOrder({
      customerName: 'Cust Late',
      telegram: { userId: '603', chatId: '603' },
      quotationItems: [
        {
          productId: sugar.productId,
          name: 'Sugar',
          quantity: '1',
          numericQuantity: 1,
          unit: 'kg',
          unitPrice: 44,
          subtotal: 44,
          availableStockAtQuote: 3,
        },
      ],
      totalAmount: 44,
      ttlMinutes: 1,
    });
    await Order.updateOne(
      { orderId: expiredQuote.orderId },
      { $set: { 'quotation.expiresAt': new Date(Date.now() - 1000) } }
    );
    const expConfirm = await confirmOrderQuotation(expiredQuote.orderId, { callbackId: 'cb-exp-1' });
    assert.equal(expConfirm.outcome, 'expired');
  });

  it('requests customer reconfirmation if price changes before shopkeeper acceptance and keeps Digital Khata isolated', async () => {
    // Existing Khata customer with Udhaar balance
    await Customer.create({
      id: 'c-khata-1',
      name: 'Sunita Devi',
      phone: '+91 98714 20811',
      balance: 840,
      lastTx: '16 Dec · Jama ₹300',
      history: [{ id: 't4', date: '16 Dec', ts: 1, type: 'jama', amount: 300, note: 'Cash', isToday: false }],
    });

    const oil = (
      await api('/products', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Mustard Oil',
          sellingPrice: 140,
          unit: 'litre',
          totalStock: 10,
          lowStockThreshold: 2,
        }),
      })
    ).body.product;

    const notifications = [];
    setOrderStatusNotifier(async (ord) => {
      notifications.push(ord);
    });

    const q = await createQuotationOrder({
      customerName: 'Sunita Devi',
      customerPhone: '+91 98714 20811',
      telegram: { userId: '701', chatId: '701' },
      quotationItems: [
        {
          productId: oil.productId,
          name: 'Mustard Oil',
          quantity: '2',
          numericQuantity: 2,
          unit: 'litre',
          unitPrice: 140,
          subtotal: 280,
          availableStockAtQuote: 10,
        },
      ],
      totalAmount: 280,
    });

    const conf = await confirmOrderQuotation(q.orderId, { callbackId: 'cb-price-1' });
    assert.equal(conf.outcome, 'confirmed');

    // Concurrent customer upsert does not create duplicate Customer records
    await Promise.all([
      upsertTelegramCustomerForOrder({
        customerName: 'Sunita Devi',
        customerPhone: '+91 98714 20811',
        telegram: { userId: '701', chatId: '701', username: 'sunita_tg' },
      }),
      upsertTelegramCustomerForOrder({
        customerName: 'Sunita Devi',
        customerPhone: '+91 98714 20811',
        telegram: { userId: '701', chatId: '701', username: 'sunita_tg' },
      }),
    ]);

    const allSunita = await Customer.find({ telegramChatId: '701' }).lean();
    assert.equal(allSunita.length, 1);
    assert.equal(allSunita[0].id, 'c-khata-1');
    // Digital Khata balance and Udhaar/Jama history must remain untouched
    assert.equal(allSunita[0].balance, 840);
    assert.equal(allSunita[0].history.length, 1);
    assert.equal(allSunita[0].orderCount, 1);

    // Shopkeeper raises price before accepting -> must NOT silently accept at new price!
    await api(`/products/${oil.productId}`, {
      method: 'PUT',
      body: JSON.stringify({ sellingPrice: 155 }),
    });

    const acceptAttempt = await api(`/orders/${q.orderId}/accept`, { method: 'PATCH' });
    assert.equal(acceptAttempt.status, 409);
    assert.equal(acceptAttempt.body.code, 'RECONFIRMATION_REQUIRED');
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].status, 'awaiting_confirmation');
    assert.equal(notifications[0].customerConfirmationStatus, 'reconfirmation_required');
    assert.equal(notifications[0].quotation.totalAmount, 310);

    // Reserved stock was released while waiting for customer reconfirmation
    const oilAfter = await Product.findOne({ productId: oil.productId }).lean();
    assert.equal(oilAfter.reservedStock, 0);
  });

  it('tracks both total sold quantity and today sold quantity per product in inventory listings', async () => {
    const rice = (
      await api('/products', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Basmati Rice',
          sellingPrice: 80,
          unit: 'kg',
          totalStock: 30,
        }),
      })
    ).body.product;

    const now = new Date();
    const yesterday = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    await Order.create([
      {
        orderId: 'ORD-SOLD-OLD',
        shopKey: 'primary',
        customerName: 'Asha',
        status: 'completed',
        completedAt: yesterday,
        items: [{ productId: rice.productId, name: rice.name, quantity: '3', numericQuantity: 3, unit: 'kg' }],
      },
      {
        orderId: 'ORD-SOLD-TODAY',
        shopKey: 'primary',
        customerName: 'Bikram',
        status: 'completed',
        completedAt: now,
        items: [{ productId: rice.productId, name: rice.name, quantity: '2.5', numericQuantity: 2.5, unit: 'kg' }],
      },
      {
        orderId: 'ORD-PENDING-IGNORE',
        shopKey: 'primary',
        customerName: 'Chetan',
        status: 'pending',
        items: [{ productId: rice.productId, name: rice.name, quantity: '4', numericQuantity: 4, unit: 'kg' }],
      },
    ]);

    const listRes = await api('/products');
    assert.equal(listRes.status, 200);
    const listedRice = listRes.body.products.find((p) => p.productId === rice.productId);
    assert.ok(listedRice);
    assert.deepEqual(listedRice.soldTotal, [{ unit: 'kg', quantity: 5.5 }]);
    assert.deepEqual(listedRice.soldToday, [{ unit: 'kg', quantity: 2.5 }]);
  });
});
