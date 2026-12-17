import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramReminderHandler } from '../server/services/telegramReminders.js';
import { createTelegramBot } from '../server/services/telegramBot.js';

const linked = { telegramChatId: '91', telegramUserId: '91' };
const message = 'Hi! Your Khatabook reminder.\nPlease check with the shopkeeper.';

function fakeRequest({ body = { message }, origin = 'http://localhost:5173', host = 'localhost:5173', address = '::1', id = 'c-91' } = {}) {
  return { body, params: { id }, socket: { remoteAddress: address }, is: (type) => type === 'application/json',
    get: (key) => ({ origin, host }[key]) };
}

async function call(handler, options) {
  const state = { status: 200, headers: {} };
  const res = {
    status(value) { state.status = value; return this; },
    set(key, value) { state.headers[key] = value; return this; },
    json(payload) { state.payload = payload; return this; },
  };
  await handler(fakeRequest(options), res, (error) => { throw error; });
  return state;
}

function setup(overrides = {}) {
  const calls = [];
  const handler = createTelegramReminderHandler({
    loadCustomer: async (id) => { assert.equal(id, 'c-91'); return linked; },
    telegramBot: { isConfigured: () => true, sendReminder: async (...args) => { calls.push(args); } },
    ...overrides,
  });
  return { calls, handler };
}

test('uses only linked private chat and returns confirmed success', async () => {
  const { handler, calls } = setup();
  assert.deepEqual(await call(handler), { status: 200, headers: {}, payload: { ok: true } });
  assert.deepEqual(calls, [['91', message]]);
});

test('does not trust a caller-supplied chat ID or invalid message', async () => {
  const { handler, calls } = setup();
  assert.equal((await call(handler, { body: { message, chatId: '123' } })).status, 400);
  assert.equal((await call(handler, { body: { message: ' '.repeat(3) } })).status, 400);
  assert.equal((await call(handler, { body: { message: 'a'.repeat(1501) } })).status, 400);
  assert.deepEqual(calls, []);
});

test('blocks remote addresses, foreign Host and cross-origin browser POSTs', async () => {
  const { handler, calls } = setup();
  assert.equal((await call(handler, { origin: 'https://external.example' })).status, 403);
  assert.equal((await call(handler, { host: 'external.example' })).status, 403);
  assert.equal((await call(handler, { address: '192.0.2.1' })).status, 403);
  assert.deepEqual(calls, []);
});

test('refuses missing, unlinked, group, and identity-mismatched customers', async () => {
  assert.equal((await call(setup({ loadCustomer: async () => null }).handler)).status, 404);
  for (const customer of [{}, { telegramChatId: '-90', telegramUserId: '-90' }, { ...linked, telegramUserId: '92' }]) {
    const { handler, calls } = setup({ loadCustomer: async () => customer });
    const result = await call(handler);
    assert.equal(result.status, 409);
    assert.equal(result.payload.code, 'TELEGRAM_NOT_LINKED');
    assert.deepEqual(calls, []);
  }
});

test('rate limits concurrent reminders and allows a later retry', async () => {
  let now = 1;
  const { handler, calls } = setup({ clock: () => now });
  const pair = await Promise.all([call(handler), call(handler)]);
  assert.deepEqual(pair.map((result) => result.status).sort(), [200, 429]);
  assert.equal(calls.length, 1);
  now += 60_000;
  assert.equal((await call(handler)).status, 200);
});

test('surfaces configuration and delivery failures; hides transport details', async () => {
  const disabled = setup({ telegramBot: { isConfigured: () => false } });
  assert.equal((await call(disabled.handler)).status, 503);
  const failed = setup({ telegramBot: { isConfigured: () => true, sendReminder: async () => { throw new Error('PRIVATE'); } } });
  const result = await call(failed.handler);
  assert.equal(result.status, 502);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});

test('bot sends plain text with no formatting/link previews and rejects Telegram API errors', async () => {
  const requests = [];
  const bot = createTelegramBot({
    token: 'FAKE_ONLY',
    fetchImpl: async (url, options) => {
      assert.ok(url.endsWith('/sendMessage'));
      requests.push(JSON.parse(options.body));
      return requests.length === 1
        ? Response.json({ ok: true, result: { message_id: 1 } })
        : Response.json({ ok: false, description: 'Forbidden' }, { status: 403 });
    },
  });
  await bot.sendReminder('91', '<b>Payment</b>');
  assert.deepEqual(requests[0], {
    chat_id: '91', text: '<b>Payment</b>', link_preview_options: { is_disabled: true },
  });
  await assert.rejects(() => bot.sendReminder('91', message), /Forbidden/);
});
