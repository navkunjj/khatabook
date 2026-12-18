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
        return fail(res, 503, 'TELEGRAM_UNAVAILABLE', 'The shop's Telegram bot is not configured.');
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
