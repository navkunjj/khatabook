import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const REMINDER_PATH = /^\/api\/customers\/[^/]+\/telegram-reminder\/?$/i;

export function localTelegramReminderProxyGate() {
  return {
    name: 'khatabook-local-telegram-reminders',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url || '').split('?', 1)[0];
        if (req.method !== 'POST' || !REMINDER_PATH.test(path) ||
            LOOPBACK_PEERS.has(req.socket?.remoteAddress)) {
          return next();
        }
        // Check the actual Vite client before the proxy replaces its peer
        // address with loopback. Do not rely on X-Forwarded-* headers.
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({
          code: 'TELEGRAM_LOCAL_ONLY',
          message: 'Telegram reminders can only be sent from the local shop dashboard.',
        }));
      });
    },
  };
}

export function shopApiProxy(target = 'http://localhost:5000') {
  // Vite's string shorthand rewrites Host to :5000. The reminder's
  // same-origin check needs the original browser-facing Host, e.g. :5173.
  return { '/api': { target, changeOrigin: false } };
}

const configuredApiPort = Number(process.env.KHATABOOK_DEV_API_PORT || 5000);
const apiPort = Number.isInteger(configuredApiPort) && configuredApiPort > 0 && configuredApiPort <= 65535
  ? configuredApiPort : 5000;

export default defineConfig({
  plugins: [localTelegramReminderProxyGate(), react()],
  server: {
    proxy: shopApiProxy(`http://localhost:${apiPort}`),
  },
});
