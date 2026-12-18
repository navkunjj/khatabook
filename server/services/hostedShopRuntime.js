/** Production-specific data and notification safeguards. No secrets are logged. */
export function getHostedShopDatabase(env = process.env) {
  const uri = typeof env.MONGODB_URI === 'string' ? env.MONGODB_URI.trim() : '';
  if (!/^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/khatabook_shop$/u.test(uri)) {
    throw new Error('Private shop requires dedicated local MongoDB in khatabook_shop.');
  }
  return { uri, name: 'khatabook_shop' };
}

export function createOwnerDemandNotifier({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const shopkeeperChatId = String(env.SHOPKEEPER_TELEGRAM_CHAT_ID || '').trim();
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!shopkeeperChatId) return null;
  if (!/^[1-9]\d{0,15}$/u.test(shopkeeperChatId) || Number(shopkeeperChatId) >= 2 ** 52 ||
      !/^\d+:[A-Za-z0-9_-]{20,100}$/u.test(token)) {
    throw new Error('Private shop demand alerts require a valid owner Telegram chat and bot.');
  }
  return async ({ productName, uniqueCustomers }) => {
    const name = String(productName || '').replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').slice(0, 100).trim();
    if (!name || !Number.isSafeInteger(uniqueCustomers) || uniqueCustomers < 1) return false;
    try {
      const response = await fetchImpl('https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(4500),
        body: JSON.stringify({ chat_id: shopkeeperChatId,
          text: 'Stock request: ' + name + '\nCustomers interested: ' + uniqueCustomers,
          link_preview_options: { is_disabled: true } }),
      });
      return response.ok && (await response.json()).ok === true;
    } catch { return false; }
  };
}
