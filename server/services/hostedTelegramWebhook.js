import { createHash, timingSafeEqual } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Customer } from '../models/Customer.js';
import { Order } from '../models/Order.js';
import { createHostedCatalogParser } from './hostedTelegramCatalog.js';
import { createOrderParser } from './orderParser.js';
import { correctTelegramProductNames } from './telegramProductSpelling.js';
import { generateShopConversation, interpretShopQuestion } from './telegramConversation.js';
import { createLlmProvider } from './llmProvider.js';
import { Geniffy } from 'geniffy';
import { createCustomerShoppingMemory } from './customerShoppingMemory.js';
import { createHostedTelegramContext, createHostedTelegramReceipts } from './hostedTelegramContext.js';
import express from 'express';
import { createTelegramBot } from './telegramBot.js';
import { listActiveCatalog, lookupProductsByQuery } from './inventory.js';
import { setOrderStatusNotifier } from '../orders.js';

const SYNTHETIC_CHAT_ID = '9007199254740990'; // Outside Telegram's current 52-bit chat ID range.
const SYNTHETIC_NAME = 'Telegram Customer';
const CHAT_ID = /^[1-9]\d{0,15}$/;
const SECRET = /^[A-Za-z0-9_-]{32,256}$/;
const TOKEN = /^\d+:[A-Za-z0-9_-]{20,100}$/;
const ORDER_REFERENCE = /^ORD-[A-Z0-9-]{3,60}$/i;
const digest = (value) => createHash('sha256').update(value).digest();
const normalized = (value) => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const quantities = /^(?<qty>\d{1,3}(?:\.\d{1,3})?)\s*(?:(?<unit>kg|g|gm|ml|l|litre|gram|pieces?|packets?|packs?|bottles?)\s+)?(?<name>[\p{L}\p{M}\d -]{1,90})$/iu;

export function createCatalogDemoParser({ listCatalog = listActiveCatalog } = {}) {
  return async (input) => {
    const text = normalized(input);
    const empty = { items: [], notes: '', language: 'en' };
    if (text === 'total' || text === 'total bill') return { ...empty, intent: 'check_total' };
    if (text === 'confirm order') return { ...empty, intent: 'confirm_order' };
    if (text === 'cancel order') return { ...empty, intent: 'cancel_order' };
    if (/^(?:show )?(?:products|catalog|products dikhao)$/.test(text)) return { ...empty, intent: 'browse_catalog' };

    const parts = text.split(/\s*(?:,|\+|\band\b|\baur\b)\s*/u).filter(Boolean);
    const clarify = {
      ...empty, intent: 'needs_clarification',
      clarificationQuestion: 'Use a catalog item and quantity, for example: “2 kg rice”. Send /products for current items and stock.',
    };
    if (text.length > 500 || !parts.length || parts.length > 6) return clarify;

    const catalog = await listCatalog();
    const matches = (term) => catalog.filter((product) =>
      [product.name, ...(product.aliases || [])].some((label) => normalized(label) === normalized(term))
    );
    const priceQuery = /^(?:price of|how much is)\s+([\p{L}\p{M}\d -]{1,90})\??$|^([\p{L}\p{M}\d -]{1,90})\s+(?:price|ka (?:price|rate))\??$/iu.exec(text);
    if (priceQuery) {
      const hit = matches(priceQuery[1] || priceQuery[2]);
      if (!hit.length) return clarify;
      return { ...empty, intent: 'price_inquiry', items: [{ name: hit[0].name }] };
    }

    const items = [];
    for (const part of parts) {
      const item = quantities.exec(part)?.groups;
      if (!item || !(Number(item.qty) > 0)) return clarify;
      const found = matches(item.name);
      if (found.length !== 1) return clarify;
      items.push({ name: found[0].name, quantity: item.qty, unit: item.unit || '' });
    }
    return { ...empty, intent: 'create_order', items };
  };
}

function trustedUpdate(raw, { production, allowedChat }) {
  if (!raw || !Number.isSafeInteger(raw.update_id) || raw.update_id < 0) return null;
  const callback = raw.callback_query;
  if (callback && raw.message) return null;
  const message = callback ? callback.message : raw.message;
  const sender = callback ? callback.from : message?.from;
  const actualChat = String(message?.chat?.id ?? '');
  if (!sender || sender.is_bot !== false || message?.chat?.type !== 'private' ||
      !CHAT_ID.test(actualChat) || Number(actualChat) >= 2 ** 52 ||
      String(sender.id) !== actualChat || (!production && actualChat !== allowedChat) ||
      !Number.isSafeInteger(message.message_id) || message.message_id <= 0) return null;

  const cleanName = (value) => typeof value === 'string'
    ? value.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 70) : '';
  const target = production ? actualChat : SYNTHETIC_CHAT_ID;
  const chat = { type: 'private', id: target };
  const from = production ? {
    id: target, is_bot: false,
    first_name: cleanName(sender.first_name) || 'Telegram Customer',
    last_name: cleanName(sender.last_name),
    username: typeof sender.username === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(sender.username) ? sender.username : '',
    language_code: typeof sender.language_code === 'string' && /^[a-z]{2}(?:-[A-Za-z]{2})?$/.test(sender.language_code)
      ? sender.language_code : '',
  } : { id: target, is_bot: false, first_name: SYNTHETIC_NAME };
  if (callback) {
    if (typeof callback.id !== 'string' || callback.id.length < 1 || callback.id.length > 128 ||
        typeof callback.data !== 'string' || !/^(?:confirm|cancel):ORD-[A-Z0-9-]{3,60}$/i.test(callback.data)) return null;
    return { chatId: target, update: { update_id: raw.update_id, callback_query: {
      id: callback.id, data: callback.data, from, message: { chat, message_id: message.message_id },
    } } };
  }
  return { chatId: target, update: { update_id: raw.update_id, message: {
    chat, from, message_id: message.message_id,
    text: typeof message.text === 'string' ? message.text : '',
  } } };
}

export function stripHostedTelegramFields(input) {
  if (Array.isArray(input)) return input.map(stripHostedTelegramFields);
  if (input === null || typeof input !== 'object') return input;
  if (typeof input.toObject === 'function') return stripHostedTelegramFields(input.toObject());
  if (input instanceof Date || typeof input.toJSON === 'function') return input;
  const walkInSeed = input.id === 'demo-customer';
  const telegramSeed = input.telegramChatId === SYNTHETIC_CHAT_ID ||
    input.telegram?.chatId === SYNTHETIC_CHAT_ID;
  return Object.fromEntries(Object.entries(input)
    .filter(([key]) => !/^telegram/i.test(key))
    .map(([key, value]) => {
      if (walkInSeed && key === 'name' && value === 'Demo Customer') return [key, 'Walk-in Customer'];
      if (walkInSeed && key === 'lastTx' && value === 'Synthetic demo account') return [key, 'Sample account opened'];
      if (telegramSeed && (key === 'name' || key === 'customerName') && value === 'Demo Telegram Customer') {
        return [key, SYNTHETIC_NAME];
      }
      return [key, stripHostedTelegramFields(value)];
    }));
}

export function createHostedTelegramWebhook({
  mode = 'sample',
  env = process.env,
  fetchImpl = globalThis.fetch,
  botFactory = createTelegramBot,
  registerNotifier = setOrderStatusNotifier,
  listCatalog = listActiveCatalog,
  lookupCatalogProducts = lookupProductsByQuery,
  loadShop = async () => null,
  onProductDemand,
  onChat = async () => {},
  recallChat = async () => [],
  updateReminderPreference = async ({ chatId, userId, optOut }) => {
    const result = await Customer.updateOne(
      { telegramChatId: chatId, telegramUserId: userId },
      { $set: { telegramReminderOptOut: optOut } },
    );
    return result.matchedCount === 1;
  },
  contextStore,
  receiptStore,
  ownsOrder = ({ orderId, chatId }) => Order.exists({
    orderId, shopKey: 'primary', source: 'telegram',
    'telegram.chatId': chatId, 'telegram.userId': chatId,
  }),
  knownCustomer = ({ customerId, chatId }) => Customer.exists({
    id: customerId, telegramChatId: chatId, telegramUserId: chatId,
  }),
} = {}) {
  if (mode !== 'sample' && mode !== 'production') throw new Error('Unsupported hosted Telegram mode.');
  const production = mode === 'production';
  if (env[production ? 'TELEGRAM_WEBHOOK_ENABLED' : 'DEMO_TELEGRAM_WEBHOOK_ENABLED'] !== '1') return null;
  const allowedChat = production ? '' : String(env.DEMO_TELEGRAM_CHAT_ID || '').trim();
  const secret = String(env[production ? 'TELEGRAM_WEBHOOK_SECRET' : 'DEMO_TELEGRAM_WEBHOOK_SECRET'] || '');
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!SECRET.test(secret) || !TOKEN.test(token) || (!production && !CHAT_ID.test(allowedChat))) {
    throw new Error(production
      ? 'Hosted Telegram requires valid TELEGRAM_WEBHOOK_SECRET and TELEGRAM_BOT_TOKEN.'
      : 'Hosted Telegram webhook requires a valid DEMO_TELEGRAM_CHAT_ID, DEMO_TELEGRAM_WEBHOOK_SECRET and TELEGRAM_BOT_TOKEN.');
  }
  if (!production && Number(allowedChat) >= 2 ** 52) {
    throw new Error('Hosted DEMO_TELEGRAM_CHAT_ID must be a private Telegram user Chat ID.');
  }
  const expected = digest(secret);
  const apiRoot = 'https://api.telegram.org/bot' + token + '/';
  const inbound = express.Router();
  const scope = new AsyncLocalStorage();
  const active = new Set();
  const perChat = new Map();
  const receipts = production ? receiptStore || createHostedTelegramReceipts({ key: token }) : null;
  const fallbackParser = production ? createHostedCatalogParser({ listCatalog }) : null;
  let globalStart = 0, globalCount = 0;

  function limit(chatId) {
    if (!production) return true;
    const now = Date.now();
    if (now - globalStart >= 60_000) {
      globalStart = now;
      globalCount = 0;
      perChat.clear();
    }
    const count = perChat.get(chatId) || 0;
    if (count >= 16 || globalCount >= 120) return false;
    perChat.set(chatId, count + 1);
    globalCount += 1;
    return true;
  }

  async function relay(url, options) {
    const method = String(url).startsWith(apiRoot) ? String(url).slice(apiRoot.length) : '';
    if (method !== 'sendMessage' && method !== 'answerCallbackQuery') {
      throw new Error('Unsupported hosted Telegram API method.');
    }
    const body = JSON.parse(options.body);
    if (method === 'sendMessage') {
      const destination = String(body.chat_id);
      if (!production && destination !== SYNTHETIC_CHAT_ID) throw new Error('Unexpected Telegram destination.');
      if (production && destination !== scope.getStore()) throw new Error('Unexpected Telegram destination.');
      body.chat_id = production ? destination : allowedChat;
      body.link_preview_options = { is_disabled: true };
    } else if (production && !scope.getStore()) {
      throw new Error('Telegram callback outside private chat.');
    }
    const response = await fetchImpl(url, { ...options, body: JSON.stringify(body), signal: AbortSignal.timeout(6500) });
    if (production && method === 'sendMessage' && response.ok && typeof body.text === 'string') {
      void Promise.resolve().then(() => onChat({ channel: 'telegram-customer', conversationId: body.chat_id, role: 'assistant', text: body.text })).catch(() => {});
    }
    return response;
  }

  const assistantKey = String(env.GENIFFY_ASSISTANT_API_KEY || '').trim();
  const customerMemoryEnabled = production && env.GENIFFY_CUSTOMER_MEMORY_ENABLED === '1' && Boolean(assistantKey);
  const customerMemoryClient = customerMemoryEnabled ? new Geniffy({apiKey:assistantKey,timeout:3000,maxRetries:0}) : null;
  const bot = botFactory({
    token,
    fetchImpl: relay,
    listCatalog,
    recallChat,
    parseMessage: production
      ? async (text, options) => {
        try {
          const parsed = await createOrderParser({ env }).parseMessage(text, options);
          // A short quantity-only reply must use the already verified product and
          // the actual quantity in the message, never a model-invented value.
          if (options?.context?.topic === 'product' && /^(?:(?:haan|han|haa|yes|ji|हाँ|हां|जी)[,\s]+)?[\s\d०-९০-৯.]+(?:kg|kilo|किलो|किग्रा|g|gram|ग्राम|l|litre|लीटर|ml|packet|पैकेट|piece|पीस)?\s*(?:चाहिए|दे दो|chahiye|de do)?[.!?]*$/iu.test(text.trim())) {
            const contextual = await fallbackParser(text, options);
            return contextual;
          }
          return await correctTelegramProductNames(parsed, { lookupProducts: lookupCatalogProducts, listCatalog, provider: createLlmProvider({ env }), message: text });
        }
        catch (error) {
          const code = ['AI_NOT_CONFIGURED', 'NOT_CONFIGURED', 'UNSUPPORTED_PROVIDER', 'TIMEOUT', 'NETWORK_ERROR', 'PROVIDER_HTTP_ERROR', 'PROVIDER_BLOCKED', 'PROVIDER_INCOMPLETE', 'EMPTY_RESPONSE', 'MALFORMED_AI_OUTPUT', 'INCOMPLETE_AI_OUTPUT'].includes(error?.code) ? error.code : 'OTHER';
          console.warn('Telegram order AI unavailable; using catalog fallback:', code);
          return fallbackParser(text, options);
        }
      }
      : createCatalogDemoParser({ listCatalog }),
    interpretConversation: production
      ? (input) => interpretShopQuestion({ ...input, provider: createLlmProvider({ env }) })
      : async () => null,
    ...(production ? { generateConversation: async (input) => {
      const shop = await loadShop();
      return generateShopConversation({ ...input, shopName: shop?.shopName, provider: createLlmProvider({ env }) });
    } } : {}),
    shoppingMemoryEnabled: customerMemoryEnabled,
    ...(customerMemoryClient ? { shoppingMemory: createCustomerShoppingMemory({getClient: () => customerMemoryClient}) } : {}),
    ...(production ? {
      chatContext: contextStore || createHostedTelegramContext({ key: token }),
      authorizeCallbackOrder: ownsOrder,
      onProductDemand,
      updateReminderPreference,
    } : {}),
    logger: { log() {}, error() {}, warn(message, code) {
      if (production && message === 'Telegram chatbot unavailable:') console.warn(message, code);
    } },
  });

  inbound.post('/', (req, res, next) => {
    const value = req.get('X-Telegram-Bot-Api-Secret-Token');
    const valid = typeof value === 'string' && value.length <= 256;
    const matched = timingSafeEqual(expected, digest(valid ? value : ''));
    if (!valid || !matched) return res.status(403).json({ ok: false });
    if (!req.is('application/json')) return res.status(415).json({ ok: false });
    return next();
  }, express.json({ limit: '32kb' }), async (req, res) => {
    const supplied = trustedUpdate(req.body, { production, allowedChat });
    if (!supplied) return res.json({ ok: true });
    const { chatId, update } = supplied;
    if (active.has(chatId) || active.size >= (production ? 8 : 1)) {
      res.set('Retry-After', '2');
      return res.status(503).json({ ok: false });
    }
    if (!limit(chatId)) {
      // Drop bursts rather than asking Telegram to keep retrying an abusive chat.
      return res.json({ ok: true });
    }
    active.add(chatId);
    if (production && update.message?.text) void Promise.resolve().then(() => onChat({ channel: 'telegram-customer', conversationId: chatId, eventId: String(update.update_id), role: 'user', text: update.message.text })).catch(() => {});
    let claimed = false;
    try {
      if (receipts) {
        claimed = await receipts.claim(update.update_id);
        if (!claimed) return res.json({ ok: true });
      }
      await scope.run(chatId, () => bot.handleUpdate(update));
      return res.json({ ok: true });
    } catch {
      if (claimed) {
        await receipts.release(update.update_id).catch(() => {});
        bot.resetFailedUpdate?.(update);
      }
      return res.status(503).json({ ok: false });
    } finally {
      active.delete(chatId);
    }
  });
  inbound.use((error, _req, res, _next) => res
    .status(error?.type === 'entity.too.large' ? 413 : 400).json({ ok: false }));

  const labels = Object.freeze({
    accepted: 'Accepted by the shop.',
    rejected: 'Not accepted by the shop.',
    completed: 'Completed. Thank you for shopping with us!',
    cancelled: 'Cancelled.',
    awaiting_confirmation: 'The price changed. Send "total" to view the new quotation and confirm again.',
  });
  async function notifyStatus(order) {
    const chatId = order?.telegram?.chatId;
    if (order?.source !== 'telegram' || order.telegram?.userId !== chatId ||
        !ORDER_REFERENCE.test(order.orderId || '') || !Object.hasOwn(labels, order.status) ||
        (production ? (!CHAT_ID.test(chatId) || Number(chatId) >= 2 ** 52) : chatId !== SYNTHETIC_CHAT_ID)) return false;
    if (production && (!order.customerId || !await knownCustomer({ customerId: order.customerId, chatId }))) return false;
    // A dashboard status change does not relay arbitrary custom notes.
    const response = await scope.run(chatId, () => relay(apiRoot + 'sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: 'Order ' + order.orderId + ': ' + labels[order.status] }),
    }));
    if (!response.ok) return false;
    const body = await response.json().catch(() => null);
    return body?.ok === true;
  }

  return {
    router: inbound,
    attachStatusNotifier() {
      registerNotifier((order) => notifyStatus(order).catch(() => false));
    },
  };
}
