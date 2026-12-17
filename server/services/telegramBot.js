import { hasOrderForTelegramUpdate, setOrderStatusNotifier } from '../orders.js';
import { processTelegramOrderMessage } from './orderParser.js';

const TELEGRAM_API_ROOT = 'https://api.telegram.org';
const MAX_SEEN_UPDATES = 1000;
const POLL_TIMEOUT_SEC = 25;
const BACKOFF_STEPS_MS = [2000, 5000, 10000, 30000];

const DEFAULT_TRANSITION_NOTES = new Set([
  'Order accepted by shopkeeper',
  'Order rejected by shopkeeper',
  'Order marked as completed',
]);

function redactSecret(text, secret) {
  const msg = String(text || '');
  if (!secret) return msg;
  return msg.split(secret).join('[REDACTED]');
}

function buildCustomerDisplayName(from) {
  const fullName = [from?.first_name, from?.last_name]
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => part.trim())
    .join(' ');
  if (fullName) return fullName.slice(0, 100);
  if (typeof from?.username === 'string' && from.username.trim()) {
    return `@${from.username.trim().replace(/^@+/, '')}`.slice(0, 100);
  }
  return 'Telegram Customer';
}

function formatItemsSummary(items = []) {
  return items
    .map((item) => {
      const unit = item.unit ? ` ${item.unit}` : '';
      return `• ${item.name} × ${item.quantity}${unit}`;
    })
    .join('\n');
}

function buildOrderReceivedMessage(order) {
  const lines = [
    `Order Request Received (${order.orderId})`,
    `Status: Pending shopkeeper confirmation`,
    '',
    formatItemsSummary(order.items),
  ];
  if (order.notes) {
    lines.push('', `Notes: ${order.notes}`);
  }
  lines.push('', 'We will message you once the shopkeeper reviews your order.');
  return lines.join('\n');
}

export function buildOrderStatusTelegramMessage(order) {
  if (!order) return '';
  const latest = Array.isArray(order.statusHistory) && order.statusHistory.length
    ? order.statusHistory[order.statusHistory.length - 1]
    : null;
  const customNote =
    latest?.note && !DEFAULT_TRANSITION_NOTES.has(latest.note) ? latest.note : '';

  if (order.status === 'accepted') {
    const lines = [
      `Order ${order.orderId} ACCEPTED`,
      'The shopkeeper has accepted your order request.',
      '',
      formatItemsSummary(order.items),
    ];
    if (customNote) lines.push('', `Shopkeeper note: ${customNote}`);
    return lines.join('\n');
  }

  if (order.status === 'rejected') {
    const lines = [
      `Order ${order.orderId} REJECTED`,
      'Sorry, the shopkeeper could not accept your order request.',
    ];
    if (customNote) lines.push(`Reason: ${customNote}`);
    return lines.join('\n');
  }

  if (order.status === 'completed') {
    const lines = [`Order ${order.orderId} COMPLETED`, 'Thank you for shopping with us!'];
    if (customNote) lines.push(`Note: ${customNote}`);
    return lines.join('\n');
  }

  return '';
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createTelegramBot({
  token = (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  fetchImpl = globalThis.fetch,
  processOrder = processTelegramOrderMessage,
  checkDuplicateUpdate = hasOrderForTelegramUpdate,
  registerNotifier = setOrderStatusNotifier,
  logger = console,
} = {}) {
  const cleanToken = String(token || '').trim();
  const seenUpdates = new Set();
  let running = false;
  let stopController = null;
  let loopPromise = null;
  let nextOffset = undefined;

  function trackUpdateId(updateId) {
    if (!updateId) return;
    if (seenUpdates.has(updateId)) return;
    seenUpdates.add(updateId);
    if (seenUpdates.size > MAX_SEEN_UPDATES) {
      const oldest = seenUpdates.values().next().value;
      if (oldest !== undefined) seenUpdates.delete(oldest);
    }
  }

  async function callApi(method, body, signal) {
    if (!cleanToken) {
      throw new Error('TELEGRAM_BOT_TOKEN is not configured.');
    }
    const res = await fetchImpl(`${TELEGRAM_API_ROOT}/bot${cleanToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload?.ok) {
      const err = new Error(
        redactSecret(payload?.description || `Telegram API ${method} failed (HTTP ${res.status}).`, cleanToken)
      );
      err.status = res.status;
      throw err;
    }
    return payload.result;
  }

  async function sendReply(chatId, text, replyToMessageId) {
    if (!chatId || !text || !cleanToken) return;
    const payload = {
      chat_id: chatId,
      text,
      ...(replyToMessageId ? { reply_to_message_id: Number(replyToMessageId) || replyToMessageId } : {}),
    };
    try {
      await callApi('sendMessage', payload, stopController?.signal);
    } catch (error) {
      if (error?.name !== 'AbortError') {
        logger.warn('Telegram sendMessage failed:', redactSecret(error?.message, cleanToken));
      }
    }
  }

  async function notifyOrderStatus(order) {
    if (!cleanToken || order?.source !== 'telegram' || !order?.telegram?.chatId) {
      return false;
    }
    const message = buildOrderStatusTelegramMessage(order);
    if (!message) return false;
    await sendReply(order.telegram.chatId, message, order.telegram.messageId);
    return true;
  }

  async function handleUpdate(update) {
    const updateIdNum = update?.update_id;
    const msg = update?.message;
    if (updateIdNum === undefined || updateIdNum === null || !msg) {
      return { status: 'ignored_update' };
    }
    if (msg.from?.is_bot) {
      return { status: 'ignored_bot' };
    }

    const updateId = String(updateIdNum);
    const chatId = msg.chat?.id !== undefined ? String(msg.chat.id) : '';
    const userId = msg.from?.id !== undefined ? String(msg.from.id) : '';
    const messageId = msg.message_id !== undefined ? String(msg.message_id) : '';

    if (!chatId) {
      return { status: 'ignored_no_chat' };
    }

    if (seenUpdates.has(updateId)) {
      return { status: 'duplicate_skipped' };
    }
    trackUpdateId(updateId);

    const alreadyStored = await checkDuplicateUpdate({ updateId, chatId, messageId });
    if (alreadyStored) {
      return { status: 'duplicate_skipped' };
    }

    const rawText = typeof msg.text === 'string'
      ? msg.text
      : typeof msg.caption === 'string'
      ? msg.caption
      : '';
    const text = rawText.trim();

    if (!text) {
      await sendReply(
        chatId,
        'Please send your order as a text message (for example: "2 kg atta, 1 L milk").',
        messageId
      );
      return { status: 'non_text' };
    }

    if (/^\/(start|help)(?:@\w+)?(?:\s|$)/i.test(text)) {
      await sendReply(
        chatId,
        'Namaste! Send your kirana order request here in English, Hindi, or Hinglish (e.g. "2 kg Aashirvaad atta aur 1 packet Amul doodh").',
        messageId
      );
      return { status: 'command' };
    }

    const customerName = buildCustomerDisplayName(msg.from);
    const telegram = {
      userId,
      chatId,
      username: typeof msg.from?.username === 'string' ? msg.from.username : '',
      firstName: typeof msg.from?.first_name === 'string' ? msg.from.first_name : '',
      lastName: typeof msg.from?.last_name === 'string' ? msg.from.last_name : '',
      messageId,
      updateId,
    };

    try {
      const result = await processOrder({ text, customerName, telegram });

      if (result.outcome === 'created' && result.order) {
        await sendReply(chatId, buildOrderReceivedMessage(result.order), messageId);
        return { status: 'created', orderId: result.order.orderId };
      }

      if (result.outcome === 'clarification_required') {
        await sendReply(
          chatId,
          result.clarificationQuestion ||
            'Please share the exact product name and quantity for your order.',
          messageId
        );
        return { status: 'clarification_required' };
      }

      await sendReply(
        chatId,
        'Please send product names and quantities to place an order (for example: "1 kg chini, 2 packet Maggi").',
        messageId
      );
      return { status: 'ignored' };
    } catch (error) {
      if (error?.statusCode === 409) {
        await sendReply(
          chatId,
          'We already received this order request and it is pending shopkeeper confirmation.',
          messageId
        );
        return { status: 'duplicate_rejected' };
      }

      logger.error(
        'Failed to process Telegram order message:',
        redactSecret(error?.message || 'unknown error', cleanToken)
      );
      await sendReply(
        chatId,
        'Sorry, we could not understand that order right now. Please reply with clear item names and quantities.',
        messageId
      );
      return { status: 'error' };
    }
  }

  async function pollLoop() {
    let errorCount = 0;

    while (running && !stopController.signal.aborted) {
      try {
        const updates = await callApi(
          'getUpdates',
          {
            ...(nextOffset !== undefined ? { offset: nextOffset } : {}),
            timeout: POLL_TIMEOUT_SEC,
            allowed_updates: ['message'],
          },
          stopController.signal
        );

        errorCount = 0;
        if (Array.isArray(updates)) {
          for (const update of updates) {
            if (!running || stopController.signal.aborted) break;
            await handleUpdate(update);
            if (typeof update?.update_id === 'number') {
              nextOffset = update.update_id + 1;
            }
          }
        }
      } catch (error) {
        if (error?.name === 'AbortError' || !running || stopController.signal.aborted) {
          break;
        }
        const waitMs = BACKOFF_STEPS_MS[Math.min(errorCount, BACKOFF_STEPS_MS.length - 1)];
        errorCount += 1;
        logger.warn(
          `Telegram polling error (${redactSecret(error?.message || 'unknown', cleanToken)}). Retrying in ${waitMs / 1000}s.`
        );
        await sleep(waitMs, stopController.signal);
      }
    }
  }

  return {
    isConfigured: () => Boolean(cleanToken),
    isRunning: () => running,
    handleUpdate,
    notifyOrderStatus,
    start() {
      if (!cleanToken) {
        logger.log('Telegram bot disabled: TELEGRAM_BOT_TOKEN is not configured.');
        return false;
      }
      if (running) return true;
      running = true;
      stopController = new AbortController();
      registerNotifier(notifyOrderStatus);
      loopPromise = pollLoop();
      logger.log('Telegram incoming order listener started (long polling).');
      return true;
    },
    async stop() {
      if (!running) return;
      running = false;
      registerNotifier(null);
      stopController?.abort();
      if (loopPromise) {
        await loopPromise.catch(() => {});
        loopPromise = null;
      }
      logger.log('Telegram incoming order listener stopped.');
    },
  };
}
