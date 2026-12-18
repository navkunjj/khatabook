import { createHash, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { createTelegramBot } from './telegramBot.js';
import { listActiveCatalog } from './inventory.js';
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

function trustedOwnerUpdate(raw, allowedChat) {
  if (!raw || !Number.isSafeInteger(raw.update_id) || raw.update_id < 0) return null;
  const callback = raw.callback_query;
  if (callback && raw.message) return null;
  const message = callback ? callback.message : raw.message;
  const sender = callback ? callback.from : message?.from;
  if (!sender || sender.is_bot !== false || message?.chat?.type !== 'private' ||
      String(sender.id) !== allowedChat || String(message.chat.id) !== allowedChat ||
      !Number.isSafeInteger(message.message_id) || message.message_id <= 0) return null;

  // Never carry original names, usernames, phone numbers, or chat/user IDs into database writes.
  const chat = { type: 'private', id: SYNTHETIC_CHAT_ID };
  const from = { id: SYNTHETIC_CHAT_ID, is_bot: false, first_name: SYNTHETIC_NAME };
  if (callback) {
    if (typeof callback.id !== 'string' || callback.id.length < 1 || callback.id.length > 128 ||
        typeof callback.data !== 'string' || !/^(?:confirm|cancel):ORD-[A-Z0-9-]{3,60}$/i.test(callback.data)) return null;
    return { update_id: raw.update_id, callback_query: {
      id: callback.id, data: callback.data, from, message: { chat, message_id: message.message_id },
    } };
  }
  return { update_id: raw.update_id, message: {
    chat, from, message_id: message.message_id,
    text: typeof message.text === 'string' ? message.text.slice(0, 500) : '',
  } };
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
  env = process.env,
  fetchImpl = globalThis.fetch,
  botFactory = createTelegramBot,
  registerNotifier = setOrderStatusNotifier,
  listCatalog = listActiveCatalog,
} = {}) {
  if (env.DEMO_TELEGRAM_WEBHOOK_ENABLED !== '1') return null;
  const allowedChat = String(env.DEMO_TELEGRAM_CHAT_ID || '').trim();
  const secret = String(env.DEMO_TELEGRAM_WEBHOOK_SECRET || '');
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!CHAT_ID.test(allowedChat) || !SECRET.test(secret) || !TOKEN.test(token)) {
    throw new Error('Hosted Telegram webhook requires a valid DEMO_TELEGRAM_CHAT_ID, DEMO_TELEGRAM_WEBHOOK_SECRET and TELEGRAM_BOT_TOKEN.');
  }
  if (Number(allowedChat) >= 2 ** 52) {
    throw new Error('Hosted DEMO_TELEGRAM_CHAT_ID must be a private Telegram user Chat ID.');
  }
  const expected = digest(secret);
  const apiRoot = 'https://api.telegram.org/bot' + token + '/';
  const inbound = express.Router();
  let inFlight = false;

  async function relay(url, options) {
    const method = String(url).startsWith(apiRoot) ? String(url).slice(apiRoot.length) : '';
    if (method !== 'sendMessage' && method !== 'answerCallbackQuery') {
      throw new Error('Unsupported demo Telegram API method.');
    }
    const body = JSON.parse(options.body);
    if (method === 'sendMessage') {
      if (String(body.chat_id) !== SYNTHETIC_CHAT_ID) throw new Error('Unexpected demo Telegram destination.');
      body.chat_id = allowedChat;
      body.link_preview_options = { is_disabled: true };
    }
    return fetchImpl(url, { ...options, body: JSON.stringify(body), signal: AbortSignal.timeout(6500) });
  }

  const bot = botFactory({
    token,
    fetchImpl: relay,
    listCatalog,
    parseMessage: createCatalogDemoParser({ listCatalog }),
    interpretConversation: async () => null,
    shoppingMemoryEnabled: false,
    logger: { log() {}, warn() {}, error() {} },
  });

  inbound.post('/', (req, res, next) => {
    const value = req.get('X-Telegram-Bot-Api-Secret-Token');
    const valid = typeof value === 'string' && value.length <= 256;
    const matched = timingSafeEqual(expected, digest(valid ? value : ''));
    if (!valid || !matched) return res.status(403).json({ ok: false });
    if (!req.is('application/json')) return res.status(415).json({ ok: false });
    return next();
  }, express.json({ limit: '32kb' }), async (req, res) => {
    const supplied = trustedOwnerUpdate(req.body, allowedChat);
    if (!supplied) return res.json({ ok: true });
    // Telegram should use max_connections=1, but also guard simultaneous deliveries here.
    if (inFlight) {
      res.set('Retry-After', '2');
      return res.status(503).json({ ok: false });
    }
    inFlight = true;
    try {
      await bot.handleUpdate(supplied);
      return res.json({ ok: true });
    } catch {
      return res.status(503).json({ ok: false });
    } finally {
      inFlight = false;
    }
  });
  inbound.use((error, _req, res, _next) => res
    .status(error?.type === 'entity.too.large' ? 413 : 400).json({ ok: false }));

  const labels = Object.freeze({
    accepted: 'Accepted by the demo shop.',
    rejected: 'Not accepted by the demo shop.',
    completed: 'Completed. Thanks for trying the Khatabook demo!',
    cancelled: 'Cancelled.',
    awaiting_confirmation: 'The price changed. Send “total” to view the new quotation and confirm again.',
  });
  async function notifyStatus(order) {
    if (order?.source !== 'telegram' || order.telegram?.chatId !== SYNTHETIC_CHAT_ID ||
        order.telegram?.userId !== SYNTHETIC_CHAT_ID || !ORDER_REFERENCE.test(order.orderId || '') ||
        !Object.hasOwn(labels, order.status)) return false;
    // An anonymous dashboard visitor can never send their custom order note to Telegram.
    const response = await relay(apiRoot + 'sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: SYNTHETIC_CHAT_ID,
        text: 'Demo order ' + order.orderId + ': ' + labels[order.status],
      }),
    });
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
