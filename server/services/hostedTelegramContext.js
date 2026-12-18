import { createHmac } from 'node:crypto';
import mongoose from 'mongoose';

const CONTEXT_TTL_MS = 48 * 60 * 60 * 1000;
const RECEIPT_TTL_MS = 72 * 60 * 60 * 1000;
const TOPICS = new Set(['catalog', 'product', 'quote', 'status', 'help']);
const LANGS = new Set(['en', 'hi', 'hinglish', 'bn']);
const CHAT_ID = /^[1-9]\d{0,15}$/;

const schemaOptions = { versionKey: false };
const contextSchema = new mongoose.Schema({
  _id: String,
  topic: String,
  language: String,
  product: String,
  expiresAt: { type: Date, required: true, expires: 0 },
}, { ...schemaOptions, collection: 'telegram_recent_context' });
const receiptSchema = new mongoose.Schema({
  _id: String,
  expiresAt: { type: Date, required: true, expires: 0 },
}, { ...schemaOptions, collection: 'telegram_webhook_receipts' });

const Context = mongoose.models.TelegramRecentContext || mongoose.model('TelegramRecentContext', contextSchema);
const Receipt = mongoose.models.TelegramWebhookReceipt || mongoose.model('TelegramWebhookReceipt', receiptSchema);

function hash(key, scope, value) {
  return createHmac('sha256', key).update(scope).update('\0').update(String(value)).digest('hex');
}

export function createHostedTelegramContext({ key, clock = Date.now, contextModel = Context } = {}) {
  if (!key) throw new Error('Telegram context requires an internal key.');
  return {
    async get(chatId) {
      if (!CHAT_ID.test(chatId)) return {};
      const row = await contextModel.findOne({
        _id: hash(key, 'context', chatId), expiresAt: { $gt: new Date(clock()) },
      }).select('topic language product -_id').lean();
      return row || {};
    },
    async set(chatId, { topic, language, product }) {
      if (!CHAT_ID.test(chatId) || !TOPICS.has(topic)) return;
      // Only the last catalog reference and topic, not the underlying customer chat.
      const safeProduct = typeof product === 'string' && /^[\p{L}\p{M}\p{N}\p{P} ]{1,120}$/u.test(product) ? product : '';
      await contextModel.updateOne({ _id: hash(key, 'context', chatId) }, { $set: {
        topic, language: LANGS.has(language) ? language : 'en', product: safeProduct,
        expiresAt: new Date(clock() + CONTEXT_TTL_MS),
      } }, { upsert: true });
    },
    async clear(chatId) {
      if (!CHAT_ID.test(chatId)) return;
      await contextModel.deleteOne({ _id: hash(key, 'context', chatId) });
    },
  };
}

export function createHostedTelegramReceipts({ key, clock = Date.now, receiptModel = Receipt } = {}) {
  if (!key) throw new Error('Telegram receipts require an internal key.');
  return {
    async claim(updateId) {
      const id = hash(key, 'receipt', updateId);
      try {
        await receiptModel.create({ _id: id, expiresAt: new Date(clock() + RECEIPT_TTL_MS) });
        return true;
      } catch (error) {
        if (error?.code === 11000) return false;
        throw error;
      }
    },
    async release(updateId) {
      await receiptModel.deleteOne({ _id: hash(key, 'receipt', updateId) });
    },
  };
}
