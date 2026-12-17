import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { verifyGeniffyIntegration } from '../server/geniffy.js';

const runId = `verify-${randomUUID()}`;

try {
  const result = await verifyGeniffyIntegration({ runId });
  console.log(JSON.stringify({
    verified: true,
    authenticated: result.authenticated,
    sourceStatus: result.sourceStatus,
    retrieved: result.retrieved,
    deleted: result.deleted,
    memoryId: result.memoryId,
  }));
} catch (error) {
  console.error(JSON.stringify({
    verified: false,
    status: error.statusCode || error.status || null,
    message: error.message || 'Geniffy verification failed.',
  }));
  process.exitCode = 1;
}
