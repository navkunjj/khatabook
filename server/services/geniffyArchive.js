import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { Geniffy } from 'geniffy';

const COLLECTIONS = ['customers', 'orders', 'ledger_transactions', 'assistant_chat_events'];
const SENSITIVE_KEY = /(?:password|secret|token|api.?key|credential|private.?key|otp)/iu;

// Keep credentials out of source text while preserving business records and conversations.
export function redactCredentials(value) {
  if (typeof value === 'string' && /\b(?:api[ _-]?key|password|secret|token|otp|private[ _-]?key)\b/iu.test(value)) return '[redacted credential-containing text]';
  if (typeof value === 'string' && /^\s*\d{4,8}\s*$/u.test(value)) return '[redacted possible one-time code]';
  if (typeof value === 'string') return value
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/giu, '[redacted database connection]')
    .replace(/\bgnf_(?:live|test)_[A-Za-z0-9_-]+/giu, '[redacted key]')
    .replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/gu, '[redacted token]')
    .replace(/\b(api[ _-]?key|password|secret|token|otp)\s*[:=]\s*\S+/giu, '$1: [redacted]');
  if (Array.isArray(value)) return value.map(redactCredentials);
  if (!value || typeof value !== 'object' || value instanceof Date || value._bsontype) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, SENSITIVE_KEY.test(key) ? '[redacted]' : redactCredentials(entry)]));
}

const threadLabel = (channel, conversationId) => createHash('sha256').update(`${channel}\0${conversationId}`).digest('hex');
export async function recallConversationMemory({ channel, conversationId, text } = {}) {
  const apiKey = String(process.env.GENIFFY_API_KEY || '').trim();
  if (!apiKey || !channel || !conversationId || typeof text !== 'string' || !text.trim()) return [];
  try {
    const client = new Geniffy({ apiKey, timeout: 2000, maxRetries: 0 }).space(String(process.env.GENIFFY_SPACE_ID || 'khatabook-demo-shop').trim());
    const memories = await client.search(redactCredentials(text).slice(0, 500), { limit: 5, labels: {
      app: 'khatabook', scope: 'mongo-archive', collection: 'assistant_chat_events', thread: threadLabel(channel, conversationId),
    } });
    return Array.isArray(memories) ? memories.map(item => String(item.text || '').slice(0, 400)).filter(Boolean) : [];
  } catch { return []; }
}

export async function recordConversationMessage({ channel, conversationId, eventId, role, text } = {}) {
  if (!process.env.GENIFFY_API_KEY || mongoose.connection.readyState !== 1 ||
      !['telegram-customer', 'telegram-owner', 'website-owner'].includes(channel) ||
      !['user', 'assistant'].includes(role) || typeof text !== 'string' || !text.trim()) return;
  const thread = String(conversationId || '').slice(0, 100);
  if (!thread) return;
  const id = eventId ? createHash('sha256').update(`${channel}\0${thread}\0${role}\0${eventId}`).digest('hex') : randomUUID();
  await mongoose.connection.db.collection('assistant_chat_events').updateOne({ _id: id }, { $setOnInsert: {
    channel, conversationId: thread, role, text: redactCredentials(text), createdAt: new Date(),
  } }, { upsert: true });
}

export async function syncArchiveDocument({ db, space, job }) {
  const doc = await db.collection(job.collection).findOne({ _id: job.documentId });
  const externalId = `mongo-${job._id}`;
  if (!doc) {
    try { await space.sources.delete({ externalId }); }
    catch (error) { if (error?.status !== 404) throw error; }
    return;
  }
  const labels = { app: 'khatabook', scope: 'mongo-archive', collection: job.collection };
  if (job.collection === 'assistant_chat_events' && doc.channel && doc.conversationId) labels.thread = threadLabel(doc.channel, doc.conversationId);
  const source = await space.memories.add({ externalId, title: `Khatabook ${job.collection}`,
    text: JSON.stringify(redactCredentials(doc)), labels });
  const settled = source?.status === 'learned' ? source : source?.id ? await space.sources.wait(source.id, { timeoutMs: 12000, intervalMs: 500 }) : null;
  if (settled?.status !== 'learned') {
    const error = new Error('Geniffy processing not confirmed');
    error.code = settled?.status === 'failed' ? 'PROCESSING_FAILED' : 'PROCESSING_UNCONFIRMED';
    throw error;
  }
}

export function startGeniffyArchive({ db, client, spaceId, onError = () => {}, onBackfill = () => {}, backfillOnStart = true }) {
  const space = client.space(spaceId);
  const jobs = db.collection('geniffy_sync_jobs');
  const checkpoint = db.collection('geniffy_sync_checkpoint');
  const workerId = randomUUID();
  let stopped = false;
  let stream;
  let processing = false;
  let timer;
  const jobId = (collection, id) => `${collection}:${String(id)}`;
  async function enqueue(collection, id) {
    await jobs.updateOne({ _id: jobId(collection, id) }, { $set: { collection, documentId: id, updatedAt: new Date() }, $inc: { revision: 1 }, $setOnInsert: { nextAttemptAt: new Date(0) } }, { upsert: true });
  }
  async function processOne() {
    if (stopped || processing) return;
    processing = true;
    let job;
    try {
      const now = new Date();
      job = await jobs.findOneAndUpdate({ nextAttemptAt: { $lte: now }, $or: [{ lockUntil: { $exists: false } }, { lockUntil: { $lte: now } }] },
        { $set: { lockOwner: workerId, lockUntil: new Date(now.getTime() + 60000) } }, { sort: { updatedAt: 1 }, returnDocument: 'after', includeResultMetadata: false });
      if (!job) return;
      await syncArchiveDocument({ db, space, job });
      const removed = await jobs.deleteOne({ _id: job._id, revision: job.revision, lockOwner: workerId });
      if (!removed.deletedCount) await jobs.updateOne({ _id: job._id, lockOwner: workerId }, { $unset: { lockOwner: '', lockUntil: '' }, $set: { nextAttemptAt: new Date(0) } });
    } catch (error) {
      const safeCodes = ['PROCESSING_FAILED', 'PROCESSING_UNCONFIRMED', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED'];
      const errorCode = safeCodes.includes(error?.code) ? error.code : Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599 ? `HTTP_${error.status}` : 'NETWORK_OR_OTHER';
      onError(`Geniffy sync failed (${errorCode}); queued data will retry.`);
      if (job) await jobs.updateOne({ _id: job._id, lockOwner: workerId }, { $unset: { lockOwner: '', lockUntil: '' }, $set: { lastErrorCode: errorCode, nextAttemptAt: new Date(Date.now() + 30000) } }).catch(() => {});
    } finally { processing = false; }
  }
  async function watch() {
    while (!stopped) {
      try {
        const saved = await checkpoint.findOne({ _id: 'mongo-archive' });
        const pipeline = [{ $match: { 'ns.coll': { $in: COLLECTIONS }, operationType: { $in: ['insert', 'update', 'replace', 'delete'] } } }];
        stream = db.watch(pipeline, saved?.token ? { resumeAfter: saved.token } : {});
        for await (const event of stream) {
          if (stopped) break;
          await enqueue(event.ns.coll, event.documentKey._id);
          await checkpoint.updateOne({ _id: 'mongo-archive' }, { $set: { token: event._id } }, { upsert: true });
        }
      } catch (error) {
        if (stopped) break;
        onError('MongoDB change listener stopped; retrying.');
        // If the oplog no longer contains this token, restart the stream and backfill.
        if ([136, 237, 280, 286].includes(error?.code)) {
          await checkpoint.deleteOne({ _id: 'mongo-archive' }).catch(() => {});
          await backfill().catch(() => {});
        }
        if (!stopped) await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
  }
  async function backfill() {
    for (const name of COLLECTIONS) {
      for await (const row of db.collection(name).find({}, { projection: { _id: 1 } })) {
        if (stopped) return;
        await enqueue(name, row._id);
      }
    }
  }
  void watch();
  if (backfillOnStart) void backfill().then(() => onBackfill(true)).catch(() => { onError('MongoDB backfill failed; changes will still be watched.'); onBackfill(false); });
  timer = setInterval(() => void processOne(), 1000);
  timer.unref?.();
  return { stop: async () => { stopped = true; clearInterval(timer); await stream?.close().catch(() => {}); } };
}

export function startConfiguredGeniffyArchive() {
  const apiKey = String(process.env.GENIFFY_API_KEY || '').trim();
  if (!apiKey || process.env.GENIFFY_SYNC_ENABLED === '0') return null;
  return startGeniffyArchive({ db: mongoose.connection.db, client: new Geniffy({ apiKey, timeout: 15000, maxRetries: 1 }),
    spaceId: String(process.env.GENIFFY_SPACE_ID || 'khatabook-demo-shop').trim(), onError: (message) => console.warn(message) });
}
