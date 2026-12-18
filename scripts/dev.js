import '../server/env.js';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const vite = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
const apiPort = Number(process.env.PORT || 5000);

if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
  console.error('[dev] PORT must be a number from 1 to 65535.');
  process.exit(1);
}

const children = new Set();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  const deadline = setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 5000);
  deadline.unref();
}

function launch(name, args, env) {
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', env });
  children.add(child);
  child.once('error', (error) => {
    console.error(`[dev] Could not start ${name}: ${error.message}`);
    stop(1);
  });
  child.once('close', (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`[dev] ${name} stopped (${signal || code}). Stopping the other service.`);
      stop(code || 1);
    }
  });
}

process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));
if (process.connected) process.once('disconnect', () => stop(0));

const ca = process.allowedNodeEnvironmentFlags.has('--use-system-ca') ? ['--use-system-ca'] : [];
console.log(`[dev] Starting Khatabook API on port ${apiPort} and the Vite frontend.`);
launch('Backend', [...ca, '--watch', join(root, 'server.js')], { ...process.env, PORT: String(apiPort) });
launch('Frontend', [vite, '--strictPort', ...process.argv.slice(2)], {
  ...process.env, KHATABOOK_DEV_API_PORT: String(apiPort),
});
