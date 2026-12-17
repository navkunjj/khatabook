import mongoose from 'mongoose';

export const ALLOWED_UNITS = [
  'kg',
  'gram',
  'litre',
  'ml',
  'packet',
  'piece',
  'dozen',
  'bottle',
  'box',
  'pouch',
];

const productSchema = new mongoose.Schema(
  {
    productId: { type: String, required: true, unique: true, index: true },
    shopKey: { type: String, default: 'primary', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    normalizedName: { type: String, required: true, trim: true, lowercase: true, index: true },
    aliases: { type: [String], default: [] },
    category: { type: String, required: true, trim: true, default: 'General', maxlength: 60 },
    description: { type: String, trim: true, default: '', maxlength: 400 },
    sellingPrice: { type: Number, required: true, min: 0 },
    unit: { type: String, required: true, trim: true, default: 'piece', maxlength: 30 },
    totalStock: { type: Number, required: true, min: 0, default: 0 },
    reservedStock: { type: Number, required: true, min: 0, default: 0 },
    lowStockThreshold: { type: Number, required: true, min: 0, default: 5 },
    active: { type: Boolean, default: true, index: true },
  },
  {
    collection: 'products',
    timestamps: true,
    versionKey: false,
  }
);

productSchema.index({ shopKey: 1, normalizedName: 1, unit: 1 });
productSchema.index({ shopKey: 1, active: 1, category: 1 });
productSchema.index({ shopKey: 1, updatedAt: -1 });

export function serializeProduct(doc) {
  if (!doc) return null;
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const totalStock = Number(p.totalStock) || 0;
  const reservedStock = Number(p.reservedStock) || 0;
  const availableStock = Math.max(0, Number((totalStock - reservedStock).toFixed(3)));
  const lowStockThreshold = Number(p.lowStockThreshold) || 0;
  const active = Boolean(p.active);

  return {
    productId: p.productId,
    shopKey: p.shopKey || 'primary',
    name: p.name,
    aliases: Array.isArray(p.aliases) ? p.aliases : [],
    category: p.category || 'General',
    description: p.description || '',
    sellingPrice: Number(p.sellingPrice) || 0,
    unit: p.unit || 'piece',
    totalStock,
    reservedStock,
    availableStock,
    lowStockThreshold,
    active,
    isOutOfStock: availableStock <= 0,
    isLowStock: active && availableStock > 0 && availableStock <= lowStockThreshold,
    createdAt: p.createdAt || null,
    updatedAt: p.updatedAt || null,
  };
}

export const Product = mongoose.models.Product || mongoose.model('Product', productSchema);
