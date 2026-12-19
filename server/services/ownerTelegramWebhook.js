import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { Customer } from '../models/Customer.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { listActiveCatalog, lookupProductsByQuery } from './inventory.js';
import { correctTelegramProductNames } from './telegramProductSpelling.js';
import { fmtINR } from '../../src/data/initialKhata.js';
import { formatIndiaDateTime, indiaBusinessDate } from '../../src/utils/businessTime.js';
import { parseOwnerTelegramCommand } from './ownerTelegramCommands.js';
import { createOwnerChatSession, interpretOwnerQuestion } from './ownerTelegramAI.js';
import { createOwnerTelegramMemory, extractOwnerPreferences } from './ownerTelegramMemory.js';

const draftSchema = new mongoose.Schema({
  _id: String,
  customerId: { type: mongoose.Schema.Types.ObjectId, required: true },
  customerName: { type: String, required: true },
  type: { type: String, enum: ['udhaar', 'jama'], required: true },
  amountPaise: { type: Number, required: true },
  paymentMethod: { type: String, enum: ['unknown', 'cash', 'upi'], required: true },
  status: { type: String, enum: ['pending', 'confirmed', 'cancelled'], required: true },
  expiresAt: { type: Date, required: true },
}, { collection: 'owner_telegram_drafts', versionKey: false });
draftSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const OwnerTelegramDraft = mongoose.models.OwnerTelegramDraft || mongoose.model('OwnerTelegramDraft', draftSchema);

const OWNER_ID = /^[1-9]\d{0,15}$/;
const SECRET = /^[A-Za-z0-9_-]{32,256}$/;
const TOKEN = /^\d+:[A-Za-z0-9_-]{20,100}$/;
const UPDATE_ID = (value) => Number.isSafeInteger(value) && value >= 0;
const DEFAULT_TTL_MS = 5 * 60_000;
const CUSTOMER_PAGE_SIZE = 10;
const hash = (value) => createHash('sha256').update(value).digest();
const escaped = (value) => value.replace(/[.*+?^$\x7b\x7d()|\[\]\\]/g, '\\$&');

export function ownerTelegramConfig(env = process.env, privateShop = false) {
  if (!privateShop || env.OWNER_TELEGRAM_ENABLED !== '1') return null;
  const token = String(env.OWNER_TELEGRAM_BOT_TOKEN ?? '').trim();
  const secret = String(env.OWNER_TELEGRAM_WEBHOOK_SECRET ?? '').trim();
  const ownerId = String(env.OWNER_TELEGRAM_USER_ID ?? '').trim();
  if (!TOKEN.test(token) || !SECRET.test(secret) || !OWNER_ID.test(ownerId) ||
      Number(ownerId) >= 2 ** 52 ||
      token.split(':')[0] === String(env.TELEGRAM_BOT_TOKEN ?? '').trim().split(':')[0] ||
      secret === String(env.TELEGRAM_WEBHOOK_SECRET ?? '').trim()) {
    throw new Error('Owner Telegram requires a separate bot, a separate webhook secret, and one private owner user ID.');
  }
  return { token, secret, ownerId };
}

export async function registerOwnerWebhook(config, publicDomain, fetchImpl = globalThis.fetch) {
  if (!config || typeof publicDomain !== 'string' || !publicDomain.trim()) return { status: 'not_configured' };
  const origin = publicDomain.trim().replace(/\/$/, '');
  if (!/^(?:https:\/\/)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(origin)) return { status: 'not_configured' };
  const hostname = origin.replace(/^https:\/\//i, '');
  const root = 'https://api.telegram.org/bot' + config.token + '/';
  const webhookUrl = `https://${hostname}/api/telegram/owner/webhook`;
  try {
    const infoResponse = await fetchImpl(root + 'getWebhookInfo', { signal: AbortSignal.timeout(5000) });
    const info = await infoResponse.json();
    if (!infoResponse.ok || !info.ok) return { status: 'failed' };
    if (info.result?.url && info.result.url !== webhookUrl) return { status: 'existing_webhook' };
    const response = await fetchImpl(root + 'setWebhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl, secret_token: config.secret, allowed_updates: ['message', 'callback_query'] }),
      signal: AbortSignal.timeout(5000),
    });
    const result = await response.json();
    return { status: response.ok && result.ok === true ? 'registered' : 'failed' };
  } catch { return { status: 'failed' }; }
}

export function ownerTelegramStore({ customers = Customer, drafts = OwnerTelegramDraft } = {}) {
  return {
    findCustomers(name) {
      // Literal, exact name only. Two matches are enough to detect ambiguity.
      return customers.find({ name: new RegExp('^' + escaped(name) + '$', 'iu') })
        .select('_id name balance phone telegramUsername orderCount lastTx').limit(2).lean();
    },
    searchCustomerNames(name) {
      return customers.find({ name: new RegExp('(?:^|\\s)' + escaped(name), 'iu') })
        .select('name -_id').sort({ name: 1, _id: 1 }).limit(6).lean();
    },
    listCustomers(page) {
      return customers.find({}).select('name balance orderCount -_id')
        .sort({ name: 1, _id: 1 }).skip((page - 1) * CUSTOMER_PAGE_SIZE).limit(CUSTOMER_PAGE_SIZE + 1).lean();
    },
    async summary(now) {
      const start = new Date(indiaBusinessDate(now) + 'T00:00:00+05:30');
      const end = new Date(start.getTime() + 86400000);
      const [customerCount, completed, openOrders, lowStock] = await Promise.all([
        customers.countDocuments(),
        Order.aggregate([{ $match: { shopKey: 'primary', status: 'completed', completedAt: { $gte: start, $lt: end } } },
          { $group: { _id: null, count: { $sum: 1 }, salesPaise: { $sum: { $ifNull: ['$settlement.totalPaise', { $multiply: [{ $ifNull: ['$quotation.totalAmount', 0] }, 100] }] } } } }]),
        Order.countDocuments({ shopKey: 'primary', status: { $in: ['pending', 'accepted', 'awaiting_confirmation'] } }),
        Product.countDocuments({ shopKey: 'primary', active: true, $expr: { $lte: [{ $subtract: ['$totalStock', '$reservedStock'] }, '$lowStockThreshold'] } }),
      ]);
      return { customerCount, completed: completed[0]?.count || 0, salesPaise: completed[0]?.salesPaise || 0, openOrders, lowStock };
    },
    async preview(id, draft) {
      return drafts.findOneAndUpdate({ _id: id }, { $setOnInsert: draft }, { upsert: true, new: true }).lean();
    },
    cancel(id, now) {
      return drafts.findOneAndUpdate({ _id: id, expiresAt: { $gt: now }, status: 'pending' },
        { $set: { status: 'cancelled' } }, { new: true }).lean();
    },
    claim(id, now) {
      return drafts.findOneAndUpdate({ _id: id, expiresAt: { $gt: now }, status: { $in: ['pending', 'confirmed'] } },
        { $set: { status: 'confirmed' } }, { new: true }).lean();
    },
    async post(draft, now) {
      const id = 'tg-owner-' + draft._id;
      const amount = draft.amountPaise / 100;
      const payment = draft.type === 'jama';
      const date = formatIndiaDateTime(now);
      const row = {
        id, date, ts: now.getTime(), type: draft.type, amount, isToday: true,
        note: payment ? 'Payment received via owner Telegram' : 'Udhaar added via owner Telegram',
        ...(payment ? { paymentMethod: draft.paymentMethod, receiptPaise: draft.amountPaise } : {}),
      };
      // Atomic on one customer: retrying an update cannot post the same row twice.
      const updated = await customers.findOneAndUpdate({
        _id: draft.customerId, name: draft.customerName, history: { $not: { $elemMatch: { id } } },
      }, {
        $inc: { balance: payment ? -amount : amount },
        $push: { history: { $each: [row], $position: 0 } },
        $set: { lastTx: date + ' \u2014 ' + (payment ? 'Jama ' : 'Udhaar ') + fmtINR(amount) },
      }, { new: true }).select('_id name balance').lean();
      if (updated) return { customer: updated, alreadyPosted: false };
      const previous = await customers.findOne({ _id: draft.customerId, 'history.id': id })
        .select('_id name balance').lean();
      return previous ? { customer: previous, alreadyPosted: true } : null;
    },
  };
}

const money = (amountPaise) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2,
}).format(amountPaise / 100);
const safeLabel = (value) => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 100);
const balanceLine = (customer) => {
  const b = Math.round(Number(customer.balance) * 100);
  return b > 0 ? money(b) + ' lena hai.' : b < 0 ? money(-b) + ' customer advance hai.' : 'Hisaab settled hai.';
};
const hint = 'Namaste! Main shop ka hisaab update kar sakta hoon.\n'
  + 'Poochhiye: dukaan ka naam, customer list, ya Rohan ki details\n'
  + 'Search: /find Rohan | List: /customers\n'
  + 'Try: Rohan Kumar ka 200 rs udhar add kr do\n'
  + 'Ya: Rohan Kumar se 200 rs cash mila\n'
  + 'Balance: Rohan Kumar ka balance batao\n'
  + 'Paise ki entry Confirm dabane ke baad hi save hogi.';

export function createOwnerTelegramWebhook({
  config, store = ownerTelegramStore(), now = () => new Date(), fetchImpl = globalThis.fetch, interpretQuestion = interpretOwnerQuestion,
  memory = createOwnerTelegramMemory({ ownerId: config?.ownerId }), loadShop = async () => null,
  onChat = async () => {},
  recallChat = async () => [],
  lookupProducts = lookupProductsByQuery, listCatalog = listActiveCatalog, correctProducts = correctTelegramProductNames,
} = {}) {
  const router = express.Router();
  const proof = hash(config.secret);
  const chat = createOwnerChatSession(() => now().getTime());
  let sessionPreferences = {};
  let lastRead = '';
  let lastReadAt = 0;
  let cachedPreferences = {};
  let preferencesExpireAt = 0;
  let preferencesLoading = null;
  let preferenceRevision = 0;
  async function getPreferences() {
    if (memory && now().getTime() >= preferencesExpireAt) {
      if (!preferencesLoading) {
        const revision = preferenceRevision;
        preferencesLoading = Promise.resolve().then(() => memory.recall()).then((value) => {
          if (revision === preferenceRevision) {
            cachedPreferences = value || {};
            preferencesExpireAt = now().getTime() + 60000;
          }
        }).catch(() => {}).finally(() => { preferencesLoading = null; });
      }
      await Promise.race([preferencesLoading, new Promise((resolve) => setTimeout(resolve, 800))]);
    }
    return { ...cachedPreferences, ...sessionPreferences };
  }
  const call = async (method, body) => {
    const response = await fetchImpl('https://api.telegram.org/bot' + config.token + '/' + method, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(4000),
    });
    if (!response.ok || (await response.json()).ok !== true) throw new Error('Telegram owner reply failed.');
  };
  const send = async (text, replyMarkup) => { await call('sendMessage', {
    chat_id: config.ownerId, text, link_preview_options: { is_disabled: true },
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  }); void Promise.resolve().then(() => onChat({ channel: 'telegram-owner', conversationId: config.ownerId, role: 'assistant', text })).catch(() => {}); };
  const fromOwner = (from, chat) => from?.is_bot === false && chat?.type === 'private' &&
    String(from.id) === config.ownerId && String(chat.id) === config.ownerId;
  const trustedCustomerName = (s) => typeof s === 'string' && s.length >= 2 && s.length <= 90 &&
    /^[\p{L}\p{M}\p{N} .'\u2019-]+$/u.test(s);

  router.post('/', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const supplied = req.get('x-telegram-bot-api-secret-token') || '';
    if (!SECRET.test(supplied) || !timingSafeEqual(proof, hash(supplied))) return res.sendStatus(403);
    return next();
  }, express.json({ limit: '24kb' }), async (req, res) => {
    const update = req.body;
    if (!UPDATE_ID(update?.update_id) || (update.message && update.callback_query)) return res.sendStatus(200);
    try {
      const cb = update.callback_query;
      if (cb) {
        if (!fromOwner(cb.from, cb.message?.chat) || !Number.isSafeInteger(cb.message?.message_id) ||
            cb.message.message_id <= 0 || typeof cb.id !== 'string' || cb.id.length < 1 || cb.id.length > 128 ||
            typeof cb.data !== 'string') return res.sendStatus(200);
        const match = /^(confirm|cancel):([a-f0-9]{32})$/.exec(cb.data);
        if (!match) return res.sendStatus(200);
        const [, action, id] = match;
        // A late/duplicate callback acknowledgement must not affect the ledger operation.
        void call('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
        const at = now();
        if (action === 'cancel') {
          const draft = await store.cancel(id, at);
          await send(draft ? 'Cancelled. Koi entry save nahi hui.' : 'Ye preview active nahi hai.');
        } else {
          const draft = await store.claim(id, at);
          if (!draft) {
            await send('Ye preview expire ya cancel ho gaya. Nayi instruction bhejo.');
          } else {
            const result = await store.post(draft, at);
            if (!result) await send('Customer details badal gayi hain. Koi entry save nahi hui. Dobara check karo.');
            else {
              const description = draft.type === 'jama' ? 'payment' : 'udhaar';
              await send((result.alreadyPosted ? 'Already saved: ' : 'Saved: ') + money(draft.amountPaise) +
                ' ' + description + ' for ' + safeLabel(result.customer.name) + '. ' + balanceLine(result.customer));
            }
          }
        }
        return res.sendStatus(200);
      }
      const message = update.message;
      if (!fromOwner(message?.from, message?.chat) || typeof message?.text !== 'string') return res.sendStatus(200);
      const input = message.text.trim();
      void Promise.resolve().then(() => onChat({ channel: 'telegram-owner', conversationId: config.ownerId, eventId: String(update.update_id), role: 'user', text: input })).catch(() => {});
      const preference = /^\/remember\s+(language|tone|length)\s+([a-z]{3,12})$/iu.exec(input);
      if (preference || /^\/forget_preferences$/iu.test(input)) {
        if (!memory) await send('Is bot mein Geniffy preference memory abhi enabled nahi hai.');
        else if (preference) {
          const saved = await memory.save(preference[1].toLowerCase(), preference[2].toLowerCase());
          if (saved) { preferenceRevision++; sessionPreferences[preference[1].toLowerCase()] = preference[2].toLowerCase(); }
          await send(saved ? 'Preference Geniffy mein save ho gayi.' : 'Preference save confirm nahi hui. Example: /remember language hinglish');
        } else {
          const removed = await memory.forget();
          if (removed) { preferenceRevision++; sessionPreferences = {}; cachedPreferences = {}; preferencesExpireAt = 0; }
          await send(removed ? 'Owner preferences hata di gayi hain. Hisaab aur customer preferences nahi badle.' : 'Deletion confirm nahi hui. Kuch der baad dobara try kijiye.');
        }
        return res.sendStatus(200);
      }
      if (/^\/reset(?:@\w{1,32})?$/iu.test(input)) {
        chat.clear();
        lastRead = '';
        await send('Recent chat clear kar di. Hisaab ya pending entries nahi badli.');
        return res.sendStatus(200);
      }
      if (/^\/start(?:@\w{1,32})?$/iu.test(input)) { await send(hint); return res.sendStatus(200); }
      const explicitPreferences = extractOwnerPreferences(input);
      for (const [key, value] of Object.entries(explicitPreferences)) {
        if (cachedPreferences[key] !== value && memory) {
          const revision = preferenceRevision;
          void memory.save(key, value).then((saved) => {
            if (saved && revision === preferenceRevision && sessionPreferences[key] === value) cachedPreferences[key] = value;
          }).catch(() => {});
        }
        sessionPreferences[key] = value;
      }
      if (/^(?:hi+|hey+|hello+|namaste|namaskar|salaam|good morning|good evening|নমস্কার|হ্যালো|नमस्ते|नमस्कार)(?:\s+(?:ji|bhai|bot|there))?[!.?]*$/iu.test(input)) {
        const reply = 'Namaste! Bataiye, aaj dukaan ke liye kya karna hai?';
        await send(reply);
        chat.remember(input, reply);
        return res.sendStatus(200);
      }
      let command = parseOwnerTelegramCommand(input);
      if (/^(?:shop status|shop ka status|shop ki summary)[.!?]?$/iu.test(input)) command = { kind: 'summary' };
      if (/^(?:customer count|total customers|kitne customers hain)[.!?]?$/iu.test(input)) command = { kind: 'customers' };
      if (/^(?:today.s sales|today sales|aaj ki sales)[.!?]?$/iu.test(input)) command = { kind: 'sales' };
      if (command.kind === 'unsupported') {
        const preferences = await getPreferences();
        const memories = await Promise.race([Promise.resolve().then(() => recallChat({ channel: 'telegram-owner', conversationId: config.ownerId, text: input })).catch(() => []), new Promise(resolve => setTimeout(() => resolve([]), 1000))]);
        command = await interpretQuestion(input, undefined, { history: chat.recent(), preferences,
          memories, lastRead: now().getTime() - lastReadAt < 2 * 60 * 60_000 ? lastRead : '' });
      }
      if (['summary', 'sales', 'customers', 'open_orders', 'shop_name', 'customer_list'].includes(command?.kind)) {
        lastRead = command.kind; lastReadAt = now().getTime();
      }
      if (command?.kind === 'chat' && typeof command.reply === 'string' && command.reply.trim()) {
        await send(command.reply);
        chat.remember(input, command.reply);
        return res.sendStatus(200);
      }
      if (!command) command = { kind: 'unsupported' };
      if (command.kind === 'product_lookup') {
        const parsed = await correctProducts({ intent: 'price_inquiry', items: [{ name: command.productName, quantity: '', unit: '' }] }, { lookupProducts, listCatalog });
        if (parsed.intent === 'needs_clarification') { await send(parsed.clarificationQuestion); return res.sendStatus(200); }
        const [result] = await lookupProducts(parsed.items);
        if (result?.status !== 'found' || !result.matches?.length) await send('Ye product catalog mein nahi mila. Naam ya spelling dobara bataiye.');
        else if (result.matches.length > 1) await send('Kaunsa product? ' + result.matches.map((p) => safeLabel(p.name) + ' (' + safeLabel(p.unit) + ')').join(', '));
        else {
          const p = result.matches[0];
          await send(safeLabel(p.name) + ': ' + fmtINR(p.sellingPrice) + ' / ' + safeLabel(p.unit) + ', available stock: ' + Number(p.availableStock || 0) + ' ' + safeLabel(p.unit) + '.');
        }
        return res.sendStatus(200);
      }
      if (command.kind === 'shop_name') {
        const name = safeLabel((await loadShop())?.shopName).trim();
        await send(name ? 'Aapki dukaan ka naam: ' + name + '.' : 'Khatabook settings mein dukaan ka naam nahi mila.');
        return res.sendStatus(200);
      }
      if (command.kind === 'customer_list') {
        const page = Number.isInteger(command.page) && command.page >= 1 && command.page <= 999 ? command.page : 1;
        const rows = await store.listCustomers(page);
        if (!rows.length) {
          await send(page === 1 ? 'Abhi Khatabook mein koi customer listed nahi hai.' : 'Is page par koi customer nahi hai. Pehle page ke liye /customers bhejiye.');
        } else {
          const lines = rows.slice(0, CUSTOMER_PAGE_SIZE).map((row, index) =>
            ((page - 1) * CUSTOMER_PAGE_SIZE + index + 1) + '. ' + safeLabel(row.name) + ' | ' +
            balanceLine(row) + ' Orders: ' + (Number(row.orderCount) || 0));
          await send('Customer list (page ' + page + '):\n' + lines.join('\n') +
            (rows.length > CUSTOMER_PAGE_SIZE && page < 999 ? '\nAgla page: /customers ' + (page + 1) : '') +
            '\nEk customer ki details ke liye, jaise: Rohan Kumar ki details.');
        }
        return res.sendStatus(200);
      }
      if (['summary', 'sales', 'customers', 'open_orders'].includes(command.kind)) {
        const data = await store.summary(now());
        const sales = 'Aaj ki sales: ' + money(data.salesPaise) + ' (' + data.completed + ' completed orders).';
        await send(command.kind === 'sales' ? sales : command.kind === 'customers' ? 'Total customers: ' + data.customerCount : command.kind === 'open_orders' ? 'Abhi open orders: ' + data.openOrders + ' (confirmation, approval ya completion ka wait kar rahe hain).' :
          sales + '\nCustomers: ' + data.customerCount + '\nOpen orders: ' + data.openOrders + '\nLow/out of stock products: ' + data.lowStock);
        return res.sendStatus(200);
      }
      if (command.kind === 'help') { await send(hint); return res.sendStatus(200); }
      if (command.kind === 'chat_unavailable') {
        await send('Abhi Gemini se reply nahi mil raha. Aap baad mein dobara try karein. Customer search aur seedhe hisaab commands abhi bhi kaam karte hain.');
        return res.sendStatus(200);
      }
      if (command.kind === 'unsupported' || !trustedCustomerName(command.customerName)) {
        await send('Aap kya karna chahte hain, thoda aur bataiye? Jaise kisi customer ko dhoondhna ya aaj ki sales dekhna.');
        return res.sendStatus(200);
      }
      if (command.kind === 'customer_lookup') {
        const matches = await store.searchCustomerNames(command.customerName);
        if (matches.length === 0) await send('Mujhe “' + safeLabel(command.customerName) + '” se match karta koi customer nahi mila. Spelling check karke phir bhej sakte hain.');
        else if (matches.length === 1) await send('Haan, ' + safeLabel(matches[0].name) + ' Khatabook mein listed hain.');
        else await send('Is naam se matches mile:\n' + matches.slice(0, 5).map(row => '• ' + safeLabel(row.name)).join('\n') +
          (matches.length > 5 ? '\nAur matches bhi hain.' : '') + '\nHisaab ke liye poora naam bhejiye.');
        return res.sendStatus(200);
      }
      let customers = await store.findCustomers(command.customerName);
      // A unique partial match can be used only for a profile read, never to post a ledger entry.
      if (command.kind === 'customer_details' && customers.length === 0) {
        const matches = await store.searchCustomerNames(command.customerName);
        if (matches.length > 1) {
          await send('Ek se zyada customer mile:\n' + matches.slice(0, 5).map(row => '- ' + safeLabel(row.name)).join('\n') +
            '\nSahi customer ka poora naam bhejiye.');
          return res.sendStatus(200);
        }
        if (matches.length === 1 && trustedCustomerName(matches[0].name)) customers = await store.findCustomers(matches[0].name);
      }
      if (customers.length !== 1) {
        await send(customers.length === 0 ? 'Is exact naam ka customer nahi mila. Khatabook ka poora naam bhejo.' :
          'Is naam ke ek se zyada customers hain. Website se sahi customer select karo. Koi entry save nahi hui.');
        return res.sendStatus(200);
      }
      const customer = customers[0];
      if (command.kind === 'balance') {
        await send(safeLabel(customer.name) + ': ' + balanceLine(customer));
        return res.sendStatus(200);
      }
      if (command.kind === 'customer_details') {
        await send(safeLabel(customer.name) + ': ' + balanceLine(customer) + '\nPhone: ' + safeLabel(customer.phone || 'Not provided') +
          '\nTelegram: ' + (customer.telegramUsername ? '@' + safeLabel(customer.telegramUsername) : 'Not linked') +
          '\nOrders: ' + (customer.orderCount || 0) + '\nLast activity: ' + safeLabel(customer.lastTx || 'Not available'));
        return res.sendStatus(200);
      }
      if (!['add_credit', 'receive_payment'].includes(command.kind) || !Number.isSafeInteger(command.amountPaise) ||
          command.amountPaise < 1 || command.amountPaise > 10_000_000 ||
          !['unknown', 'cash', 'upi'].includes(command.paymentMethod)) return res.sendStatus(400);

      const id = createHmac('sha256', config.secret).update('owner-draft:' + config.ownerId + ':' + update.update_id)
        .digest('hex').slice(0, 32);
      const at = now();
      const draft = await store.preview(id, {
        customerId: customer._id, customerName: customer.name, amountPaise: command.amountPaise,
        type: command.kind === 'add_credit' ? 'udhaar' : 'jama', paymentMethod: command.paymentMethod,
        status: 'pending', expiresAt: new Date(at.getTime() + DEFAULT_TTL_MS),
      });
      if (draft.status === 'pending' && draft.expiresAt > at) {
        const paymentMethod = { cash: 'Cash', upi: 'UPI', unknown: 'Not recorded' }[draft.paymentMethod];
        await send('Confirm entry?\nCustomer: ' + safeLabel(draft.customerName) + '\n' +
          (draft.type === 'jama' ? 'Payment: ' : 'Udhaar: ') + money(draft.amountPaise) +
          (draft.type === 'jama' ? '\nMethod: ' + paymentMethod : '') + '\nYe preview 5 minutes ke liye valid hai.', {
          inline_keyboard: [[
            { text: 'Confirm', callback_data: 'confirm:' + id },
            { text: 'Cancel', callback_data: 'cancel:' + id },
          ]],
        });
      }
      return res.sendStatus(200);
    } catch {
      // Do not log chat text, names, tokens, headers or the Telegram API URL.
      return res.sendStatus(503);
    }
  });
  return router;
}

