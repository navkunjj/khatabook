import mongoose from 'mongoose';

export const LEDGER_TYPES = ['PURCHASE', 'PAYMENT', 'RETURN', 'REFUND', 'DEBT_ADJUSTMENT', 'OPENING_BALANCE', 'REVERSAL'];

const ledgerTransactionSchema = new mongoose.Schema({
  transactionId: { type: String, required: true, unique: true },
  customerId: { type: String, required: true, index: true },
  type: { type: String, enum: LEDGER_TYPES, required: true },
  // Positive increases what the customer owes; negative reduces it or records a payable.
  amountPaise: { type: Number, required: true },
  description: { type: String, trim: true, maxlength: 500, required: true },
  relatedOrderId: { type: String, trim: true, default: '', index: true },
  items: { type: [mongoose.Schema.Types.Mixed], default: [] },
  paymentMethod: { type: String, trim: true, default: '' },
  createdBy: { type: String, enum: ['telegram', 'automatic-system', 'shopkeeper'], required: true },
  idempotencyKey: { type: String, trim: true, required: true, unique: true },
  audit: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { collection: 'ledger_transactions', timestamps: true, versionKey: false });

ledgerTransactionSchema.index({ customerId: 1, createdAt: -1 });
export const LedgerTransaction = mongoose.models.LedgerTransaction || mongoose.model('LedgerTransaction', ledgerTransactionSchema);
