import crypto from 'node:crypto';
import express from 'express';
import { ORDER_STATUSES, ORDER_STATUS_TRANSITIONS, Order } from './models/Order.js';
import { Product, serializeProduct } from './models/Product.js';
import {
  deductReservedStockForItems,
  releaseReservedStockForItems,
  reserveStockForItems,
  restoreStockForItems,
  revalidateQuotedItems,
} from './services/inventory.js';
import {
  syncCustomerOrderStatus,
  upsertTelegramCustomerForOrder,
} from './services/customerDirectory.js';
import { orderTotalPaise, parseOrderPayment, parseOrderPaymentMethod, postCompletedOrderToKhata } from './services/bookkeeping.js';

const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;
const TELEGRAM_ID_PATTERN = /^-?\d{1,30}$/;
const PHONE_PATTERN = /^\+?[\d\s()-]{6,20}$/;

export function getQuotationTtlMinutes(env = process.env) {
  const raw = Number(env.ORDER_QUOTATION_TTL_MINUTES);
  if (!Number.isFinite(raw) || raw < 1) return 15;
  return Math.min(1440, Math.round(raw));
}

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
      return {
        name,
        quantity,
        unit,
        ...(item?.productId ? { productId: cleanString(String(item.productId), 40) } : {}),
        ...(typeof item?.numericQuantity === 'number' ? { numericQuantity: item.numericQuantity } : {}),
        ...(typeof item?.unitPrice === 'number' ? { unitPrice: item.unitPrice } : {}),
        ...(typeof item?.subtotal === 'number' ? { subtotal: item.subtotal } : {}),
      };
    });
  }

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
    shopKey: o.shopKey || 'primary',
    customerId: o.customerId || '',
    customerName: o.customerName,
    customerPhone: o.customerPhone || '',
    items: Array.isArray(o.items) ? o.items : [],
    notes: o.notes || '',
    status: o.status,
    customerConfirmationStatus: o.customerConfirmationStatus || 'not_required',
    quotation: {
      totalAmount: Number(o.quotation?.totalAmount) || 0,
      currency: o.quotation?.currency || 'INR',
      generatedAt: o.quotation?.generatedAt || null,
      expiresAt: o.quotation?.expiresAt || null,
      confirmedAt: o.quotation?.confirmedAt || null,
      cancelledAt: o.quotation?.cancelledAt || null,
      reconfirmReason: o.quotation?.reconfirmReason || '',
      priceSnapshot: Array.isArray(o.quotation?.priceSnapshot) ? o.quotation.priceSnapshot : [],
    },
    settlement: o.settlement ? {
      revision: o.settlement.revision, totalPaise: o.settlement.totalPaise,
      paidPaise: o.settlement.paidPaise, paymentMethod: o.settlement.paymentMethod || 'unknown',
      synced: Boolean(o.settlement.synced),
    } : null,
    stockReservation: {
      reserved: Boolean(o.stockReservation?.reserved),
      deducted: Boolean(o.stockReservation?.deducted),
      released: Boolean(o.stockReservation?.released),
    },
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
    cancelledAt: o.cancelledAt || null,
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

export async function hasProcessedCallback(callbackId) {
  if (!callbackId) return false;
  const hit = await Order.exists({ processedCallbackIds: String(callbackId) });
  return Boolean(hit);
}

export async function getLatestOrderForChat(
  rawChatId,
  { statuses = ['awaiting_confirmation'], shopKey = 'primary' } = {}
) {
  const chatId = cleanString(String(rawChatId ?? ''), 40);
  if (!chatId) return null;
  await expireStaleQuotations({ shopKey });
  const doc = await Order.findOne({
    shopKey,
    'telegram.chatId': chatId,
    status: { $in: statuses },
  })
    .sort({ requestedAt: -1 })
    .lean();
  return serializeOrder(doc);
}

export async function expireStaleQuotations({ shopKey = 'primary' } = {}) {
  const now = new Date();
  const stale = await Order.find({
    shopKey,
    status: 'awaiting_confirmation',
    'quotation.expiresAt': { $lte: now },
  }).lean();

  for (const doc of stale) {
    const updated = await Order.findOneAndUpdate(
      { orderId: doc.orderId, status: 'awaiting_confirmation' },
      {
        $set: {
          status: 'expired',
          customerConfirmationStatus: 'expired',
        },
        $push: {
          statusHistory: {
            status: 'expired',
            changedAt: now,
            changedBy: 'system',
            note: 'Quotation expired before customer confirmation',
          },
        },
      },
      { new: true }
    ).lean();

    if (updated?.stockReservation?.reserved && !updated?.stockReservation?.released) {
      await releaseReservedStockForItems(updated.quotation?.priceSnapshot || [], { shopKey });
      await Order.updateOne(
        { orderId: updated.orderId },
        { $set: { 'stockReservation.reserved': false, 'stockReservation.released': true } }
      );
    }
  }
  return stale.length;
}

export async function createQuotationOrder(
  {
    customerName,
    customerPhone = '',
    notes = '',
    telegram = {},
    quotationItems = [],
    totalAmount = 0,
    ttlMinutes = getQuotationTtlMinutes(),
    shopKey = 'primary',
  },
  { idempotencyKey: headerKey } = {}
) {
  const cleanName = cleanString(customerName, 100);
  if (cleanName.length < 2) {
    throw createHttpError(400, 'Customer name is required (at least 2 characters).');
  }
  if (!Array.isArray(quotationItems) || quotationItems.length === 0) {
    throw createHttpError(400, 'At least one quoted product is required.');
  }

  const cleanPhone = cleanString(customerPhone, 25);
  if (cleanPhone && !PHONE_PATTERN.test(cleanPhone)) {
    throw createHttpError(400, 'Enter a valid customer phone number.');
  }

  const cleanTg = normalizeTelegram(telegram);
  const telegramDedupeKey = buildTelegramDedupeKey(cleanTg);
  const cleanIdempotency = cleanString(String(headerKey || ''), 120) || undefined;

  if (telegramDedupeKey) {
    const existingTg = await Order.findOne({ telegramDedupeKey }).lean();
    if (existingTg) {
      throw createHttpError(409, `Duplicate Telegram order request (${existingTg.orderId}).`);
    }
  }
  if (cleanIdempotency) {
    const existingKey = await Order.findOne({ idempotencyKey: cleanIdempotency }).lean();
    if (existingKey) {
      throw createHttpError(409, `Duplicate order request (${existingKey.orderId}).`);
    }
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
  const items = quotationItems.map((q) => ({
    productId: q.productId,
    name: q.name,
    quantity: q.quantity,
    numericQuantity: q.numericQuantity,
    unit: q.unit,
    unitPrice: q.unitPrice,
    subtotal: q.subtotal,
  }));

  const payload = {
    orderId: generateOrderId(now),
    shopKey,
    customerName: cleanName,
    customerPhone: cleanPhone,
    items,
    notes: cleanString(notes, 500),
    status: 'awaiting_confirmation',
    customerConfirmationStatus: 'pending',
    quotation: {
      totalAmount: Number(Number(totalAmount).toFixed(2)),
      currency: 'INR',
      generatedAt: now,
      expiresAt,
      priceSnapshot: quotationItems,
    },
    stockReservation: { reserved: false, deducted: false, released: false },
    source: cleanTg.userId || cleanTg.chatId ? 'telegram' : 'web',
    telegram: cleanTg,
    contentFingerprint: computeContentFingerprint({
      customerName: cleanName,
      customerPhone: cleanPhone,
      telegram: cleanTg,
      items,
      notes: cleanString(notes, 500),
    }),
    requestedAt: now,
    statusHistory: [
      {
        status: 'awaiting_confirmation',
        changedAt: now,
        changedBy: 'telegram-bot',
        note: 'Quotation generated and sent to customer for confirmation',
      },
    ],
  };

  if (cleanIdempotency) payload.idempotencyKey = cleanIdempotency;
  if (telegramDedupeKey) payload.telegramDedupeKey = telegramDedupeKey;

  try {
    const created = await Order.create(payload);
    return serializeOrder(created);
  } catch (error) {
    if (error?.code === 11000) {
      throw createHttpError(409, 'Duplicate quotation request detected.');
    }
    throw error;
  }
}

export async function confirmOrderQuotation(rawOrderId, { callbackId = '', shopKey = 'primary' } = {}) {
  const orderId = cleanString(rawOrderId, 40);
  if (!orderId) return { outcome: 'not_found' };

  await expireStaleQuotations({ shopKey });

  const cleanCallbackId = cleanString(String(callbackId || ''), 120);
  if (cleanCallbackId && (await hasProcessedCallback(cleanCallbackId))) {
    return { outcome: 'duplicate_callback' };
  }

  const existing = await Order.findOne({ orderId, shopKey }).lean();
  if (!existing) return { outcome: 'not_found' };

  if (existing.status === 'expired') {
    return { outcome: 'expired', order: serializeOrder(existing) };
  }
  if (existing.status === 'cancelled') {
    return { outcome: 'already_cancelled', order: serializeOrder(existing) };
  }
  if (existing.status !== 'awaiting_confirmation') {
    return { outcome: 'already_processed', order: serializeOrder(existing) };
  }

  const now = new Date();
  if (existing.quotation?.expiresAt && now > new Date(existing.quotation.expiresAt)) {
    const expiredDoc = await Order.findOneAndUpdate(
      { orderId, status: 'awaiting_confirmation' },
      {
        $set: { status: 'expired', customerConfirmationStatus: 'expired' },
        $push: {
          statusHistory: {
            status: 'expired',
            changedAt: now,
            changedBy: 'system',
            note: 'Quotation expired before customer confirmation',
          },
          ...(cleanCallbackId ? { processedCallbackIds: cleanCallbackId } : {}),
        },
      },
      { new: true }
    ).lean();
    return { outcome: 'expired', order: serializeOrder(expiredDoc || existing) };
  }

  const snapshot = existing.quotation?.priceSnapshot || [];

  // Re-check live price & availability before reserving stock
  const productIds = snapshot.map((s) => s.productId);
  const liveDocs = await Product.find({ productId: { $in: productIds }, shopKey }).lean();
  const liveMap = new Map(liveDocs.map((d) => [d.productId, serializeProduct(d)]));

  const priceChanges = [];
  const stockIssues = [];
  const refreshedSnapshot = [];

  for (const item of snapshot) {
    const live = liveMap.get(item.productId);
    const qty = Number(item.numericQuantity ?? item.quantity);
    if (!live || !live.active) {
      stockIssues.push({ name: item.name, reason: !live ? 'not_found' : 'inactive', availableStock: 0 });
      continue;
    }
    if (live.availableStock < qty) {
      stockIssues.push({
        name: live.name,
        reason: live.availableStock <= 0 ? 'out_of_stock' : 'insufficient_stock',
        availableStock: live.availableStock,
        unit: live.unit,
      });
      continue;
    }
    if (live.sellingPrice !== item.unitPrice) {
      priceChanges.push({
        name: live.name,
        oldPrice: item.unitPrice,
        newPrice: live.sellingPrice,
        unit: live.unit,
      });
    }
    refreshedSnapshot.push({
      productId: live.productId,
      name: live.name,
      quantity: String(qty),
      numericQuantity: qty,
      unit: live.unit,
      unitPrice: live.sellingPrice,
      subtotal: Number((qty * live.sellingPrice).toFixed(2)),
      availableStockAtQuote: live.availableStock,
    });
  }

  if (stockIssues.length > 0) {
    return { outcome: 'insufficient_stock', order: serializeOrder(existing), stockIssues };
  }

  if (priceChanges.length > 0) {
    const nextTotal = Number(
      refreshedSnapshot.reduce((sum, i) => sum + i.subtotal, 0).toFixed(2)
    );
    const nextExpires = new Date(now.getTime() + getQuotationTtlMinutes() * 60 * 1000);
    const updatedQuote = await Order.findOneAndUpdate(
      { orderId, status: 'awaiting_confirmation' },
      {
        $set: {
          customerConfirmationStatus: 'reconfirmation_required',
          items: refreshedSnapshot.map((q) => ({
            productId: q.productId,
            name: q.name,
            quantity: q.quantity,
            numericQuantity: q.numericQuantity,
            unit: q.unit,
            unitPrice: q.unitPrice,
            subtotal: q.subtotal,
          })),
          'quotation.totalAmount': nextTotal,
          'quotation.generatedAt': now,
          'quotation.expiresAt': nextExpires,
          'quotation.reconfirmReason': 'Product price changed before confirmation',
          'quotation.priceSnapshot': refreshedSnapshot,
        },
        ...(cleanCallbackId ? { $push: { processedCallbackIds: cleanCallbackId } } : {}),
      },
      { new: true }
    ).lean();

    return {
      outcome: 'price_changed',
      order: serializeOrder(updatedQuote || existing),
      priceChanges,
    };
  }

  // Reserve stock atomically ONLY when customer confirms quotation
  const reservation = await reserveStockForItems(snapshot, { shopKey });
  if (!reservation.ok) {
    return {
      outcome: 'insufficient_stock',
      order: serializeOrder(existing),
      stockIssues: [
        {
          name: reservation.failedItem?.name || 'Item',
          reason: reservation.reason,
          availableStock: reservation.availableStock ?? 0,
        },
      ],
    };
  }

  const confirmed = await Order.findOneAndUpdate(
    {
      orderId,
      shopKey,
      status: 'awaiting_confirmation',
      ...(cleanCallbackId ? { processedCallbackIds: { $ne: cleanCallbackId } } : {}),
    },
    {
      $set: {
        status: 'pending',
        customerConfirmationStatus: 'confirmed',
        'quotation.confirmedAt': now,
        'stockReservation.reserved': true,
        'stockReservation.released': false,
      },
      $push: {
        statusHistory: {
          status: 'pending',
          changedAt: now,
          changedBy: 'telegram-customer',
          note: 'Customer confirmed quotation; stock reserved pending shopkeeper acceptance',
        },
        ...(cleanCallbackId ? { processedCallbackIds: cleanCallbackId } : {}),
      },
    },
    { new: true }
  ).lean();

  if (!confirmed) {
    // Another concurrent confirmation won or order expired -> release our reservation!
    await releaseReservedStockForItems(snapshot, { shopKey });
    const latest = await Order.findOne({ orderId, shopKey }).lean();
    return { outcome: 'already_processed', order: serializeOrder(latest) };
  }

  // Link/create Khatabook Customer record ONLY upon confirmed order
  let linkedCustomer = null;
  if (confirmed.telegram?.chatId) {
    linkedCustomer = await upsertTelegramCustomerForOrder({
      customerName: confirmed.customerName,
      customerPhone: confirmed.customerPhone,
      telegram: confirmed.telegram,
      order: confirmed,
    }).catch((err) => {
      console.warn('Customer linking skipped:', err?.message || 'unknown error');
      return null;
    });
  }

  if (linkedCustomer?.id) {
    const withCustomer = await Order.findOneAndUpdate(
      { orderId },
      { $set: { customerId: linkedCustomer.id } },
      { new: true }
    ).lean();
    return { outcome: 'confirmed', order: serializeOrder(withCustomer || confirmed), customer: linkedCustomer };
  }

  return { outcome: 'confirmed', order: serializeOrder(confirmed), customer: linkedCustomer };
}

export async function cancelOrderQuotationOrOrder(
  rawOrderId,
  { callbackId = '', reason = 'Cancelled by customer', changedBy = 'telegram-customer', shopKey = 'primary' } = {}
) {
  const orderId = cleanString(rawOrderId, 40);
  if (!orderId) return { outcome: 'not_found' };

  const cleanCallbackId = cleanString(String(callbackId || ''), 120);
  if (cleanCallbackId && (await hasProcessedCallback(cleanCallbackId))) {
    return { outcome: 'duplicate_callback' };
  }

  const existing = await Order.findOne({ orderId, shopKey }).lean();
  if (!existing) return { outcome: 'not_found' };

  if (['cancelled', 'rejected', 'completed', 'expired'].includes(existing.status)) {
    return { outcome: 'already_final', order: serializeOrder(existing) };
  }

  const now = new Date();
  const note = cleanString(reason, 300) || 'Order cancelled';
  const wasReserved = Boolean(existing.stockReservation?.reserved && !existing.stockReservation?.released);
  const wasDeducted = Boolean(existing.stockReservation?.deducted && !existing.stockReservation?.released);

  const cancelled = await Order.findOneAndUpdate(
    {
      orderId,
      shopKey,
      status: existing.status,
      ...(cleanCallbackId ? { processedCallbackIds: { $ne: cleanCallbackId } } : {}),
    },
    {
      $set: {
        status: 'cancelled',
        customerConfirmationStatus: 'cancelled',
        cancelledAt: now,
        'quotation.cancelledAt': now,
        ...(wasReserved || wasDeducted
          ? { 'stockReservation.reserved': false, 'stockReservation.released': true }
          : {}),
      },
      $push: {
        statusHistory: {
          status: 'cancelled',
          changedAt: now,
          changedBy: cleanString(changedBy, 60) || 'telegram-customer',
          note,
        },
        ...(cleanCallbackId ? { processedCallbackIds: cleanCallbackId } : {}),
      },
    },
    { new: true }
  ).lean();

  if (!cancelled) {
    const latest = await Order.findOne({ orderId, shopKey }).lean();
    return { outcome: 'already_final', order: serializeOrder(latest) };
  }

  const snapshot = cancelled.quotation?.priceSnapshot || [];
  if (wasReserved) {
    await releaseReservedStockForItems(snapshot, { shopKey });
  } else if (wasDeducted) {
    await restoreStockForItems(snapshot, { shopKey });
  }

  if (cancelled.customerId) {
    await syncCustomerOrderStatus(cancelled).catch(() => {});
  }

  return { outcome: 'cancelled', order: serializeOrder(cancelled) };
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
    shopKey: 'primary',
    customerName,
    customerPhone,
    items,
    notes,
    status: 'pending',
    customerConfirmationStatus: source === 'telegram' ? 'confirmed' : 'not_required',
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

export async function listOrders({
  status = 'all',
  q = '',
  limit = 100,
  includeUnconfirmed = false,
  shopKey = 'primary',
} = {}) {
  await expireStaleQuotations({ shopKey });

  if (status && status !== 'all' && !ORDER_STATUSES.includes(status)) {
    throw createHttpError(400, 'Invalid order status filter.');
  }

  const shopkeeperFilter = {
    $or: [
      { status: { $in: ['pending', 'accepted', 'rejected', 'completed'] } },
      {
        status: 'cancelled',
        $or: [
          { 'quotation.generatedAt': null },
          { 'quotation.generatedAt': { $exists: false } },
          { 'quotation.confirmedAt': { $ne: null } },
        ],
      },
    ],
  };

  const andClauses = [{ shopKey }];
  if (status && status !== 'all') {
    andClauses.push({ status });
    if (status === 'cancelled' && !includeUnconfirmed) {
      andClauses.push(shopkeeperFilter);
    }
  } else if (!includeUnconfirmed) {
    andClauses.push(shopkeeperFilter);
  }

  const search = cleanString(q, 80);
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    andClauses.push({
      $or: [
        { orderId: regex },
        { customerName: regex },
        { customerPhone: regex },
        { 'telegram.username': regex },
        { 'telegram.userId': regex },
        { 'items.name': regex },
        { notes: regex },
      ],
    });
  }

  const query = andClauses.length === 1 ? andClauses[0] : { $and: andClauses };
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100));

  const [rows, groupedCounts] = await Promise.all([
    Order.find(query).sort({ requestedAt: -1 }).limit(safeLimit).lean(),
    Order.aggregate([
      { $match: includeUnconfirmed ? { shopKey } : { $and: [{ shopKey }, shopkeeperFilter] } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);

  const counts = { all: 0, pending: 0, accepted: 0, rejected: 0, completed: 0, cancelled: 0 };
  if (includeUnconfirmed) counts.awaiting_confirmation = 0;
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

export async function getOrderDetails(rawOrderId, { shopKey = 'primary' } = {}) {
  const orderId = cleanString(rawOrderId, 40);
  if (!orderId) {
    throw createHttpError(400, 'Order ID is required.');
  }
  const doc = await Order.findOne({ orderId, shopKey }).lean();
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

async function syncOrderKhata(order) {
  if (!order.settlement || order.settlement.synced) return serializeOrder(order);
  try {
    await postCompletedOrderToKhata(order);
    const saved = await Order.findOneAndUpdate(
      { orderId: order.orderId, shopKey: order.shopKey, 'settlement.revision': order.settlement.revision },
      { $set: { 'settlement.synced': true } }, { new: true }
    ).lean();
    return serializeOrder(saved || await Order.findOne({ orderId: order.orderId, shopKey: order.shopKey }).lean());
  } catch (error) {
    console.error('Order khata sync failed:', order.orderId, error.message);
    throw createHttpError(503, 'Order saved, but its khata update could not be verified. Open Details and retry Khata Sync.', {
      code: 'KHATA_SYNC_PENDING', order: serializeOrder(order),
    });
  }
}

export async function updateCompletedOrderPayment(rawOrderId, body = {}, { shopKey = 'primary' } = {}) {
  const orderId = cleanString(rawOrderId, 40);
  const filter = { orderId, shopKey, status: 'completed' };
  let order = await Order.findOne(filter).lean();
  if (!order) throw createHttpError(404, 'Completed order not found.');
  if (order.settlement && !order.settlement.synced) {
    if (body.retry === true) return syncOrderKhata(order);
    throw createHttpError(409, 'Retry the pending khata update before editing payment.');
  }
  if (body.retry === true) return serializeOrder(order);
  const totalPaise = order.settlement?.totalPaise || orderTotalPaise(order);
  if (!order.customerId || !totalPaise) throw createHttpError(400, 'This order has no linked customer and saved quote.');
  const revision = order.settlement?.revision || 0;
  if (body.revision !== revision) throw createHttpError(409, 'Payment changed. Refresh the order before editing it.');
  const paidPaise = parseOrderPayment(body, totalPaise);
  const previousPaidPaise = order.settlement?.paidPaise || 0;
  const previousPaymentMethod = order.settlement?.paymentMethod || 'unknown';
  const paymentMethod = parseOrderPaymentMethod(body, paidPaise, previousPaymentMethod, true);
  if (paidPaise === previousPaidPaise && paymentMethod === previousPaymentMethod && revision > 0) return serializeOrder(order);
  const revisionFilter = revision ? { 'settlement.revision': revision, 'settlement.synced': true } : { settlement: { $exists: false } };
  order = await Order.findOneAndUpdate({ ...filter, ...revisionFilter }, { $set: {
    settlement: { revision: revision + 1, totalPaise, paidPaise, previousPaidPaise,
      paymentMethod, previousPaymentMethod, receiptVersion: 2, synced: false,
      recordedAt: new Date(), note: cleanString(body.note, 200) },
  } }, { new: true }).lean();
  if (!order) throw createHttpError(409, 'Payment changed. Refresh the order before editing it.');
  return syncOrderKhata(order);
}

export async function transitionOrderStatus(rawOrderId, nextStatus, body = {}, { shopKey = 'primary' } = {}) {
  const orderId = cleanString(rawOrderId, 40);
  if (!orderId) {
    throw createHttpError(400, 'Order ID is required.');
  }

  if (nextStatus === 'cancelled') {
    const res = await cancelOrderQuotationOrOrder(orderId, {
      reason: body?.note || 'Cancelled by shopkeeper',
      changedBy: body?.changedBy || 'shopkeeper',
      shopKey,
    });
    if (res.outcome === 'not_found') throw createHttpError(404, `Order ${orderId} was not found.`);
    if (res.outcome === 'already_final') {
      throw createHttpError(
        409,
        `Cannot cancel order ${orderId} from '${res.order.status}'.`
      );
    }
    await notifyPhase2Channel(res.order);
    return res.order;
  }

  const rule = TRANSITION_PRECONDITION[nextStatus];
  if (!rule) {
    throw createHttpError(400, 'Unsupported order status transition.');
  }

  const existing = await Order.findOne({ orderId, shopKey }).lean();
  if (!existing) {
    throw createHttpError(404, `Order ${orderId} was not found.`);
  }
  if (nextStatus === 'completed' && existing.status === 'completed' && existing.settlement) {
    const savedPaymentMethod = existing.settlement.paymentMethod || 'unknown';
    if (body.payment && (parseOrderPayment(body, existing.settlement.totalPaise) !== existing.settlement.paidPaise ||
      parseOrderPaymentMethod(body, existing.settlement.paidPaise, savedPaymentMethod) !== savedPaymentMethod)) {
      throw createHttpError(409, 'Open the completed order to correct its payment.');
    }
    return syncOrderKhata(existing);
  }
  if (existing.status !== rule.from) {
    const allowedNext = ORDER_STATUS_TRANSITIONS[existing.status] || [];
    throw createHttpError(
      409,
      `Cannot transition order ${orderId} from '${existing.status}' to '${nextStatus}'.${
        allowedNext.length ? ` Allowed next status: ${allowedNext.join(', ')}.` : ' Order is already in a final state.'
      }`
    );
  }

  const note = cleanString(body?.note ?? '', 300) || rule.defaultNote;
  const changedBy = cleanString(body?.changedBy ?? 'shopkeeper', 60) || 'shopkeeper';
  const now = new Date();
  const snapshot = existing.quotation?.priceSnapshot || [];
  const hasQuotedInventory = snapshot.length > 0;

  let stockDeductedNow = false;
  if (nextStatus === 'accepted' && hasQuotedInventory) {
    const check = await revalidateQuotedItems(snapshot, { shopKey });

    if (check.stockIssues.length > 0) {
      throw createHttpError(
        409,
        `Cannot accept order ${orderId}: ${check.stockIssues
          .map((i) => `${i.name} (${i.reason})`)
          .join(', ')}.`
      );
    }

    if (check.priceChanges.length > 0) {
      if (existing.stockReservation?.reserved && !existing.stockReservation?.released) {
        await releaseReservedStockForItems(snapshot, { shopKey });
      }
      const nextExpires = new Date(now.getTime() + getQuotationTtlMinutes() * 60 * 1000);
      const reconfirmOrder = await Order.findOneAndUpdate(
        { orderId, shopKey, status: 'pending' },
        {
          $set: {
            status: 'awaiting_confirmation',
            customerConfirmationStatus: 'reconfirmation_required',
            items: check.updatedSnapshot.map((q) => ({
              productId: q.productId,
              name: q.name,
              quantity: q.quantity,
              numericQuantity: q.numericQuantity,
              unit: q.unit,
              unitPrice: q.unitPrice,
              subtotal: q.subtotal,
            })),
            'quotation.totalAmount': check.updatedTotalAmount,
            'quotation.generatedAt': now,
            'quotation.expiresAt': nextExpires,
            'quotation.reconfirmReason': 'Product price updated before shopkeeper acceptance',
            'quotation.priceSnapshot': check.updatedSnapshot,
            'stockReservation.reserved': false,
            'stockReservation.released': true,
          },
          $push: {
            statusHistory: {
              status: 'awaiting_confirmation',
              changedAt: now,
              changedBy: 'system',
              note: 'Price changed since quotation; customer reconfirmation requested',
            },
          },
        },
        { new: true }
      ).lean();

      const serializedReconfirm = serializeOrder(reconfirmOrder || existing);
      await notifyPhase2Channel(serializedReconfirm);
      throw createHttpError(
        409,
        `Price changed since quotation for ${check.priceChanges
          .map((c) => `${c.name} (₹${c.oldPrice} → ₹${c.newPrice})`)
          .join(', ')}. Customer reconfirmation has been requested.`,
        { code: 'RECONFIRMATION_REQUIRED', order: serializedReconfirm }
      );
    }

    if (existing.stockReservation?.reserved && !existing.stockReservation?.deducted) {
      const deducted = await deductReservedStockForItems(snapshot, { shopKey });
      if (!deducted.ok) {
        throw createHttpError(409, `Could not deduct reserved stock for order ${orderId}.`);
      }
      stockDeductedNow = true;
    }
  }

  const extraSet = {};
  if (nextStatus === 'completed') {
    const totalPaise = orderTotalPaise(existing);
    if (existing.source === 'telegram' && existing.quotation?.generatedAt && (!totalPaise || !existing.customerId)) {
      throw createHttpError(409, 'This Telegram order needs a saved quote and linked customer before it can post to khata.');
    }
    if (totalPaise && existing.customerId) {
      const paidPaise = parseOrderPayment(body, totalPaise);
      extraSet.settlement = {
        revision: 1, totalPaise, paidPaise, previousPaidPaise: 0,
        paymentMethod: parseOrderPaymentMethod(body, paidPaise, 'unknown', true),
        previousPaymentMethod: 'unknown', receiptVersion: 2,
        synced: false, recordedAt: now, note,
      };
    }
  }
  if (stockDeductedNow) {
    extraSet['stockReservation.reserved'] = false;
    extraSet['stockReservation.deducted'] = true;
  } else if (nextStatus === 'rejected' && existing.stockReservation?.reserved && !existing.stockReservation?.released) {
    extraSet['stockReservation.reserved'] = false;
    extraSet['stockReservation.released'] = true;
  }

  const updated = await Order.findOneAndUpdate(
    { orderId, shopKey, status: rule.from },
    {
      $set: {
        status: nextStatus,
        [rule.dateField]: now,
        ...extraSet,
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
    if (stockDeductedNow) {
      await restoreStockForItems(snapshot, { shopKey });
      await reserveStockForItems(snapshot, { shopKey });
    }
    throw createHttpError(409, `Order ${orderId} changed state concurrently. Please refresh.`);
  }

  if (nextStatus === 'rejected' && existing.stockReservation?.reserved && !existing.stockReservation?.released) {
    await releaseReservedStockForItems(snapshot, { shopKey });
  }

  if (updated.customerId) {
    await syncCustomerOrderStatus(updated).catch(() => {});
  }

  const serialized = nextStatus === 'completed' ? await syncOrderKhata(updated) : serializeOrder(updated);
  await notifyPhase2Channel(serialized);
  return serialized;
}

export function createOrderRouter() {
  const router = express.Router();

  router.get('/', async (req, res, next) => {
    try {
      const result = await listOrders({
        status: cleanString(String(req.query.status ?? 'all'), 30) || 'all',
        q: cleanString(String(req.query.q ?? ''), 80),
        limit: req.query.limit,
        includeUnconfirmed: req.query.includeUnconfirmed === 'true',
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

  router.patch('/:orderId/payment', async (req, res, next) => {
    try {
      const order = await updateCompletedOrderPayment(req.params.orderId, req.body || {});
      res.json({ order });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:orderId/cancel', async (req, res, next) => {
    try {
      const order = await transitionOrderStatus(req.params.orderId, 'cancelled', req.body || {});
      res.json({ order });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
