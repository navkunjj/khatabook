import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { ownerTelegramStore } from './ownerTelegramWebhook.js';
import { parseOwnerTelegramCommand } from './ownerTelegramCommands.js';
import { interpretOwnerQuestion } from './ownerTelegramAI.js';
import { createOwnerTelegramMemory, extractOwnerPreferences } from './ownerTelegramMemory.js';
import { lookupProductsByQuery, listActiveCatalog } from './inventory.js';
import { correctTelegramProductNames } from './telegramProductSpelling.js';
import { fmtINR } from '../../src/data/initialKhata.js';
import { Customer } from '../models/Customer.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import mongoose from 'mongoose';
import { transitionOrderStatus } from '../orders.js';
import { dashboardTotals } from '../../src/utils/dashboardTotals.js';

const money = (paise) => `${paise < 0 ? '−' : ''}${fmtINR(paise / 100)}`;
const clean = (value) => String(value || '').replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 100);
const balance = (customer) => customer.balance > 0 ? `${fmtINR(customer.balance)} lena hai` : customer.balance < 0 ? `${fmtINR(customer.balance)} customer advance hai` : 'Hisaab settled hai';
const help = 'Shop status, aaj ki sales, customer details ya product stock puchhiye. Udhaar ya payment entry ke liye customer ka poora naam aur amount batayein.';
const changeSchema = new mongoose.Schema({ _id: String, kind: String, target: String, name: String, previous: Number, value: Number, status: String, expiresAt: Date }, { collection: 'website_assistant_changes', versionKey: false });
changeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const ChangeDraft = mongoose.models.WebsiteAssistantChange || mongoose.model('WebsiteAssistantChange', changeSchema);

export function parseWebsiteChange(text) {
  if (typeof text !== 'string' || /[\r\n;]|\b(?:not|nahi|nahin|mat|don't|example|agar|if|aur|also)\b/iu.test(text)) return null;
  const price = /^(?:set\s+(.+?)\s+price\s+(?:to|at)\s+|(.+?)\s+(?:ka|ki)\s+price\s+)(?:₹\s*)?(\d+(?:\.\d{1,2})?)(?:\s*(?:rs|rupees))?(?:\s+(?:kar|kr)\s+(?:do|dojiye))?[.!]?$/iu.exec(text.trim());
  if (price) return { kind: 'price', name: (price[1] || price[2]).trim(), value: Number(price[3]) };
  const stock = /^(.+?)\s+(?:ka|ki)\s+(?:total\s+)?stock\s+(\d+(?:\.\d{1,3})?)\s+(?:kar|kr)\s+do[.!]?$/iu.exec(text.trim());
  if (stock) return { kind: 'stock', name: stock[1].trim(), value: Number(stock[2]) };
  const order = /^(?:order\s+)?(ORD-[A-Z0-9-]+)\s+(?:ko\s+)?(accept|reject)(?:\s+(?:kar|kr)\s+do)?[.!]?$/iu.exec(text.trim());
  if (order) return { kind: order[2].toLowerCase(), target: order[1].toUpperCase() };
  return null;
}

const COMPLETION_WORD = /\b(?:complete|completed|finish|fulfil(?:l)?)\b/iu;
const ORDER_ID = /^ORD-[A-Z0-9]+(?:-[A-Z0-9]+)*$/i;

export function parseWebsiteCompletion(input) {
  if (typeof input !== 'string') return null;
  const text = input.normalize('NFKC').trim().replace(/[.!]+$/u, '').replace(/[^\S\r\n]+/gu, ' ');
  if (text.length > 180 || !/\borders?\b/iu.test(text) || !COMPLETION_WORD.test(text)) return null;
  const hold = /[?!;\r\n]|\b(?:all|bulk|sab|sare|saare|sabhi|dono|both|multiple|every|orders|not|don't|nahi|nahin|mat|if|agar|example|aur|and|ya|or)\b/iu.test(text);
  if (hold) return /\b(?:all|bulk|sab|sare|saare|sabhi|dono|both|multiple|every|orders)\b/iu.test(text) ? { kind: 'single_only' } : null;
  const byId = /^(?:(?:please|ok|okay|thik hai|theek hai)\s+)*(?:(?:complete|finish|fulfil(?:l)?)\s+(?:the\s+)?(?:order\s+)?(ORD-[A-Z0-9-]+)|(?:order\s+)?(ORD-[A-Z0-9-]+)\s+(?:order\s+)?(?:ko\s+)?complete(?:\s+(?:k(?:a)?r\s+(?:do|dijiye)|karo))?)$/iu.exec(text);
  const id = byId?.[1] || byId?.[2];
  if (id && id.length <= 64 && ORDER_ID.test(id)) return { kind: 'order_id', value: id.toUpperCase() };
  const who = /^(?:(?:please|ok|okay|thik hai|theek hai)\s+)*(?:ek\s+)?([\p{L}\p{M} .'’-]{2,85}?)\s+(?:wala|waala|wali|ka|ki|ke)\s+order\s+(?:ko\s+)?complete\s+(?:k(?:a)?r\s+(?:do|dijiye)|karo)$/iu.exec(text) ||
    /^(?:please\s+)?(?:complete|finish|fulfil(?:l)?)\s+(?:the\s+)?order\s+for\s+([\p{L}\p{M} .'’-]{2,85})$/iu.exec(text);
  const name = who?.[1]?.trim();
  if (name && (name.match(/\p{L}/gu) || []).length >= 2) return { kind: 'customer', value: name };
  if (/^(?:please\s+)?(?:complete(?:\s+(?:the|this))?\s+order|order\s+(?:ko\s+)?complete\s+(?:k(?:a)?r\s+do|karo))$/iu.test(text)) return { kind: 'ask_target' };
  return null;
}

export function createWebsiteCompletionLookup({ orders = Order } = {}) {
  return async function findCompletableOrders(command) {
    const filter = { shopKey: 'primary', status: 'accepted' };
    if (command.kind === 'order_id' && ORDER_ID.test(command.value || '')) filter.orderId = command.value;
    else if (command.kind === 'customer' && /^[\p{L}\p{M} .'’-]{2,85}$/u.test(command.value || '')) {
      const escaped = command.value.replace(/[.*+?^\x24\x7b\x7d()|[\]\\]/g, '\\$&');
      filter.customerName = new RegExp('^' + escaped + '(?=\\s|$)', 'iu');
    } else return [];
    return orders.find(filter).select('orderId customerName requestedAt quotation.totalAmount -_id')
      .sort({ requestedAt: -1, orderId: 1 }).limit(6).lean();
  };
}

export function createWebsiteChangeStore({ drafts = ChangeDraft, products = Product, orders = Order, transition = transitionOrderStatus } = {}) {
  return {
    async preview(command, at) {
      const id = randomBytes(16).toString('hex');
      let draft;
      if (command.kind === 'price' || command.kind === 'stock') {
        if (!command.name || command.name.length > 120 || !Number.isFinite(command.value) || command.value < 0 || command.value > 10000000) return null;
        const matches = await products.find({ shopKey: 'primary', normalizedName: command.name.toLowerCase().replace(/[^\p{L}\p{N}\s.]/gu, ' ').replace(/\s+/g, ' ').trim() }).limit(2).lean();
        if (matches.length !== 1) return null;
        if (command.kind === 'stock' && command.value < matches[0].reservedStock) return null;
        draft = { _id: id, kind: command.kind, target: matches[0].productId, name: matches[0].name, previous: command.kind === 'price' ? matches[0].sellingPrice : matches[0].totalStock, value: command.value };
      } else {
        const order = await orders.findOne({ shopKey: 'primary', orderId: command.target, status: 'pending' }).lean();
        if (!order) return null;
        draft = { _id: id, kind: command.kind, target: order.orderId, name: order.customerName };
      }
      await drafts.create({ ...draft, status: 'pending', expiresAt: new Date(at.getTime() + 300000) });
      return draft;
    },
    async finish(id, action, at) {
      const draft = await drafts.findOneAndUpdate({ _id: id, status: 'pending', expiresAt: { $gt: at } }, { $set: { status: action === 'cancel' ? 'cancelled' : 'processing' } }, { new: true }).lean();
      if (!draft) return null;
      if (action === 'cancel') return 'Cancelled. Koi change save nahi hua.';
      if (draft.kind === 'price' || draft.kind === 'stock') {
        const field = draft.kind === 'price' ? 'sellingPrice' : 'totalStock';
        const updated = await products.findOneAndUpdate({ shopKey: 'primary', productId: draft.target, name: draft.name, [field]: draft.previous, ...(draft.kind === 'stock' ? { reservedStock: { $lte: draft.value } } : {}) }, { $set: { [field]: draft.value } }, { new: true }).lean();
        if (!updated) return 'Product ya price badal gaya. Naya preview banaiye; koi change save nahi hua.';
        return `${clean(draft.name)} ka ${draft.kind === 'price' ? `price ${fmtINR(draft.value)}` : `total stock ${draft.value}`} update ho gaya.`;
      }
      await transition(draft.target, draft.kind === 'accept' ? 'accepted' : 'rejected', {});
      return `Order ${draft.target} ${draft.kind === 'accept' ? 'accept' : 'reject'} ho gaya.`;
    },
  };
}

export function createWebsiteStatsStore({ customers = Customer, orders = Order } = {}) {
  return {
    async receivedToday(at) {
      const rows = await customers.find({}).select('history').lean();
      return dashboardTotals([], rows.flatMap((row) => row.history || []), at);
    },
    pendingOrders() { return orders.countDocuments({ shopKey: 'primary', status: 'pending' }); },
  };
}

function websiteReadIntent(text) {
  const q = text.toLowerCase().trim();
  // Only informational questions; never intercept an instruction to record payment.
  if (/\b(?:add|record|save|update|entry|kar do|kr do|likh|jod)\b/u.test(q)) return '';
  if (/\b(?:order|orders)\b/u.test(q) && /\b(?:pending|approval)\b/u.test(q) && /\b(?:kitne|kitna|how many|count|number|total)\b/u.test(q)) return 'pending_orders';
  if (/\b(?:order|orders)\b/u.test(q) && /\b(?:open|unfinished)\b/u.test(q) && /\b(?:kitne|kitna|how many|count|number|total)\b/u.test(q) && !/\b(?:kal|yesterday|last|pichle|pichhle|week|month|mahine)\b|\d/u.test(q)) return 'open_orders';
  if (/\b(?:payment|payments|received|recieved|receive|collection|jama)\b/u.test(q) && /\b(?:kitna|kitne|how much|total|amount)\b/u.test(q) && !/\b(?:customer|customers|se|from|kaun|who|kis)\b/u.test(q)) {
    return /\b(?:kal|yesterday|last|pichle|pichhle|week|month|mahine)\b|\d/u.test(q) ? 'received_date_unsupported' : 'received_today';
  }
  return '';
}

function isAmbiguousKhataEntry(text) {
  const q = text.normalize('NFKC').toLowerCase();
  return /\b(?:khata|khaata|khate|hisaab|hisab)\b/u.test(q) &&
    /\b(?:add|ad|jod|jodo|jodna|dal|daal|likh)\b/u.test(q) && /\d/u.test(q) &&
    !/\b(?:udhar|udhaar|credit|payment|paid|jama|received|cash|upi)\b/u.test(q) &&
    !/\b(?:nahi|nahin|mat|not|don't|example|agar|if)\b/u.test(q);
}

export function createWebsiteAssistantRouter({ store = ownerTelegramStore(), interpret = interpretOwnerQuestion,
  statsStore = createWebsiteStatsStore(),
  changeStore = createWebsiteChangeStore(),
  findCompletableOrders = createWebsiteCompletionLookup(),
  loadShop = async () => null, lookupProducts = lookupProductsByQuery, listCatalog = listActiveCatalog,
  correctProducts = correctTelegramProductNames, now = () => new Date(),
  onChat = async () => {},
  recallChat = async () => [],
  memory = createOwnerTelegramMemory({ ownerId: String(process.env.OWNER_TELEGRAM_USER_ID || '') }) } = {}) {
  const router = Router();
  router.post('/chat', async (req, res, next) => {
    try {
      const text = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!text || text.length > 900) return res.status(400).json({ message: 'Please enter a message of up to 900 characters.' });
      const conversationId = typeof req.body?.conversationId === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(req.body.conversationId) ? req.body.conversationId : '';
      const saveChat = (role, message) => { if (conversationId) void Promise.resolve().then(() => onChat({ channel: 'website-owner', conversationId, role, text: message })).catch(() => {}); };
      const completion = parseWebsiteCompletion(text);
      if (completion) {
        // Settlement uses the existing order dialog and endpoint, never AI-provided payment data.
        // Do not send this request or the lookup results to the model or chat archive.
        if (completion.kind === 'single_only') return res.json({ reply: 'Main ek baar mein ek order complete karta hoon. Order ID ya customer ka naam bhejiye.' });
        if (completion.kind === 'ask_target') return res.json({ reply: 'Kaunsa order complete karna hai? Order ID ya customer ka naam bhejiye.' });
        const rows = await findCompletableOrders(completion);
        if (!rows.length) return res.json({ reply: 'Is naam ya ID ka koi accepted order nahi mila. Naam ya order ID check kijiye.' });
        if (rows.length > 5) return res.json({ reply: 'Is naam se kaafi accepted orders hain. Sahi order ID bhejiye.' });
        const choices = rows.map(row => ({
          id: row.orderId, name: clean(row.customerName), total: Number(row.quotation?.totalAmount || 0),
        }));
        return res.json({
          reply: choices.length === 1
            ? 'Order mil gaya. Payment details check karke Complete dabaiye.'
            : 'Ek se zyada accepted orders mile. Sahi order select kijiye.',
          orderChoices: choices,
        });
      }
      saveChat('user', text);
      if (isAmbiguousKhataEntry(text)) {
        const reply = 'Ye amount udhaar jodna hai ya customer se mili payment? Kripya naam aur amount ke saath “udhaar jodo” ya “payment mili” likhiye.';
        saveChat('assistant', reply);
        return res.json({ reply });
      }
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-10) : [];
      const change = parseWebsiteChange(text);
      if (change) {
        const draft = await changeStore.preview(change, now());
        if (!draft) return res.json({ reply: 'Product ya pending order uniquely nahi mila. Sahi naam ya order ID bhejiye.' });
        const description = draft.kind === 'price' ? `${clean(draft.name)} ka price ${fmtINR(draft.previous)} se ${fmtINR(draft.value)}` : draft.kind === 'stock' ? `${clean(draft.name)} ka total stock ${draft.previous} se ${draft.value}` : `Order ${draft.target} (${clean(draft.name)}) ${draft.kind}`;
        return res.json({ reply: `Confirm change?\n${description}`, confirmation: draft._id, changeConfirmation: true });
      }
      let preferences = {};
      if (memory) {
        preferences = await Promise.race([memory.recall().catch(() => ({})), new Promise(resolve => setTimeout(() => resolve({}), 800))]);
        const explicit = extractOwnerPreferences(text);
        for (const [key, value] of Object.entries(explicit)) {
          if (preferences[key] !== value) void memory.save(key, value).catch(() => {});
          preferences[key] = value;
        }
      } else preferences = extractOwnerPreferences(text);
      let command = parseOwnerTelegramCommand(text);
      const readIntent = websiteReadIntent(text);
      if (readIntent) command = { kind: readIntent };
      if (/^(?:shop status|shop ka status|shop ki summary)[.!?]?$/iu.test(text)) command = { kind: 'summary' };
      if (/^(?:customer count|total customers|kitne customers hain)[.!?]?$/iu.test(text)) command = { kind: 'customers' };
      if (/^(?:today.s sales|today sales|aaj ki sales)[.!?]?$/iu.test(text)) command = { kind: 'sales' };
      if (command.kind === 'unsupported') {
        const memories = conversationId ? await Promise.race([Promise.resolve().then(() => recallChat({ channel: 'website-owner', conversationId, text })).catch(() => []), new Promise(resolve => setTimeout(() => resolve([]), 1000))]) : [];
        command = await interpret(text, undefined, { history, preferences, memories, lastRead: req.body?.lastRead });
      }
      const kind = command?.kind || 'unsupported';
      const result = (reply, extra = {}) => { saveChat('assistant', reply); return res.json({ reply, ...extra }); };
      if (kind === 'chat') return result(command.reply);
      if (kind === 'chat_unavailable') return res.status(503).json({ message: 'Gemini se abhi reply nahi mil raha. Dobara try karein.' });
      if (kind === 'help') return result(help);
      if (kind === 'received_date_unsupported') return result('Abhi main aaj ka received payment bata sakta hoon. Doosri date ke liye Income Calendar dekhiye.');
      if (kind === 'received_today') {
        const totals = await statsStore.receivedToday(now());
        return result(`Aaj received payment: ${money(totals.totalReceivedPaise)}. Cash: ${money(totals.cashPaise)}, UPI: ${money(totals.upiPaise)}, method not recorded: ${money(totals.unknownPaise)}.`, { lastRead: kind });
      }
      if (kind === 'pending_orders') {
        const count = await statsStore.pendingOrders();
        return result(`Approval ke liye pending orders: ${count}.`, { lastRead: kind });
      }
      if (kind === 'shop_name') return result(`Aapki dukaan ka naam: ${clean((await loadShop())?.shopName) || 'Settings mein naam nahi mila'}.`, { lastRead: kind });
      if (['summary', 'sales', 'customers', 'open_orders'].includes(kind)) {
        const data = await store.summary(now());
        const sales = `Aaj completed orders ki value: ${money(data.salesPaise)} (${data.completed} orders).`;
        if (kind === 'summary') {
          const totals = await statsStore.receivedToday(now());
          return result(`Aaj received payment (dashboard): ${money(totals.totalReceivedPaise)}.\n${sales}\nCustomers: ${data.customerCount}\nOpen orders: ${data.openOrders}\nLow/out of stock products: ${data.lowStock}`, { lastRead: kind });
        }
        return result(kind === 'sales' ? sales : kind === 'customers' ? `Total customers: ${data.customerCount}` : `Abhi open orders: ${data.openOrders} (confirmation, approval ya completion ka wait kar rahe hain).`, { lastRead: kind });
      }
      if (kind === 'customer_list') {
        const page = Number.isInteger(command.page) && command.page >= 1 && command.page <= 999 ? command.page : 1;
        const rows = await store.listCustomers(page);
        return result(rows.length ? `Customer list (page ${page}):\n${rows.slice(0, 10).map((c, i) => `${i + 1}. ${clean(c.name)} — ${balance(c)}`).join('\n')}${rows.length > 10 ? `\nNext page: /customers ${page + 1}` : ''}` : 'Abhi is page par koi customer nahi hai.', { lastRead: kind });
      }
      if (kind === 'product_lookup') {
        const parsed = await correctProducts({ intent: 'price_inquiry', items: [{ name: command.productName, quantity: '', unit: '' }] }, { lookupProducts, listCatalog });
        if (parsed.intent === 'needs_clarification') return result(parsed.clarificationQuestion);
        const [found] = await lookupProducts(parsed.items);
        if (!found?.matches?.length) return result('Product catalog mein nahi mila. Naam dobara batayein.');
        return result(found.matches.map(p => `${clean(p.name)}: ${fmtINR(p.sellingPrice)} / ${clean(p.unit)}, available: ${Number(p.availableStock || 0)} ${clean(p.unit)}`).join('\n'));
      }
      if (kind === 'customer_lookup') {
        const matches = await store.searchCustomerNames(command.customerName);
        return result(matches.length ? `Matches:\n${matches.slice(0, 5).map(c => clean(c.name)).join('\n')}` : 'Is naam ka customer nahi mila.');
      }
      if (['balance', 'customer_details', 'add_credit', 'receive_payment'].includes(kind)) {
        let matches = await store.findCustomers(command.customerName);
        if (kind === 'customer_details' && !matches.length) {
          const candidates = await store.searchCustomerNames(command.customerName);
          if (candidates.length === 1) matches = await store.findCustomers(candidates[0].name);
        }
        if (matches.length !== 1) return result(matches.length ? 'Ek se zyada customers mile. Poora naam batayein.' : 'Customer nahi mila. Poora naam batayein.');
        const customer = matches[0];
        if (kind === 'balance') return result(`${clean(customer.name)}: ${balance(customer)}.`);
        if (kind === 'customer_details') return result(`${clean(customer.name)}: ${balance(customer)}.\nPhone: ${clean(customer.phone) || 'Not provided'}\nTelegram: ${customer.telegramUsername ? '@' + clean(customer.telegramUsername) : 'Not linked'}\nOrders: ${Number(customer.orderCount) || 0}`);
        if (!Number.isSafeInteger(command.amountPaise) || command.amountPaise < 1 || command.amountPaise > 10000000 || !['cash', 'upi', 'unknown'].includes(command.paymentMethod)) return res.status(400).json({ message: 'Entry details invalid hain.' });
        const id = randomBytes(16).toString('hex');
        const draft = await store.preview(id, { customerId: customer._id, customerName: customer.name, amountPaise: command.amountPaise,
          type: kind === 'add_credit' ? 'udhaar' : 'jama', paymentMethod: command.paymentMethod, status: 'pending', expiresAt: new Date(now().getTime() + 300000) });
        if (!draft) throw new Error('Unable to create preview');
        return result(`Confirm entry?\n${clean(customer.name)} · ${kind === 'add_credit' ? 'Udhaar' : 'Payment'} ${money(command.amountPaise)}${kind === 'receive_payment' ? ` · ${command.paymentMethod}` : ''}`, { confirmation: id });
      }
      return result('Thoda aur clearly batayein. ' + help);
    } catch (error) { next(error); }
  });
  router.post('/confirm', async (req, res, next) => {
    try {
      const { id, action } = req.body || {};
      if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || !['confirm', 'cancel'].includes(action)) return res.status(400).json({ message: 'Invalid confirmation.' });
      if (req.body?.changeConfirmation === true) {
        const reply = await changeStore.finish(id, action, now());
        return reply ? res.json({ reply, changed: action === 'confirm' }) : res.status(409).json({ message: 'Preview expire ya complete ho gaya. Nayi instruction bhejiye.' });
      }
      const conversationId = typeof req.body?.conversationId === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(req.body.conversationId) ? req.body.conversationId : '';
      const saveChat = (role, text) => { if (conversationId) void Promise.resolve().then(() => onChat({ channel: 'website-owner', conversationId, role, text })).catch(() => {}); };
      saveChat('user', action === 'confirm' ? 'Confirm entry' : 'Cancel entry');
      const result = (reply) => { saveChat('assistant', reply); return res.json({ reply }); };
      if (action === 'cancel') return result((await store.cancel(id, now())) ? 'Cancelled. Koi entry save nahi hui.' : 'Preview active nahi hai.');
      const draft = await store.claim(id, now());
      if (!draft) return res.status(409).json({ message: 'Preview expire ya cancel ho gaya. Nayi instruction bhejiye.' });
      const posted = await store.post(draft, now());
      if (!posted) return res.status(409).json({ message: 'Customer details badal gayi hain. Entry save nahi hui.' });
      return result(`${posted.alreadyPosted ? 'Already saved' : 'Saved'}: ${money(draft.amountPaise)} ${draft.type === 'jama' ? 'payment' : 'udhaar'} for ${clean(posted.customer.name)}. ${balance(posted.customer)}.`);
    } catch (error) { next(error); }
  });
  return router;
}
