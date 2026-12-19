import {
  cancelOrderQuotationOrOrder,
  confirmOrderQuotation,
  createQuotationOrder,
  getLatestOrderForChat,
  hasOrderForTelegramUpdate,
  setOrderStatusNotifier,
} from '../orders.js';
import {
  listActiveCatalog,
  lookupProductsByQuery,
  matchRequestedItemsAgainstInventory,
} from './inventory.js';
import { createOrderParser } from './orderParser.js';
import {
  CHAT_ORDER_STATUSES,
  catalogIntro,
  getShopQuery,
  latestOrderReply,
  orderInvitation,
  priceIntro,
  shopHelpReply,
  shopLanguage,
  welcomeToShop,
} from './telegramShopReplies.js';
import {
  clarifyCatalogItem, conversationPreface, createChatContext, explicitlyRequestsOrderAction,
  interpretShopQuestion, looksLikeReadOnlyFollowUp, resolveShopQuestion, singleCatalogProduct,
} from './telegramConversation.js';
import { getRepeatOrderCart } from './reorder.js';
import { customerShoppingMemory } from './customerShoppingMemory.js';
import { createPrivateChallenges, MEMORY_HELP, MEMORY_NOTICE, repeatMessage,
  repeatOrderIntent, shoppingMemoryCommand } from './telegramRepeatMemory.js';

const TELEGRAM_API_ROOT = 'https://api.telegram.org';
const MAX_SEEN_IDS = 1000;
const POLL_TIMEOUT_SEC = 25;
const BACKOFF_STEPS_MS = [2000, 5000, 10000, 30000];

const DEFAULT_TRANSITION_NOTES = new Set([
  'Order accepted by shopkeeper',
  'Order rejected by shopkeeper',
  'Order marked as completed',
]);

function redactSecret(text, secret) {
  const msg = String(text || '');
  if (!secret) return msg;
  return msg.split(secret).join('[REDACTED]');
}

function fmtINR(val) {
  const num = Number(val) || 0;
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(num)}`;
}

function buildCustomerDisplayName(from) {
  const fullName = [from?.first_name, from?.last_name]
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.trim())
    .join(' ');
  if (fullName) return fullName.slice(0, 100);
  if (typeof from?.username === 'string' && from.username.trim()) {
    return `@${from.username.trim().replace(/^@+/, '')}`.slice(0, 100);
  }
  return 'Telegram Customer';
}

function formatItemsSummary(items = []) {
  return items
    .map((item) => {
      const unit = item.unit ? ` ${item.unit}` : '';
      const pricePart =
        typeof item.subtotal === 'number' && typeof item.unitPrice === 'number'
          ? ` @ ${fmtINR(item.unitPrice)}/${item.unit || 'unit'} = ${fmtINR(item.subtotal)}`
          : '';
      return `• ${item.name} × ${item.quantity}${unit}${pricePart}`;
    })
    .join('\n');
}

export function buildQuotationTelegramMessage(order, { isReconfirmation = false } = {}) {
  const snapshot = order.quotation?.priceSnapshot || order.items || [];
  const lines = [
    isReconfirmation
      ? `Updated Order Quotation — Reconfirmation Needed (${order.orderId})`
      : `Order Summary — Order Quotation (${order.orderId})`,
  ];

  if (isReconfirmation && order.quotation?.reconfirmReason) {
    lines.push(`Notice: ${order.quotation.reconfirmReason}`);
  }

  lines.push('');
  for (const item of snapshot) {
    const unit = item.unit || 'unit';
    const avail =
      typeof item.availableStockAtQuote === 'number'
        ? ` (In stock: ${item.availableStockAtQuote})`
        : ' (In stock)';
    lines.push(
      `• ${item.name}: ${item.quantity} × ${unit} × ${fmtINR(item.unitPrice)} = ${fmtINR(item.subtotal)}${avail}`
    );
  }

  lines.push('', `Total Quotation: ${fmtINR(order.quotation?.totalAmount || 0)}`);
  if (order.notes) {
    lines.push(`Notes: ${order.notes}`);
  }
  lines.push('', 'Would you like to confirm this order?');
  if (order.quotation?.expiresAt) {
    const mins = Math.max(
      1,
      Math.round((new Date(order.quotation.expiresAt).getTime() - Date.now()) / 60000)
    );
    lines.push(`Valid for ~${mins} min. Tap Confirm Order to reserve stock and send to shopkeeper.`);
  } else {
    lines.push('Tap Confirm Order to reserve stock and send to shopkeeper.');
  }
  return lines.join('\n');
}

function buildCatalogMessage(products = [], language = 'en') {
  if (!products.length) return catalogIntro(language, true);
  const lines = [catalogIntro(language), ''];
  for (const p of products) {
    const stockNote = p.availableStock > 0 ? `In stock (${p.availableStock})` : 'Out of stock';
    lines.push(`• ${p.name} – ${p.unit} – ${fmtINR(p.sellingPrice)} [${stockNote}]`);
  }
  lines.push('', orderInvitation(language));
  return lines.join('\n');
}

function buildPriceLookupMessage(results = [], language = 'en') {
  const lines = [priceIntro(language), ''];
  for (const entry of results) {
    if (entry.status === 'not_found') {
      lines.push(`• ${entry.query}: Not available in shop catalog`);
      continue;
    }
    if (entry.status === 'inactive') {
      const p = entry.matches[0];
      lines.push(`• ${p.name} (${p.unit}): Currently unavailable`);
      continue;
    }
    for (const p of entry.matches) {
      const stockNote =
        p.availableStock > 0 ? `In stock (${p.availableStock})` : 'Out of stock';
      lines.push(`• ${p.name} (${p.unit}): ${fmtINR(p.sellingPrice)} — ${stockNote}`);
    }
  }
  lines.push('', orderInvitation(language));
  return lines.join('\n');
}

function buildStockInquiryReply(result, product, lang = 'en') {
  const labels = {
    en: {
      missing: 'Which item should I check? Send a product name, like rice or oil.',
      not_found: 'I couldn’t find that item in our catalog. Try another name or send /products.',
      ambiguous: 'Which one did you want? ',
      available: (name, price, unit) => 'Yes, ' + name + ' is in stock at ' + price + ' per ' + unit + ' pack. How much would you like? Send the quantity and I’ll prepare a quote for you to confirm.',
      unavailable: (name, price, unit) => 'Sorry, ' + name + ' is out of stock right now. The listed price is ' + price + ' per ' + unit + ' pack. Ask for a different item and I’ll check it.',
    },
    hinglish: {
      missing: 'Ji, kaunsa samaan check karun? Samaan ka naam batayein, jaise chawal ya tel.',
      not_found: 'Maaf kijiye, yeh samaan catalog mein nahi mila. Koi aur naam batayein ya /products bhejein.',
      ambiguous: 'Ji, inmein se kaunsa chahiye? ',
      available: (name, price, unit) => 'Haan ji, ' + name + ' stock mein hai. ' + unit + ' pack ka daam ' + price + ' hai. Kitna chahiye? Quantity batayein, main quote bhejunga; order aapke confirm karne par hi aage jayega.',
      unavailable: (name, price, unit) => 'Maaf kijiye ji, ' + name + ' abhi stock mein nahi hai. ' + unit + ' pack ka listed daam ' + price + ' hai. Koi aur samaan chahiye toh batayein.',
    },
    hi: {
      missing: 'जी, कौन-सा सामान देखूँ? नाम बताइए, जैसे चावल या तेल।',
      not_found: 'यह सामान हमारी सूची में नहीं मिला। कोई दूसरा नाम बताइए या /products भेजिए।',
      ambiguous: 'जी, इनमें से कौन-सा चाहिए? ',
      available: (name, price, unit) => name + ' स्टॉक में है। ' + unit + ' पैक का दाम ' + price + ' है। कितनी मात्रा चाहिए? मात्रा बताइए, पुष्टि के लिए मैं कीमत भेजूँगा।',
      unavailable: (name, price, unit) => 'माफ़ कीजिए, ' + name + ' अभी स्टॉक में नहीं है। ' + unit + ' पैक का सूची में दाम ' + price + ' है। कोई और सामान चाहिए तो बताइए।',
    },
    bn: {
      missing: 'কোন পণ্যের স্টক দেখব? চাল বা তেলের মতো একটি নাম বলুন।',
      not_found: 'পণ্যটি তালিকায় পেলাম না। অন্য নাম বলুন অথবা /products পাঠান।',
      ambiguous: 'এর মধ্যে কোনটি চান? ',
      available: (name, price, unit) => name + ' স্টকে আছে। ' + unit + ' প্যাকের দাম ' + price + '। কতটা চান? পরিমাণ বললে নিশ্চিত করার জন্য দাম পাঠাব।',
      unavailable: (name, price, unit) => 'দুঃখিত, ' + name + ' এখন স্টকে নেই। ' + unit + ' প্যাকের তালিকাভুক্ত দাম ' + price + '। অন্য কিছু চাইলে বলুন।',
    },
  }[lang] || null;
  if (!labels) return buildStockInquiryReply(result, product, 'en');
  if (result.stockMatch === 'ambiguous') {
    return labels.ambiguous + result.items.map((p) => p.name + (p.unit ? ' (' + p.unit + ')' : '')).join(', ') + '?';
  }
  if (!product) return labels[result.stockMatch === 'missing' ? 'missing' : 'not_found'];
  const render = product.availableStock > 0 ? labels.available : labels.unavailable;
  return render(product.name, fmtINR(product.sellingPrice), product.unit || 'unit');
}

function buildQuotationKeyboard(orderId) {
  return {
    inline_keyboard: [
      [
        { text: 'Confirm Order', callback_data: `confirm:${orderId}` },
        { text: 'Cancel Order', callback_data: `cancel:${orderId}` },
      ],
    ],
  };
}

function buildAvailabilityIssueMessage({ matched = [], unavailable = [] }) {
  const lines = ['Some requested items are unavailable or exceed current stock:'];
  for (const item of unavailable) {
    if (item.reason === 'not_found') {
      lines.push(`• ${item.requestedName}: Not found in shop inventory`);
    } else if (item.reason === 'inactive') {
      lines.push(`• ${item.productName || item.requestedName}: Currently unavailable`);
    } else if (item.reason === 'out_of_stock') {
      lines.push(`• ${item.productName || item.requestedName}: Out of stock (0 ${item.unit} available)`);
    } else if (item.reason === 'insufficient_stock') {
      lines.push(
        `• ${item.productName || item.requestedName}: Requested ${item.requestedQuantity} ${item.unit}, only ${item.availableStock} ${item.unit} available`
      );
    } else if (item.reason === 'unit_mismatch') {
      lines.push(
        `• ${item.productName || item.requestedName}: Sold in ${item.unit} (requested "${item.requestedUnit || item.requestedQuantity}"). Available: ${item.availableStock}`
      );
    } else if (item.reason === 'pack_mismatch') {
      lines.push(
        `• ${item.productName || item.requestedName}: Sold in ${item.unit} packs (requested "${item.requestedUnit}"). Please order in multiples of ${item.unit} or packs.`
      );
    } else {
      lines.push(`• ${item.requestedName}: Invalid quantity`);
    }
  }

  if (matched.length > 0) {
    lines.push('', 'Available items from your message:');
    for (const item of matched) {
      lines.push(
        `• ${item.name} — ${item.quantity} ${item.unit} @ ${fmtINR(item.unitPrice)}/${item.unit} (In stock: ${item.availableStockAtQuote} ${item.unit})`
      );
    }
  }

  lines.push('', 'Please reply with available items and quantities to get a quotation.');
  return lines.join('\n');
}

function buildAmbiguousProductMessage(ambiguous = []) {
  const lines = ['Please clarify which product you want:'];
  for (const entry of ambiguous) {
    const options = entry.candidates
      .map((c) => `${c.name} (${fmtINR(c.sellingPrice)}/${c.unit}, stock: ${c.availableStock})`)
      .join(', ');
    lines.push(`• "${entry.requestedName}": ${options}`);
  }
  return lines.join('\n');
}

function buildOrderReceivedMessage(order) {
  const lines = [
    `Order Request Received (${order.orderId})`,
    'Status: Pending shopkeeper confirmation',
    '',
    formatItemsSummary(order.items),
  ];
  if (order.quotation?.totalAmount > 0) {
    lines.push('', `Quoted Total: ${fmtINR(order.quotation.totalAmount)}`);
  }
  if (order.notes) {
    lines.push('', `Notes: ${order.notes}`);
  }
  lines.push('', 'We will message you once the shopkeeper reviews your order.');
  return lines.join('\n');
}

export function buildOrderStatusTelegramMessage(order) {
  if (!order) return '';
  const latest = Array.isArray(order.statusHistory) && order.statusHistory.length
    ? order.statusHistory[order.statusHistory.length - 1]
    : null;
  const customNote =
    latest?.note && !DEFAULT_TRANSITION_NOTES.has(latest.note) ? latest.note : '';

  if (
    order.status === 'awaiting_confirmation' &&
    order.customerConfirmationStatus === 'reconfirmation_required'
  ) {
    return buildQuotationTelegramMessage(order, { isReconfirmation: true });
  }

  if (order.status === 'accepted') {
    const lines = [
      `Order ${order.orderId} ACCEPTED`,
      'The shopkeeper has accepted your order request.',
      '',
      formatItemsSummary(order.quotation?.priceSnapshot?.length ? order.quotation.priceSnapshot : order.items),
    ];
    if (order.quotation?.totalAmount > 0) {
      lines.push('', `Agreed Total: ${fmtINR(order.quotation.totalAmount)}`);
    }
    if (customNote) lines.push('', `Shopkeeper note: ${customNote}`);
    return lines.join('\n');
  }

  if (order.status === 'rejected') {
    const lines = [
      `Order ${order.orderId} REJECTED`,
      'Sorry, the shopkeeper could not accept your order request. Any reserved stock has been released.',
    ];
    if (customNote) lines.push(`Reason: ${customNote}`);
    return lines.join('\n');
  }

  if (order.status === 'completed') {
    const lines = [`Order ${order.orderId} COMPLETED`, 'Thank you for shopping with us!'];
    if (customNote) lines.push(`Note: ${customNote}`);
    return lines.join('\n');
  }

  if (order.status === 'cancelled') {
    const lines = [`Order ${order.orderId} CANCELLED`, 'Your order has been cancelled.'];
    if (customNote) lines.push(`Note: ${customNote}`);
    return lines.join('\n');
  }

  return '';
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createTelegramBot({
  token = (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  fetchImpl = globalThis.fetch,
  // Phase 2 legacy hook: if provided explicitly, runs direct order creation flow
  processOrder = null,
  // Phase 3 inventory quotation dependencies
  parseMessage = null,
  interpretConversation = interpretShopQuestion,
  generateConversation = null,
  chatContext = createChatContext(),
  repeatCart = getRepeatOrderCart,
  shoppingMemory = customerShoppingMemory,
  shoppingMemoryEnabled = true,
  authorizeCallbackOrder,
  onProductDemand,
  onChat = async () => {},
  recallChat = async () => [],
  updateReminderPreference,
  memoryChallenges = createPrivateChallenges(),
  listCatalog = listActiveCatalog,
  lookupProducts = lookupProductsByQuery,
  getLatestChatOrder = getLatestOrderForChat,
  matchInventory = matchRequestedItemsAgainstInventory,
  createQuote = createQuotationOrder,
  confirmQuote = confirmOrderQuotation,
  cancelOrder = cancelOrderQuotationOrOrder,
  checkDuplicateUpdate = hasOrderForTelegramUpdate,
  registerNotifier = setOrderStatusNotifier,
  logger = console,
} = {}) {
  const cleanToken = String(token || '').trim();
  const seenUpdates = new Set();
  const seenCallbacks = new Set();
  let running = false;
  let stopController = null;
  let loopPromise = null;
  let nextOffset = undefined;

  function trackBounded(set, id) {
    if (!id || set.has(id)) return;
    set.add(id);
    if (set.size > MAX_SEEN_IDS) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
  }

  async function callApi(method, body, signal) {
    if (!cleanToken) {
      throw new Error('TELEGRAM_BOT_TOKEN is not configured.');
    }
    const res = await fetchImpl(`${TELEGRAM_API_ROOT}/bot${cleanToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload?.ok) {
      const err = new Error(
        redactSecret(payload?.description || `Telegram API ${method} failed (HTTP ${res.status}).`, cleanToken)
      );
      err.status = res.status;
      throw err;
    }
    return payload.result;
  }

  async function sendReply(chatId, text, replyToMessageId, extra = {}) {
    if (!chatId || !text || !cleanToken) return;
    const payload = {
      chat_id: chatId,
      text,
      ...(replyToMessageId ? { reply_to_message_id: Number(replyToMessageId) || replyToMessageId } : {}),
      ...extra,
    };
    try {
      await callApi('sendMessage', payload, stopController?.signal);
      void Promise.resolve().then(() => onChat({ channel: 'telegram-customer', conversationId: String(chatId), role: 'assistant', text })).catch(() => {});
    } catch (error) {
      if (error?.name !== 'AbortError') {
        logger.warn('Telegram sendMessage failed:', redactSecret(error?.message, cleanToken));
      }
    }
  }

  async function sendReminder(chatId, text) {
    if (!/^[1-9]\d{0,19}$/.test(chatId) || typeof text !== 'string' || !text.trim()) {
      throw new Error('A linked private Telegram chat and reminder text are required.');
    }
    // Return the API result and let the caller handle delivery failures.
    return callApi(
      'sendMessage',
      { chat_id: chatId, text, link_preview_options: { is_disabled: true } },
      AbortSignal.timeout(8000)
    );
  }

  async function answerCallback(callbackQueryId, text = '') {
    if (!callbackQueryId || !cleanToken) return;
    try {
      await callApi(
        'answerCallbackQuery',
        { callback_query_id: callbackQueryId, ...(text ? { text } : {}) },
        stopController?.signal
      );
    } catch (error) {
      if (error?.name !== 'AbortError') {
        logger.warn('Telegram answerCallbackQuery failed:', redactSecret(error?.message, cleanToken));
      }
    }
  }

  async function notifyOrderStatus(order) {
    if (!cleanToken || order?.source !== 'telegram' || !order?.telegram?.chatId) {
      return false;
    }
    const message = buildOrderStatusTelegramMessage(order);
    if (!message) return false;
    const extra =
      order.status === 'awaiting_confirmation' &&
      order.customerConfirmationStatus === 'reconfirmation_required'
        ? { reply_markup: buildQuotationKeyboard(order.orderId) }
        : {};
    await sendReply(order.telegram.chatId, message, order.telegram.messageId, extra);
    if (shoppingMemoryEnabled && order.status === 'completed' && (order.shopKey || 'primary') === 'primary' &&
        /^[1-9]\d{0,19}$/.test(order.telegram.chatId) && order.telegram.chatId === order.telegram.userId) {
      // Consent and category minimization are enforced again inside the gateway.
      // Never delay a completed order or its Telegram update for a Geniffy response.
      void Promise.resolve().then(() => shoppingMemory.refresh({
        chatId: order.telegram.chatId, userId: order.telegram.userId,
      })).catch(() => {});
    }
    return true;
  }

  async function handleCallbackQuery(callbackQuery, updateId) {
    const callbackId = callbackQuery?.id !== undefined ? String(callbackQuery.id) : '';
    const data = typeof callbackQuery?.data === 'string' ? callbackQuery.data.trim() : '';
    const msg = callbackQuery?.message;
    const chatId = msg?.chat?.id !== undefined ? String(msg.chat.id) : '';
    const messageId = msg?.message_id !== undefined ? String(msg.message_id) : '';

    if (!callbackId || !data || !chatId) {
      return { status: 'ignored_callback' };
    }

    if (seenCallbacks.has(callbackId) || (updateId && seenUpdates.has(updateId))) {
      await answerCallback(callbackId);
      return { status: 'duplicate_callback' };
    }
    trackBounded(seenCallbacks, callbackId);
    if (updateId) trackBounded(seenUpdates, updateId);

    const [action, orderId] = data.split(':', 2);
    if (!orderId || !['confirm', 'cancel'].includes(action)) {
      await answerCallback(callbackId, 'Unsupported action.');
      return { status: 'ignored_callback' };
    }

    if (typeof authorizeCallbackOrder === 'function') {
      const userId = String(callbackQuery?.from?.id ?? '');
      if (msg?.chat?.type !== 'private' || chatId !== userId ||
          !await authorizeCallbackOrder({ orderId, chatId, userId })) {
        await answerCallback(callbackId, 'That quotation is not available in this chat.');
        return { status: 'callback_not_owned' };
      }
    }

    if (action === 'confirm') {
      const result = await confirmQuote(orderId, { callbackId });

      if (result.outcome === 'duplicate_callback') {
        await answerCallback(callbackId);
        return { status: 'duplicate_callback' };
      }

      if (result.outcome === 'confirmed') {
        await answerCallback(callbackId, 'Order confirmed!');
        await sendReply(chatId, buildOrderReceivedMessage(result.order), messageId);
        return { status: 'confirmed', orderId: result.order.orderId };
      }

      if (result.outcome === 'price_changed') {
        await answerCallback(callbackId, 'Price updated — please reconfirm.');
        await sendReply(
          chatId,
          buildQuotationTelegramMessage(result.order, { isReconfirmation: true }),
          messageId,
          { reply_markup: buildQuotationKeyboard(result.order.orderId) }
        );
        return { status: 'price_changed', orderId: result.order.orderId };
      }

      if (result.outcome === 'expired') {
        await answerCallback(callbackId, 'Quotation expired.');
        await sendReply(
          chatId,
          `Quotation ${orderId} has expired. Please send your order message again for a fresh quotation.`,
          messageId
        );
        return { status: 'expired' };
      }

      if (result.outcome === 'insufficient_stock') {
        await answerCallback(callbackId, 'Stock changed.');
        const details = (result.stockIssues || [])
          .map((i) => `• ${i.name}: available ${i.availableStock ?? 0}${i.unit ? ` ${i.unit}` : ''}`)
          .join('\n');
        await sendReply(
          chatId,
          `Sorry, stock changed before confirmation for ${orderId}:\n${details}\n\nPlease send an updated order.`,
          messageId
        );
        return { status: 'insufficient_stock' };
      }

      await answerCallback(callbackId, 'Already updated.');
      return { status: result.outcome };
    }

    // action === 'cancel'
    const cancelRes = await cancelOrder(orderId, {
      callbackId,
      reason: 'Cancelled by customer via Telegram',
      changedBy: 'telegram-customer',
    });

    if (cancelRes.outcome === 'duplicate_callback') {
      await answerCallback(callbackId);
      return { status: 'duplicate_callback' };
    }

    if (cancelRes.outcome === 'cancelled') {
      await answerCallback(callbackId, 'Order cancelled.');
      await sendReply(
        chatId,
        `Order ${orderId} has been cancelled and any reserved stock has been released.`,
        messageId
      );
      return { status: 'cancelled', orderId };
    }

    await answerCallback(callbackId, 'Order already closed.');
    return { status: cancelRes.outcome };
  }

  async function handleUpdate(update) {
    const updateIdNum = update?.update_id;
    if (updateIdNum === undefined || updateIdNum === null) {
      return { status: 'ignored_update' };
    }
    const updateId = String(updateIdNum);

    if (update.callback_query) {
      return handleCallbackQuery(update.callback_query, updateId);
    }

    const msg = update?.message;
    if (!msg) {
      return { status: 'ignored_update' };
    }
    if (msg.from?.is_bot) {
      return { status: 'ignored_bot' };
    }

    const chatId = msg.chat?.id !== undefined ? String(msg.chat.id) : '';
    const userId = msg.from?.id !== undefined ? String(msg.from.id) : '';
    const messageId = msg.message_id !== undefined ? String(msg.message_id) : '';

    if (!chatId) {
      return { status: 'ignored_no_chat' };
    }

    if (seenUpdates.has(updateId)) {
      return { status: 'duplicate_skipped' };
    }
    trackBounded(seenUpdates, updateId);

    const alreadyStored = await checkDuplicateUpdate({ updateId, chatId, messageId });
    if (alreadyStored) {
      return { status: 'duplicate_skipped' };
    }

    const rawText = typeof msg.text === 'string'
      ? msg.text
      : typeof msg.caption === 'string'
      ? msg.caption
      : '';
    const text = rawText.trim();
    const language = shopLanguage(text);
    const shopQuery = getShopQuery(text);
    const repeat = repeatOrderIntent(text);
    const memoryCommand = shoppingMemoryCommand(text);
    const preferredCategory = /^\/prefer(?:@\w+)?\s+([\p{L} -]{2,36})\s*$/iu.exec(text)?.[1]?.trim();
    const hasPreferenceCommand = /^\/prefer(?:@\w+)?(?:\s|$)/iu.test(text);
    // Telegram always marks groups explicitly. A missing type is accepted only for historical private fixtures.
    const isPrivateSender = (msg.chat?.type === 'private' || msg.chat?.type == null) &&
      /^[1-9]\d{0,19}$/.test(chatId) && chatId === userId;
    const chatKey = isPrivateSender ? chatId : '';
    if (chatKey && text) void Promise.resolve().then(() => onChat({ channel: 'telegram-customer', conversationId: chatKey, eventId: String(updateId), role: 'user', text })).catch(() => {});
    let context = {};
    if (chatKey) {
      try { context = await chatContext.get(chatKey) || {}; } catch { /* Context is optional. */ }
    }
    const remember = async (topic, lang, product = '') => {
      if (!chatKey) return;
      try { await chatContext.set(chatKey, { topic, language: lang, product }); } catch { /* No effect on ordering. */ }
    };
    const recordDemand = async (items) => {
      if (!chatKey || typeof onProductDemand !== 'function' || !Array.isArray(items) || !items.length) return;
      const requester = msg.chat?.type === 'private' && msg.from?.is_bot === false ? {
        name: [msg.from.first_name, msg.from.last_name].filter((part) => typeof part === 'string').join(' '),
        username: msg.from.username,
      } : undefined;
      try { await onProductDemand({ chatId, updateId, items, ...(requester ? { requester } : {}) }); } catch { /* No effect on ordering. */ }
    };

    const reminderCommand = /^\/(stop|start)_reminders(?:@\w+)?$/i.exec(text);
    if (chatKey && reminderCommand && typeof updateReminderPreference === 'function') {
      const optOut = reminderCommand[1].toLowerCase() === 'stop';
      const labels = {
        en: ['Payment reminders are off for this Telegram chat.', 'Payment reminders are on for this Telegram chat.', 'This Telegram chat is not linked to a customer account yet. Confirm an order to link it.', 'I could not update reminder preferences right now. Please try again later.'],
        hinglish: ['Ji, is Telegram chat ke payment reminders band hain.', 'Ji, is Telegram chat ke payment reminders chalu hain.', 'Yeh Telegram chat abhi kisi customer account se linked nahi hai. Link karne ke liye order confirm kijiye.', 'Abhi reminder preference update nahi ho payi ji. Baad mein dobara koshish kijiye.'],
        hi: ['इस टेलीग्राम चैट के भुगतान रिमाइंडर बंद हैं।', 'इस टेलीग्राम चैट के भुगतान रिमाइंडर चालू हैं।', 'यह चैट अभी किसी ग्राहक खाते से जुड़ी नहीं है। जोड़ने के लिए ऑर्डर की पुष्टि करें।', 'अभी रिमाइंडर सेटिंग नहीं बदली जा सकी। बाद में फिर कोशिश करें।'],
        bn: ['এই টেলিগ্রাম চ্যাটে পেমেন্ট রিমাইন্ডার বন্ধ আছে।', 'এই টেলিগ্রাম চ্যাটে পেমেন্ট রিমাইন্ডার চালু আছে।', 'এই চ্যাট এখনও কোনো গ্রাহক অ্যাকাউন্টের সঙ্গে যুক্ত নয়। যুক্ত করতে একটি অর্ডার নিশ্চিত করুন।', 'এখন রিমাইন্ডার সেটিং বদলানো গেল না। পরে আবার চেষ্টা করুন।'],
      };
      const messages = labels[context.language || language] || labels.en;
      let touched;
      try {
        touched = await updateReminderPreference({ chatId, userId, optOut });
      } catch {
        await sendReply(chatId, messages[3], messageId);
        return { status: 'reminder_preference_unavailable' };
      }
      await sendReply(chatId, touched ? messages[optOut ? 0 : 1] : messages[2], messageId);
      return { status: touched ? 'reminder_preference_updated' : 'reminder_not_linked' };
    }

    if (chatKey && typeof chatContext.clear === 'function' && /^\/forget_context(?:@\w+)?$/i.test(text)) {
      try {
        await chatContext.clear(chatKey);
        await sendReply(chatId, 'I cleared your recent shop-chat context. Your orders and shop records were not changed.', messageId);
        return { status: 'context_erased' };
      } catch {
        await sendReply(chatId, 'I could not clear your recent shop-chat context right now. Please try again later.', messageId);
        return { status: 'context_erase_unavailable' };
      }
    }

    if (!text) {
      await sendReply(
        chatId,
        'Please send your order as a text message (for example: "2 kg atta, 1 L milk").',
        messageId
      );
      return { status: 'non_text' };
    }

    if (/^\/(start|help)(?:@\w+)?(?:\s|$)/i.test(text)) {
      await sendReply(
        chatId,
        welcomeToShop(msg.from, language) + (shoppingMemoryEnabled ? '\n\n' + MEMORY_HELP :
          typeof chatContext.clear === 'function' ? '\n\nUse /forget_context to clear recent shop-chat context.' : '') +
          (typeof updateReminderPreference === 'function' ? '\nUse /stop_reminders or /start_reminders to manage payment reminders.' : ''),
        messageId
      );
      return { status: 'command' };
    }

    if (/^\/products(?:@\w+)?(?:\s|$)/i.test(text)) {
      const catalog = await listCatalog();
      await remember('catalog', language);
      await sendReply(chatId, buildCatalogMessage(catalog, language), messageId);
      return { status: 'catalog_sent' };
    }

    if (shopQuery === 'greeting' && !(isPrivateSender && typeof generateConversation === 'function')) {
      await sendReply(chatId, welcomeToShop(msg.from, language), messageId);
      return { status: 'greeted' };
    }

    const customerName = buildCustomerDisplayName(msg.from);
    const telegram = {
      userId,
      chatId,
      username: typeof msg.from?.username === 'string' ? msg.from.username : '',
      firstName: typeof msg.from?.first_name === 'string' ? msg.from.first_name : '',
      lastName: typeof msg.from?.last_name === 'string' ? msg.from.last_name : '',
      messageId,
      updateId,
    };

    async function runRepeatOrder() {
      const lang = language === 'en'
        ? (/\b(?:jo|wala|wali|wapis|wapas|waps|vohi|wahi|dobara|kr do|kar do)\b/iu.test(text) ? 'hinglish' : context.language || language)
        : language;
      if (msg.chat?.type !== 'private' || !isPrivateSender) {
        await sendReply(chatId, repeatMessage('private', lang), messageId);
        return { status: 'repeat_private_only' };
      }
      if (repeat === 'review_changes') {
        await sendReply(chatId, repeatMessage('review_changes', lang), messageId);
        return { status: 'repeat_needs_review' };
      }
      const result = await repeatCart({ chatId, userId });
      if (result.status !== 'ready' || !result.inventoryCheck?.allAvailable) {
        const reply = result.status === 'unavailable' && result.inventoryCheck
          ? buildAvailabilityIssueMessage(result.inventoryCheck)
          : repeatMessage(result.status, lang);
        await sendReply(chatId, reply, messageId);
        return { status: 'repeat_' + (result.status === 'ready' ? 'unavailable' : result.status) };
      }
      const order = await createQuote({
        customerName, notes: '', telegram,
        quotationItems: result.inventoryCheck.matched, totalAmount: result.inventoryCheck.totalAmount,
      });
      await sendReply(chatId, repeatMessage('ready', lang) + '\n\n' + buildQuotationTelegramMessage(order),
        messageId, { reply_markup: buildQuotationKeyboard(order.orderId) });
      await remember('quote', lang);
      return { status: 'repeat_quotation_sent', orderId: order.orderId };
    }

    async function runShoppingMemory(command) {
      if (msg.chat?.type !== 'private' || !isPrivateSender) {
        await sendReply(chatId, 'Please message this bot directly for your personal shopping memory.', messageId);
        return { status: 'memory_private_only' };
      }
      const identity = { chatId, userId };
      const say = async (message, status) => {
        await sendReply(chatId, message, messageId);
        return { status };
      };
      const notLinked = 'Confirm an order from this private chat first to link it to the shop.';
      const erasePending = 'Memory is off, but Geniffy did not confirm deletion. To retry, send /memory_forget and confirm again.';
      const lang = language === 'en' ? context.language || language : language;
      if (command === 'memory') return say(MEMORY_HELP, 'memory_help');
      if (command === 'memory_on') {
        memoryChallenges.set(chatKey, 'enable');
        return say(MEMORY_NOTICE, 'memory_consent_requested');
      }
      if (command === 'memory_yes') {
        if (!memoryChallenges.consume(chatKey, 'enable')) return say('Send /memory_on first to review what is stored.', 'memory_no_consent');
        const result = await shoppingMemory.enable(identity);
        if (result.status === 'not_linked') return say(notLinked, 'memory_not_linked');
        if (result.status === 'erase_pending') return say(erasePending, 'memory_erase_pending');
        if (!result.enabled) return say('Shopping memory could not be enabled right now.', 'memory_unavailable');
        return say('Shopping memory is on. It learns broad categories from future completed purchases. Try /usual later, or use /memory_off any time.', 'memory_enabled');
      }
      if (command === 'memory_off') {
        memoryChallenges.clear(chatKey);
        const result = await shoppingMemory.disable(identity);
        if (result.status === 'not_linked') return say(notLinked, 'memory_not_linked');
        return say('Shopping memory is off. Nothing new will be saved or recalled. To delete the saved preference too, send /memory_forget.', 'memory_disabled');
      }
      if (command === 'memory_forget') {
        memoryChallenges.set(chatKey, 'forget');
        return say('This removes your optional shopping preference from Geniffy and turns memory off. Your shop records in MongoDB will stay. Send /memory_forget_yes to confirm.', 'memory_erase_requested');
      }
      if (command === 'memory_forget_yes') {
        if (!memoryChallenges.consume(chatKey, 'forget')) return say('Send /memory_forget first to review what will be deleted.', 'memory_no_consent');
        const result = await shoppingMemory.forget(identity);
        if (result.status === 'not_linked') return say(notLinked, 'memory_not_linked');
        if (result.erased) return say('Your shopping preference was removed and memory is off.', 'memory_forgotten');
        return say(erasePending, 'memory_erase_pending');
      }
      if (command === 'prefer') {
        if (!preferredCategory) return say('Send a product category, for example /prefer dairy. Please don’t include personal or payment details.', 'memory_help');
        const result = await shoppingMemory.setPreference(identity, preferredCategory);
        if (result.status === 'not_linked') return say(notLinked, 'memory_not_linked');
        if (result.status === 'erase_pending') return say(erasePending, 'memory_erase_pending');
        if (!result.enabled) return say('Shopping memory is off. Send /memory_on if you want to enable it.', 'memory_disabled');
        if (result.status === 'unsupported_category') return say('That category is not supported yet. Try /prefer dairy, /prefer grains, or /prefer snacks.', 'memory_unsupported');
        if (result.status === 'saved' && result.source === 'geniffy') return say('Shopping preference saved: ' + result.categoryLabel + '.', 'memory_preference_saved');
        return say('Preference recorded in the shop. Geniffy sync was not confirmed yet.', 'memory_preference_local');
      }
      let result = await shoppingMemory.recall(identity);
      if (result.status === 'not_linked') return say(notLinked, 'memory_not_linked');
      if (result.status === 'erase_pending') return say(erasePending, 'memory_erase_pending');
      if (!result.enabled) return say('Optional shopping memory is off. Use /memory_on to review it, or /repeat to repeat your last completed order without Geniffy.', 'memory_disabled');
      if (result.status === 'no_preference') {
        await shoppingMemory.refresh(identity);
        result = await shoppingMemory.recall(identity);
      }
      if (!result.enabled) return say('Shopping memory is off.', 'memory_disabled');
      if (!result.categoryLabel) return say('I don’t have a usual category for you yet. It needs a few completed purchases after opt-in. You can still use /repeat.', 'memory_no_preference');
      if (!Array.isArray(result.products) || !result.products.length) {
        return say('Your saved shopping preference: ' + result.categoryLabel + '. Ask for a product to check today’s price and stock.', 'memory_usual_sent');
      }
      const catalog = await lookupProducts(result.products.slice(0, 4));
      const valid = catalog.map((entry, i) => {
        const expected = result.products[i]?.name;
        return { ...entry, matches: Array.isArray(entry.matches)
          ? entry.matches.filter((product) => product.name === expected) : [] };
      }).filter((entry) => entry.status === 'found' && entry.matches.length > 0);
      if (!valid.length) return say('Your saved shopping preference: ' + result.categoryLabel + '. No matching products are currently listed.', 'memory_usual_sent');
      await remember('product', lang, singleCatalogProduct(valid));
      return say('Your usual category: ' + result.categoryLabel + '.\n\n' + buildPriceLookupMessage(valid, lang), 'memory_usual_sent');
    }

    function sayConversation(message, tone, lang, extra) {
      const intro = conversationPreface(tone, lang);
      return sendReply(chatId, intro ? intro + '\n' + message : message, messageId, extra);
    }

    async function runConversation(contextual, preferredLanguage) {
      let routed;
      try { routed = await interpretConversation({ text, context, language: preferredLanguage }); }
      catch { routed = null; }
      const { route, language: lang, tone } = resolveShopQuestion({
        routed, text, context, language: preferredLanguage, contextual,
      });
      if (typeof generateConversation === 'function' && ['shop_only', 'greeting', 'thanks'].includes(route)) {
        try {
          const preference = shoppingMemoryEnabled && msg.chat?.type === 'private' && isPrivateSender && shoppingMemory.conversationPreference
            ? await shoppingMemory.conversationPreference({ chatId, userId }).catch(() => null) : null;
          const memories = await Promise.race([Promise.resolve().then(() => recallChat({ channel: 'telegram-customer', conversationId: chatId, text })).catch(() => []), new Promise(resolve => setTimeout(() => resolve([]), 1000))]);
          const reply = await generateConversation({ text, context, customerName, catalog: await listCatalog(),
            memories, shoppingPreference: preference?.enabled ? preference.categoryLabel : null });
          await remember('help', lang);
          await sendReply(chatId, reply, messageId);
          return { status: 'conversation_sent' };
        } catch (error) {
          const code = ['NOT_CONFIGURED', 'UNSUPPORTED_PROVIDER', 'TIMEOUT', 'NETWORK_ERROR', 'PROVIDER_HTTP_ERROR', 'PROVIDER_BLOCKED', 'PROVIDER_INCOMPLETE', 'EMPTY_RESPONSE'].includes(error?.code) ? error.code : 'OTHER';
          logger.warn('Telegram chatbot unavailable:', code);
          await sendReply(chatId, 'Sorry ji, AI chatbot abhi available nahi hai. Please thodi der baad dobara try karein.', messageId);
          return { status: 'conversation_unavailable' };
        }
      }
      if (route === 'last_product') {
        const results = await lookupProducts([{ name: context.product }]);
        const exact = singleCatalogProduct(results);
        await remember('product', lang, exact);
        await sayConversation(buildPriceLookupMessage(results, lang), tone, lang);
        return { status: 'price_inquiry_sent' };
      }
      if (route === 'catalog') {
        const catalog = await listCatalog();
        await remember('catalog', lang);
        await sayConversation(buildCatalogMessage(catalog, lang), tone, lang);
        return { status: 'catalog_sent' };
      }
      if (route === 'status') {
        const latest = await getLatestChatOrder(chatId, { statuses: CHAT_ORDER_STATUSES });
        await remember('status', lang);
        await sayConversation(latestOrderReply(latest, lang), tone, lang);
        return latest ? { status: 'order_status_sent', orderId: latest.orderId } : { status: 'no_active_order' };
      }
      if (route === 'quote_total') {
        const latest = await getLatestChatOrder(chatId, { statuses: ['awaiting_confirmation'] });
        if (latest) {
          await remember('quote', lang);
          await sayConversation(buildQuotationTelegramMessage(latest), tone, lang,
            { reply_markup: buildQuotationKeyboard(latest.orderId) });
          return { status: 'total_sent', orderId: latest.orderId };
        }
        const noQuote = {
          en: 'There is no active quotation right now. Send an item and quantity to get a fresh quote.',
          hinglish: 'Abhi koi active quotation nahi hai ji. Naye quote ke liye samaan aur quantity bhej dijiye.',
          hi: 'अभी कोई सक्रिय कोटेशन नहीं है। नया कोटेशन पाने के लिए सामान और मात्रा भेजिए।',
          bn: 'এখন কোনো সক্রিয় কোটেশন নেই। নতুন কোটেশনের জন্য পণ্য ও পরিমাণ পাঠান।',
        };
        await sayConversation(noQuote[lang] || noQuote.en, tone, lang);
        return { status: 'no_active_quotation' };
      }
      if (route === 'clarify_product') {
        await sayConversation(clarifyCatalogItem(lang), tone, lang);
        return { status: 'clarification_required' };
      }
      if (route === 'greeting') {
        await sendReply(chatId, welcomeToShop(msg.from, lang), messageId);
        return { status: 'greeted' };
      }
      if (route !== 'shop_only') await remember('help', lang);
      await sayConversation(shopHelpReply(route === 'shop_only' ? '' : route, lang), tone, lang);
      return { status: route === 'shop_only' ? 'ignored' : 'shop_help_sent' };
    }

    try {
      if (repeat) return await runRepeatOrder();
      if (memoryCommand || hasPreferenceCommand) {
        if (shoppingMemoryEnabled) return await runShoppingMemory(memoryCommand || 'prefer');
        await sendReply(chatId, 'Shopping memory is off. You can still use /products and place an order.', messageId);
        return { status: 'memory_disabled' };
      }
      if (shopQuery === 'status') {
        if (!isPrivateSender) {
          await sendReply(chatId, shopHelpReply('private_status', language), messageId);
          return { status: 'private_status_only' };
        }
        const latest = await getLatestChatOrder(chatId, { statuses: CHAT_ORDER_STATUSES });
        await remember('status', language);
        await sendReply(chatId, latestOrderReply(latest, language), messageId);
        return latest ? { status: 'order_status_sent', orderId: latest.orderId } : { status: 'no_active_order' };
      }

      if (shopQuery) {
        await remember('help', language);
        await sendReply(chatId, shopHelpReply(shopQuery, language), messageId);
        return { status: 'shop_help_sent' };
      }

      // Optional Phase 2 override path (used by legacy tests)
      if (typeof processOrder === 'function') {
        const result = await processOrder({ text, customerName, telegram });

        if (result.outcome === 'created' && result.order) {
          await sendReply(chatId, buildOrderReceivedMessage(result.order), messageId);
          return { status: 'created', orderId: result.order.orderId };
        }
        if (result.outcome === 'clarification_required') {
          await sendReply(
            chatId,
            result.clarificationQuestion ||
              'Please share the exact product name and quantity for your order.',
            messageId
          );
          return { status: 'clarification_required' };
        }
        await sendReply(
          chatId,
          'Please send product names and quantities to place an order (for example: "1 kg chini, 2 packet Maggi").',
          messageId
        );
        return { status: 'ignored' };
      }

      // Context only keeps the name of a verified catalog product, never raw chat history.
      // In a group, don't send conversational questions to the model or disclose order details.
      if (isPrivateSender && looksLikeReadOnlyFollowUp(text, context)) {
        return await runConversation(true, language === 'en' ? context.language || language : language);
      }

      // Phase 3 Inventory + Quotation + Inline Confirmation flow
      const activeParse =
        typeof parseMessage === 'function'
          ? parseMessage
          : (msgText) => createOrderParser().parseMessage(msgText);

      let parsed;
      try {
        parsed = await activeParse(text, { context: isPrivateSender ? context : {} });
      } catch (error) {
        if (!isPrivateSender || !['INCOMPLETE_AI_OUTPUT','MALFORMED_AI_OUTPUT','AI_NOT_CONFIGURED','NOT_CONFIGURED','UNSUPPORTED_PROVIDER','TIMEOUT','NETWORK_ERROR','PROVIDER_HTTP_ERROR'].includes(error?.code)) throw error;
        return await runConversation(false, language === 'en' ? context.language || language : language);
      }
      const responseLanguage = shopLanguage(text, parsed.language);

      if (parsed.intent === 'browse_catalog') {
        const catalog = await listCatalog();
        await remember('catalog', responseLanguage);
        await sendReply(chatId, buildCatalogMessage(catalog, responseLanguage), messageId);
        return { status: 'catalog_sent' };
      }

      if (parsed.intent === 'stock_inquiry') {
        if (!isPrivateSender) {
          await sendReply(chatId, shopHelpReply('private_status', responseLanguage), messageId);
          return { status: 'private_status_only' };
        }
        const candidate = parsed.stockMatch === 'found' ? parsed.items?.[0] : null;
        const rows = candidate ? await lookupProducts([{ name: candidate.name }]) : [];
        const exact = rows.flatMap((row) => row.status === 'found' ? row.matches || [] : [])
          .filter((product) => product.name === candidate?.name &&
            (!candidate.productId || product.productId === candidate.productId) &&
            Number.isFinite(product.availableStock) && Number.isFinite(product.sellingPrice) && product.sellingPrice >= 0);
        const product = exact.length === 1 ? exact[0] : null;
        if (parsed.stockMatch === 'not_found') await recordDemand(parsed.demandItems);
        if (product?.availableStock > 0) {
          await remember('product', responseLanguage, product.name);
        } else {
          await remember('help', responseLanguage);
        }
        await sendReply(chatId, buildStockInquiryReply(parsed, product, responseLanguage), messageId);
        return { status: 'stock_inquiry_sent' };
      }

      if (parsed.intent === 'price_inquiry') {
        const results = await lookupProducts(parsed.items);
        await recordDemand(results.filter((entry) => entry.status === 'not_found' || entry.status === 'inactive')
          .map((entry) => ({ name: entry.query, reason: 'unknown_product' })));
        await remember('product', responseLanguage, singleCatalogProduct(results));
        await sendReply(chatId, buildPriceLookupMessage(results, responseLanguage), messageId);
        return { status: 'price_inquiry_sent' };
      }

      if (parsed.intent === 'check_total') {
        if (!isPrivateSender) {
          await sendReply(chatId, shopHelpReply('private_status', responseLanguage), messageId);
          return { status: 'private_status_only' };
        }
        const latest = await getLatestChatOrder(chatId, { statuses: ['awaiting_confirmation'] });
        if (!latest) {
          await sendReply(
            chatId,
            'You do not have an active quotation right now. Send your item list to get a quotation.',
            messageId
          );
          return { status: 'no_active_quotation' };
        }
        await sendReply(
          chatId,
          buildQuotationTelegramMessage(latest),
          messageId,
          { reply_markup: buildQuotationKeyboard(latest.orderId) }
        );
        await remember('quote', responseLanguage);
        return { status: 'total_sent', orderId: latest.orderId };
      }

      if (parsed.intent === 'confirm_order') {
        if (!isPrivateSender || !explicitlyRequestsOrderAction(text, parsed.intent)) {
          await sendReply(chatId, isPrivateSender
            ? 'Please use Confirm Order on your quotation to confirm it.'
            : shopHelpReply('private_status', responseLanguage), messageId);
          return { status: 'explicit_confirmation_required' };
        }
        const latest = await getLatestChatOrder(chatId, { statuses: ['awaiting_confirmation'] });
        if (!latest) {
          await sendReply(
            chatId,
            'There is no active quotation to confirm (it may have expired or already been confirmed). Send your order items again to get a fresh quotation.',
            messageId
          );
          return { status: 'no_active_quotation' };
        }
        const confirmRes = await confirmQuote(latest.orderId);
        if (confirmRes.outcome === 'confirmed') {
          await sendReply(chatId, buildOrderReceivedMessage(confirmRes.order), messageId);
          return { status: 'confirmed', orderId: confirmRes.order.orderId };
        }
        if (confirmRes.outcome === 'price_changed') {
          await sendReply(
            chatId,
            buildQuotationTelegramMessage(confirmRes.order, { isReconfirmation: true }),
            messageId,
            { reply_markup: buildQuotationKeyboard(confirmRes.order.orderId) }
          );
          return { status: 'price_changed', orderId: confirmRes.order.orderId };
        }
        if (confirmRes.outcome === 'expired') {
          await sendReply(
            chatId,
            `Quotation ${latest.orderId} has expired. Please send your order items again for a fresh quotation.`,
            messageId
          );
          return { status: 'expired' };
        }
        if (confirmRes.outcome === 'insufficient_stock') {
          await sendReply(
            chatId,
            `Sorry, stock changed for ${latest.orderId} before confirmation. Please send an updated order.`,
            messageId
          );
          return { status: 'insufficient_stock' };
        }
        await sendReply(chatId, `Order ${latest.orderId} is already ${confirmRes.order?.status || 'updated'}.`, messageId);
        return { status: confirmRes.outcome };
      }

      if (parsed.intent === 'cancel_order') {
        if (!isPrivateSender || !explicitlyRequestsOrderAction(text, parsed.intent)) {
          await sendReply(chatId, isPrivateSender
            ? 'Please use Cancel Order on your quotation if you want to cancel it.'
            : shopHelpReply('private_status', responseLanguage), messageId);
          return { status: 'explicit_cancellation_required' };
        }
        const latest = await getLatestChatOrder(chatId, {
          statuses: ['awaiting_confirmation', 'pending'],
        });
        if (!latest) {
          await sendReply(chatId, 'You do not have an active quotation or pending order to cancel.', messageId);
          return { status: 'no_active_order' };
        }
        const cancelRes = await cancelOrder(latest.orderId, {
          reason: 'Cancelled by customer via Telegram message',
          changedBy: 'telegram-customer',
        });
        if (cancelRes.outcome === 'cancelled') {
          await sendReply(
            chatId,
            `Order ${latest.orderId} has been cancelled and any reserved stock has been released.`,
            messageId
          );
          return { status: 'cancelled', orderId: latest.orderId };
        }
        await sendReply(chatId, `Order ${latest.orderId} could not be cancelled (${cancelRes.outcome}).`, messageId);
        return { status: cancelRes.outcome };
      }

      if (parsed.intent === 'not_an_order') {
        if (isPrivateSender) return await runConversation(false, responseLanguage);
        await sendReply(chatId, shopHelpReply('', responseLanguage), messageId);
        return { status: 'ignored' };
      }

      if (parsed.intent === 'needs_clarification') {
        await recordDemand(parsed.demandItems);
        let product = '';
        if (Array.isArray(parsed.items) && parsed.items.length) {
          const candidates = await lookupProducts(parsed.items);
          product = singleCatalogProduct(candidates);
          await recordDemand(candidates.filter((entry) => entry.status === 'not_found' || entry.status === 'inactive')
            .map((entry) => ({ name: entry.query, reason: 'unknown_product' })));
        }
        await remember(product ? 'product' : 'help', responseLanguage, product);
        await sendReply(
          chatId,
          parsed.clarificationQuestion ||
            'Please share the exact product name and quantity for your order.',
          messageId
        );
        return { status: 'clarification_required' };
      }

      const inventoryCheck = await matchInventory(parsed.items);

      if (inventoryCheck.ambiguous.length > 0) {
        await sendReply(chatId, buildAmbiguousProductMessage(inventoryCheck.ambiguous), messageId);
        return { status: 'clarification_required' };
      }

      if (!inventoryCheck.allAvailable) {
        const outOfStock = (inventoryCheck.unavailable || [])
          .filter((item) => ['out_of_stock', 'not_found', 'inactive'].includes(item.reason) && (item.productName || item.requestedName))
          .map((item) => ({
            name: item.productName || item.requestedName, quantity: String(item.requestedQuantity ?? ''),
            unit: item.unit || '', reason: item.reason === 'out_of_stock' ? 'out_of_stock' : 'unknown_product',
          }));
        await recordDemand(outOfStock);
        const detail = buildAvailabilityIssueMessage(inventoryCheck);
        const intro = { hinglish: 'Ji, maine stock aur pack size check kiya.', hi: 'जी, मैंने स्टॉक और पैक का आकार देख लिया है।', bn: 'স্টক আর প্যাকের মাপ দেখে জানাচ্ছি।' };
        const localized = typeof onProductDemand === 'function' && intro[responseLanguage]
          ? intro[responseLanguage] + '\n\n' + detail : detail;
        await sendReply(chatId, localized, messageId);
        return { status: 'unavailable' };
      }

      const quotationOrder = await createQuote({
        customerName,
        notes: parsed.notes,
        telegram,
        quotationItems: inventoryCheck.matched,
        totalAmount: inventoryCheck.totalAmount,
      });

      await sendReply(
        chatId,
        buildQuotationTelegramMessage(quotationOrder),
        messageId,
        { reply_markup: buildQuotationKeyboard(quotationOrder.orderId) }
      );

      await remember('quote', responseLanguage);
      return { status: 'quotation_sent', orderId: quotationOrder.orderId };
    } catch (error) {
      if (memoryCommand || hasPreferenceCommand) {
        await sendReply(chatId, 'Shopping memory is temporarily unavailable. You can still order normally by sending the items and quantities.', messageId);
        return { status: 'memory_unavailable' };
      }
      if (error?.statusCode === 409) {
        await sendReply(
          chatId,
          'We already received this order request.',
          messageId
        );
        return { status: 'duplicate_rejected' };
      }

      logger.error(
        'Failed to process Telegram order message:',
        redactSecret(error?.message || 'unknown error', cleanToken)
      );
      await sendReply(
        chatId,
        'Sorry, we could not understand that order right now. Please reply with clear item names and quantities.',
        messageId
      );
      return { status: 'error' };
    }
  }

  async function pollLoop() {
    let errorCount = 0;

    while (running && !stopController.signal.aborted) {
      try {
        const updates = await callApi(
          'getUpdates',
          {
            ...(nextOffset !== undefined ? { offset: nextOffset } : {}),
            timeout: POLL_TIMEOUT_SEC,
            allowed_updates: ['message', 'callback_query'],
          },
          stopController.signal
        );

        errorCount = 0;
        if (Array.isArray(updates)) {
          for (const update of updates) {
            if (!running || stopController.signal.aborted) break;
            await handleUpdate(update);
            if (typeof update?.update_id === 'number') {
              nextOffset = update.update_id + 1;
            }
          }
        }
      } catch (error) {
        if (error?.name === 'AbortError' || !running || stopController.signal.aborted) {
          break;
        }
        const waitMs = BACKOFF_STEPS_MS[Math.min(errorCount, BACKOFF_STEPS_MS.length - 1)];
        errorCount += 1;
        logger.warn(
          `Telegram polling error (${redactSecret(error?.message || 'unknown', cleanToken)}). Retrying in ${waitMs / 1000}s.`
        );
        await sleep(waitMs, stopController.signal);
      }
    }
  }

  return {
    isConfigured: () => Boolean(cleanToken),
    isRunning: () => running,
    handleUpdate,
    resetFailedUpdate(update) {
      seenUpdates.delete(String(update?.update_id ?? ''));
      if (update?.callback_query?.id) seenCallbacks.delete(String(update.callback_query.id));
    },
    notifyOrderStatus,
    sendReminder,
    start() {
      if (!cleanToken) {
        logger.log('Telegram bot disabled: TELEGRAM_BOT_TOKEN is not configured.');
        return false;
      }
      if (running) return true;
      running = true;
      stopController = new AbortController();
      registerNotifier(notifyOrderStatus);
      loopPromise = pollLoop();
      logger.log('Telegram incoming order listener started (long polling).');
      return true;
    },
    async stop() {
      if (!running) return;
      running = false;
      registerNotifier(null);
      stopController?.abort();
      if (loopPromise) {
        await loopPromise.catch(() => {});
        loopPromise = null;
      }
      logger.log('Telegram incoming order listener stopped.');
    },
  };
}
