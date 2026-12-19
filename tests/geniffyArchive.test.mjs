import test from 'node:test';
import assert from 'node:assert/strict';
import { redactCredentials, syncArchiveDocument } from '../server/services/geniffyArchive.js';

test('archives customer and transaction data without credentials and waits for processing', async () => {
  const doc = { _id: 'c1', name: 'Example', phone: '1234567890', balance: 100, history: [{ amount: 50, type: 'jama' }], apiKey: 'fixture-secret' };
  const db = { collection: () => ({ findOne: async () => doc }) };
  let sent; let waited = false;
  const space = { memories: { add: async data => { sent = data; return { id: 'source-id' }; } }, sources: { wait: async () => { waited = true; return { status: 'learned' }; } } };
  await syncArchiveDocument({ db, space, job: { _id: 'customers:c1', collection: 'customers', documentId: 'c1' } });
  const saved = JSON.parse(sent.text);
  assert.equal(saved.name, 'Example'); assert.equal(saved.phone, '1234567890'); assert.equal(saved.balance, 100);
  assert.equal(saved.history[0].amount, 50); assert.equal(saved.apiKey, '[redacted]');
  assert.equal(sent.externalId, 'mongo-customers:c1'); assert.ok(waited);
});

test('chat sources are scoped per conversation and failed processing is not success', async () => {
  const doc = { _id: 'm1', channel: 'telegram-customer', conversationId: '42', text: 'Please remember my order' };
  const db = { collection: () => ({ findOne: async () => doc }) }; let sent;
  const space = { memories: { add: async data => { sent = data; return { id: 's1' }; } }, sources: { wait: async () => ({ status: 'failed' }) } };
  await assert.rejects(syncArchiveDocument({ db, space, job: { _id: 'assistant_chat_events:m1', collection: 'assistant_chat_events', documentId: 'm1' } }));
  assert.match(sent.labels.thread, /^[a-f0-9]{64}$/);
  assert.equal(redactCredentials('my password is fixture'), '[redacted credential-containing text]');
  assert.equal(redactCredentials('123456'), '[redacted possible one-time code]');
});

test('removes the corresponding Geniffy source when the MongoDB document was deleted', async () => {
  let removed;
  await syncArchiveDocument({ db: { collection: () => ({ findOne: async () => null }) }, space: { sources: { delete: async value => { removed = value; } } }, job: { _id: 'orders:o1', collection: 'orders', documentId: 'o1' } });
  assert.deepEqual(removed, { externalId: 'mongo-orders:o1' });
});
