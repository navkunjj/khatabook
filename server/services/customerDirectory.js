import { Customer } from '../models/Customer.js';

function cleanStr(value, maxLen = 100) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function normalizePhoneDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 7) return '';
  return digits.slice(-10);
}

/**
 * Links or creates a Khatabook Customer record when a Telegram customer places a confirmed order.
 * - Matches by verified telegramChatId first, or by exact phone digits only when actually provided.
 * - Never matches by Telegram username (metadata only) and never fabricates customer details.
 * - Never creates or modifies Digital Khata Udhaar/Jama balance or transaction history.
 */
export async function upsertTelegramCustomerForOrder({
  customerName = '',
  customerPhone = '',
  telegram = {},
  order,
} = {}) {
  const chatId = cleanStr(String(telegram?.chatId ?? ''), 40);
  const userId = cleanStr(String(telegram?.userId ?? ''), 40);
  const username = cleanStr(String(telegram?.username ?? ''), 64).replace(/^@+/, '');
  if (!chatId) return null;

  const cleanName = cleanStr(customerName, 100) || 'Telegram Customer';
  const cleanPhone = cleanStr(customerPhone, 25);
  const orderSummary = order
    ? {
        orderId: order.orderId,
        status: order.status,
        totalAmount: Number(order.quotation?.totalAmount) || 0,
        itemCount: Array.isArray(order.items) ? order.items.length : 0,
        orderedAt: order.requestedAt ? new Date(order.requestedAt) : new Date(),
      }
    : null;

  const buildProfileUpdate = (existing) => {
    const setFields = {
      telegramChatId: chatId,
      ...(userId ? { telegramUserId: userId } : {}),
      ...(username ? { telegramUsername: username } : {}),
    };

    if ((!existing?.name || existing.name === 'Telegram Customer') && cleanName !== 'Telegram Customer') {
      setFields.name = cleanName;
    }
    if (!existing?.phone && cleanPhone) {
      setFields.phone = cleanPhone;
    }
    if (orderSummary) {
      setFields.lastOrderId = orderSummary.orderId;
      setFields.lastOrderAt = orderSummary.orderedAt;
    }

    const update = { $set: setFields };
    if (orderSummary) {
      update.$inc = { orderCount: 1 };
      update.$push = {
        orderHistory: {
          $each: [orderSummary],
          $position: 0,
          $slice: 20,
        },
      };
    }
    return update;
  };

  // 1. Existing customer already linked to this Telegram chatId
  const byChat = await Customer.findOne({ telegramChatId: chatId }).lean();
  if (byChat) {
    // Avoid double-counting the same orderId in orderHistory
    if (orderSummary && byChat.lastOrderId === orderSummary.orderId) {
      return byChat;
    }
    return Customer.findOneAndUpdate(
      { id: byChat.id },
      buildProfileUpdate(byChat),
      { new: true }
    ).lean();
  }

  // 2. If a phone number was actually provided, link to an existing phone-matched customer
  const phoneTail = normalizePhoneDigits(cleanPhone);
  if (phoneTail) {
    const flexibleDigits = phoneTail.split('').join('[\\s-]*');
    const rawMatches = await Customer.find({
      phone: { $regex: `${flexibleDigits}[\\s-]*$` },
      telegramChatId: { $exists: false },
    }).lean();
    const candidates = rawMatches.filter((c) => normalizePhoneDigits(c.phone) === phoneTail);
    if (candidates.length === 1) {
      const target = candidates[0];
      return Customer.findOneAndUpdate(
        { id: target.id, telegramChatId: { $exists: false } },
        buildProfileUpdate(target),
        { new: true }
      ).lean();
    }
  }

  // 3. Atomic upsert on telegramChatId so concurrent confirmed orders never create duplicates
  const now = new Date();
  const newId = `c-tg-${chatId}`;
  const setOnInsert = {
    id: newId,
    name: cleanName,
    phone: cleanPhone,
    balance: 0,
    lastTx: 'Telegram customer',
    history: [],
    telegramChatId: chatId,
    source: 'telegram',
  };

  const setFields = {
    ...(userId ? { telegramUserId: userId } : {}),
    ...(username ? { telegramUsername: username } : {}),
    ...(orderSummary
      ? { lastOrderId: orderSummary.orderId, lastOrderAt: orderSummary.orderedAt }
      : {}),
  };

  try {
    const doc = await Customer.findOneAndUpdate(
      { telegramChatId: chatId },
      {
        $setOnInsert: setOnInsert,
        $set: setFields,
        ...(orderSummary
          ? {
              $inc: { orderCount: 1 },
              $push: {
                orderHistory: {
                  $each: [orderSummary],
                  $position: 0,
                  $slice: 20,
                },
              },
            }
          : {}),
      },
      { upsert: true, new: true }
    ).lean();

    // Update lastOrderId status cleanly if needed
    void now;
    return doc;
  } catch (error) {
    if (error?.code === 11000) {
      const existing = await Customer.findOne({ telegramChatId: chatId }).lean();
      if (existing) {
        if (orderSummary && existing.lastOrderId === orderSummary.orderId) return existing;
        return Customer.findOneAndUpdate(
          { id: existing.id },
          buildProfileUpdate(existing),
          { new: true }
        ).lean();
      }
    }
    throw error;
  }
}

export async function syncCustomerOrderStatus(order) {
  if (!order?.orderId || !order?.customerId) return null;
  return Customer.findOneAndUpdate(
    { id: order.customerId, 'orderHistory.orderId': order.orderId },
    { $set: { 'orderHistory.$.status': order.status } },
    { new: true }
  ).lean();
}
