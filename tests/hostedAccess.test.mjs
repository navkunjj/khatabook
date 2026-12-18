import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostedAccess, getHostedDemoDatabase } from '../server/services/hostedAccess.js';

const validOrigin = 'https://test-shop.onrender.com';
const credentials = {
  DASHBOARD_USERNAME: 'operator',
  DASHBOARD_PASSWORD: 'test-local-only-passphrase-2026#with:colon',
};
const env = { NODE_ENV: 'production', APP_ORIGIN: validOrigin, ...credentials };
const auth = (user, password) => 'Basic ' + Buffer.from(user + ':' + password).toString('base64');
const correctAuth = auth(credentials.DASHBOARD_USERNAME, credentials.DASHBOARD_PASSWORD);

function request(guard, method = 'GET', headers = {}) {
  const req = {
    method,
    get: (name) => headers[name.toLowerCase()],
  };
  const state = { next: false, headers: {}, status: 200, data: null };
  const res = {
    locals: {},
    set(key, value) { state.headers[key.toLowerCase()] = value; return this; },
    status(value) { state.status = value; return this; },
    json(data) { state.data = data; return this; },
  };
  guard.middleware(req, res, () => { state.next = true; });
  return { req, res, state, allowed: guard.allowTelegramReminder(req, res) };
}

test('production requires one valid HTTPS origin, an operator username, and a strong password', () => {
  for (const invalid of [
    { APP_ORIGIN: '', RENDER_EXTERNAL_URL: '' },
    { APP_ORIGIN: 'http://test-shop.onrender.com' },
    { APP_ORIGIN: 'https://test-shop.onrender.com/dashboard' },
    { APP_ORIGIN: 'https://test-shop.onrender.com/?' },
    { APP_ORIGIN: 'https://test-secret@test-shop.onrender.com' },
    { APP_ORIGIN: 'https://@test-shop.onrender.com' },
    { DASHBOARD_USERNAME: '' },
    { DASHBOARD_USERNAME: 'not:allowed' },
    { DASHBOARD_PASSWORD: 'localsecret' },
    { DASHBOARD_PASSWORD: 'x'.repeat(24) },
  ]) {
    assert.throws(() => createHostedAccess({ env: { ...env, ...invalid } }), (error) => {
      assert.match(error.message, /Production/);
      assert.doesNotMatch(error.message, /localsecret|test-secret/);
      return true;
    });
  }
});

test('missing or invalid Basic credentials return an uncached 401 challenge', () => {
  const guard = createHostedAccess({ env });
  for (const authorization of [
    undefined, 'Bearer wrong', 'Basic !!!', 'Basic A',
    auth('operator', 'wrong'), auth('someone', credentials.DASHBOARD_PASSWORD),
  ]) {
    const { state, allowed } = request(guard, 'GET', { authorization });
    assert.equal(state.status, 401);
    assert.equal(state.next, false);
    assert.equal(allowed, false);
    assert.match(state.headers['www-authenticate'], /^Basic realm=/i);
    assert.match(state.headers['cache-control'], /private.*no-store/i);
    assert.equal(state.headers['access-control-allow-origin'], undefined);
  }
});

test('authenticated GET and HEAD work without origin but do not authorize a reminder', () => {
  const guard = createHostedAccess({ env });
  for (const method of ['GET', 'HEAD']) {
    const result = request(guard, method, { authorization: correctAuth });
    assert.equal(result.state.next, true);
    assert.equal(result.allowed, false);
    assert.match(result.state.headers['strict-transport-security'], /max-age=/);
    assert.match(result.state.headers['cache-control'], /no-store/);
  }
});

test('exact-origin authenticated POST carries a proof bound to that request', () => {
  const guard = createHostedAccess({ env });
  const original = request(guard, 'POST', {
    authorization: correctAuth, origin: validOrigin, 'sec-fetch-site': 'same-origin',
  });
  assert.equal(original.state.next, true);
  assert.equal(original.allowed, true);
  assert.equal(guard.allowTelegramReminder({ method: 'POST' }, original.res), false);
  assert.equal(guard.allowTelegramReminder(original.req, { locals: { authenticatedWrite: original.req } }), false);
  assert.equal(guard.allowTelegramReminder(original.req), false);
});

test('writes requiring exact origin reject absent, null, foreign, mismatched protocol, and cross-site origins', () => {
  const guard = createHostedAccess({ env });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const [origin, site] of [
      [undefined, 'same-origin'], ['null', 'same-origin'], ['https://evil.example', 'same-origin'],
      [validOrigin.replace('https:', 'http:'), 'same-origin'],
      [validOrigin, 'cross-site'], [validOrigin + ':5173', 'same-site'],
    ]) {
      const result = request(guard, method, {
        authorization: correctAuth, origin, 'sec-fetch-site': site,
        'x-forwarded-proto': 'https', 'x-forwarded-host': 'test-shop.onrender.com',
      });
      assert.equal(result.state.status, 403);
      assert.equal(result.state.next, false);
      assert.equal(result.allowed, false);
    }
  }
});

test('accepts the Render origin fallback, normalizes the config, and prefers the explicit origin', () => {
  const fallback = createHostedAccess({
    env: { ...env, APP_ORIGIN: '', RENDER_EXTERNAL_URL: 'https://TEST-SHOP.onrender.com/' },
  });
  assert.equal(request(fallback, 'POST', { authorization: correctAuth, origin: validOrigin }).allowed, true);

  const primary = createHostedAccess({
    env: { ...env, RENDER_EXTERNAL_URL: 'https://other.example' },
  });
  assert.equal(request(primary, 'POST', { authorization: correctAuth, origin: 'https://other.example' }).state.status, 403);
});

test('development remains a pass-through and cannot mint hosted proof', () => {
  const guard = createHostedAccess({ env: { NODE_ENV: 'development' } });
  const result = request(guard, 'POST');
  assert.equal(result.state.next, true);
  assert.equal(result.allowed, false);
});



test('Railway domain becomes the exact HTTPS origin and cannot be a URL with a path', () => {
  const guard = createHostedAccess({ env: { ...env, APP_ORIGIN: '', RAILWAY_PUBLIC_DOMAIN: 'test-shop.up.railway.app' } });
  assert.equal(request(guard, 'POST', { authorization: correctAuth, origin: 'https://test-shop.up.railway.app' }).allowed, true);
  assert.equal(request(guard, 'POST', { authorization: correctAuth, origin: 'http://test-shop.up.railway.app' }).allowed, false);
  assert.throws(() => createHostedAccess({ env: { ...env, APP_ORIGIN: '', RAILWAY_PUBLIC_DOMAIN: 'https://test-shop.up.railway.app/path' } }),
    /RAILWAY_PUBLIC_DOMAIN/);
});

test('requires an explicitly named separate demo database and never echoes credentials', () => {
  const good = 'mongodb://isolated.test:27017/khatabook_demo_railway?authSource=admin';
  assert.deepEqual(getHostedDemoDatabase({ MONGODB_URI: good }), { uri: good, name: 'khatabook_demo_railway' });
  for (const uri of ['', 'mongodb://host.test', 'mongodb://name:private-example@host.test/shop', 'mongodb://host.test/khatabook_demo/other']) {
    assert.throws(() => getHostedDemoDatabase({ MONGODB_URI: uri }), (error) => {
      assert.match(error.message, /explicit MONGODB_URI.*separate database/);
      assert.doesNotMatch(error.message, /private-example/);
      return true;
    });
  }
});


test('public login-free mode is opt-in and never grants hosted reminder authority', () => {
  const guard = createHostedAccess({ env: {
    NODE_ENV: 'production', PUBLIC_DEMO_MODE: '1', APP_ORIGIN: validOrigin,
  } });
  assert.equal(request(guard, 'GET').state.next, true);
  assert.equal(request(guard, 'GET').state.headers['www-authenticate'], undefined);
  assert.equal(request(guard, 'POST').state.status, 403);
  assert.equal(request(guard, 'POST', { origin: 'https://outside.example' }).state.status, 403);
  const write = request(guard, 'POST', { origin: validOrigin });
  assert.equal(write.state.next, true);
  assert.equal(write.allowed, false);
  assert.throws(() => createHostedAccess({
    env: { NODE_ENV: 'production', PUBLIC_DEMO_MODE: '0', APP_ORIGIN: validOrigin },
  }), /DASHBOARD_USERNAME/);
});

test('public writes have a bounded shared budget, while reads still work', () => {
  const guard = createHostedAccess({ env: { NODE_ENV: 'production', PUBLIC_DEMO_MODE: '1', APP_ORIGIN: validOrigin } });
  for (let i = 0; i < 120; i += 1) {
    assert.equal(request(guard, 'POST', { origin: validOrigin }).state.next, true);
  }
  assert.equal(request(guard, 'POST', { origin: validOrigin }).state.status, 429);
  assert.equal(request(guard, 'GET').state.next, true);
});

test('hosted Atlas requires a named database and local demo remains isolated', () => {
  const vars = { PUBLIC_DEMO_MODE: '1' };
  assert.equal(getHostedDemoDatabase({
    ...vars, MONGODB_URI: 'mongodb+srv://example.test/khatabook_atlas',
  }).name, 'khatabook_atlas');
  assert.throws(() => getHostedDemoDatabase({
    ...vars, MONGODB_URI: 'mongodb+srv://example.test/',
  }), /database name/);
  assert.throws(() => getHostedDemoDatabase({
    ...vars, MONGODB_URI: 'mongodb://user:pw@127.0.0.1:27017/khatabook_demo',
  }), /loopback MongoDB/);
  assert.deepEqual(getHostedDemoDatabase({
    ...vars, MONGODB_URI: 'mongodb://127.0.0.1:27017/khatabook_demo',
  }).name, 'khatabook_demo');
});
