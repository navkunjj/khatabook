import crypto from 'node:crypto';
import express from 'express';
import { ALLOWED_UNITS, Product, serializeProduct } from '../models/Product.js';
import { Order } from '../models/Order.js';
import { indiaBusinessDate } from '../../src/utils/businessTime.js';
import { STARTER_PRODUCTS } from './starterCatalog.js';

const UNIT_ALIASES = new Map([
  ['kg', 'kg'],
  ['kgs', 'kg'],
  ['kilo', 'kg'],
  ['kilos', 'kg'],
  ['kilogram', 'kg'],
  ['kilograms', 'kg'],
  ['किलो', 'kg'],
  ['g', 'gram'],
  ['gm', 'gram'],
  ['gms', 'gram'],
  ['gram', 'gram'],
  ['grams', 'gram'],
  ['ग्राम', 'gram'],
  ['l', 'litre'],
  ['lt', 'litre'],
  ['ltr', 'litre'],
  ['ltrs', 'litre'],
  ['litre', 'litre'],
  ['litres', 'litre'],
  ['liter', 'litre'],
  ['liters', 'litre'],
  ['लीटर', 'litre'],
  ['ml', 'ml'],
  ['mls', 'ml'],
  ['pkt', 'packet'],
  ['pkts', 'packet'],
  ['pack', 'packet'],
  ['packs', 'packet'],
  ['packet', 'packet'],
  ['packets', 'packet'],
  ['पैकेट', 'packet'],
  ['pc', 'piece'],
  ['pcs', 'piece'],
  ['piece', 'piece'],
  ['pieces', 'piece'],
  ['unit', 'piece'],
  ['units', 'piece'],
  ['dozen', 'dozen'],
  ['dozens', 'dozen'],
  ['dz', 'dozen'],
  ['दर्जन', 'dozen'],
  ['btl', 'bottle'],
  ['bottle', 'bottle'],
  ['bottles', 'bottle'],
  ['बोतल', 'bottle'],
  ['box', 'box'],
  ['boxes', 'box'],
  ['dibba', 'box'],
  ['pouch', 'pouch'],
  ['pouches', 'pouch'],
  ['thaili', 'pouch'],
]);

const HINGLISH_SYNONYMS = new Map([
  ['aata', 'atta'],
  ['doodh', 'milk'],
  ['dudh', 'milk'],
  ['दूध', 'milk'],
  ['आटा', 'atta'],
  ['chini', 'sugar'],
  ['cheeni', 'sugar'],
  ['चीनी', 'sugar'],
  ['chawal', 'rice'],
  ['चावल', 'rice'],
  ['tel', 'oil'],
  ['तेल', 'oil'],
  ['namak', 'salt'],
  ['नमक', 'salt'],
  ['chai', 'tea'],
  ['chay', 'tea'],
  ['चाय', 'tea'],
  ['daal', 'dal'],
  ['दाल', 'dal'],
  ['sarson', 'mustard'],
  ['सरसों', 'mustard'],
  ['makhan', 'butter'],
  ['ghee', 'ghee'],
  ['घी', 'ghee'],
  ['paneer', 'paneer'],
  ['पनीर', 'paneer'],
  ['anda', 'eggs'],
  ['ande', 'eggs'],
  ['egg', 'eggs'],
  ['अंडे', 'eggs'],
  ['aloo', 'potato'],
  ['alu', 'potato'],
  ['potatoes', 'potato'],
  ['आलू', 'potato'],
  ['pyaz', 'onion'],
  ['pyaaz', 'onion'],
  ['kanda', 'onion'],
  ['onions', 'onion'],
  ['प्याज', 'onion'],
  ['sabun', 'soap'],
  ['साबुन', 'soap'],
  ['biscuits', 'biscuit'],
  ['बिस्कुट', 'biscuit'],
]);

function createHttpError(statusCode, message, extras = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extras);
  return err;
}

function cleanStr(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function normalizeUnit(rawUnit) {
  const clean = cleanStr(String(rawUnit ?? ''), 30);
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (UNIT_ALIASES.has(lower)) return UNIT_ALIASES.get(lower);
  // Preserve pack units like "5kg", "500ml", "1L", "250g", "1 packet", "6 pieces"
  return clean;
}

function parsePackUnit(rawUnit) {
  const clean = cleanStr(String(rawUnit ?? ''), 30).toLowerCase();
  if (!clean) return { count: 1, baseUnit: '' };
  const m = clean.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z\u0900-\u097F]+)$/);
  if (m) {
    const count = Number(m[1]);
    const baseUnit = UNIT_ALIASES.get(m[2]) || m[2];
    if (Number.isFinite(count) && count > 0) {
      return { count, baseUnit };
    }
  }
  return { count: 1, baseUnit: UNIT_ALIASES.get(clean) || clean };
}

function normalizeSearchText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandSynonyms(text) {
  const tokens = normalizeSearchText(text).split(' ').filter(Boolean);
  return tokens.map((tok) => HINGLISH_SYNONYMS.get(tok) || tok);
}

function generateProductId() {
  return `PRD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function parseNonNegativeNumber(raw, fieldName) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw createHttpError(400, `${fieldName} must be a non-negative number.`);
  }
  return Number(num.toFixed(3));
}

function parseAliases(rawAliases) {
  if (!rawAliases) return [];
  const arr = Array.isArray(rawAliases)
    ? rawAliases
    : typeof rawAliases === 'string'
    ? rawAliases.split(',')
    : [];
  return [...new Set(arr.map((a) => cleanStr(String(a), 60).toLowerCase()).filter(Boolean))].slice(0, 20);
}

async function aggregateSalesByProduct(shopKey) {
  const day = indiaBusinessDate(new Date());
  const start = new Date(`${day}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 86400000);
  const qtyExpr = {
    $ifNull: [
      '$items.numericQuantity',
      { $convert: { input: '$items.quantity', to: 'double', onError: 0, onNull: 0 } },
    ],
  };

  const sales = await Order.aggregate([
    { $match: { shopKey, status: 'completed' } },
    { $unwind: '$items' },
    { $match: { 'items.productId': { $ne: '' } } },
    {
      $group: {
        _id: { productId: '$items.productId', unit: '$items.unit' },
        totalQuantity: { $sum: qtyExpr },
        todayQuantity: {
          $sum: {
            $cond: [
              { $and: [{ $gte: ['$completedAt', start] }, { $lt: ['$completedAt', end] }] },
              qtyExpr,
              0,
            ],
          },
        },
      },
    },
  ]);

  const soldTotalByProduct = new Map();
  const soldTodayByProduct = new Map();
  for (const row of sales) {
    const id = row._id.productId;
    const totalQty = Number((Number(row.totalQuantity) || 0).toFixed(3));
    const todayQty = Number((Number(row.todayQuantity) || 0).toFixed(3));
    if (totalQty > 0) {
      if (!soldTotalByProduct.has(id)) soldTotalByProduct.set(id, []);
      soldTotalByProduct.get(id).push({ unit: row._id.unit, quantity: totalQty });
    }
    if (todayQty > 0) {
      if (!soldTodayByProduct.has(id)) soldTodayByProduct.set(id, []);
      soldTodayByProduct.get(id).push({ unit: row._id.unit, quantity: todayQty });
    }
  }
  return { soldTotalByProduct, soldTodayByProduct };
}

export async function listProducts({
  shopKey = 'primary',
  category = 'all',
  status = 'all',
  q = '',
} = {}) {
  const query = { shopKey };
  if (category && category !== 'all') {
    query.category = category;
  }

  const docs = await Product.find(query).sort({ updatedAt: -1, name: 1 }).lean();
  const { soldTotalByProduct, soldTodayByProduct } = await aggregateSalesByProduct(shopKey);
  const allSerialized = docs.map((doc) => ({
    ...serializeProduct(doc),
    soldTotal: soldTotalByProduct.get(doc.productId) || [],
    soldToday: soldTodayByProduct.get(doc.productId) || [],
  }));

  const search = cleanStr(q, 80).toLowerCase();
  const filtered = allSerialized.filter((p) => {
    if (status === 'active' && !p.active) return false;
    if (status === 'inactive' && p.active) return false;
    if (status === 'low_stock' && !p.isLowStock) return false;
    if (status === 'out_of_stock' && !(p.active && p.isOutOfStock)) return false;
    if (search) {
      const hay = `${p.name} ${p.category} ${p.description} ${p.unit} ${(p.aliases || []).join(' ')}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const summary = buildSummaryFromProducts(allSerialized);
  const categories = [...new Set(allSerialized.map((p) => p.category).filter(Boolean))].sort();

  return {
    products: filtered,
    summary,
    categories,
  };
}

function buildSummaryFromProducts(products) {
  const activeProducts = products.filter((p) => p.active);
  const lowStockProducts = activeProducts.filter((p) => p.isLowStock);
  const outOfStockProducts = activeProducts.filter((p) => p.isOutOfStock);
  const totalStock = Number(
    products.reduce((sum, p) => sum + (Number(p.totalStock) || 0), 0).toFixed(3)
  );
  const totalReservedStock = Number(
    products.reduce((sum, p) => sum + (Number(p.reservedStock) || 0), 0).toFixed(3)
  );
  const totalAvailableStock = Number(
    products.reduce((sum, p) => sum + (Number(p.availableStock) || 0), 0).toFixed(3)
  );
  const recentlyUpdatedProducts = [...products]
    .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime())
    .slice(0, 5);

  return {
    totalProducts: products.length,
    totalActiveProducts: activeProducts.length,
    totalStock,
    totalReservedStock,
    totalAvailableStock,
    lowStockCount: lowStockProducts.length,
    outOfStockCount: outOfStockProducts.length,
    lowStockProducts,
    outOfStockProducts,
    recentlyUpdatedProducts,
  };
}

export async function getInventorySummary({ shopKey = 'primary' } = {}) {
  const docs = await Product.find({ shopKey }).sort({ updatedAt: -1 }).lean();
  return buildSummaryFromProducts(docs.map(serializeProduct));
}

export async function createProduct(body = {}, { shopKey = 'primary' } = {}) {
  const name = cleanStr(body.name, 120);
  if (name.length < 2) {
    throw createHttpError(400, 'Product name is required (at least 2 characters).');
  }

  const category = cleanStr(body.category || 'General', 60) || 'General';
  const description = cleanStr(body.description || '', 400);
  const sellingPrice = Number(Number(body.sellingPrice).toFixed(2));
  if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
    throw createHttpError(400, 'Selling price must be 0 or greater.');
  }

  const unit = normalizeUnit(body.unit || 'piece') || 'piece';
  const totalStock = parseNonNegativeNumber(body.totalStock ?? 0, 'Total stock');
  const lowStockThreshold = parseNonNegativeNumber(
    body.lowStockThreshold ?? 5,
    'Low-stock threshold'
  );
  const active = body.active !== undefined ? Boolean(body.active) : true;
  const aliases = parseAliases(body.aliases);
  const normalizedName = normalizeSearchText(name);

  const duplicate = await Product.findOne({ shopKey, normalizedName, unit }).lean();
  if (duplicate) {
    throw createHttpError(
      409,
      `Product "${duplicate.name}" (${duplicate.unit}) already exists in inventory.`
    );
  }

  const created = await Product.create({
    productId: generateProductId(),
    shopKey,
    name,
    normalizedName,
    aliases,
    category,
    description,
    sellingPrice,
    unit,
    totalStock,
    reservedStock: 0,
    lowStockThreshold,
    active,
  });

  return serializeProduct(created);
}

export async function updateProduct(rawProductId, body = {}, { shopKey = 'primary' } = {}) {
  const productId = cleanStr(rawProductId, 40);
  if (!productId) throw createHttpError(400, 'Product ID is required.');

  const existing = await Product.findOne({ productId, shopKey });
  if (!existing) throw createHttpError(404, `Product ${productId} was not found.`);

  const updates = {};

  if (body.name !== undefined) {
    const name = cleanStr(body.name, 120);
    if (name.length < 2) throw createHttpError(400, 'Product name must be at least 2 characters.');
    updates.name = name;
    updates.normalizedName = normalizeSearchText(name);
  }

  if (body.category !== undefined) {
    updates.category = cleanStr(body.category || 'General', 60) || 'General';
  }
  if (body.description !== undefined) {
    updates.description = cleanStr(body.description, 400);
  }
  if (body.aliases !== undefined) {
    updates.aliases = parseAliases(body.aliases);
  }
  if (body.sellingPrice !== undefined) {
    const price = Number(Number(body.sellingPrice).toFixed(2));
    if (!Number.isFinite(price) || price < 0) {
      throw createHttpError(400, 'Selling price must be 0 or greater.');
    }
    updates.sellingPrice = price;
  }
  if (body.unit !== undefined) {
    const unit = normalizeUnit(body.unit);
    if (!unit) throw createHttpError(400, 'Measurement unit is required.');
    updates.unit = unit;
  }
  if (body.lowStockThreshold !== undefined) {
    updates.lowStockThreshold = parseNonNegativeNumber(
      body.lowStockThreshold,
      'Low-stock threshold'
    );
  }
  if (body.active !== undefined) {
    updates.active = Boolean(body.active);
  }
  if (body.totalStock !== undefined) {
    const nextTotal = parseNonNegativeNumber(body.totalStock, 'Total stock');
    if (nextTotal < existing.reservedStock) {
      throw createHttpError(
        409,
        `Total stock (${nextTotal}) cannot be lower than reserved stock (${existing.reservedStock}).`
      );
    }
    updates.totalStock = nextTotal;
  }
  if (body.expectedTotalStock !== undefined && (body.totalStock === undefined || !Number.isFinite(body.expectedTotalStock) || body.expectedTotalStock < 0)) {
    throw createHttpError(400, 'Expected total stock is invalid.');
  }

  const nextName = updates.normalizedName || existing.normalizedName;
  const nextUnit = updates.unit || existing.unit;
  if (nextName !== existing.normalizedName || nextUnit !== existing.unit) {
    const conflict = await Product.findOne({
      shopKey,
      normalizedName: nextName,
      unit: nextUnit,
      productId: { $ne: productId },
    }).lean();
    if (conflict) {
      throw createHttpError(409, `Another product "${conflict.name}" (${conflict.unit}) already exists.`);
    }
  }

  const updated = await Product.findOneAndUpdate(
    {
      productId,
      shopKey,
      ...(updates.totalStock !== undefined ? { reservedStock: { $lte: updates.totalStock } } : {}),
      ...(body.expectedTotalStock !== undefined ? { totalStock: body.expectedTotalStock } : {}),
    },
    { $set: updates },
    { new: true }
  ).lean();

  if (!updated) {
    throw createHttpError(
      409,
      'Stock changed while you were editing. Refresh inventory and try again.'
    );
  }
  return serializeProduct(updated);
}

export async function adjustProductStock(rawProductId, body = {}, { shopKey = 'primary' } = {}) {
  const productId = cleanStr(rawProductId, 40);
  if (!productId) throw createHttpError(400, 'Product ID is required.');

  if (body.totalStock !== undefined) {
    return updateProduct(productId, { totalStock: body.totalStock }, { shopKey });
  }

  const delta = Number(body.delta);
  if (!Number.isFinite(delta) || delta === 0) {
    throw createHttpError(400, 'Provide a valid non-zero stock delta or totalStock.');
  }

  const filter = { productId, shopKey };
  if (delta < 0) {
    const absDelta = Math.abs(delta);
    filter.$expr = {
      $gte: [{ $subtract: ['$totalStock', '$reservedStock'] }, absDelta],
    };
  }

  const updated = await Product.findOneAndUpdate(
    filter,
    { $inc: { totalStock: Number(delta.toFixed(3)) } },
    { new: true }
  ).lean();

  if (!updated) {
    const exists = await Product.findOne({ productId, shopKey }).lean();
    if (!exists) throw createHttpError(404, `Product ${productId} was not found.`);
    throw createHttpError(
      409,
      `Cannot reduce stock below reserved stock (${exists.reservedStock} ${exists.unit}).`
    );
  }
  return serializeProduct(updated);
}

export async function deleteProduct(rawProductId, { shopKey = 'primary' } = {}) {
  const productId = cleanStr(rawProductId, 40);
  if (!productId) throw createHttpError(400, 'Product ID is required.');

  const deleted = await Product.findOneAndDelete({
    productId,
    shopKey,
    reservedStock: { $lte: 0 },
  }).lean();

  if (!deleted) {
    const existing = await Product.findOne({ productId, shopKey }).lean();
    if (!existing) throw createHttpError(404, `Product ${productId} was not found.`);
    throw createHttpError(
      409,
      `Cannot delete "${existing.name}" while ${existing.reservedStock} ${existing.unit} is reserved for pending orders. Deactivate it instead.`
    );
  }
  return { deleted: true, productId };
}

export async function ensureStarterCatalog({ shopKey = 'primary' } = {}) {
  const existingCount = await Product.countDocuments({ shopKey });
  if (existingCount > 0) {
    return { seeded: false, inserted: 0, existingCount };
  }

  let inserted = 0;
  for (const item of STARTER_PRODUCTS) {
    const normalizedName = normalizeSearchText(item.name);
    const result = await Product.updateOne(
      { shopKey, normalizedName, unit: item.unit },
      {
        $setOnInsert: {
          productId: generateProductId(),
          shopKey,
          name: item.name,
          normalizedName,
          aliases: parseAliases(item.aliases),
          category: item.category,
          description: item.description || '',
          sellingPrice: item.sellingPrice,
          unit: item.unit,
          totalStock: item.totalStock,
          reservedStock: 0,
          lowStockThreshold: item.lowStockThreshold,
          active: true,
        },
      },
      { upsert: true }
    );
    if (result.upsertedCount > 0) inserted += 1;
  }

  return { seeded: true, inserted, existingCount: inserted };
}

function resolveQuantityInProductUnit(rawQty, rawUnit, productUnit) {
  const qtyText = String(rawQty ?? '').trim();
  const match = qtyText.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z\u0900-\u097F]*)$/);
  if (!match) {
    return { ok: false, reason: 'invalid_quantity' };
  }
  const numQty = Number(match[1]);
  if (!Number.isFinite(numQty) || numQty <= 0) {
    return { ok: false, reason: 'invalid_quantity' };
  }

  const reqPack = parsePackUnit(rawUnit || match[2] || '');
  const prodPack = parsePackUnit(productUnit);
  const reqUnit = reqPack.baseUnit;
  const prodUnit = prodPack.baseUnit;
  const reqTotal = numQty * reqPack.count;

  // No unit specified by customer -> count of product packs/units
  if (!reqUnit) {
    return { ok: true, effectiveQty: Number(numQty.toFixed(3)), displayUnit: productUnit };
  }

  // "packet" / "pouch" / "bottle" / "box" / "piece" count for packed goods (e.g. "1 milk packet" for 500ml, "1 packet atta" for 5kg)
  if (
    reqUnit === prodUnit &&
    prodPack.count === 1 &&
    reqPack.count === 1
  ) {
    return { ok: true, effectiveQty: Number(numQty.toFixed(3)), displayUnit: productUnit };
  }
  if (['packet', 'pouch', 'bottle', 'box'].includes(reqUnit) && reqPack.count === 1) {
    return { ok: true, effectiveQty: Number(numQty.toFixed(3)), displayUnit: productUnit };
  }

  // Compatible dimension conversion
  const toDimension = (count, unit) => {
    if (unit === 'kg') return { dim: 'mass', val: count * 1000 };
    if (unit === 'gram') return { dim: 'mass', val: count };
    if (unit === 'litre') return { dim: 'volume', val: count * 1000 };
    if (unit === 'ml') return { dim: 'volume', val: count };
    if (unit === 'dozen') return { dim: 'count', val: count * 12 };
    if (unit === 'piece') return { dim: 'count', val: count };
    return { dim: unit, val: count };
  };

  const reqDim = toDimension(reqTotal, reqUnit);
  const prodDim = toDimension(prodPack.count, prodUnit);

  if (reqDim.dim !== prodDim.dim) {
    return {
      ok: false,
      reason: 'unit_mismatch',
      expectedUnit: productUnit,
      requestedUnit: rawUnit || match[2] || reqUnit,
    };
  }

  const ratio = reqDim.val / prodDim.val;
  if (prodPack.count > 1) {
    const rounded = Math.round(ratio);
    if (rounded < 1 || Math.abs(ratio - rounded) > 1e-6) {
      return {
        ok: false,
        reason: 'pack_mismatch',
        expectedUnit: productUnit,
        requestedUnit: `${numQty} ${rawUnit || match[2] || reqUnit}`.trim(),
      };
    }
    return { ok: true, effectiveQty: rounded, displayUnit: productUnit };
  }

  return { ok: true, effectiveQty: Number(ratio.toFixed(3)), displayUnit: productUnit };
}

function scoreProductMatch(requestedName, product) {
  const reqNorm = normalizeSearchText(requestedName);
  const reqTokens = expandSynonyms(requestedName);
  const prodNorm = normalizeSearchText(product.name);
  const prodTokens = expandSynonyms(product.name);
  const aliasNorms = (product.aliases || []).map((a) => normalizeSearchText(a));

  if (reqNorm === prodNorm || aliasNorms.includes(reqNorm)) {
    return 100;
  }

  const reqCanon = reqTokens.join(' ');
  const prodCanon = prodTokens.join(' ');
  if (reqCanon && (reqCanon === prodCanon || aliasNorms.some((a) => expandSynonyms(a).join(' ') === reqCanon))) {
    return 95;
  }

  if (reqTokens.length > 0 && reqTokens.every((t) => prodTokens.includes(t))) {
    // Reward closer length matches (e.g. "Aashirvaad Atta" vs "Aashirvaad Atta 5kg")
    return 70 + Math.max(0, 15 - Math.abs(prodTokens.length - reqTokens.length) * 3);
  }

  if (prodTokens.length > 0 && prodTokens.every((t) => reqTokens.includes(t))) {
    return 65;
  }

  const overlap = reqTokens.filter((t) => prodTokens.includes(t)).length;
  if (overlap > 0) {
    const ratio = overlap / Math.max(reqTokens.length, prodTokens.length);
    if (ratio >= 0.5) return Math.round(40 + ratio * 20);
  }

  return 0;
}

export async function matchRequestedItemsAgainstInventory(parsedItems = [], { shopKey = 'primary' } = {}) {
  const docs = await Product.find({ shopKey }).lean();
  const catalog = docs.map(serializeProduct);

  const matched = [];
  const unavailable = [];
  const ambiguous = [];

  for (const reqItem of parsedItems) {
    const scored = catalog
      .map((product) => ({ product, score: scoreProductMatch(reqItem.name, product) }))
      .filter((entry) => entry.score >= 50)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      unavailable.push({
        requestedName: reqItem.name,
        requestedQuantity: reqItem.quantity,
        requestedUnit: reqItem.unit || '',
        reason: 'not_found',
        availableStock: 0,
        unit: reqItem.unit || '',
      });
      continue;
    }

    const activeMatches = scored.filter((entry) => entry.product.active);
    if (activeMatches.length === 0) {
      const inactiveProduct = scored[0].product;
      unavailable.push({
        requestedName: reqItem.name,
        productName: inactiveProduct.name,
        requestedQuantity: reqItem.quantity,
        requestedUnit: reqItem.unit || '',
        reason: 'inactive',
        availableStock: 0,
        unit: inactiveProduct.unit,
      });
      continue;
    }

    const topScore = activeMatches[0].score;
    const tiedTop = activeMatches.filter((entry) => topScore - entry.score <= 3 && topScore < 95);
    if (tiedTop.length > 1) {
      ambiguous.push({
        requestedName: reqItem.name,
        candidates: tiedTop.slice(0, 4).map((e) => ({
          productId: e.product.productId,
          name: e.product.name,
          unit: e.product.unit,
          sellingPrice: e.product.sellingPrice,
          availableStock: e.product.availableStock,
        })),
      });
      continue;
    }

    const product = activeMatches[0].product;
    const qtyCheck = resolveQuantityInProductUnit(reqItem.quantity, reqItem.unit, product.unit);
    if (!qtyCheck.ok) {
      unavailable.push({
        requestedName: reqItem.name,
        productName: product.name,
        requestedQuantity: reqItem.quantity,
        requestedUnit: reqItem.unit || '',
        reason: qtyCheck.reason,
        availableStock: product.availableStock,
        unit: product.unit,
      });
      continue;
    }

    const effectiveQty = qtyCheck.effectiveQty;
    const unitPrice = product.sellingPrice;
    const subtotal = Number((effectiveQty * unitPrice).toFixed(2));

    if (product.availableStock <= 0) {
      unavailable.push({
        requestedName: reqItem.name,
        productName: product.name,
        requestedQuantity: String(effectiveQty),
        requestedUnit: product.unit,
        reason: 'out_of_stock',
        availableStock: 0,
        unit: product.unit,
      });
      continue;
    }

    if (effectiveQty > product.availableStock) {
      unavailable.push({
        requestedName: reqItem.name,
        productName: product.name,
        requestedQuantity: String(effectiveQty),
        requestedUnit: product.unit,
        reason: 'insufficient_stock',
        availableStock: product.availableStock,
        unit: product.unit,
      });
      continue;
    }

    matched.push({
      productId: product.productId,
      name: product.name,
      quantity: String(effectiveQty),
      numericQuantity: effectiveQty,
      unit: product.unit,
      unitPrice,
      subtotal,
      availableStockAtQuote: product.availableStock,
    });
  }

  const totalAmount = Number(
    matched.reduce((sum, item) => sum + item.subtotal, 0).toFixed(2)
  );

  return {
    allAvailable: matched.length === parsedItems.length && unavailable.length === 0 && ambiguous.length === 0,
    matched,
    unavailable,
    ambiguous,
    totalAmount,
  };
}

/** Replay saved quantities by exact product ID; old names are never lookup keys. */
export async function matchExactRepeatItems(items, { shopKey = 'primary' } = {}) {
  const productIds = [...new Set(items.map((item) => item.productId))];
  const docs = await Product.find({ shopKey, productId: { $in: productIds } }).lean();
  const byId = new Map(docs.map((doc) => [doc.productId, serializeProduct(doc)]));
  const requested = new Map();
  const matched = [];
  const unavailable = [];

  for (const item of items) {
    const product = byId.get(item.productId);
    const entry = {
      requestedName: product?.name || item.name || 'Product from previous order',
      productName: product?.name || item.name || '',
      requestedQuantity: String(item.numericQuantity),
      requestedUnit: item.unit,
      availableStock: product?.active ? product.availableStock : 0,
      unit: product?.unit || item.unit,
    };
    if (!product?.active) {
      unavailable.push({ ...entry, reason: product ? 'inactive' : 'not_found' });
      continue;
    }

    // Saved numericQuantity is already expressed in the saved product unit (e.g. 2 × 500ml packs).
    // Use the same converter as a fresh order if the unit changed; no rounding up to a larger pack.
    const quantity = resolveQuantityInProductUnit(item.numericQuantity, item.unit, product.unit);
    if (!quantity.ok || !Number.isFinite(quantity.effectiveQty) || quantity.effectiveQty <= 0) {
      unavailable.push({ ...entry, reason: quantity.reason || 'invalid_quantity' });
      continue;
    }
    const bucket = requested.get(product.productId) || { product, amount: 0 };
    bucket.amount += quantity.effectiveQty;
    requested.set(product.productId, bucket);
  }

  for (const { product, amount } of requested.values()) {
    const qty = Number(amount.toFixed(3));
    if (qty > product.availableStock) {
      unavailable.push({
        requestedName: product.name, productName: product.name,
        requestedQuantity: String(qty), requestedUnit: product.unit,
        reason: product.availableStock <= 0 ? 'out_of_stock' : 'insufficient_stock',
        availableStock: product.availableStock, unit: product.unit,
      });
      continue;
    }
    matched.push({
      productId: product.productId, name: product.name,
      quantity: String(qty), numericQuantity: qty, unit: product.unit,
      unitPrice: product.sellingPrice, subtotal: Number((qty * product.sellingPrice).toFixed(2)),
      availableStockAtQuote: product.availableStock,
    });
  }

  const allAvailable = items.length > 0 && unavailable.length === 0;
  const totalAmount = allAvailable ? Number(matched.reduce((total, item) => total + item.subtotal, 0).toFixed(2)) : 0;
  return { allAvailable, matched, unavailable, ambiguous: [], totalAmount };
}

export async function listActiveCatalog({ shopKey = 'primary' } = {}) {
  const docs = await Product.find({ shopKey, active: true })
    .sort({ category: 1, name: 1 })
    .lean();
  return docs.map(serializeProduct);
}

export async function lookupProductsByQuery(queries = [], { shopKey = 'primary' } = {}) {
  const docs = await Product.find({ shopKey }).lean();
  const catalog = docs.map(serializeProduct);

  return queries.map((rawQuery) => {
    const query = cleanStr(typeof rawQuery === 'string' ? rawQuery : rawQuery?.name || '', 120);
    if (!query) return { query: '', status: 'not_found', matches: [] };

    const scored = catalog
      .map((product) => ({ product, score: scoreProductMatch(query, product) }))
      .filter((entry) => entry.score >= 50)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      return { query, status: 'not_found', matches: [] };
    }

    const active = scored.filter((e) => e.product.active);
    if (active.length === 0) {
      return {
        query,
        status: 'inactive',
        matches: [scored[0].product],
      };
    }

    const topScore = active[0].score;
    const matches = active
      .filter((e) => topScore - e.score <= 10 || topScore < 95)
      .slice(0, 4)
      .map((e) => e.product);

    return {
      query,
      status: 'found',
      matches,
    };
  });
}

/**
 * Atomically reserves stock for all snapshot items.
 * If any item lacks sufficient available stock, rolls back earlier reservations immediately.
 */
export async function reserveStockForItems(items = [], { shopKey = 'primary' } = {}) {
  const reserved = [];

  for (const item of items) {
    const qty = Number(item.numericQuantity ?? item.quantity);
    if (!item.productId || !Number.isFinite(qty) || qty <= 0) {
      await releaseReservedStockForItems(reserved, { shopKey });
      return { ok: false, failedItem: item, reason: 'invalid_item' };
    }

    const updated = await Product.findOneAndUpdate(
      {
        productId: item.productId,
        shopKey,
        active: true,
        $expr: {
          $gte: [{ $subtract: ['$totalStock', '$reservedStock'] }, qty],
        },
      },
      { $inc: { reservedStock: qty } },
      { new: true }
    ).lean();

    if (!updated) {
      await releaseReservedStockForItems(reserved, { shopKey });
      const current = await Product.findOne({ productId: item.productId, shopKey }).lean();
      return {
        ok: false,
        failedItem: item,
        reason: !current ? 'not_found' : !current.active ? 'inactive' : 'insufficient_stock',
        availableStock: current ? Math.max(0, current.totalStock - current.reservedStock) : 0,
      };
    }

    reserved.push({ productId: item.productId, numericQuantity: qty });
  }

  return { ok: true, reserved };
}

export async function releaseReservedStockForItems(items = [], { shopKey = 'primary' } = {}) {
  for (const item of items) {
    const qty = Number(item.numericQuantity ?? item.quantity);
    if (!item.productId || !Number.isFinite(qty) || qty <= 0) continue;
    await Product.findOneAndUpdate(
      {
        productId: item.productId,
        shopKey,
        reservedStock: { $gte: qty },
      },
      { $inc: { reservedStock: -qty } },
      { new: true }
    );
  }
}

export async function deductReservedStockForItems(items = [], { shopKey = 'primary' } = {}) {
  const deducted = [];

  for (const item of items) {
    const qty = Number(item.numericQuantity ?? item.quantity);
    if (!item.productId || !Number.isFinite(qty) || qty <= 0) {
      await rollbackDeductedReservedStock(deducted, { shopKey });
      return { ok: false, failedItem: item, reason: 'invalid_item' };
    }

    const updated = await Product.findOneAndUpdate(
      {
        productId: item.productId,
        shopKey,
        active: true,
        reservedStock: { $gte: qty },
        totalStock: { $gte: qty },
      },
      { $inc: { totalStock: -qty, reservedStock: -qty } },
      { new: true }
    ).lean();

    if (!updated) {
      await rollbackDeductedReservedStock(deducted, { shopKey });
      return { ok: false, failedItem: item, reason: 'stock_deduction_conflict' };
    }

    deducted.push({ productId: item.productId, numericQuantity: qty });
  }

  return { ok: true, deducted };
}

async function rollbackDeductedReservedStock(items = [], { shopKey = 'primary' } = {}) {
  for (const item of items) {
    const qty = Number(item.numericQuantity ?? item.quantity);
    if (!item.productId || !Number.isFinite(qty) || qty <= 0) continue;
    await Product.findOneAndUpdate(
      { productId: item.productId, shopKey },
      { $inc: { totalStock: qty, reservedStock: qty } }
    );
  }
}

export async function restoreStockForItems(items = [], { shopKey = 'primary' } = {}) {
  for (const item of items) {
    const qty = Number(item.numericQuantity ?? item.quantity);
    if (!item.productId || !Number.isFinite(qty) || qty <= 0) continue;
    await Product.findOneAndUpdate(
      { productId: item.productId, shopKey },
      { $inc: { totalStock: qty } }
    );
  }
}

export async function revalidateQuotedItems(priceSnapshot = [], { shopKey = 'primary' } = {}) {
  const productIds = priceSnapshot.map((i) => i.productId).filter(Boolean);
  const docs = await Product.find({ productId: { $in: productIds }, shopKey }).lean();
  const byId = new Map(docs.map((d) => [d.productId, serializeProduct(d)]));

  const priceChanges = [];
  const stockIssues = [];
  const updatedSnapshot = [];

  for (const item of priceSnapshot) {
    const live = byId.get(item.productId);
    const qty = Number(item.numericQuantity ?? item.quantity);

    if (!live || !live.active) {
      stockIssues.push({
        productId: item.productId,
        name: item.name,
        reason: !live ? 'not_found' : 'inactive',
      });
      continue;
    }

    // Because reservedStock already includes this order's qty when confirmed,
    // totalStock must still cover qty (and availableStock >= 0).
    if (live.totalStock < qty) {
      stockIssues.push({
        productId: item.productId,
        name: live.name,
        reason: 'insufficient_stock',
        availableStock: live.totalStock,
      });
      continue;
    }

    const oldPrice = Number(item.unitPrice);
    const newPrice = Number(live.sellingPrice);
    const nextSubtotal = Number((qty * newPrice).toFixed(2));

    if (oldPrice !== newPrice) {
      priceChanges.push({
        productId: live.productId,
        name: live.name,
        oldPrice,
        newPrice,
        quantity: qty,
        unit: live.unit,
      });
    }

    updatedSnapshot.push({
      productId: live.productId,
      name: live.name,
      quantity: String(qty),
      numericQuantity: qty,
      unit: live.unit,
      unitPrice: newPrice,
      subtotal: nextSubtotal,
      availableStockAtQuote: live.availableStock,
    });
  }

  const updatedTotalAmount = Number(
    updatedSnapshot.reduce((sum, item) => sum + item.subtotal, 0).toFixed(2)
  );

  return {
    valid: stockIssues.length === 0 && priceChanges.length === 0,
    stockIssues,
    priceChanges,
    updatedSnapshot,
    updatedTotalAmount,
  };
}

export function createInventoryRouter() {
  const router = express.Router();

  router.get('/', async (req, res, next) => {
    try {
      const result = await listProducts({
        category: cleanStr(String(req.query.category ?? 'all'), 60) || 'all',
        status: cleanStr(String(req.query.status ?? 'all'), 20) || 'all',
        q: cleanStr(String(req.query.q ?? ''), 80),
      });
      res.json({ ...result, allowedUnits: ALLOWED_UNITS });
    } catch (error) {
      next(error);
    }
  });

  router.get('/summary', async (_req, res, next) => {
    try {
      const summary = await getInventorySummary();
      res.json({ summary });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const product = await createProduct(req.body || {});
      res.status(201).json({ product });
    } catch (error) {
      next(error);
    }
  });

  router.put('/:productId', async (req, res, next) => {
    try {
      const product = await updateProduct(req.params.productId, req.body || {});
      res.json({ product });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:productId/stock', async (req, res, next) => {
    try {
      const product = await adjustProductStock(req.params.productId, req.body || {});
      res.json({ product });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:productId/toggle', async (req, res, next) => {
    try {
      const existing = await Product.findOne({ productId: req.params.productId, shopKey: 'primary' }).lean();
      if (!existing) throw createHttpError(404, 'Product was not found.');
      const nextActive = req.body?.active !== undefined ? Boolean(req.body.active) : !existing.active;
      const product = await updateProduct(req.params.productId, { active: nextActive });
      res.json({ product });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:productId', async (req, res, next) => {
    try {
      const result = await deleteProduct(req.params.productId);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
