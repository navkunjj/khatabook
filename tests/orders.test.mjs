import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { Order } from '../server/models/Order.js';
import { createOrderRouter } from '../server/orders.js';

const TEST_MONGO_URI =
  process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/khatabook_orders_test';

let server;
let baseUrl;

async function api(path, options = {}) {
  const { headers, ...rest } = options;
  const res = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

before(async () => {
  await mongoose.connect(TEST_MONGO_URI);
  await Order.syncIndexes();

  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/orders', createOrderRouter());
  app.use((error, _req, res, _next) => {
    const status = error.statusCode || error.status || 500;
    res.status(status).json({ message: error.message });
  });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}/api/orders`;
      resolve();
    });
  });
});

beforeEach(async () => {
  await Order.deleteMany({});
});

after(async () => {
  await mongoose.connection.dropDatabase().catch(() => {});
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
});

describe('Order Requests API (Phase 1 & Phase 2 Prep)', () => {
  it('creates an order request with generated ID, pending status, and status history', async () => {
    const { status, body } = await api('/', {
      method: 'POST',
      body: JSON.stringify({
        customerName: 'Ramesh Test',
        customerPhone: '+91 98110 12345',
        items: [
          { name: 'Aashirvaad Atta', quantity: '2', unit: '5kg' },
          { name: 'Amul Milk', quantity: '3', unit: '1L' },
        ],
        notes: 'Deliver by 6 PM',
        status: 'completed', // must be ignored by server
        orderId: 'FAKE-ID', // must be ignored by server
      }),
    });

    assert.equal(status, 201);
    assert.match(body.order.orderId, /^ORD-\d{8}-[A-F0-9]{6}$/);
    assert.equal(body.order.status, 'pending');
    assert.equal(body.order.source, 'web');
    assert.equal(body.order.items.length, 2);
    assert.equal(body.order.statusHistory.length, 1);
    assert.equal(body.order.statusHistory[0].status, 'pending');
  });

  it('stores Phase 2 Telegram identity fields (userId, chatId, username) and rejects invalid IDs', async () => {
    const bad = await api('/', {
      method: 'POST',
      body: JSON.stringify({
        customerName: 'TG Customer',
        items: [{ name: 'Rice', quantity: '5kg' }],
        telegram: { userId: 'not-a-number', chatId: '12345' },
      }),
    });
    assert.equal(bad.status, 400);

    const good = await api('/', {
      method: 'POST',
      body: JSON.stringify({
        customerName: 'Priya TG',
        items: [{ name: 'Basmati Rice', quantity: '5 kg' }],
        telegram: {
          userId: '5123456789',
          chatId: '5123456789',
          username: '@priya_shop',
          messageId: '42',
          updateId: '9001',
        },
      }),
    });

    assert.equal(good.status, 201);
    assert.equal(good.body.order.source, 'telegram');
    assert.equal(good.body.order.telegram.userId, '5123456789');
    assert.equal(good.body.order.telegram.chatId, '5123456789');
    assert.equal(good.body.order.telegram.username, 'priya_shop');
  });

  it('prevents duplicate submissions via Idempotency-Key, Telegram updateId, and pending content fingerprint', async () => {
    const first = await api('/', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-abc-1' },
      body: JSON.stringify({
        customerName: 'Amit Kumar',
        items: [{ name: 'Sugar', quantity: '2 kg' }],
      }),
    });
    assert.equal(first.status, 201);

    const dupKey = await api('/', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-abc-1' },
      body: JSON.stringify({
        customerName: 'Different Name',
        items: [{ name: 'Tea', quantity: '1' }],
      }),
    });
    assert.equal(dupKey.status, 409);

    const dupContent = await api('/', {
      method: 'POST',
      body: JSON.stringify({
        customerName: 'Amit Kumar',
        items: [{ name: 'Sugar', quantity: '2 kg' }],
      }),
    });
    assert.equal(dupContent.status, 409);

    const tgFirst = await api('/', {
      method: 'POST',
      body: JSON.stringify({
        customerName: 'Mohan TG',
        items: [{ name: 'Oil', quantity: '1L' }],
        telegram: { userId: '1001', chatId: '1001', messageId: '7', updateId: '8801' },
      }),
    });
    assert.equal(tgFirst.status, 201);

    const tgDup = await api('/', {
      method: 'POST',
      body: JSON.stringify({
        customerName: 'Mohan TG',
        items: [{ name: 'Different Oil', quantity: '2L' }],
        telegram: { userId: '1001', chatId: '1001', messageId: '7', updateId: '8801' },
      }),
    });
    assert.equal(tgDup.status, 409);
  });

  it('lists, filters, inspects, transitions orders, and blocks invalid status transitions', async () => {
    const o1 = (
      await api('/', {
        method: 'POST',
        body: JSON.stringify({
          customerName: 'Sunita Devi',
          items: [{ name: 'Toor Dal', quantity: '1 kg' }],
        }),
      })
    ).body.order;

    const o2 = (
      await api('/', {
        method: 'POST',
        body: JSON.stringify({
          customerName: 'Rahul Sharma',
          items: [{ name: 'Paneer', quantity: '500g' }],
        }),
      })
    ).body.order;

    // Cannot complete a pending order directly
    const badComplete = await api(`/${o1.orderId}/complete`, { method: 'PATCH' });
    assert.equal(badComplete.status, 409);

    // Accept -> Complete flow
    const accepted = await api(`/${o1.orderId}/accept`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'Packed and ready' }),
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.order.status, 'accepted');
    assert.equal(accepted.body.order.statusHistory.length, 2);

    // Cannot reject an accepted order
    const badReject = await api(`/${o1.orderId}/reject`, { method: 'PATCH' });
    assert.equal(badReject.status, 409);

    const completed = await api(`/${o1.orderId}/complete`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'Picked up' }),
    });
    assert.equal(completed.status, 200);
    assert.equal(completed.body.order.status, 'completed');
    assert.equal(completed.body.order.statusHistory.length, 3);

    // Terminal state rejects further transitions
    const reAccept = await api(`/${o1.orderId}/accept`, { method: 'PATCH' });
    assert.equal(reAccept.status, 409);

    // Reject flow on o2
    const rejected = await api(`/${o2.orderId}/reject`, {
      method: 'PATCH',
      body: JSON.stringify({ note: 'Out of stock' }),
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.order.status, 'rejected');

    // Fetch list with counts and individual order details
    const listRes = await api('/?status=completed');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.orders.length, 1);
    assert.equal(listRes.body.counts.completed, 1);
    assert.equal(listRes.body.counts.rejected, 1);
    assert.equal(listRes.body.counts.pending, 0);

    const detailRes = await api(`/${o1.orderId}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.order.statusHistory.length, 3);

    const missingRes = await api('/ORD-DOES-NOT-EXIST');
    assert.equal(missingRes.status, 404);

    // Verify no Digital Khata customer/ledger records were created or modified
    const customerCount = await mongoose.connection.db.collection('customers').countDocuments();
    assert.equal(customerCount, 0);
  });
});
