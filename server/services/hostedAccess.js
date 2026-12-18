import { createHash, timingSafeEqual } from 'node:crypto';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const REALM = 'Basic realm="Khatabook private dashboard", charset="UTF-8"';
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const digest = (value) => createHash('sha256').update(value, 'utf8').digest();

function configuredOrigin(env) {
  const appOrigin = typeof env.APP_ORIGIN === 'string' ? env.APP_ORIGIN.trim() : '';
  const railwayDomain = typeof env.RAILWAY_PUBLIC_DOMAIN === 'string' ? env.RAILWAY_PUBLIC_DOMAIN.trim() : '';
  const renderUrl = typeof env.RENDER_EXTERNAL_URL === 'string' ? env.RENDER_EXTERNAL_URL.trim() : '';
  if (!appOrigin && railwayDomain && !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/iu.test(railwayDomain)) {
    throw new Error('Production RAILWAY_PUBLIC_DOMAIN must be a domain name without scheme or path.');
  }
  const raw = appOrigin || (railwayDomain ? 'https://' + railwayDomain : '') || renderUrl;
  if (!raw) {
    throw new Error('Production dashboard requires APP_ORIGIN, RAILWAY_PUBLIC_DOMAIN, or RENDER_EXTERNAL_URL.');
  }

  // Only a literal HTTPS origin, with at most one optional trailing slash.
  // Do not let the URL parser normalize paths, queries, or ambiguous delimiters.
  try {
    if (!/^https:\/\/[^/?#@\\\s]+\/?$/iu.test(raw)) throw new Error();
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.hostname.endsWith('.')) {
      throw new Error();
    }
    return url.origin;
  } catch {
    throw new Error('Production APP_ORIGIN or RENDER_EXTERNAL_URL must be an HTTPS origin without credentials, path, query, or fragment.');
  }
}

export function getHostedDemoDatabase(env = process.env) {
  // An explicit database name avoids falling back to a real/shop database or
  // Mongo's default. The provider database user should also be scoped to it.
  const uri = typeof env.MONGODB_URI === 'string' ? env.MONGODB_URI.trim() : '';
  if (env.PUBLIC_DEMO_MODE === '1' && /^mongodb\+srv:\/\//u.test(uri)) {
    let atlas;
    try { atlas = new URL(uri); } catch { throw new Error('Invalid Atlas MONGODB_URI.'); }
    const name = atlas.pathname.slice(1);
    if (!atlas.hostname || !/^[A-Za-z0-9_-]+$/u.test(name)) throw new Error('Atlas MONGODB_URI must specify a database name.');
    return { uri, name };
  }
  const parsed = /^mongodb(?:\+srv)?:\/\/[^/?#\s]+\/(khatabook_demo(?:_[a-z0-9_]{1,50})?)(?:\?[^#\s]*)?$/u.exec(uri);
  if (!parsed) {
    throw new Error('Production requires an explicit MONGODB_URI for a separate database named khatabook_demo or khatabook_demo_<suffix>. Never use your real shop database.');
  }
  if (env.PUBLIC_DEMO_MODE === '1' &&
      !/^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/khatabook_demo(?:_[a-z0-9_]{1,50})?$/u.test(uri)) {
    throw new Error('The login-free demo requires isolated loopback MongoDB with no external database credentials.');
  }
  return { uri, name: parsed[1] };
}

function configuredCredentials(env) {
  const username = typeof env.DASHBOARD_USERNAME === 'string' ? env.DASHBOARD_USERNAME.trim() : '';
  const password = typeof env.DASHBOARD_PASSWORD === 'string' ? env.DASHBOARD_PASSWORD : '';
  if (!/^[A-Za-z0-9._@-]{1,100}$/.test(username)) {
    throw new Error('Production DASHBOARD_USERNAME is required and must use letters, numbers, or . _ @ - only.');
  }
  if (Array.from(password).length < 24 || password.length > 512 || !password.trim() ||
      /[\u0000-\u001F\u007F]/u.test(password) || new Set(password).size <= 1) {
    throw new Error('Production DASHBOARD_PASSWORD must be a strong password of at least 24 characters with no control characters.');
  }
  return { usernameHash: digest(username), passwordHash: digest(password) };
}

function decodeBasic(header) {
  if (typeof header !== 'string' || header.length > 4096) return null;
  const match = /^Basic[ \t]+([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (!match) return null;
  try {
    const data = Buffer.from(match[1], 'base64');
    // Buffer silently accepts invalid encodings. Require canonical alphabet/data.
    if (data.toString('base64').replace(/=+$/, '') !== match[1].replace(/=+$/, '')) return null;
    const credentials = UTF8.decode(data);
    const delimiter = credentials.indexOf(':');
    if (delimiter <= 0) return null;
    return [credentials.slice(0, delimiter), credentials.slice(delimiter + 1)];
  } catch {
    return null;
  }
}

function protectResponse(res) {
  res.set('Cache-Control', 'private, no-store, max-age=0');
  res.set('Pragma', 'no-cache');
  res.set('Strict-Transport-Security', 'max-age=31536000');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
}

/**
 * Private dashboard protection for deployment behind provider HTTPS.
 * The Node port must not be exposed without that HTTPS ingress. Do not add
 * production CORS or trust X-Forwarded-* for authentication or origin checks.
 */
export function createHostedAccess({ env = process.env } = {}) {
  if (env.NODE_ENV !== 'production') {
    return {
      middleware(_req, _res, next) { return next(); },
      allowTelegramReminder() { return false; },
    };
  }

  const origin = configuredOrigin(env);
  const publicDemo = env.PUBLIC_DEMO_MODE === '1';
  const credentials = publicDemo ? null : configuredCredentials(env);
  let writeWindowStart = Date.now();
  let writesInWindow = 0;
  let totalWrites = 0;
  // Requests cannot forge a response-local Symbol; also bind it to this exact request.
  const authenticatedWrite = Symbol('authenticated same-origin dashboard write');

  function middleware(req, res, next) {
    protectResponse(res);

    if (!publicDemo) {
      const parsed = decodeBasic(req.get('authorization'));
      const candidate = parsed || ['', ''];
      let authenticated = Number(timingSafeEqual(credentials.usernameHash, digest(candidate[0])));
      authenticated &= Number(timingSafeEqual(credentials.passwordHash, digest(candidate[1])));
      if (!parsed || !authenticated) {
        res.set('WWW-Authenticate', REALM);
        return res.status(401).json({ code: 'DASHBOARD_AUTH_REQUIRED', message: 'Dashboard sign-in is required.' });
      }
    }

    if (!SAFE_METHODS.has(req.method)) {
      if (req.get('origin') !== origin || req.get('sec-fetch-site')?.toLowerCase() === 'cross-site') {
        return res.status(403).json({ code: 'DASHBOARD_ORIGIN_REQUIRED', message: 'Open the private dashboard directly to make changes.' });
      }
      if (publicDemo) {
        const now = Date.now();
        if (now - writeWindowStart >= 60 * 60 * 1000) {
          writeWindowStart = now;
          writesInWindow = 0;
        }
        // Keep a bounded amount of anonymous demo data per process, independent of
        // caller-supplied IP headers. Reads still work when the budget is spent.
        if (totalWrites >= 500) {
          return res.status(429).json({ code: 'DEMO_WRITE_BUDGET', message: 'This shared workspace has reached its change limit. You can still explore it.' });
        }
        if (writesInWindow >= 120) {
          res.set('Retry-After', String(Math.max(1, Math.ceil((writeWindowStart + 60 * 60 * 1000 - now) / 1000))));
          return res.status(429).json({ code: 'DEMO_RATE_LIMIT', message: 'Too many changes to this shared workspace. Try again later.' });
        }
        writesInWindow += 1;
        totalWrites += 1;
      } else {
        res.locals[authenticatedWrite] = req;
      }
    }
    return next();
  }

  return {
    middleware,
    allowTelegramReminder(req, res) {
      return req?.method === 'POST' && res?.locals?.[authenticatedWrite] === req;
    },
  };
}
