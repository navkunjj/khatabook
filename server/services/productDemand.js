import { createHmac } from 'node:crypto';
import { Router, json } from 'express';
import mongoose from 'mongoose';

const DAY = 86400000;
const RETENTION = 30 * DAY;
const REASONS = new Set(['out_of_stock', 'unknown_product']);
const NAME = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,'’()\-]{0,59}$/u;
const privateChatId = /^[1-9]\d{0,15}$/u;
const catalogId = /^[\w.-]{1,80}$/u;
const demandSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  productKey: { type: String, required: true },
  productName: { type: String, required: true },
  customerKey: { type: String, required: true },
  reason: { type: String, enum: [...REASONS], required: true },
  requestedAt: { type: Date, required: true },
  expiresAt: { type: Date },
}, { versionKey: false, collection: 'product_demand_events' });
demandSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
demandSchema.index({ requestedAt: -1 });
demandSchema.index({ productKey: 1, requestedAt: -1 });
demandSchema.index({ customerKey: 1, requestedAt: -1 });

const noticeSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  attempts: { type: Number, min: 0 },
  expiresAt: { type: Date, required: true },
}, { versionKey: false, collection: 'product_demand_notices' });
noticeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const DemandEvent = mongoose.models.ProductDemandEvent || mongoose.model('ProductDemandEvent', demandSchema);
const DemandNotice = mongoose.models.ProductDemandNotice || mongoose.model('ProductDemandNotice', noticeSchema);

function cleanLabel(value) {
  if (typeof value !== 'string') return null;
  const label = value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  return NAME.test(label) && /\p{L}/u.test(label) && !/(?:\d[-. ]?){7,}/u.test(label) ? label : null;
}

/**
 * The Telegram adapter supplies only catalog-grounded or clear, structured
 * product requests. Do not pass whole messages, profiles or output from an
 * unvalidated parser. The database keeps identifiers only as keyed hashes.
 */
export function createProductDemandService({
  secret, notify, clock = () => new Date(), events = DemandEvent, notices = DemandNotice,
} = {}) {
  if (typeof secret !== 'string' || secret.length < 32 || secret.length > 512) {
    throw new Error('Product Demand requires a server-side HMAC secret (32+ characters).');
  }
  const hash = (scope, value) => createHmac('sha256', secret).update(scope + '\0' + value).digest('hex');

  async function record({ chatId, updateId, items, requester } = {}) {
    const chat = typeof chatId === 'string' || typeof chatId === 'number' ? String(chatId) : '';
    const update = typeof updateId === 'number' || typeof updateId === 'string' ? String(updateId) : '';
    if (!privateChatId.test(chat) || !Number.isSafeInteger(Number(chat)) || !/^(0|[1-9]\d{0,15})$/u.test(update) ||
        !Number.isSafeInteger(Number(update)) || !Array.isArray(items)) return { recorded: 0 };
    const now = new Date(clock());
    const customerKey = hash('customer', chat);
    let recorded = 0;
    for (const item of items) {
      const productName = cleanLabel(item?.name);
      if (!productName || !REASONS.has(item?.reason)) continue;
      const itemId = typeof item.productId === 'string' && catalogId.test(item.productId) ? item.productId : null;
      const productKey = hash('product', itemId ? 'id:' + itemId : 'name:' + productName.toLocaleLowerCase('en-IN'));
      const id = hash('event', customerKey + ':' + update + ':' + productKey);
      try {
        await events.create({
          _id: id, productKey, productName, customerKey,
          reason: item.reason, requestedAt: now,
        });
      } catch (error) {
        if (error?.code === 11000) continue;
        throw error;
      }
      recorded += 1;

      if (typeof notify !== 'function') continue;
      const customers = await events.distinct('customerKey', { productKey, requestedAt: { $gte: new Date(now.valueOf() - RETENTION) } });
      const uniqueCustomers = customers.length;
      if (uniqueCustomers < 1) continue;
      // Notify once per distinct requester/product per retention window, never per repeat message.
      const noticeId = hash('notice-requester-v2', productKey + ':' + customerKey);
      try {
        await notices.create({ _id: noticeId, expiresAt: new Date(now.valueOf() + RETENTION) });
      } catch (error) {
        if (error?.code === 11000) continue;
        throw error;
      }
      try {
        // Atomically cap owner alerts at 12 per UTC day even if many customers
        // request different unavailable items. Distinct counts are still recorded.
        await notices.updateOne(
          { _id: 'alert-quota:' + now.toISOString().slice(0, 10), attempts: { $lt: 12 } },
          { $inc: { attempts: 1 }, $setOnInsert: { expiresAt: new Date(now.valueOf() + 2 * DAY) } },
          { upsert: true },
        );
      } catch (error) {
        if (error?.code === 11000) continue;
        throw error;
      }
      try {
        await notify({ productName, uniqueCustomers, reason: item.reason, requester });
      } catch {
        // One attempt per requester: the demand itself remains in the dashboard.
        // Do not amplify an unavailable transport by retrying customer updates.
      }
    }
    return { recorded };
  }

  async function list() {
    return events.aggregate([
      { $sort: { requestedAt: -1, _id: 1 } },
      { $group: {
        _id: { productKey: '$productKey', customerKey: '$customerKey' },
        productName: { $first: '$productName' }, lastAt: { $first: '$requestedAt' },
        reason: { $first: '$reason' }, requestCount: { $sum: 1 },
      } },
      { $sort: { lastAt: -1 } },
      { $group: {
        _id: '$_id.productKey', productName: { $first: '$productName' },
        lastRequestedAt: { $first: '$lastAt' }, reason: { $first: '$reason' },
        requestCount: { $sum: '$requestCount' }, uniqueCustomers: { $sum: 1 },
      } },
      { $sort: { uniqueCustomers: -1, requestCount: -1, lastRequestedAt: -1, _id: 1 } },
      { $project: { _id: 0, productName: 1, lastRequestedAt: 1, reason: 1, requestCount: 1, uniqueCustomers: 1 } },
    ]).option({ maxTimeMS: 3500 });
  }

  // The dashboard can dismiss an aggregated demand after the owner has stocked
  // the item.  This deliberately accepts only the already-sanitised product
  // label: no Telegram identity or event id is exposed to the browser.
  async function dismiss(productName) {
    const label = cleanLabel(productName);
    if (!label) {
      const error = new Error('Choose a valid demand item.');
      error.statusCode = 400;
      throw error;
    }
    const result = await events.deleteMany({ productName: label });
    return { dismissed: Number(result?.deletedCount) || 0 };
  }

  return { record, list, dismiss };
}

/** Mount only behind a private authenticated shopkeeper middleware. */
export function createProductDemandRouter({ service } = {}) {
  if (typeof service?.list !== 'function' || typeof service?.dismiss !== 'function') throw new Error('Product Demand service required.');
  const router = Router();
  router.use(json({ limit: '2kb' }));
  router.get('/', async (_req, res, next) => {
    try {
      const products = await service.list();
      return res.set('Cache-Control', 'no-store').json({ products });
    } catch (error) {
      return next(error);
    }
  });
  router.delete('/', async (req, res, next) => {
    try {
      const result = await service.dismiss(req.body?.productName);
      return res.set('Cache-Control', 'no-store').json(result);
    } catch (error) {
      return next(error);
    }
  });
  return router;
}

