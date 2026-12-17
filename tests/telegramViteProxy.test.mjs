import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createServer } from 'vite';
import { localTelegramReminderProxyGate, shopApiProxy } from '../vite.config.js';
import { createTelegramReminderRouter } from '../server/services/telegramReminders.js';

const portOf = (server) => server.address().port;

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
}

async function close(server) {
  await new Promise((resolve) => server.close(resolve));
}

test('Vite preserves the dashboard Host, and the backend still blocks cross-site POSTs', async () => {
  const messages = [];
  const observed = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    observed.push({ host: req.get('host'), origin: req.get('origin'), fetchSite: req.get('sec-fetch-site') });
    next();
  });
  app.use('/api/customers', createTelegramReminderRouter({
    loadCustomer: async () => ({ telegramChatId: '91', telegramUserId: '91' }),
    telegramBot: {
      isConfigured: () => true,
      sendReminder: async (...args) => { messages.push(args); },
    },
  }));
  const backend = http.createServer(app);
  const scratch = http.createServer();
  await listen(backend);
  let vite;
  try {
    await listen(scratch);
    const port = portOf(scratch);
    await close(scratch);
    vite = await createServer({
      configFile: false,
      plugins: [localTelegramReminderProxyGate()],
      optimizeDeps: { noDiscovery: true, include: [] },
      server: {
        host: '127.0.0.1',
        port,
        strictPort: true,
        hmr: false,
        watch: null,
        proxy: shopApiProxy('http://127.0.0.1:' + portOf(backend)),
      },
    });
    await vite.listen();
    const base = 'http://127.0.0.1:' + port;
    const request = (origin, site) => fetch(base + '/api/customers/c-91/telegram-reminder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'Sec-Fetch-Site': site },
      body: JSON.stringify({ message: 'Test reminder' }),
      signal: AbortSignal.timeout(5000),
    });

    const success = await request(base, 'same-origin');
    assert.equal(success.status, 200);
    assert.deepEqual(await success.json(), { ok: true });
    assert.deepEqual(observed[0], { host: '127.0.0.1:' + port, origin: base, fetchSite: 'same-origin' });
    const rejected = await request('https://outside.example', 'cross-site');
    assert.equal(rejected.status, 403);
    assert.equal((await rejected.json()).code, 'TELEGRAM_LOCAL_ONLY');
    assert.deepEqual(messages, [['91', 'Test reminder']]);
  } finally {
    await vite?.close();
    await close(backend);
  }
});

test('Vite rejects remote socket peers even if they send a forged forwarding header', () => {
  let middleware;
  localTelegramReminderProxyGate().configureServer({ middlewares: { use(fn) { middleware = fn; } } });
  const req = {
    url: '/api/customers/c-91/telegram-reminder?probe=one',
    method: 'POST',
    socket: { remoteAddress: '198.51.100.9' },
    headers: { 'x-forwarded-for': '127.0.0.1' },
  };
  const res = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
  middleware(req, res, () => { throw new Error('Remote request reached the backend'); });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'TELEGRAM_LOCAL_ONLY');
});
