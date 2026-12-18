import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import { createHostedAccess } from '../server/services/hostedAccess.js';
import { createProductDemandService, createProductDemandRouter } from '../server/services/productDemand.js';

const syntheticSecret = 'stock-demand-test-secret-synthetic-only';
const mongoBinary = process.env.KHATABOOK_SMOKE_MONGOD;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('invalid identity or unstructured demand is not written', async () => {
  let writes = 0;
  const events = { countDocuments: async () => 0, create: async () => { writes += 1; } };
  const service = createProductDemandService({ events, secret: syntheticSecret });
  assert.deepEqual(await service.record({ chatId: -1, updateId: 1, items: [] }), { recorded: 0 });
  assert.deepEqual(await service.record({ chatId: 7, updateId: 1.2, items: [] }), { recorded: 0 });
  assert.deepEqual(await service.record({ chatId: 7, updateId: 1, items: [
    { name: 'Website https://example.test', reason: 'unknown_product' },
    { name: 'Oil 999-123-4567', reason: 'out_of_stock' },
    { name: 'Milk', reason: 'unsupported' },
  ] }), { recorded: 0 });
  assert.equal(writes, 0);
  assert.throws(() => createProductDemandService({ secret: 'weak' }), /HMAC/u);
});

test('private stock endpoint aggregates distinct people and dedupes Telegram retries', {
  skip: mongoBinary ? false : 'Set KHATABOOK_SMOKE_MONGOD to exercise a disposable local database.',
  timeout: 60000,
}, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'khata-demand-'));
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 5 }));
  const portFinder = createServer();
  portFinder.listen(0, '127.0.0.1');
  await once(portFinder, 'listening');
  const mongoPort = portFinder.address().port;
  await new Promise((done) => portFinder.close(done));
  const mongo = spawn(mongoBinary, ['--bind_ip', '127.0.0.1', '--port', String(mongoPort), '--dbpath', temp], {
    stdio: 'ignore', windowsHide: true,
  });
  mongo.on('error', () => {});
  let server;
  try {
    const url = 'mongodb://127.0.0.1:' + mongoPort + '/khatabook_demo_demand';
    for (let n = 0; n < 15; n += 1) {
      if (mongo.exitCode !== null) assert.fail('Disposable MongoDB exited early.');
      try {
        await mongoose.connect(url, { serverSelectionTimeoutMS: 800 });
        break;
      } catch {
        if (n === 14) assert.fail('Disposable MongoDB never became reachable.');
        await sleep(150);
      }
    }

    let now = new Date('2026-01-01T12:00:00Z');
    const received = [];
    const service = createProductDemandService({ secret: syntheticSecret, clock: () => now, notify: async (notice) => { received.push(notice); } });
    const item = { name: 'सरसों का तेल', productId: 'oil-001', reason: 'out_of_stock', quantity: 2, unit: 'l' };
    const entry = (chatId, updateId) => ({ chatId, updateId: String(updateId), items: [item],
      requester: { name: 'Synthetic Shopper ' + chatId, username: 'fixture_user' } });
    await Promise.all([service.record(entry(7001, 31)), service.record(entry(7001, 31))]);
    await service.record(entry(7001, 32));
    await service.record(entry(7002, 33));
    await service.record(entry(7003, 34));
    await service.record(entry(7003, 34));
    assert.deepEqual(received.map((notice) => notice.uniqueCustomers), [1, 2, 3]);
    assert.deepEqual(received.map((notice) => notice.requester.name), [7001, 7002, 7003].map((id) => 'Synthetic Shopper ' + id));
    assert.equal(await mongoose.connection.collection('product_demand_events').countDocuments(), 4);
    const dbEventText = JSON.stringify(await mongoose.connection.collection('product_demand_events').findOne());
    assert.ok(!dbEventText.includes('"chatId"') && !dbEventText.includes('7001') && !dbEventText.includes('Synthetic Shopper'));

    const app = express();
    const username = 'test-shop';
    const password = 'khatabook-synthetic-stock-demand-password';
    const auth = createHostedAccess({ env: {
      NODE_ENV: 'production', APP_ORIGIN: 'https://shop.example.test',
      DASHBOARD_USERNAME: username, DASHBOARD_PASSWORD: password,
    } });
    app.use(auth.middleware);
    app.use('/api/product-demand', createProductDemandRouter({ service }));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/api/product-demand';
    assert.equal((await fetch(endpoint)).status, 401);
    const headers = { authorization: 'Basic ' + Buffer.from(username + ':' + password).toString('base64') };
    const response = await fetch(endpoint, { headers });
    assert.match(response.headers.get('cache-control'), /private.*no-store/u);
    assert.deepEqual(await response.json(), { windowDays: 30, products: [{
      productName: item.name, reason: 'out_of_stock', requestCount: 4, uniqueCustomers: 3,
      lastRequestedAt: now.toISOString(),
    }] });

    now = new Date('2026-02-02T12:00:00Z');
    assert.deepEqual(await service.list(), []);
  } finally {
    if (server) await new Promise((done) => server.close(done));
    await mongoose.disconnect();
    if (mongo.pid && mongo.exitCode === null && mongo.signalCode === null) {
      const exited = once(mongo, 'exit');
      mongo.kill();
      await exited;
    }
  }
});

