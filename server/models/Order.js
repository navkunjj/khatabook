import mongoose from 'mongoose';

export const ORDER_STATUSES = ['pending', 'accepted', 'rejected', 'completed'];

export const ORDER_STATUS_TRANSITIONS = {
  pending: ['accepted', 'rejected'],
  accepted: ['completed'],
  rejected: [],
  completed: [],
};

const orderItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    quantity: { type: String, required: true, trim: true, maxlength: 40 },
    unit: { type: String, trim: true, default: '', maxlength: 30 },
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
    // Optional sparse unique keys for Phase 1/2 duplicate prevention (omit when absent)
    idempotencyKey: { type: String, trim: true, unique: true, sparse: true },
    telegramDedupeKey: { type: String, trim: true, unique: true, sparse: true },
    contentFingerprint: { type: String, index: true },
    statusHistory: {
      type: [statusHistorySchema],
      default: [],
    },
    requestedAt: { type: Date, default: Date.now, required: true, index: true },
    acceptedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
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

export const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);
