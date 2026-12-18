import mongoose from 'mongoose';

const entrySchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    date: String,
    ts: Number,
    type: { type: String, enum: ['udhaar', 'jama'] },
    amount: Number,
    note: String,
    isToday: Boolean,
    paymentMethod: { type: String, enum: ['cash', 'upi', 'unknown'] },
    receiptPaise: { type: Number, validate: Number.isSafeInteger },
    receiptReclassification: Boolean,
  },
  { _id: false }
);

const customerOrderSummarySchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true },
    status: { type: String, required: true },
    totalAmount: { type: Number, default: 0 },
    itemCount: { type: Number, default: 0 },
    orderedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const customerSchema = new mongoose.Schema(
  {
    id: { type: String, unique: true, required: true },
    name: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    balance: { type: Number, default: 0 },
    lastTx: { type: String, default: 'Added today' },
    history: { type: [entrySchema], default: [] },

    // Phase 3 Telegram & Order linking (strictly separate from Digital Khata Udhaar/Jama)
    telegramChatId: { type: String, trim: true, unique: true, sparse: true },
    telegramUserId: { type: String, trim: true, default: '' },
    telegramUsername: { type: String, trim: true, default: '' },
    telegramReminderOptOut: { type: Boolean, default: false, select: false },
    telegramReminderLastAttempt: { type: Date, default: null, select: false },
    source: { type: String, enum: ['manual', 'telegram'], default: 'manual' },
    orderCount: { type: Number, default: 0, min: 0 },
    lastOrderId: { type: String, trim: true, default: '' },
    lastOrderAt: { type: Date, default: null },
    orderHistory: { type: [customerOrderSummarySchema], default: [] },
  },
  {
    collection: 'customers',
    versionKey: false,
  }
);

customerSchema.index({ phone: 1 });

export const Customer = mongoose.models.Customer || mongoose.model('Customer', customerSchema);
