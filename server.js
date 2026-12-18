import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { INITIAL_SHOP, fmtINR } from './src/data/initialKhata.js';
import {
  assistWithMemory,
  deleteShopkeeperMemory,
  getRelevantShopkeeperMemory,
  getSessionMemory,
  saveShopkeeperMemory,
  syncShopReminderPreferences,
} from './server/geniffy.js';
import { Customer } from './server/models/Customer.js';
import { createOrderRouter } from './server/orders.js';
import { createInventoryRouter, ensureStarterCatalog } from './server/services/inventory.js';
import { createTelegramBot } from './server/services/telegramBot.js';
import { createTelegramReminderRouter, createPrivateTelegramReminderRouter } from './server/services/telegramReminders.js';
import { getCustomerLedger, recordManualLedgerEntry } from './server/services/bookkeeping.js';
import { createHostedAccess, getHostedDemoDatabase } from './server/services/hostedAccess.js';
import { createHostedTelegramWebhook, stripHostedTelegramFields } from './server/services/hostedTelegramWebhook.js';
import { formatIndiaDateTime, indiaBusinessDate } from './src/utils/businessTime.js';
import { getHostedShopDatabase, createOwnerDemandNotifier } from './server/services/hostedShopRuntime.js';
import { ownerTelegramConfig, createOwnerTelegramWebhook } from './server/services/ownerTelegramWebhook.js';

const hostedDemo = process.env.NODE_ENV === 'production';
const publicDemo = hostedDemo && process.env.PUBLIC_DEMO_MODE === '1';
const privateShop = hostedDemo && process.env.KHATABOOK_PRODUCTION_MODE === '1';
if (privateShop && publicDemo) throw new Error('A real shop cannot run in the public sample workspace.');
// Hosted production uses only provider environment variables, never local .env files.
if (!hostedDemo) await import('./server/env.js');

const hostedAccess = hostedDemo ? createHostedAccess() : null;
const hostedDatabase = hostedDemo ? (privateShop ? getHostedShopDatabase() : getHostedDemoDatabase()) : null;
const app = express();
const port = Number(process.env.PORT || 5000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
const mongoUri = hostedDatabase?.uri || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/khatabook';
const atlasDatabase = mongoUri.startsWith('mongodb+srv://');
const distPath = fileURLToPath(new URL('./dist/', import.meta.url));
const indexPath = resolve(distPath, 'index.html');
if (hostedDemo && !existsSync(indexPath)) {
  throw new Error('Production build missing: run npm run build before npm start.');
}
const telegramBot = createTelegramBot(hostedDemo ? { token: '' } : {});
const demandModule = privateShop ? await import('./server/services/productDemand.js') : null;
const productDemand = demandModule?.createProductDemandService({
  secret: process.env.PRODUCT_DEMAND_HMAC_SECRET,
  notify: createOwnerDemandNotifier(),
});
const hostedTelegram = publicDemo || privateShop ? createHostedTelegramWebhook({
  mode: privateShop ? 'production' : 'sample',
  onProductDemand: productDemand?.record,
}) : null;
const ownerTelegram = ownerTelegramConfig(process.env, privateShop);
const initialShop = hostedDemo
  ? { ...INITIAL_SHOP, shopName: 'Sharma Kirana Store', ownerName: 'Ramesh', city: '', upi: '' }
  : INITIAL_SHOP;

app.disable('x-powered-by');
if (!hostedDemo) app.use(cors());
// A deliberately tiny, unprivileged health check for the hosting provider.
app.get('/api/health', (_req, res) => res.set('Cache-Control', 'no-store').json({ ok: true }));
// Telegram authenticates its webhook by a private header, independent of dashboard Origin.
if (hostedTelegram) app.use('/api/telegram/webhook', hostedTelegram.router);
if (ownerTelegram) app.use('/api/telegram/owner/webhook', createOwnerTelegramWebhook({ config: ownerTelegram }));
if (hostedDemo) app.use(hostedAccess.middleware);
app.use(express.json({ limit: publicDemo ? '16kb' : '100kb' }));
// Mounted after global shopkeeper authentication; the sample site never exposes it.
if (productDemand) app.use('/api/product-demand', demandModule.createProductDemandRouter({ service: productDemand }));
if (publicDemo) {
  app.use('/api', (_req, res, next) => {
    const json = res.json.bind(res);
    res.json = (value) => json(stripHostedTelegramFields(value));
    return next();
  });
}

const shopSchema = new mongoose.Schema(
  {
    key: { type: String, unique: true, default: 'primary' }, shopName: String, ownerName: String, city: String, upi: String,
    reminderLanguage: { type: String, enum: ['english', 'hinglish', 'hindi'], default: 'hinglish' },
    reminderTone: { type: String, enum: ['polite', 'friendly', 'formal'], default: 'polite' },
    reminderLength: { type: String, enum: ['short', 'standard'], default: 'standard' },
  },
  { versionKey: false }
);
const Shop = mongoose.model('Shop', shopSchema);

function dateLabel(now = new Date()) { return formatIndiaDateTime(now); }
function txTimestamp(now = new Date()) { return now.getTime(); }
function isToday(now) { return indiaBusinessDate(now) === indiaBusinessDate(new Date()); }
async function ensureSeedData() {
  await Shop.updateOne({ key: 'primary' }, { $setOnInsert: { key: 'primary', ...initialShop } }, { upsert: true });
  // A real shop must stock its own catalog. Never invent saleable inventory.
  if (!privateShop && !atlasDatabase) await ensureStarterCatalog({ shopKey: 'primary' });
  if (publicDemo && !atlasDatabase) {
    await Customer.updateOne({ id: 'demo-customer' }, { $setOnInsert: {
      id: 'demo-customer', name: 'Walk-in Customer', phone: '0000000001',
      balance: 0, lastTx: 'Sample account opened', history: [],
    } }, { upsert: true });
  }
}
async function dashboard(res) {
  const [shop, customers] = await Promise.all([Shop.findOne({ key: 'primary' }).lean(), Customer.find().lean()]);
  const visibleShop = { ...initialShop, ...shop };
  // Present the replacement copy without migrating older synthetic seed rows.
  if (hostedDemo && visibleShop.shopName === 'Khatabook Demo Shop') visibleShop.shopName = initialShop.shopName;
  if (hostedDemo && visibleShop.ownerName === 'Demo Operator') visibleShop.ownerName = initialShop.ownerName;
  res.json({ shop: visibleShop, customers, ...(publicDemo ? { demoMode: 'public' } : {}), ...(privateShop ? { privateShop: true } : {}) });
}


app.get('/api/dashboard', async (_req, res, next) => { try { await dashboard(res); } catch (error) { next(error); } });
app.post('/api/customers', async (req, res, next) => {
  try {
    const { name, phone, opening = 0, openingType = 'udhaar' } = req.body;
    if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ message: 'Customer name is required.' });
    if (typeof phone !== 'string' || !/^\d{10}$/.test(phone.trim())) return res.status(400).json({ message: 'Enter a mobile number with exactly 10 digits.' });
    if (!['udhaar', 'jama'].includes(openingType)) return res.status(400).json({ message: 'Invalid opening balance type.' });
    const amount = Math.max(0, Number(opening) || 0);
    const now = new Date(); const ts = txTimestamp(now);
    const history = amount ? [{ id: `t-${ts}`, date: dateLabel(now), ts, type: openingType, amount, note: 'Opening balance', isToday: isToday(now) }] : [];
    const customer = await Customer.create({ id: `c-${ts}`, name: name.trim(), phone: phone.trim(), balance: openingType === 'udhaar' ? amount : -amount, lastTx: amount ? `${dateLabel(now)} · ${openingType === 'udhaar' ? 'Udhaar' : 'Jama'} ${fmtINR(amount)}` : 'Added today', history });
    res.status(201).json({ customer });
  } catch (error) { next(error); }
});
app.post('/api/customers/:id/entries', async (req, res, next) => {
  try {
    const { type, amount, note = '', paymentMethod = 'unknown' } = req.body;
    const numericAmount = Number(amount);
    const amountPaise = Math.round(numericAmount * 100);
    if (!['udhaar', 'jama'].includes(type) || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      return res.status(400).json({ message: 'Use a valid entry type and amount.' });
    }
    if (type === 'jama' && !['cash', 'upi', 'unknown'].includes(paymentMethod)) {
      return res.status(400).json({ message: 'Choose Cash, UPI, or Not recorded.' });
    }
    const postedAmount = amountPaise / 100;
    const now = new Date(); const ts = txTimestamp(now);
    const entry = { id: `t-${randomUUID()}`, date: dateLabel(now), ts, type, amount: postedAmount,
      note: String(note).trim() || (type === 'udhaar' ? 'Udhaar given' : 'Payment received'), isToday: isToday(now),
      ...(type === 'jama' ? { paymentMethod, receiptPaise: amountPaise } : {}) };
    const customer = await Customer.findOneAndUpdate({ id: req.params.id }, {
      $inc: { balance: type === 'udhaar' ? postedAmount : -postedAmount },
      $push: { history: { $each: [entry], $position: 0 } },
      $set: { lastTx: `${dateLabel(now)} · ${type === 'udhaar' ? 'Udhaar' : 'Jama'} ${fmtINR(postedAmount)}` },
    }, { new: true });
    if (!customer) return res.status(404).json({ message: 'Customer was not found.' });
    res.status(201).json({ customer });
  } catch (error) { next(error); }
});
app.put('/api/shop', async (req, res, next) => {
  if (publicDemo) return res.status(403).json({ message: 'Shop settings are read-only in this workspace.' });
  try {
    const { shopName, ownerName, city = '', upi = '', reminderLanguage = 'hinglish', reminderTone = 'polite', reminderLength = 'standard' } = req.body;
    if (!shopName?.trim() || !ownerName?.trim()) return res.status(400).json({ message: 'Shop and shopkeeper names are required.' });
    if (!['english', 'hinglish', 'hindi'].includes(reminderLanguage) || !['polite', 'friendly', 'formal'].includes(reminderTone) || !['short', 'standard'].includes(reminderLength)) return res.status(400).json({ message: 'Invalid reminder preference.' });
    const previous = await Shop.findOne({ key: 'primary' }).lean();
    const shop = await Shop.findOneAndUpdate({ key: 'primary' }, { $set: { shopName: shopName.trim(), ownerName: ownerName.trim(), city: city.trim(), upi: upi.trim(), reminderLanguage, reminderTone, reminderLength } }, { new: true, upsert: true, setDefaultsOnInsert: true });
    res.json({ shop });
    const preferenceChanged = !previous || previous.reminderLanguage !== reminderLanguage || previous.reminderTone !== reminderTone || previous.reminderLength !== reminderLength;
    if (!hostedDemo && preferenceChanged) {
      void syncShopReminderPreferences({ reminderLanguage, reminderTone, reminderLength })
        .then((result) => {
          if (!result.synced) console.warn('Geniffy reminder preference mirror skipped:', result.reason);
        })
        .catch(() => console.warn('Geniffy reminder preference mirror failed.'));
    }
  } catch (error) { next(error); }
});

if (hostedDemo) {
  app.use('/api/memory', (_req, res) => res.status(503).json({
    code: 'DEMO_INTEGRATION_DISABLED',
    message: publicDemo ? 'External memory is unavailable in this workspace.' : 'External memory is disabled on this dashboard.',
  }));
}

app.get('/api/memory/session', async (_req, res) => {
  const session = await getSessionMemory();
  res.json(session);
});
app.get('/api/memory/context/:purpose', async (req, res) => {
  const context = await getRelevantShopkeeperMemory({ purpose: req.params.purpose });
  res.json(context);
});
app.post('/api/memory', async (req, res, next) => {
  try {
    const result = await saveShopkeeperMemory(req.body || {});
    res.status(201).json(result);
  } catch (error) { next(error); }
});
app.post('/api/memory/assist', async (req, res, next) => {
  try {
    const result = await assistWithMemory(req.body || {});
    res.json(result);
  } catch (error) { next(error); }
});
app.delete('/api/memory/:id', async (req, res, next) => {
  try {
    const result = await deleteShopkeeperMemory(req.params.id);
    res.json(result);
  } catch (error) { next(error); }
});

if (publicDemo) {
  app.post('/api/orders', (req, res, next) => {
    const { customerPhone, source } = req.body || {};
    if ((customerPhone && (typeof customerPhone !== 'string' || !/^0000000\d{3}$/.test(customerPhone.trim()))) ||
        source === 'telegram' || Object.keys(req.body || {}).some((key) => /^telegram/i.test(key))) {
      return res.status(400).json({ message: 'Use a sample customer and sample phone number. Telegram orders must come from the connected bot.' });
    }
    return next();
  });
  app.post('/api/customers/:id/telegram-reminder', (_req, res) => res.status(503).json({
    code: 'DEMO_INTEGRATION_DISABLED',
    message: 'Telegram reminders are unavailable in this workspace.',
  }));
}

app.use('/api/orders', createOrderRouter());
app.use('/api/products', createInventoryRouter());
if (privateShop) {
  const privateReminderBot = createTelegramBot({ token: process.env.TELEGRAM_WEBHOOK_ENABLED === '1' ? process.env.TELEGRAM_BOT_TOKEN : '' });
  app.use('/api/customers', createPrivateTelegramReminderRouter({
    telegramBot: privateReminderBot,
    allowHostedRequest: hostedAccess.allowTelegramReminder,
    loadShop: () => Shop.findOne({ key: 'primary' }).select('shopName -_id').lean(),
  }));
} else {
  app.use('/api/customers', createTelegramReminderRouter({
    telegramBot,
    ...(hostedDemo ? { allowHostedRequest: hostedAccess.allowTelegramReminder } : {}),
  }));
}
app.get('/api/customers/:id/ledger', async (req, res, next) => { try { res.json({ transactions: await getCustomerLedger(req.params.id) }); } catch (error) { next(error); } });
app.post('/api/customers/:id/ledger', async (req, res, next) => { try { const transaction = await recordManualLedgerEntry({ ...req.body, customerId: req.params.id }); res.status(201).json({ transaction }); } catch (error) { next(error); } });

if (hostedDemo) {
  app.use('/api', (_req, res) => res.status(404).json({ message: 'API route was not found.' }));
  // Global auth runs before any built assets or HTML are served.
  app.use(express.static(distPath, { index: false, cacheControl: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/assets/') || !req.accepts('html')) {
      return res.status(404).end();
    }
    return res.sendFile(indexPath, { cacheControl: false }, (error) => {
      if (error) next(error);
    });
  });
}

app.use((error, _req, res, _next) => {
  if (hostedDemo) {
    console.error('Hosted dashboard request failed.');
  } else {
    console.error(error);
  }
  const status = error.statusCode || error.status || 500;
  res.status(status).json({
    message: status >= 500 ? 'Something went wrong. Please try again.' : error.message,
    ...(error.code ? { code: error.code } : {}),
    ...(error.order ? { order: error.order } : {}),
  });
});

let httpServer = null;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Shutting down (${signal})...`);
  await telegramBot.stop();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await mongoose.disconnect().catch(() => {});
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

mongoose
  .connect(mongoUri, hostedDatabase ? { dbName: hostedDatabase.name, serverSelectionTimeoutMS: 12_000, maxPoolSize: 6 } : {})
  .then(async () => {
    await ensureSeedData();
    hostedTelegram?.attachStatusNotifier();
    const ready = () => console.log(`Khatabook ${privateShop ? 'private shop' : publicDemo ? 'public sample' : hostedDemo ? 'private sample' : 'API'} running on ${port}`);
    httpServer = hostedDemo ? app.listen(port, '0.0.0.0', ready) : app.listen(port, ready);
    if (!hostedDemo) telegramBot.start();
  })
  .catch((error) => {
    if (hostedDemo) {
      console.error('Could not connect to the hosted database or initialize the shop. Check provider database configuration.');
    } else {
      console.error('Could not connect to MongoDB:', error.message);
    }
    process.exit(1);
  });
