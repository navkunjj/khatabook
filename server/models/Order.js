import mongoose from 'mongoose';

export const ORDER_STATUSES = [
  'awaiting_confirmation',
  'pending',
  'accepted',
  'rejected',
  'completed',
  'cancelled',
  'expired',
];

export const ORDER_STATUS_TRANSITIONS = {
  awaiting_confirmation: ['pending', 'cancelled', 'expired'],
  pending: ['accepted', 'rejected', 'cancelled', 'awaiting_confirmation'],
  accepted: ['completed', 'cancelled'],
  rejected: [],
  completed: [],
  cancelled: [],
  expired: [],
};

const orderItemSchema = new mongoose.Schema(
  {
    productId: { type: String, trim: true, default: '' },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    quantity: { type: String, required: true, trim: true, maxlength: 40 },
    numericQuantity: { type: Number, default: null },
    unit: { type: String, trim: true, default: '', maxlength: 30 },
    unitPrice: { type: Number, default: null },
    subtotal: { type: Number, default: null },
  },
  { _id: false }
);

const priceSnapshotItemSchema = new mongoose.Schema(
  {
    productId: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    quantity: { type: String, required: true, trim: true },
    numericQuantity: { type: Number, required: true },
    unit: { type: String, trim: true, default: '' },
    unitPrice: { type: Number, required: true, min: 0 },
    subtotal: { type: Number, required: true, min: 0 },
    availableStockAtQuote: { type: Number, default: 0 },
  },
  { _id: false }
);

const quotationSchema = new mongoose.Schema(
  {
    totalAmount: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'INR' },
    generatedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    reconfirmReason: { type: String, trim: true, default: '' },
    priceSnapshot: { type: [priceSnapshotItemSchema], default: [] },
  },
  { _id: false }
);

const stockReservationSchema = new mongoose.Schema(
  {
    reserved: { type: Boolean, default: false },
    deducted: { type: Boolean, default: false },
    released: { type: Boolean, default: false },
  },
  { _id: false }
);

const statusHistorySchema = new mongoose.Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    changedAt: { type: Date, default: Date.now, required: true },
    changedBy: { type: String, trim: true, default: 'shopkeeper', maxlength: 60 },
    note: { type: String, trim: true, default: '', maxlength: 300 },
  },
  { _id: false }
);

const telegramMetaSchema = new mongoose.Schema(
  {
    userId: { type: String, trim: true, default: '', maxlength: 40 },
    chatId: { type: String, trim: true, default: '', maxlength: 40 },
    username: { type: String, trim: true, default: '', maxlength: 64 },
    firstName: { type: String, trim: true, default: '', maxlength: 80 },
    lastName: { type: String, trim: true, default: '', maxlength: 80 },
    messageId: { type: String, trim: true, default: '', maxlength: 40 },
    updateId: { type: String, trim: true, default: '', maxlength: 40 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    shopKey: { type: String, default: 'primary', index: true },
    customerId: { type: String, trim: true, default: '' },
    customerName: { type: String, required: true, trim: true, maxlength: 100 },
    customerPhone: { type: String, trim: true, default: '', maxlength: 25 },
    items: {
      type: [orderItemSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one ordered product is required.',
      },
    },
    notes: { type: String, trim: true, default: '', maxlength: 500 },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: 'pending',
      required: true,
      index: true,
    },
    customerConfirmationStatus: {
      type: String,
      enum: ['not_required', 'pending', 'confirmed', 'cancelled', 'expired', 'reconfirmation_required'],
      default: 'not_required',
    },
    quotation: {
      type: quotationSchema,
      default: () => ({}),
    },
    settlement: {
      type: new mongoose.Schema({
        revision: { type: Number, required: true },
        totalPaise: { type: Number, required: true },
        paidPaise: { type: Number, required: true },
        previousPaidPaise: { type: Number, default: 0 },
        paymentMethod: { type: String, enum: ['cash', 'upi', 'unknown'], default: 'unknown' },
        previousPaymentMethod: { type: String, enum: ['cash', 'upi', 'unknown'], default: 'unknown' },
        receiptVersion: Number,
        synced: { type: Boolean, default: false },
        recordedAt: { type: Date, required: true },
        note: { type: String, default: '' },
      }, { _id: false }),
      default: undefined,
    },
    stockReservation: {
      type: stockReservationSchema,
      default: () => ({}),
    },
    source: {
      type: String,
      enum: ['telegram', 'web'],
      default: 'web',
      required: true,
    },
    telegram: {
      type: telegramMetaSchema,
      default: () => ({}),
    },
    // Optional sparse unique keys for Phase 1/2/3 duplicate prevention (omit when absent)
    idempotencyKey: { type: String, trim: true, unique: true, sparse: true },
    telegramDedupeKey: { type: String, trim: true, unique: true, sparse: true },
    processedCallbackIds: { type: [String], default: [] },
    contentFingerprint: { type: String, index: true },
    statusHistory: {
      type: [statusHistorySchema],
      default: [],
    },
    requestedAt: { type: Date, default: Date.now, required: true, index: true },
    acceptedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
  },
  {
    collection: 'orders',
    timestamps: true,
    versionKey: false,
  }
);

orderSchema.index({ status: 1, requestedAt: -1 });
orderSchema.index({ 'telegram.userId': 1, requestedAt: -1 });
orderSchema.index({ 'telegram.chatId': 1, requestedAt: -1 });
orderSchema.index({ 'quotation.expiresAt': 1, status: 1 });
orderSchema.index({ processedCallbackIds: 1 });

export const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);
