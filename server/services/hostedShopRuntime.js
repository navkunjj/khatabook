/** Production-specific data and notification safeguards. No secrets are logged. */
export function getHostedShopDatabase(env = process.env) {
  const uri = typeof env.MONGODB_URI === 'string' ? env.MONGODB_URI.trim() : '';
  if (uri.startsWith('mongodb+srv://')) {
    let atlas;
    try { atlas = new URL(uri); } catch { throw new Error('Invalid Atlas MONGODB_URI.'); }
    const name = atlas.pathname.slice(1);
    if (!atlas.hostname || !/^[A-Za-z0-9_-]+$/u.test(name)) throw new Error('Atlas MONGODB_URI must specify a database name.');
    return { uri, name };
  }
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
  return async ({ productName, uniqueCustomers, requester }) => {
    const name = String(productName || '').replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').slice(0, 100).trim();
    if (!name || !Number.isSafeInteger(uniqueCustomers) || uniqueCustomers < 1) return false;
    try {
      const root = 'https://api.telegram.org/bot' + token;
      const signal = AbortSignal.timeout(4500);
      const call = (method, body) => fetchImpl(root + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ chat_id: shopkeeperChatId, ...body }),
      });
      const chatResponse = await call('getChat');
      if (!chatResponse.ok) return false;
      const { ok, result } = await chatResponse.json();
      if (ok !== true || result?.type !== 'private' || String(result.id) !== shopkeeperChatId) return false;

      const displayName = typeof requester?.name === 'string'
        ? requester.name.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N} .’'-]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 80)
        : '';
      const username = typeof requester?.username === 'string' && /^[A-Za-z][A-Za-z0-9_]{2,31}$/u.test(requester.username)
        ? '@' + requester.username : '';
      const label = displayName && username ? displayName + ' (' + username + ')' : displayName || username;
      const response = await call('sendMessage', {
        text: 'Stock request: ' + name + '\nCustomers interested: ' + uniqueCustomers +
          (uniqueCustomers >= 3 ? '\nPriority: High demand' : '') +
          (label ? '\nRequested by: ' + label : ''),
        link_preview_options: { is_disabled: true },
      });
      return response.ok && (await response.json()).ok === true;
    } catch { return false; }
  };
}
