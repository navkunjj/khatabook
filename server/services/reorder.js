import { Order } from '../models/Order.js';
import { matchExactRepeatItems } from './inventory.js';

function verifiedTelegramId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value);
  return /^[1-9]\d{0,29}$/.test(text) ? text : '';
}

/** Read-only: returning a cart neither creates a quote nor reserves inventory. */
export async function getRepeatOrderCart({ chatId, userId, shopKey = 'primary' } = {}) {
  const chat = verifiedTelegramId(chatId);
  if (!chat || chat !== verifiedTelegramId(userId) || typeof shopKey !== 'string' || !shopKey.trim()) {
    return { status: 'no_history' };
  }
  const latest = await Order.findOne({
    shopKey,
    source: 'telegram',
    status: 'completed',
    'telegram.chatId': chat,
    'telegram.userId': chat,
  }).sort({ completedAt: -1, _id: -1 })
    .select('quotation.priceSnapshot.productId quotation.priceSnapshot.name quotation.priceSnapshot.numericQuantity quotation.priceSnapshot.unit -_id')
    .lean();
  if (!latest) return { status: 'no_history' };

  const snapshot = latest.quotation?.priceSnapshot;
  if (!Array.isArray(snapshot) || !snapshot.length || snapshot.some((item) =>
    typeof item.productId !== 'string' || !item.productId.trim() ||
    typeof item.unit !== 'string' || !item.unit.trim() ||
    !Number.isFinite(item.numericQuantity) || item.numericQuantity <= 0
  )) return { status: 'legacy_order' };

  const inventoryCheck = await matchExactRepeatItems(snapshot, { shopKey });
  return {
    status: inventoryCheck.allAvailable ? 'ready' : 'unavailable',
    inventoryCheck,
  };
}
