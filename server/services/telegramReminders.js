import express from 'express';
import { Customer } from '../models/Customer.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_LENGTH = 1500;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;

function requestIsLocal(req) {
  if (!LOOPBACK_ADDRESSES.has(req.socket?.remoteAddress)) return false;
  if (req.get('sec-fetch-site') === 'cross-site') return false;
  try {
    const host = req.get('host');
    if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host)) return false;
    const origin = req.get('origin');
    if (origin === undefined) return true; // Local CLI; browsers send Origin for this POST.
    const expected = new URL((req.socket.encrypted ? 'https://' : 'http://') + host);
    return LOCAL_HOSTS.has(expected.hostname) && origin === expected.origin;
  } catch {
    return false;
  }
}

const loadLinkedCustomer = (id) =>
  Customer.findOne({ id }).select('telegramChatId telegramUserId -_id').lean();

export function createTelegramReminderHandler({
  telegramBot,
  allowHostedRequest,
  loadCustomer = loadLinkedCustomer,
  clock = Date.now,
} = {}) {
  const lastAttempt = new Map();
  let windowStartedAt = 0;
  let attempts = 0;

  const fail = (res, status, code, message) => res.status(status).json({ code, message });

  return async function sendTelegramReminder(req, res, next) {
    const permitted = typeof allowHostedRequest === 'function'
      ? allowHostedRequest(req, res) === true
      : requestIsLocal(req);
    if (!permitted) {
      return fail(res, 403, 'TELEGRAM_LOCAL_ONLY', 'Telegram reminders can only be sent from the local shop dashboard.');
    }

    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    const raw = req.body?.message;
    const message = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trim() : '';
    if (!id || id.length > 100 || !req.is('application/json') ||
        !req.body || Object.keys(req.body).some((key) => key !== 'message') ||
        !message || message.length > MAX_LENGTH || /[\u0000-\u0008\u000B-\u001F\u007F]/u.test(message)) {
      return fail(res, 400, 'INVALID_TELEGRAM_REMINDER', 'Enter a Telegram reminder of 1 to 1500 characters.');
    }

    try {
      const customer = await loadCustomer(id);
      if (!customer) {
        return fail(res, 404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      }
      const chatId = customer.telegramChatId;
      // In a real private bot chat these are the same. Never send a balance
      // reminder to a group, unverified ID, or caller-supplied recipient.
      if (typeof chatId !== 'string' || !/^[1-9]\d{0,19}$/.test(chatId) || customer.telegramUserId !== chatId) {
        return fail(res, 409, 'TELEGRAM_NOT_LINKED', 'This customer has no linked private Telegram chat. They can confirm an order with the shop bot to link it.');
      }
      if (!telegramBot?.isConfigured()) {
        return fail(res, 503, 'TELEGRAM_UNAVAILABLE', 'The shop’s Telegram bot is not configured.');
      }

      const now = clock();
      for (const [key, previous] of lastAttempt) {
        if (now - previous >= WINDOW_MS) lastAttempt.delete(key);
      }
      if (now - windowStartedAt >= WINDOW_MS || now < windowStartedAt) {
        windowStartedAt = now;
        attempts = 0;
      }
      if (lastAttempt.has(chatId) || attempts >= MAX_PER_WINDOW) {
        res.set('Retry-After', '60');
        return fail(res, 429, 'TELEGRAM_RATE_LIMIT', 'Please wait a minute before sending another Telegram reminder.');
      }
      // Reserve before awaiting so simultaneous clicks cannot send twice.
      lastAttempt.set(chatId, now);
      attempts += 1;
      try {
        await telegramBot.sendReminder(chatId, message);
      } catch {
        return fail(res, 502, 'TELEGRAM_SEND_FAILED', 'Telegram did not confirm the send. Check that the customer has not blocked the bot before retrying.');
      }
      return res.json({ ok: true });
    } catch (error) {
      return next(error);
    }
  };
}

export function createTelegramReminderRouter(options) {
  const router = express.Router();
  router.post('/:id/telegram-reminder', createTelegramReminderHandler(options));
  return router;
}


const PRIVATE_RETRY_MS = 12 * 60 * 60 * 1000;
const oneLine = (value, fallback) => String(value || '').replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').trim().slice(0, 80) || fallback;
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

function privateDueMessage(customer, shop) {
  return 'Namaste ' + oneLine(customer.name, 'ji') + ', ' + oneLine(shop?.shopName, 'Khatabook') + ' par aapka '
    + rupees.format(Math.round(customer.balance * 100) / 100) + ' udhaar baki hai. Kripya apni suvidha se shopkeeper se baat kar lein. Shukriya!\n'
    + 'Reminders band karne ke liye /stop_reminders bhejein.';
}

const loadPrivateReminderCustomer = (id) => Customer.findOne({ id })
  .select('name balance telegramChatId telegramUserId +telegramReminderOptOut +telegramReminderLastAttempt -_id').lean();

function reservePrivateReminder({ id, chatId, balance, now }) {
  return Customer.findOneAndUpdate({
    id, balance, telegramChatId: chatId, telegramUserId: chatId,
    telegramReminderOptOut: { $ne: true },
    $or: [{ telegramReminderLastAttempt: null }, { telegramReminderLastAttempt: { $lte: new Date(now - PRIVATE_RETRY_MS) } }],
  }, { $set: { telegramReminderLastAttempt: new Date(now) } }).select('id -_id').lean();
}

/** Mount after authenticated shopkeeper middleware. No customer-chosen recipients. */
export function createPrivateTelegramReminderRouter({
  telegramBot, allowHostedRequest, loadShop,
  loadCustomer = loadPrivateReminderCustomer, reserve = reservePrivateReminder, clock = Date.now,
} = {}) {
  const router = express.Router();
  const fail = (res, status, code, message) => res.status(status).json({ code, message });
  async function previewBundle(req, res) {
    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!id || id.length > 100) { fail(res, 400, 'INVALID_CUSTOMER', 'Choose a customer.'); return null; }
    const customer = await loadCustomer(id);
    if (!customer) { fail(res, 404, 'CUSTOMER_NOT_FOUND', 'Customer not found.'); return null; }
    const chatId = customer.telegramChatId;
    if (typeof chatId !== 'string' || !/^[1-9]\d{0,15}$/u.test(chatId) || Number(chatId) >= 2 ** 52 || chatId !== customer.telegramUserId) {
      fail(res, 409, 'TELEGRAM_NOT_LINKED', 'This customer needs to confirm an order in their private Telegram chat first.'); return null;
    }
    if (!Number.isFinite(customer.balance) || !Number.isSafeInteger(Math.round(customer.balance * 100)) || Math.round(customer.balance * 100) <= 0) {
      fail(res, 409, 'NO_OUTSTANDING_BALANCE', 'This customer has no outstanding udhaar.'); return null;
    }
    if (customer.telegramReminderOptOut) {
      fail(res, 409, 'REMINDERS_OPTED_OUT', 'This customer paused Telegram payment reminders.'); return null;
    }
    if (!telegramBot?.isConfigured()) {
      fail(res, 503, 'TELEGRAM_UNAVAILABLE', 'The shop’s Telegram bot is not configured.'); return null;
    }
    const now = clock();
    if (customer.telegramReminderLastAttempt && now - new Date(customer.telegramReminderLastAttempt).getTime() < PRIVATE_RETRY_MS) {
      fail(res, 429, 'REMINDER_RECENTLY_ATTEMPTED', 'A reminder was already attempted recently for this customer.'); return null;
    }
    return { id, chatId, balance: customer.balance, now, message: privateDueMessage(customer, await loadShop?.()) };
  }

  router.get('/:id/telegram-reminder-preview', async (req, res, next) => {
    try {
      const details = await previewBundle(req, res);
      if (details) res.json({ message: details.message });
    } catch (error) { next(error); }
  });

  router.post('/:id/telegram-reminder', async (req, res, next) => {
    if (allowHostedRequest?.(req, res) !== true) {
      return fail(res, 403, 'SHOPKEEPER_REQUIRED', 'Send reminders from the private shop dashboard.');
    }
    try {
      const details = await previewBundle(req, res);
      if (!details) return;
      if (!req.is('application/json') || !req.body || Object.keys(req.body).some((key) => key !== 'message') || req.body.message !== details.message) {
        return fail(res, 409, 'REMINDER_PREVIEW_CHANGED', 'The current reminder differs from the preview. Reopen the preview before sending.');
      }
      if (!await reserve(details)) {
        return fail(res, 409, 'REMINDER_SUPERSEDED', 'An update changed this customer’s balance, preferences or reminder. Reopen the preview.');
      }
      try {
        await telegramBot.sendReminder(details.chatId, details.message);
      } catch {
        return fail(res, 502, 'TELEGRAM_SEND_FAILED', 'Telegram did not confirm delivery. Check the chat before trying again.');
      }
      return res.json({ ok: true });
    } catch (error) { return next(error); }
  });

  return router;
}

