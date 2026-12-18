import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const mongoBinary = process.env.KHATABOOK_SMOKE_MONGOD;
const root = fileURLToPath(new URL('../', import.meta.url));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const local = '127.0.0.1';

async function localPort() {
  const server = net.createServer();
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, local, done);
  });
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

function childEnv(extra = {}) {
  const out = {};
  const allowed = /^(?:path|systemroot|windir|systemdrive|userprofile|home|appdata|localappdata|temp|tmp|tmpdir|comspec|pathext)$/i;
  for (const key of Object.keys(process.env)) {
    if (allowed.test(key)) out[key] = process.env[key];
  }
  return { ...out, ...extra };
}

function launch(exec, args, env) {
  const child = spawn(exec, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let diagnostic = '';
  let spawnError;
  for (const stream of [child.stderr, child.stdout]) {
    stream.on('data', (data) => { diagnostic = (diagnostic + data).slice(-1600); });
  }
  child.on('error', (error) => { spawnError = error; });
  return { child, info() { return spawnError?.message || diagnostic; } };
}

async function stop(proc) {
  if (!proc?.child.pid || proc.child.exitCode !== null || proc.child.signalCode !== null) return;
  await new Promise((done) => {
    proc.child.once('exit', done);
    proc.child.kill();
  });
}

async function waitFor(proc, ready, label) {
  const end = Date.now() + 35_000;
  while (Date.now() < end) {
    if (proc.child.exitCode !== null || proc.child.signalCode !== null) break;
    if (await ready()) return;
    await pause(150);
  }
  assert.fail(label + ': ' + proc.info());
}

test('private production dashboard serves built UI and keeps its test data isolated', {
  skip: mongoBinary ? false : 'Set KHATABOOK_SMOKE_MONGOD to a local mongod executable to run the isolated smoke test.',
  timeout: 140_000,
}, async () => {
  await stat(join(root, 'dist', 'index.html'));
  const tempRoot = resolve(tmpdir());
  const home = await mkdtemp(join(tempRoot, 'khatabook-hosted-test-'));
  const db = join(home, 'db');
  const domain = 'khatabook-smoke.up.railway.app';
  const origin = 'https://' + domain;
  const username = 'smoke-test';
  const password = 'synthetic-local-smoke-password-2026!';
  const apiPort = await localPort();
  const mongoPort = await localPort();
  let mongod;
  let hosted;
  try {
    await mkdir(db);
    // Always create a disposable standalone instance. Never read any app .env or configured shop URI.
    mongod = launch(mongoBinary, ['--bind_ip', local, '--port', String(mongoPort), '--dbpath', db, '--logpath', join(home, 'mongo.log')], childEnv());
    await waitFor(mongod, () => new Promise((done) => {
      const client = net.connect({ host: local, port: mongoPort });
      client.once('connect', () => { client.destroy(); done(true); });
      client.once('error', () => done(false));
    }), 'Disposable MongoDB could not start');

    hosted = launch(process.execPath, [join(root, 'scripts', 'start.js')], childEnv({
      NODE_ENV: 'development', // npm-start entrypoint must force production anyway.
      RAILWAY_PUBLIC_DOMAIN: domain,
      DASHBOARD_USERNAME: username,
      DASHBOARD_PASSWORD: password,
      MONGODB_URI: 'mongodb://' + local + ':' + mongoPort + '/khatabook_demo_smoke',
      PORT: String(apiPort),
    }));
    const base = 'http://' + local + ':' + apiPort;
    const auth = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
    const get = (path, headers) => fetch(base + path, { headers, signal: AbortSignal.timeout(5000) });
    await waitFor(hosted, async () => {
      try { return (await get('/api/health')).status === 200; } catch { return false; }
    }, 'Hosted dashboard could not start');

    assert.deepEqual(await (await get('/api/health')).json(), { ok: true });
    const denied = await get('/');
    assert.equal(denied.status, 401);
    assert.match(denied.headers.get('www-authenticate'), /^Basic /);
    assert.equal((await get('/api/dashboard')).status, 401);
    const browser = await get('/', { Authorization: auth });
    assert.equal(browser.status, 200);
    assert.match(browser.headers.get('cache-control'), /private.*no-store/);
    const html = await browser.text();
    assert.match(html, /<!doctype html>/i);
    const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    assert.ok(asset);
    assert.equal((await get(asset)).status, 401);
    assert.equal((await get(asset, { Authorization: auth })).status, 200);
    assert.equal((await get('/api/not-a-real-endpoint', { Authorization: auth })).status, 404);
    assert.equal((await get('/api/memory/session', { Authorization: auth })).status, 503);

    const dashboard = await (await get('/api/dashboard', { Authorization: auth })).json();
    assert.equal(dashboard.shop.shopName, 'Sharma Kirana Store');
    assert.equal(dashboard.shop.ownerName, 'Ramesh');
    assert.equal(dashboard.shop.upi, '');
    assert.deepEqual(dashboard.customers, []);

    const submit = (newOrigin) => fetch(base + '/api/customers', {
      method: 'POST',
      headers: {
        Authorization: auth, 'Content-Type': 'application/json',
        ...(newOrigin ? { Origin: newOrigin } : {}),
      },
      body: JSON.stringify({ name: 'Synthetic Demo Customer', phone: '0000000000' }),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal((await submit(undefined)).status, 403);
    const crossSite = await submit('https://outside.example');
    assert.equal(crossSite.status, 403);
    assert.equal(crossSite.headers.get('access-control-allow-origin'), null);
    assert.equal((await submit(origin)).status, 201);
    const updated = await (await get('/api/dashboard', { Authorization: auth })).json();
    assert.equal(updated.customers.length, 1);
    assert.equal(updated.customers[0].name, 'Synthetic Demo Customer');



    await stop(hosted);
    const publicPort = await localPort();
    const publicBase = 'http://' + local + ':' + publicPort;
    hosted = launch(process.execPath, [join(root, 'scripts', 'start.js')], childEnv({
      PUBLIC_DEMO_MODE: '1',
      RAILWAY_PUBLIC_DOMAIN: domain,
      MONGODB_URI: 'mongodb://' + local + ':' + mongoPort + '/khatabook_demo_public_smoke',
      PORT: String(publicPort),
    }));
    const open = (path) => fetch(publicBase + path, { signal: AbortSignal.timeout(5000) });
    await waitFor(hosted, async () => {
      try { return (await open('/api/health')).status === 200; } catch { return false; }
    }, 'Login-free hosted dashboard could not start');
    assert.equal((await open('/')).status, 200);
    assert.equal((await open(asset)).status, 200);
    const shared = await (await open('/api/dashboard')).json();
    assert.equal(shared.demoMode, 'public');
    assert.equal(shared.customers.length, 1);
    assert.equal(shared.customers[0].id, 'demo-customer');
    assert.equal(shared.customers[0].name, 'Walk-in Customer');
    assert.notEqual(shared.customers[0].name, 'Synthetic Demo Customer');
    assert.equal((await open('/api/memory/session')).status, 503);

    const postPublic = (path, body, requestOrigin = origin) => fetch(publicBase + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: requestOrigin },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    const dummy = { name: 'Sample Shopper', phone: '0000000002' };
    assert.equal((await postPublic('/api/customers', dummy, 'https://outside.example')).status, 403);
    assert.equal((await postPublic('/api/customers', { ...dummy, phone: '123456789' })).status, 400);
    const added = await postPublic('/api/customers', { ...dummy, phone: '1234567890' });
    assert.equal(added.status, 201);
    const saved = (await added.json()).customer;
    assert.equal(saved.phone, '1234567890');
    assert.ok((await (await open('/api/dashboard')).json()).customers.some((customer) => customer.id === saved.id && customer.phone === saved.phone));
    assert.equal((await postPublic('/api/customers', dummy)).status, 201);
    const reminder = await postPublic('/api/customers/demo-customer/telegram-reminder', { message: 'Synthetic only' });
    assert.equal(reminder.status, 503);
    assert.equal((await reminder.json()).code, 'DEMO_INTEGRATION_DISABLED');


    const [{ default: mongoose }, { createQuotationOrder, confirmOrderQuotation }, { matchRequestedItemsAgainstInventory }] =
      await Promise.all([import('mongoose'), import('../server/orders.js'), import('../server/services/inventory.js')]);
    await mongoose.connect('mongodb://' + local + ':' + mongoPort + '/khatabook_demo_public_smoke');
    try {
      // Match only synthetic catalog fixtures in the disposable test database.
      const inventory = await matchRequestedItemsAgainstInventory([{ name: 'Rice', quantity: '1', unit: 'kg' }]);
      assert.equal(inventory.allAvailable, true);
      const alias = '9007199254740990';
      const quote = await createQuotationOrder({
        customerName: 'Telegram Customer', telegram: { userId: alias, chatId: alias, updateId: '444001' },
        quotationItems: inventory.matched, totalAmount: inventory.totalAmount,
      });
      const path = '/api/orders/' + quote.orderId;
      const awaiting = (await (await open(path)).json()).order;
      assert.equal(awaiting.customerName, 'Telegram Customer');
      assert.equal(awaiting.customerId, '');
      assert.equal(awaiting.status, 'awaiting_confirmation');
      assert.equal(awaiting.telegram, undefined);

      const confirmed = await confirmOrderQuotation(quote.orderId, { callbackId: 'synthetic-confirm' });
      assert.equal(confirmed.outcome, 'confirmed');
      const customerId = confirmed.customer.id;
      const pending = (await (await open('/api/orders')).json()).orders.find((order) => order.orderId === quote.orderId);
      assert.deepEqual([pending.customerId, pending.customerName, pending.status], [customerId, 'Telegram Customer', 'pending']);
      assert.equal(pending.telegram, undefined);
      const update = (action, body = {}) => fetch(publicBase + path + '/' + action, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
      });
      const accepted = await update('accept');
      assert.equal(accepted.status, 200);
      assert.equal((await accepted.json()).order.customerId, customerId);
      const completion = await update('complete', { payment: { mode: 'paid', method: 'cash' } });
      assert.equal(completion.status, 200);
      const completed = (await completion.json()).order;
      assert.deepEqual([completed.customerId, completed.customerName, completed.status], [customerId, 'Telegram Customer', 'completed']);
      assert.equal(completed.telegram, undefined);
      const dashboardAfter = await (await open('/api/dashboard')).json();
      const linked = dashboardAfter.customers.find((customer) => customer.id === customerId);
      assert.equal(linked.name, 'Telegram Customer');
      assert.equal(linked.telegramChatId, undefined);
    } finally {
      await mongoose.disconnect();
    }
  } finally {
    await stop(hosted);
    await stop(mongod);
    // Delete only the separate scratch directory constructed above.
    if (dirname(resolve(home)) === tempRoot && /^khatabook-hosted-test-[A-Za-z0-9_-]+$/.test(basename(home))) {
      await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
});


test('real private shop keeps its ledger and demand route private across server restarts', {
  skip: mongoBinary ? false : 'Set KHATABOOK_SMOKE_MONGOD to an isolated local mongod executable.',
  timeout: 140_000,
}, async () => {
  await stat(join(root, 'dist', 'index.html'));
  const tempRoot = resolve(tmpdir());
  const home = await mkdtemp(join(tempRoot, 'khatabook-shop-test-'));
  const db = join(home, 'db');
  const origin = 'https://shop-smoke.example.test';
  const username = 'fixture-shopkeeper';
  const password = 'fixture-password-never-used-live';
  const auth = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
  const mongoPort = await localPort();
  const port = await localPort();
  const base = 'http://' + local + ':' + port;
  const ownerId = 576400101;
  const ownerSecret = 'synthetic-owner-webhook-secret-1234567890';
  const wire = join(home, 'synthetic-telegram.jsonl');
  const preload = join(home, 'telegram-preload.mjs');
  let mongo;
  let shop;
  const env = childEnv({
    KHATABOOK_PRODUCTION_MODE: '1',
    APP_ORIGIN: origin,
    DASHBOARD_USERNAME: username,
    DASHBOARD_PASSWORD: password,
    PRODUCT_DEMAND_HMAC_SECRET: 'fixture-demand-secret-'.repeat(2),
    MONGODB_URI: 'mongodb://' + local + ':' + mongoPort + '/khatabook_shop',
    PORT: String(port),
    OWNER_TELEGRAM_ENABLED: '1', OWNER_TELEGRAM_USER_ID: String(ownerId),
    OWNER_TELEGRAM_BOT_TOKEN: '1000123456:' + 'testfixture'.repeat(3),
    OWNER_TELEGRAM_WEBHOOK_SECRET: ownerSecret, SYNTHETIC_OWNER_WIRE: wire,
  });
  const request = (path, opts = {}) => fetch(base + path, { signal: AbortSignal.timeout(5000), ...opts });
  async function startShop() {
    shop = launch(process.execPath, ['--import', pathToFileURL(preload).href, join(root, 'scripts', 'start.js')], env);
    await waitFor(shop, async () => {
      try { return (await request('/api/health')).status === 200; } catch { return false; }
    }, 'Private shop startup failed');
  }
  try {
    await mkdir(db);
    await writeFile(preload, [
      "import { appendFile } from 'node:fs/promises';",
      "const realFetch = globalThis.fetch;",
      "globalThis.fetch = async (url, options) => {",
      " if (!String(url).startsWith('https://api.telegram.org/bot1000123456:')) return realFetch(url, options);",
      " await appendFile(process.env.SYNTHETIC_OWNER_WIRE, JSON.stringify({method:String(url).split('/').at(-1), body:JSON.parse(options.body)}) + '\\n');",
      " return Response.json({ok:true});",
      "};",
    ].join('\n'));
    await writeFile(wire, '');
    mongo = launch(mongoBinary, ['--bind_ip', local, '--port', String(mongoPort), '--dbpath', db,
      '--logpath', join(home, 'mongo.log')], childEnv());
    await waitFor(mongo, () => new Promise((done) => {
      const client = net.connect({ host: local, port: mongoPort });
      client.once('connect', () => { client.destroy(); done(true); });
      client.once('error', () => done(false));
    }), 'Isolated Mongo startup failed');
    await startShop();

    for (const path of ['/', '/api/dashboard', '/api/orders', '/api/customers/fixture/telegram-reminder-preview', '/api/product-demand']) {
      assert.equal((await request(path)).status, 401, path);
    }
    const get = (path) => request(path, { headers: { Authorization: auth } });
    assert.equal((await get('/')).status, 200);
    assert.equal((await get('/api/product-demand')).status, 200);
    const dashboard = await (await get('/api/dashboard')).json();
    assert.equal(dashboard.privateShop, true);
    assert.equal(dashboard.demoMode, undefined);
    assert.deepEqual(dashboard.customers, []);
    assert.deepEqual((await (await get('/api/products')).json()).products, []);

    const body = JSON.stringify({ name: 'Rohan Kumar', phone: '0000000003', opening: 144, openingType: 'udhaar' });
    const post = (from) => request('/api/customers', { method: 'POST',
      headers: { Authorization: auth, Origin: from, 'Content-Type': 'application/json' }, body });
    assert.equal((await post('https://foreign.example.test')).status, 403);
    const create = await post(origin);
    assert.equal(create.status, 201);
    assert.equal((await create.json()).customer.balance, 144);

    const ledger = async () => (await (await get('/api/dashboard')).json()).customers[0];
    const ownerWebhook = (update, secret = ownerSecret) => request('/api/telegram/owner/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify(update),
    });
    const from = { id: ownerId, is_bot: false };
    const chat = { id: ownerId, type: 'private' };
    const command = (id, text, sender = from, target = chat) => ({ update_id: id, message: { from: sender, chat: target, message_id: id, date: Math.floor(Date.now() / 1000), text } });
    const callback = (id, data, sender = from) => ({ update_id: id, callback_query: { id: 'cb' + id, from: sender, data, message: { chat, message_id: 91 } } });
    const sent = async () => (await readFile(wire, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse).filter(x => x.method === 'sendMessage').map(x => x.body);
    const credit = command(31, 'Rohan Kumar ka 200 rs udhar add kr do');
    assert.equal((await ownerWebhook(credit, 'wrong-secret')).status, 403);
    assert.equal((await ownerWebhook(command(30, credit.message.text, { id: ownerId + 1, is_bot: false }))).status, 200);
    assert.equal((await ownerWebhook(command(29, credit.message.text, from, { id: ownerId, type: 'group' }))).status, 200);
    assert.equal((await ownerWebhook({ ...credit, update_id: 301, message: { ...credit.message, date: 1 } })).status, 200);
    assert.deepEqual(await sent(), []);
    assert.equal((await ownerWebhook(credit)).status, 200);
    const preview = (await sent()).at(-1);
    assert.match(preview.text, /Rohan Kumar/);
    assert.match(preview.text, /200/);
    const confirm = preview.reply_markup.inline_keyboard[0][0].callback_data;
    assert.equal((await ledger()).balance, 144);
    assert.equal((await ownerWebhook(callback(32, confirm, { id: ownerId + 1, is_bot: false }))).status, 200);
    assert.equal((await ledger()).balance, 144);
    await stop(shop);
    shop = null;
    await startShop();
    const receipts = await Promise.all([ownerWebhook(callback(33, confirm)), ownerWebhook(callback(34, confirm))]);
    assert.deepEqual(receipts.map(r => r.status), [200, 200]);
    const credited = await ledger();
    assert.equal(credited.balance, 344);
    assert.equal(credited.history.filter(row => row.id.startsWith('tg-owner-')).length, 1);
    assert.equal(credited.history[0].amount, 200);
    assert.equal((await ownerWebhook(command(35, 'Rohan Kumar se 200 rs cash mila'))).status, 200);
    const cash = (await sent()).at(-1).reply_markup.inline_keyboard[0];
    assert.equal((await ownerWebhook(callback(36, cash[0].callback_data))).status, 200);
    const paid = await ledger();
    assert.equal(paid.balance, 144);
    assert.deepEqual([paid.history[0].type, paid.history[0].paymentMethod, paid.history[0].receiptPaise], ['jama', 'cash', 20000]);
    assert.equal((await ownerWebhook(command(37, credit.message.text))).status, 200);
    const cancelled = (await sent()).at(-1).reply_markup.inline_keyboard[0];
    assert.equal((await ownerWebhook(callback(38, cancelled[1].callback_data))).status, 200);
    assert.equal((await ownerWebhook(callback(39, cancelled[0].callback_data))).status, 200);
    assert.equal((await ledger()).balance, 144);
    assert.equal((await request('/api/dashboard')).status, 401);
  } finally {
    await stop(shop);
    await stop(mongo);
    assert.ok(dirname(home) === tempRoot && basename(home).startsWith('khatabook-shop-test-'));
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
});

