import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Geniffy } from 'geniffy';
import { Customer } from '../models/Customer.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';

const ALLOWED_CATEGORIES = Object.freeze({
  grains: ['Grains & Flour', 'grains', 'flour', 'rice and flour'],
  staples: ['Staples', 'pantry staples'],
  pulses: ['Pulses', 'dal', 'lentils'],
  oils: ['Oils & Ghee', 'oils', 'ghee'],
  dairy: ['Dairy', 'Dairy & Eggs', 'milk and dairy', 'dairy and eggs'],
  bakery: ['Bakery & Snacks', 'bakery', 'snacks'],
  beverages: ['Beverages', 'drinks'],
  vegetables: ['Vegetables', 'veggies'],
  fruit: ['Fruit', 'Fruits'],
  spices: ['Spices', 'Spices & Seasoning', 'seasonings'],
});
const DISPLAY_LABELS = Object.freeze(Object.fromEntries(
  Object.entries(ALLOWED_CATEGORIES).map(([key, labels]) => [key, labels[0]])
));
const normalizeCategory = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const CATEGORY_LOOKUP = new Map(Object.entries(ALLOWED_CATEGORIES).flatMap(([key, names]) =>
  [key, ...names].map((name) => [normalizeCategory(name), key])
));
const isCategory = (value) => typeof value === 'string' && Object.hasOwn(DISPLAY_LABELS, value);
const realSpace = (value) => typeof value === 'string' && /^shopper_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const MIN_SAMPLE = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
const EXTERNAL_ID = 'shopping-category-preference';
const REMOTE_LABELS = Object.freeze({ app: 'khatabook', scope: 'shopping-category' });

const prefSchema = new mongoose.Schema({
  customerId: { type: String, required: true, unique: true },
  // Random namespace held only on our server; not composed from a customer ID or chat ID.
  space: { type: String, required: true, unique: true },
  enabled: { type: Boolean, default: false },
  optedInAt: { type: Date, default: null },
  category: { type: String, default: null, enum: [...Object.keys(ALLOWED_CATEGORIES), null] },
  categoryMode: { type: String, default: null, enum: ['inferred', 'explicit', null] },
  mirroredCategory: { type: String, default: null },
  attemptedRemote: { type: Boolean, default: false },
  forgetPending: { type: Boolean, default: false },
  lastSyncAttempt: { type: Date, default: null },
}, { collection: 'customer_shopping_preferences', versionKey: false });
const Preferences = mongoose.models.CustomerShoppingPreference ||
  mongoose.model('CustomerShoppingPreference', prefSchema);

const mongoStore = {
  findLinked({ chatId, userId }) {
    return Customer.findOne({ telegramChatId: chatId, telegramUserId: userId }).select('id -_id').lean();
  },
  get(customerId) {
    return Preferences.findOne({ customerId }).lean();
  },
  async createIfMissing(customerId, doc) {
    try {
      return await Preferences.findOneAndUpdate(
        { customerId }, { $setOnInsert: doc }, { upsert: true, new: true },
      ).lean();
    } catch (error) {
      if (error?.code === 11000) {
        const row = await Preferences.findOne({ customerId }).lean();
        if (row) return row;
      }
      throw error;
    }
  },
  change(customerId, fields) {
    return Preferences.findOneAndUpdate(
      { customerId }, { $set: fields }, { new: true },
    ).lean();
  },
  remove(customerId) {
    return Preferences.deleteOne({ customerId });
  },
  recentOrders({ customerId, chatId, userId, since }) {
    // Select item IDs only. This function never reads prices, payment details, message text, or notes.
    return Order.find({
      shopKey: 'primary', source: 'telegram', status: 'completed', customerId,
      'telegram.chatId': chatId, 'telegram.userId': userId,
      requestedAt: { $gte: since }, completedAt: { $gte: since },
    }).sort({ completedAt: -1 }).limit(20).select('items.productId -_id').lean();
  },
  catalogProducts(productIds) {
    return Product.find({ shopKey: 'primary', active: true, productId: { $in: productIds } })
      .select('productId name category -_id').lean();
  },
};

let cachedClient;
let cachedKey;
function defaultGetClient() {
  const apiKey = String(process.env.GENIFFY_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new Geniffy({ apiKey, timeout: 3500, maxRetries: 0 });
    cachedKey = apiKey;
  }
  return cachedClient;
}

function privateChatIdentity(identity) {
  const { chatId, userId } = identity || {};
  return typeof chatId === 'string' && /^[1-9]\d{0,19}$/.test(chatId) && chatId === userId
    ? { chatId, userId }
    : null;
}

function statusResult(status, enabled = false, category = null, products = []) {
  return { enabled, status, category, categoryLabel: isCategory(category) ? DISPLAY_LABELS[category] : null, products };
}

function availableCategory(row) {
  return row?.enabled && realSpace(row.space) && isCategory(row.category) ? row.category : null;
}

function buildLocalPreferences(orders, products) {
  const catalog = new Map();
  for (const product of products) {
    const category = CATEGORY_LOOKUP.get(normalizeCategory(product.category));
    if (!category || !product.productId || typeof product.name !== 'string' || !product.name.trim()) continue;
    catalog.set(product.productId, { category, name: product.name.trim().slice(0, 120) });
  }

  const categoryCounts = new Map();
  const productCounts = new Map();
  for (const order of orders) {
    const seenForOrder = new Set();
    for (const id of new Set((order.items || []).map((item) => item.productId))) {
      const product = catalog.get(id);
      if (!product) continue;
      seenForOrder.add(product.category);
      productCounts.set(id, (productCounts.get(id) || 0) + 1);
    }
    for (const category of seenForOrder) {
      categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
    }
  }

  const [category = null] = [...categoryCounts]
    .filter(([, count]) => count >= MIN_SAMPLE)
    .sort(([first, a], [second, b]) => b - a || first.localeCompare(second))[0] || [];
  return {
    category,
    picks(selectedCategory) {
      return [...productCounts]
        .filter(([id]) => catalog.get(id).category === selectedCategory)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 4)
        .map(([id]) => ({ name: catalog.get(id).name }));
    },
  };
}

/**
 * Private Telegram gateway. Never call on public/group messages. Caller verifies the Telegram update;
 * the gateway additionally requires a matching linked Customer. The only remote data is a static
 * allowlisted category note in that customer's isolated random space, after their explicit opt-in.
 */
export function createCustomerShoppingMemory({
  store = mongoStore,
  getClient = defaultGetClient,
  clock = Date.now,
  uuid = randomUUID,
} = {}) {
  // This bot polls from one Node process. Serialize operations for a customer so that
  // /memory_off and /memory_forget cannot race a queued sync for that same customer.
  const pending = new Map();
  async function withLinked(identity, operation) {
    const verified = privateChatIdentity(identity);
    if (!verified) return statusResult('not_linked');
    const customer = await store.findLinked(verified);
    if (!customer?.id) return statusResult('not_linked');

    const previous = pending.get(customer.id) || Promise.resolve();
    const job = previous.catch(() => {}).then(() => operation(customer.id, verified));
    pending.set(customer.id, job);
    try {
      return await job;
    } finally {
      if (pending.get(customer.id) === job) pending.delete(customer.id);
    }
  }

  async function deriveLocal(customerId, who, row) {
    if (!row.optedInAt) return buildLocalPreferences([], []);
    const since = new Date(Math.max(new Date(row.optedInAt).getTime(), clock() - 90 * DAY_MS));
    if (Number.isNaN(since.getTime())) return buildLocalPreferences([], []);
    const orders = await store.recentOrders({ customerId, ...who, since });
    const ids = [...new Set(orders.flatMap((order) => (order.items || []).map((item) => item.productId)))].filter(Boolean);
    return buildLocalPreferences(orders, ids.length ? await store.catalogProducts(ids) : []);
  }

  async function mirrorCategory(customerId, row) {
    const category = availableCategory(row);
    if (!category || row.mirroredCategory === category) return;
    let client;
    try {
      client = getClient();
    } catch {
      return;
    }
    if (!client) return;
    const now = clock();
    if (row.lastSyncAttempt && now - new Date(row.lastSyncAttempt).getTime() < 60_000) return;
    // Record the attempt before the external call so a timeout is still erasable.
    await store.change(customerId, { attemptedRemote: true, lastSyncAttempt: new Date(now) });
    try {
      const bound = client.space(row.space);
      const source = await bound.memories.add({
        text: 'Preferred grocery category: ' + DISPLAY_LABELS[category] + '.',
        title: 'Shopping category preference',
        externalId: EXTERNAL_ID,
        labels: { ...REMOTE_LABELS, category },
      });
      if (source?.id && source.status !== 'failed') {
        await store.change(customerId, { mirroredCategory: category });
        return source.status === 'learned';
      }
    } catch {
      // A transient mirror failure never blocks a Telegram order.
    }
  }

  async function readConversationCategory(row, localCategory) {
    if (row.mirroredCategory !== localCategory) return null;
    try {
      const client = getClient();
      if (!client) return null;
      const note = await client.space(row.space).sources.get({ externalId: EXTERNAL_ID });
      const labels = note?.labels;
      // MongoDB owns consent and the current category. Never trust stale remote values or free text.
      if (note?.status === 'learned' && labels?.app === REMOTE_LABELS.app &&
          labels?.scope === REMOTE_LABELS.scope && isCategory(labels?.category) &&
          labels.category === localCategory) {
        return labels.category;
      }
    } catch {
      // SDK lookups are bounded and a read failure cannot interrupt a conversation or order.
    }
    return null;
  }

  return {
    enable(identity) {
      return withLinked(identity, async (customerId) => {
        let row = await store.get(customerId);
        if (row?.forgetPending) return statusResult('erase_pending');
        if (row?.enabled && realSpace(row.space)) return statusResult('enabled', true, availableCategory(row));
        if (row && !realSpace(row.space)) return statusResult('disabled');
        const state = {
          enabled: true,
          optedInAt: new Date(clock()),
          category: null,
          categoryMode: null,
          mirroredCategory: null,
          lastSyncAttempt: null,
        };
        row = row
          ? await store.change(customerId, state)
          : await store.createIfMissing(customerId, { customerId, space: 'shopper_' + uuid(), ...state });
        return statusResult(row?.enabled ? 'enabled' : 'disabled', Boolean(row?.enabled));
      });
    },

    disable(identity) {
      return withLinked(identity, async (customerId) => {
        if (await store.get(customerId)) {
          await store.change(customerId, { enabled: false });
        }
        return statusResult('disabled');
      });
    },

    async forget(identity) {
      const result = await withLinked(identity, async (customerId) => {
        const row = await store.get(customerId);
        if (!row) return { ...statusResult('forgotten'), erased: true };
        // Clear local preference immediately. Retain only erase metadata if Geniffy cannot confirm deletion.
        await store.change(customerId, {
          enabled: false, forgetPending: true, optedInAt: null, category: null,
          categoryMode: null, mirroredCategory: null, lastSyncAttempt: null,
        });
        if (row.attemptedRemote) {
          try {
            const client = getClient();
            if (!client || !realSpace(row.space)) throw new Error('Remote deletion unavailable');
            await client.forgetSpace(row.space);
          } catch {
            return { ...statusResult('erase_pending'), erased: false };
          }
        }
        await store.remove(customerId);
        return { ...statusResult('forgotten'), erased: true };
      });
      return { erased: false, ...result };
    },

    setPreference(identity, rawCategory) {
      return withLinked(identity, async (customerId) => {
        let row = await store.get(customerId);
        if (!row?.enabled || !realSpace(row.space)) return statusResult('disabled');
        const category = CATEGORY_LOOKUP.get(normalizeCategory(rawCategory));
        if (!category) return statusResult('unsupported_category', true, availableCategory(row));
        if (category !== row.category || row.categoryMode !== 'explicit') {
          row = await store.change(customerId, { category, categoryMode: 'explicit', lastSyncAttempt: null });
        }
        const synced = await mirrorCategory(customerId, row);
        return { ...statusResult('saved', true, category), source: synced ? 'geniffy' : 'local' };
      });
    },

    refresh(identity) {
      return withLinked(identity, async (customerId, who) => {
        let row = await store.get(customerId);
        if (!row?.enabled || !realSpace(row.space)) return statusResult('disabled');
        const local = await deriveLocal(customerId, who, row);
        const inferred = local.category;
        if (row.categoryMode !== 'explicit' && inferred !== row.category) {
          row = await store.change(customerId, {
            category: inferred, categoryMode: inferred ? 'inferred' : null, lastSyncAttempt: null,
          });
        }
        const category = availableCategory(row);
        if (!category) return statusResult('no_preference', true);
        await mirrorCategory(customerId, row);
        return statusResult('saved', true, category, local.picks(category));
      });
    },

    conversationPreference(identity) {
      return withLinked(identity, async (customerId) => {
        const row = await store.get(customerId);
        const category = row?.forgetPending ? null : availableCategory(row);
        if (!category) return statusResult('no_preference');
        const remoteCategory = await readConversationCategory(row, category);
        return {
          ...statusResult('saved', true, remoteCategory || category),
          source: remoteCategory ? 'geniffy' : 'local',
        };
      });
    },

    recall(identity) {
      return withLinked(identity, async (customerId, who) => {
        const row = await store.get(customerId);
        const category = row?.forgetPending ? null : availableCategory(row);
        if (!row?.enabled || !realSpace(row.space)) return statusResult('disabled');
        if (!category) return statusResult('no_preference', true);
        const local = await deriveLocal(customerId, who, row);
        const remoteCategory = await readConversationCategory(row, category);
        const selected = remoteCategory || category;
        return { ...statusResult('saved', true, selected, local.picks(selected)), source: remoteCategory ? 'geniffy' : 'local' };
      });
    },
  };
}

export const customerShoppingMemory = createCustomerShoppingMemory();
