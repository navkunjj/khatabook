import './server/env.js';
import cors from 'cors';
import express from 'express';
import mongoose from 'mongoose';
import { INITIAL_CUSTOMERS, INITIAL_SHOP, fmtINR } from './src/data/initialKhata.js';
import {
  assistWithMemory,
  deleteShopkeeperMemory,
  getRelevantShopkeeperMemory,
  getSessionMemory,
  saveShopkeeperMemory,
  syncShopReminderPreferences,
} from './server/geniffy.js';
import { createOrderRouter } from './server/orders.js';
import { createTelegramBot } from './server/services/telegramBot.js';

const app = express();
const port = process.env.PORT || 5000;
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/khatabook';

app.use(cors());
app.use(express.json({ limit: '100kb' }));

const entrySchema = new mongoose.Schema(
  { id: { type: String, required: true }, date: String, ts: Number, type: { type: String, enum: ['udhaar', 'jama'] }, amount: Number, note: String, isToday: Boolean },
  { _id: false }
);
const customerSchema = new mongoose.Schema(
  { id: { type: String, unique: true, required: true }, name: String, phone: String, balance: Number, lastTx: String, history: [entrySchema] },
  { versionKey: false }
);
const shopSchema = new mongoose.Schema(
  {
    key: { type: String, unique: true, default: 'primary' }, shopName: String, ownerName: String, city: String, upi: String,
    reminderLanguage: { type: String, enum: ['english', 'hinglish', 'hindi'], default: 'hinglish' },
    reminderTone: { type: String, enum: ['polite', 'friendly', 'formal'], default: 'polite' },
    reminderLength: { type: String, enum: ['short', 'standard'], default: 'standard' },
  },
  { versionKey: false }
);
const Customer = mongoose.model('Customer', customerSchema);
const Shop = mongoose.model('Shop', shopSchema);

function dateLabel(now = new Date()) {
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }).format(now).replace(',', '');
}
function txTimestamp(now = new Date()) { return now.getTime(); }
function isToday(now) { return now.toDateString() === new Date().toDateString(); }
async function ensureSeedData() {
  const count = await Customer.countDocuments();
  if (!count) await Customer.insertMany(INITIAL_CUSTOMERS);
  await Shop.updateOne({ key: 'primary' }, { $setOnInsert: { key: 'primary', ...INITIAL_SHOP } }, { upsert: true });
}
async function dashboard(res) {
  const [shop, customers] = await Promise.all([Shop.findOne({ key: 'primary' }).lean(), Customer.find().lean()]);
  res.json({ shop: { ...INITIAL_SHOP, ...shop }, customers });
}

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/dashboard', async (_req, res, next) => { try { await dashboard(res); } catch (error) { next(error); } });
app.post('/api/customers', async (req, res, next) => {
  try {
    const { name, phone, opening = 0, openingType = 'udhaar' } = req.body;
    if (!name?.trim() || !phone?.trim()) return res.status(400).json({ message: 'Customer name and mobile number are required.' });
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
    const { type, amount, note = '' } = req.body;
    const numericAmount = Number(amount);
    if (!['udhaar', 'jama'].includes(type) || !(numericAmount > 0)) return res.status(400).json({ message: 'Use a valid entry type and amount.' });
    const customer = await Customer.findOne({ id: req.params.id });
    if (!customer) return res.status(404).json({ message: 'Customer was not found.' });
    const now = new Date(); const ts = txTimestamp(now);
    const entry = { id: `t-${ts}`, date: dateLabel(now), ts, type, amount: numericAmount, note: note.trim() || (type === 'udhaar' ? 'Udhaar given' : 'Payment received'), isToday: isToday(now) };
    customer.balance += type === 'udhaar' ? numericAmount : -numericAmount;
    customer.lastTx = `${dateLabel(now)} · ${type === 'udhaar' ? 'Udhaar' : 'Jama'} ${fmtINR(numericAmount)}`;
    customer.history.unshift(entry);
    await customer.save();
    res.status(201).json({ customer });
  } catch (error) { next(error); }
});
app.put('/api/shop', async (req, res, next) => {
  try {
    const { shopName, ownerName, city = '', upi = '', reminderLanguage = 'hinglish', reminderTone = 'polite', reminderLength = 'standard' } = req.body;
    if (!shopName?.trim() || !ownerName?.trim()) return res.status(400).json({ message: 'Shop and shopkeeper names are required.' });
    if (!['english', 'hinglish', 'hindi'].includes(reminderLanguage) || !['polite', 'friendly', 'formal'].includes(reminderTone) || !['short', 'standard'].includes(reminderLength)) return res.status(400).json({ message: 'Invalid reminder preference.' });
    const previous = await Shop.findOne({ key: 'primary' }).lean();
    const shop = await Shop.findOneAndUpdate({ key: 'primary' }, { $set: { shopName: shopName.trim(), ownerName: ownerName.trim(), city: city.trim(), upi: upi.trim(), reminderLanguage, reminderTone, reminderLength } }, { new: true, upsert: true, setDefaultsOnInsert: true });
    res.json({ shop });
    const preferenceChanged = !previous || previous.reminderLanguage !== reminderLanguage || previous.reminderTone !== reminderTone || previous.reminderLength !== reminderLength;
    if (preferenceChanged) {
      void syncShopReminderPreferences({ reminderLanguage, reminderTone, reminderLength })
        .then((result) => {
          if (!result.synced) console.warn('Geniffy reminder preference mirror skipped:', result.reason);
        })
        .catch(() => console.warn('Geniffy reminder preference mirror failed.'));
    }
  } catch (error) { next(error); }
});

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

app.use('/api/orders', createOrderRouter());

app.use((error, _req, res, _next) => {
  console.error(error);
  const status = error.statusCode || error.status || 500;
  res.status(status).json({ message: status === 500 ? 'Geniffy or database error. Please try again.' : error.message });
});

let httpServer = null;
const telegramBot = createTelegramBot();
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
  .connect(mongoUri)
  .then(async () => {
    await ensureSeedData();
    httpServer = app.listen(port, () => console.log(`Khatabook API running on ${port}`));
    telegramBot.start();
  })
  .catch((error) => {
    console.error('Could not connect to MongoDB:', error.message);
    process.exit(1);
  });
