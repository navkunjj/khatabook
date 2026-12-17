import crypto from 'node:crypto';
import express from 'express';
import { ORDER_STATUSES, ORDER_STATUS_TRANSITIONS, Order } from './models/Order.js';

const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;
const TELEGRAM_ID_PATTERN = /^-?\d{1,30}$/;
const PHONE_PATTERN = /^\+?[\d\s()-]{6,20}$/;

function createHttpError(statusCode, message, extras = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extras);
  return err;
}

function cleanString(value, maxLen = 200) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function normalizeItems(body) {
  if (Array.isArray(body?.items)) {
    if (body.items.length === 0) {
      throw createHttpError(400, 'Add at least one product to the order request.');
    }
    if (body.items.length > 50) {
      throw createHttpError(400, 'Maximum 50 products are allowed per order request.');
    }
    return body.items.map((item, idx) => {
      const name = cleanString(item?.name ?? item?.product ?? '', 120);
      const rawQty = item?.quantity ?? item?.qty;
      const quantity =
        typeof rawQty === 'number'
          ? Number.isFinite(rawQty) && rawQty > 0
            ? String(rawQty)
            : ''
          : cleanString(String(rawQty ?? ''), 40);
      const unit = cleanString(item?.unit ?? '', 30);

      if (!name) {
        throw createHttpError(400, `Product name is required for item #${idx + 1}.`);
      }
      if (!quantity) {
        throw createHttpError(400, `Quantity is required for "${name}".`);
      }
      return { name, quantity, unit };
    });
  }

  // Fallback for single-product / simple form or Telegram text payloads
  const productText = cleanString(body?.products ?? body?.product ?? '', 120);
  const rawQty = body?.quantity;
  const quantity =
    typeof rawQty === 'number'
      ? Number.isFinite(rawQty) && rawQty > 0
        ? String(rawQty)
        : ''
      : cleanString(String(rawQty ?? ''), 40);

  if (!productText || !quantity) {
    throw createHttpError(400, 'Ordered products and quantity are required.');
  }

  return [{ name: productText, quantity, unit: cleanString(body?.unit ?? '', 30) }];
}

function normalizeTelegram(rawTelegram, bodyFallback = {}) {
  const tg = rawTelegram && typeof rawTelegram === 'object' ? rawTelegram : {};
  const userId = cleanString(String(tg.userId ?? bodyFallback.telegramUserId ?? ''), 40);
  const chatId = cleanString(String(tg.chatId ?? bodyFallback.telegramChatId ?? ''), 40);
  const username = cleanString(String(tg.username ?? bodyFallback.telegramUsername ?? ''), 64).replace(/^@+/, '');
  const firstName = cleanString(String(tg.firstName ?? ''), 80);
  const lastName = cleanString(String(tg.lastName ?? ''), 80);
  const messageId = cleanString(String(tg.messageId ?? ''), 40);
  const updateId = cleanString(String(tg.updateId ?? ''), 40);

  if (userId && !TELEGRAM_ID_PATTERN.test(userId)) {
    throw createHttpError(400, 'Invalid Telegram user ID format.');
  }
  if (chatId && !TELEGRAM_ID_PATTERN.test(chatId)) {
    throw createHttpError(400, 'Invalid Telegram chat ID format.');
  }
  if (messageId && !TELEGRAM_ID_PATTERN.test(messageId)) {
    throw createHttpError(400, 'Invalid Telegram message ID format.');
  }
  if (updateId && !TELEGRAM_ID_PATTERN.test(updateId)) {
    throw createHttpError(400, 'Invalid Telegram update ID format.');
  }

  return { userId, chatId, username, firstName, lastName, messageId, updateId };
}

function buildTelegramDedupeKey(telegram) {
  if (telegram.updateId) return `update:${telegram.updateId}`;
  if (telegram.chatId && telegram.messageId) return `msg:${telegram.chatId}:${telegram.messageId}`;
  return undefined;
}

function computeContentFingerprint({ customerName, customerPhone, telegram, items, notes }) {
  const identity = (telegram.userId || customerPhone || customerName).toLowerCase();
  const normalizedItems = items
    .map((it) => `${it.name.toLowerCase()}|${it.quantity.toLowerCase()}|${(it.unit || '').toLowerCase()}`)
    .join(';');
  const raw = `${identity}::${normalizedItems}::${notes.toLowerCase()}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function generateOrderId(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ORD-${y}${m}${d}-${suffix}`;
}

export function serializeOrder(doc) {
  if (!doc) return null;
  const o = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    orderId: o.orderId,
    customerName: o.customerName,
    customerPhone: o.customerPhone || '',
    items: Array.isArray(o.items) ? o.items : [],
    notes: o.notes || '',
    status: o.status,
    source: o.source || 'web',
    telegram: {
      userId: o.telegram?.userId || '',
      chatId: o.telegram?.chatId || '',
      username: o.telegram?.username || '',
      firstName: o.telegram?.firstName || '',
      lastName: o.telegram?.lastName || '',
      messageId: o.telegram?.messageId || '',
      updateId: o.telegram?.updateId || '',
    },
    statusHistory: Array.isArray(o.statusHistory) ? o.statusHistory : [],
    requestedAt: o.requestedAt,
    acceptedAt: o.acceptedAt || null,
    rejectedAt: o.rejectedAt || null,
    completedAt: o.completedAt || null,
  };
}

let statusNotifier = null;

export function setOrderStatusNotifier(fn) {
  statusNotifier = typeof fn === 'function' ? fn : null;
}

async function notifyPhase2Channel(order) {
  if (!statusNotifier) return undefined;
  try {
    await statusNotifier(order);
  } catch (error) {
    console.warn('Order status notification failed:', error?.message || 'unknown error');
  }
}

export async function hasOrderForTelegramUpdate({ updateId = '', chatId = '', messageId = '' } = {}) {
  const filters = [];
  if (updateId) filters.push({ telegramDedupeKey: `update:${String(updateId).trim()}` });
  if (chatId && messageId) {
    filters.push({ telegramDedupeKey: `msg:${String(chatId).trim()}:${String(messageId).trim()}` });
  }
  if (filters.length === 0) return false;
  const hit = await Order.exists({ $or: filters });
  return Boolean(hit);
}

export async function createOrderRequest(body = {}, { idempotencyKey: headerKey } = {}) {
  const customerName = cleanString(body?.customerName, 100);
  if (customerName.length < 2) {
    throw createHttpError(400, 'Customer name is required (at least 2 characters).');
  }

  const customerPhone = cleanString(body?.customerPhone ?? '', 25);
  if (customerPhone && !PHONE_PATTERN.test(customerPhone)) {
    throw createHttpError(400, 'Enter a valid customer phone number.');
  }

  const items = normalizeItems(body);
  const notes = cleanString(body?.notes ?? '', 500);
  const telegram = normalizeTelegram(body?.telegram, body);
  const hasTelegramMeta = Boolean(telegram.userId || telegram.chatId || telegram.username);
  const source = body?.source === 'telegram' || hasTelegramMeta ? 'telegram' : 'web';

  const rawIdempotencyKey = cleanString(String(headerKey ?? body?.idempotencyKey ?? ''), 120);
  const idempotencyKey = rawIdempotencyKey || undefined;
  const telegramDedupeKey = buildTelegramDedupeKey(telegram);
  const contentFingerprint = computeContentFingerprint({
    customerName,
    customerPhone,
    telegram,
    items,
    notes,
  });

  if (idempotencyKey) {
    const existing = await Order.findOne({ idempotencyKey }).lean();
    if (existing) {
      throw createHttpError(409, `Duplicate order request (${existing.orderId}).`);
    }
  }

  if (telegramDedupeKey) {
    const existingTg = await Order.findOne({ telegramDedupeKey }).lean();
    if (existingTg) {
      throw createHttpError(409, `Duplicate Telegram order request (${existingTg.orderId}).`);
    }
  }

  const recentCutoff = new Date(Date.now() - DUPLICATE_WINDOW_MS);
  const duplicatePending = await Order.findOne({
    contentFingerprint,
    status: 'pending',
    requestedAt: { $gte: recentCutoff },
  }).lean();
  if (duplicatePending) {
    throw createHttpError(
      409,
      `Duplicate order request detected. Pending order ${duplicatePending.orderId} already has the same details.`
    );
  }

  const now = new Date();
  const payload = {
    orderId: generateOrderId(now),
    customerName,
    customerPhone,
    items,
    notes,
    status: 'pending',
    source,
    telegram,
    contentFingerprint,
    requestedAt: now,
    statusHistory: [
      {
        status: 'pending',
        changedAt: now,
        changedBy: source === 'telegram' ? 'telegram-customer' : 'shopkeeper',
        note: source === 'telegram' ? 'Order request received via Telegram' : 'Order request created',
      },
    ],
  };

  if (idempotencyKey) payload.idempotencyKey = idempotencyKey;
  if (telegramDedupeKey) payload.telegramDedupeKey = telegramDedupeKey;

  try {
    const created = await Order.create(payload);
    return serializeOrder(created);
  } catch (error) {
    if (error?.code === 11000) {
      throw createHttpError(409, 'Duplicate order request detected.');
    }
    throw error;
  }
}

export async function listOrders({ status = 'all', q = '', limit = 100 } = {}) {
  if (status && status !== 'all' && !ORDER_STATUSES.includes(status)) {
    throw createHttpError(400, 'Invalid order status filter.');
  }

  const query = {};
  if (status && status !== 'all') {
    query.status = status;
  }

  const search = cleanString(q, 80);
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    query.$or = [
      { orderId: regex },
      { customerName: regex },
      { customerPhone: regex },
      { 'telegram.username': regex },
      { 'telegram.userId': regex },
      { 'items.name': regex },
      { notes: regex },
    ];
  }

  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100));

  const [rows, groupedCounts] = await Promise.all([
    Order.find(query).sort({ requestedAt: -1 }).limit(safeLimit).lean(),
    Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);

  const counts = { all: 0, pending: 0, accepted: 0, rejected: 0, completed: 0 };
  for (const entry of groupedCounts) {
    if (entry._id && entry._id in counts) {
      counts[entry._id] = entry.count;
      counts.all += entry.count;
    }
  }

  return {
    orders: rows.map(serializeOrder),
    counts,
  };
}

export async function getOrderDetails(rawOrderId) {
  const orderId = cleanString(rawOrderId, 40);
  if (!orderId) {
    throw createHttpError(400, 'Order ID is required.');
  }
  const doc = await Order.findOne({ orderId }).lean();
  if (!doc) {
    throw createHttpError(404, `Order ${orderId} was not found.`);
  }
  return serializeOrder(doc);
}

const TRANSITION_PRECONDITION = {
  accepted: { from: 'pending', dateField: 'acceptedAt', defaultNote: 'Order accepted by shopkeeper' },
  rejected: { from: 'pending', dateField: 'rejectedAt', defaultNote: 'Order rejected by shopkeeper' },
  completed: { from: 'accepted', dateField: 'completedAt', defaultNote: 'Order marked as completed' },
};

export async function transitionOrderStatus(rawOrderId, nextStatus, body = {}) {
  const orderId = cleanString(rawOrderId, 40);
  if (!orderId) {
    throw createHttpError(400, 'Order ID is required.');
  }

  const rule = TRANSITION_PRECONDITION[nextStatus];
  if (!rule) {
    throw createHttpError(400, 'Unsupported order status transition.');
  }

  const note = cleanString(body?.note ?? '', 300) || rule.defaultNote;
  const changedBy = cleanString(body?.changedBy ?? 'shopkeeper', 60) || 'shopkeeper';
  const now = new Date();

  const updated = await Order.findOneAndUpdate(
    { orderId, status: rule.from },
    {
      $set: {
        status: nextStatus,
        [rule.dateField]: now,
      },
      $push: {
        statusHistory: {
          status: nextStatus,
          changedAt: now,
          changedBy,
          note,
        },
      },
    },
    { new: true }
  ).lean();

  if (!updated) {
    const existing = await Order.findOne({ orderId }).lean();
    if (!existing) {
      throw createHttpError(404, `Order ${orderId} was not found.`);
    }
    const allowedNext = ORDER_STATUS_TRANSITIONS[existing.status] || [];
    throw createHttpError(
      409,
      `Cannot transition order ${orderId} from '${existing.status}' to '${nextStatus}'.${
        allowedNext.length ? ` Allowed next status: ${allowedNext.join(', ')}.` : ' Order is already in a final state.'
      }`
    );
  }

  const serialized = serializeOrder(updated);
  await notifyPhase2Channel(serialized);
  return serialized;
}

export function createOrderRouter() {
  const router = express.Router();

  router.get('/', async (req, res, next) => {
    try {
      const result = await listOrders({
        status: cleanString(String(req.query.status ?? 'all'), 20) || 'all',
        q: cleanString(String(req.query.q ?? ''), 80),
        limit: req.query.limit,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const order = await createOrderRequest(req.body || {}, {
        idempotencyKey: req.get('Idempotency-Key'),
      });
      res.status(201).json({ order });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:orderId', async (req, res, next) => {
    try {
      const order = await getOrderDetails(req.params.orderId);
      res.json({ order });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:orderId/accept', async (req, res, next) => {
    try {
      const order = await transitionOrderStatus(req.params.orderId, 'accepted', req.body || {});
      res.json({ order });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:orderId/reject', async (req, res, next) => {
    try {
      const order = await transitionOrderStatus(req.params.orderId, 'rejected', req.body || {});
      res.json({ order });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:orderId/complete', async (req, res, next) => {
    try {
      const order = await transitionOrderStatus(req.params.orderId, 'completed', req.body || {});
      res.json({ order });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
