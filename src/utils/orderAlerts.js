// The first successful response establishes the baseline; only later pending
// orders are announced. Keep seen IDs across polls so dismissal stays dismissed.
export function createOrderAlertTracker() {
  const seen = new Set();
  const awaiting = new Set();
  let initialized = false;
  return {
    observe(orders) {
      if (!Array.isArray(orders)) return [];
      const fresh = [];
      for (const order of orders) {
        if (!order?.orderId) continue;
        if (initialized && order.status === 'pending' && (!seen.has(order.orderId) || awaiting.has(order.orderId))) fresh.push(order);
        seen.add(order.orderId);
        if (order.status === 'awaiting_confirmation') awaiting.add(order.orderId);
        else awaiting.delete(order.orderId);
      }
      initialized = true;
      return fresh.reverse();
    },
    markSeen(orderId) { if (orderId) seen.add(orderId); },
  };
}
