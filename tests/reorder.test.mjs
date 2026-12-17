import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Order } from '../server/models/Order.js';
import { Product } from '../server/models/Product.js';
import { getRepeatOrderCart } from '../server/services/reorder.js';

const dbName = 'khatabook_reorder_test_' + randomUUID().replaceAll('-', '');
before(async () => {
  await mongoose.connect('mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 4000 });
  await Promise.all([Order.init(), Product.init()]);
});
after(async () => {
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) {
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
});

function fixture() {
  const key = randomUUID().slice(0, 8);
  return {
    chat: String(BigInt('0x' + key) + 1000n),
    shopKey: 'test-' + key,
    productId: 'P-' + key,
  };
}
const line = (f, qty, unit = '500ml') => ({
  productId: f.productId, name: 'Previously named milk', quantity: String(qty),
  numericQuantity: qty, unit, unitPrice: 11, subtotal: qty * 11,
});
async function product(f, extra = {}) {
  return Product.create({
    productId: f.productId, shopKey: f.shopKey, name: 'Live item',
    normalizedName: 'live item', sellingPrice: 18.5, unit: '500ml',
    totalStock: 8, reservedStock: 1, ...extra,
  });
}
async function order(f, snapshot, extra = {}) {
  return Order.create({
    orderId: 'T-' + randomUUID(), shopKey: f.shopKey, source: 'telegram', status: 'completed',
    completedAt: new Date('2026-01-01T08:00Z'), notes: 'Do not replay', customerName: 'Synthetic test',
    customerPhone: '+910000000000', telegram: { chatId: f.chat, userId: f.chat },
    items: [{ name: 'Test milk', quantity: '1' }], quotation: { priceSnapshot: snapshot }, ...extra,
  });
}
const lookup = (f) => getRepeatOrderCart({ chatId: f.chat, userId: f.chat, shopKey: f.shopKey });

test('replays only the latest completed exact-user order using the current price and pack count', async () => {
  const f = fixture();
  await product(f);
  await order(f, [line(f, 1)]);
  await order(f, [line(f, 2)], { completedAt: new Date('2026-01-02T08:00Z') });
  await order(f, [line(f, 4)], { completedAt: new Date('2026-01-03T08:00Z'), status: 'accepted' });
  await order(f, [line(f, 5)], { completedAt: new Date('2026-01-03T08:00Z'), telegram: { chatId: f.chat, userId: f.chat + '1' } });
  await order(f, [line(f, 6)], { completedAt: new Date('2026-01-03T08:00Z'), source: 'web' });
  await order(f, [line(f, 7)], { completedAt: new Date('2026-01-03T08:00Z'), shopKey: f.shopKey + 'other' });

  const result = await lookup(f);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.inventoryCheck.matched, [{
    productId: f.productId, name: 'Live item', quantity: '2', numericQuantity: 2, unit: '500ml',
    unitPrice: 18.5, subtotal: 37, availableStockAtQuote: 7,
  }]);
  assert.equal(result.inventoryCheck.totalAmount, 37);
  assert.equal(JSON.stringify(result).includes('Do not replay'), false);
  assert.equal(await Order.countDocuments({ shopKey: f.shopKey }), 5);
  assert.equal((await Product.findOne({ productId: f.productId }).lean()).reservedStock, 1);
});

test('converts a changed pack size exactly and aggregates duplicate product IDs before checking reserved stock', async () => {
  const f = fixture();
  const p = await product(f, { unit: '250ml', totalStock: 6, reservedStock: 1 });
  await order(f, [line(f, 2), line(f, 1)]);
  const unavailable = await lookup(f);
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(unavailable.inventoryCheck.unavailable[0].reason, 'insufficient_stock');
  assert.equal(unavailable.inventoryCheck.unavailable[0].requestedQuantity, '6');
  assert.equal(unavailable.inventoryCheck.totalAmount, 0);
  await Product.updateOne({ _id: p._id }, { $set: { totalStock: 7 } });
  const ready = await lookup(f);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.inventoryCheck.matched[0].numericQuantity, 6);
  assert.equal(ready.inventoryCheck.totalAmount, 111);
});

test('never substitutes even a matching name; unconvertible and inactive catalog products fail safely', async () => {
  const f = fixture();
  await product(f, { productId: f.productId + 'other', name: 'Previously named milk' });
  await order(f, [line(f, 1)]);
  assert.equal((await lookup(f)).inventoryCheck.unavailable[0].reason, 'not_found');
  await product(f, { unit: '750ml' });
  assert.equal((await lookup(f)).inventoryCheck.unavailable[0].reason, 'pack_mismatch');
  await Product.updateOne({ productId: f.productId }, { $set: { active: false } });
  assert.equal((await lookup(f)).inventoryCheck.unavailable[0].reason, 'inactive');
});

test('legacy latest order is not silently replaced with older order; groups and wrong users cannot query', async () => {
  const f = fixture();
  await product(f);
  await order(f, [line(f, 1)]);
  await order(f, [], { completedAt: new Date('2026-01-02T08:00Z') });
  assert.deepEqual(await lookup(f), { status: 'legacy_order' });
  assert.deepEqual(await getRepeatOrderCart({ chatId: f.chat, userId: f.chat + '1', shopKey: f.shopKey }), { status: 'no_history' });
  assert.deepEqual(await getRepeatOrderCart({ chatId: '-' + f.chat, userId: f.chat, shopKey: f.shopKey }), { status: 'no_history' });
  assert.deepEqual(await getRepeatOrderCart({ chatId: f.chat, userId: f.chat, shopKey: f.shopKey + 'other' }), { status: 'no_history' });
});
