import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createHostedAccess } from '../server/services/hostedAccess.js';
import { createPrivateTelegramReminderRouter } from '../server/services/telegramReminders.js';

test('private reminders require login, the latest positive balance, opt-in and exact preview', async () => {
  const origin = 'https://shop.example.test';
  const user = 'shop-test';
  const pass = 'fixture-not-a-real-dashboard-secret';
  const auth = 'Basic ' + Buffer.from(user + ':' + pass).toString('base64');
  const access = createHostedAccess({
    env: { NODE_ENV: 'production', APP_ORIGIN: origin, DASHBOARD_USERNAME: user, DASHBOARD_PASSWORD: pass },
  });
  const record = { name: 'Sample Customer', balance: 144, telegramChatId: '1007', telegramUserId: '1007' };
  const sent = [];
  let reserveCalls = 0;
  const app = express();
  app.use(access.middleware, express.json());
  app.use('/api/customers', createPrivateTelegramReminderRouter({
    telegramBot: { isConfigured: () => true, async sendReminder(id, msg) { sent.push({ id, msg }); } },
    allowHostedRequest: access.allowTelegramReminder,
    loadShop: async () => ({ shopName: 'Sample Store' }),
    loadCustomer: async (id) => id === 'customer' ? { ...record } : null,
    reserve: async ({ balance, now }) => {
      reserveCalls += 1;
      if (record.balance !== balance || record.telegramReminderLastAttempt) return false;
      record.telegramReminderLastAttempt = new Date(now);
      return true;
    },
  }));
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/customers/customer/telegram-reminder';
  const preview = () => fetch(base + '-preview', { headers: { Authorization: auth } });
  const send = (message, from = origin) => fetch(base, {
    method: 'POST', headers: { Authorization: auth, Origin: from, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  try {
    assert.equal((await fetch(base + '-preview')).status, 401);
    const { message } = await (await preview()).json();
    assert.match(message, /144/);
    assert.doesNotMatch(message, /1007/);
    assert.equal(sent.length, 0);
    assert.equal((await send(message, 'https://elsewhere.test')).status, 403);
    assert.equal((await send('Arbitrary message')).status, 409);
    record.balance = 100;
    assert.equal((await send(message)).status, 409);
    record.telegramReminderOptOut = true;
    assert.equal((await preview()).status, 409);
    record.telegramReminderOptOut = false;
    record.balance = 0;
    assert.equal((await preview()).status, 409);
    record.balance = 144;
    record.telegramUserId = '1008';
    assert.equal((await preview()).status, 409);
    record.telegramUserId = '1007';
    const { message: latest } = await (await preview()).json();
    assert.equal((await send(latest)).status, 200);
    assert.equal((await send(latest)).status, 429);
    assert.equal(reserveCalls, 1);
    assert.deepEqual(sent, [{ id: '1007', msg: latest }]);
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});
