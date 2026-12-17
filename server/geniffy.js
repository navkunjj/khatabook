import { Geniffy, GeniffyError } from 'geniffy';

const DEFAULT_SPACE_ID = 'khatabook-demo-shop';
const BRIEFING_CUE = 'shopkeeper preferences, WhatsApp reminder language and tone, and store business rules';
const SHOPKEEPER_LABELS = { app: 'khatabook', scope: 'shopkeeper' };
const REMINDER_LANGUAGES = new Set(['english', 'hinglish', 'hindi']);
const REMINDER_TONES = new Set(['polite', 'friendly', 'formal']);
const REMINDER_LENGTHS = new Set(['short', 'standard']);

const SECRET_OR_PII_PATTERNS = [
  /gnf_live_/i,
  /mongodb\+srv:\/\//i,
  /sk-[a-zA-Z0-9]{16,}/,
  /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
];
const CUSTOMER_OR_FINANCIAL_MEMORY_PATTERN = /\b(customer|customers|order|orders|balance|balances|transaction|transactions|udhaar|jama|ledger)\b/i;

let cachedKey = '';
let cachedSpace = '';
let cachedSpaceClient = null;

function getConfig() {
  const apiKey = (process.env.GENIFFY_API_KEY || '').trim();
  const spaceId = (process.env.GENIFFY_SPACE_ID || DEFAULT_SPACE_ID).trim() || DEFAULT_SPACE_ID;
  return { apiKey, spaceId };
}

function getSpaceClient() {
  const { apiKey, spaceId } = getConfig();
  if (!apiKey) return null;

  if (!cachedSpaceClient || cachedKey !== apiKey || cachedSpace !== spaceId) {
    const baseClient = new Geniffy({
      apiKey,
      timeout: 15000,
      maxRetries: 1,
    });
    cachedSpaceClient = baseClient.space(spaceId);
    cachedKey = apiKey;
    cachedSpace = spaceId;
  }

  return cachedSpaceClient;
}

function serializeMemory(memory) {
  return {
    id: memory.id,
    text: memory.text,
    kind: memory.kind || 'pref',
    status: memory.status || 'current',
    learnedAt: memory.learned_at || memory.said_at || null,
    sourceTitle: memory.source?.title || null,
  };
}

function assertSafePreferenceText(text, { forMemory = false } = {}) {
  if (SECRET_OR_PII_PATTERNS.some((pattern) => pattern.test(text))) {
    const err = new Error('Save shopkeeper preferences or store rules only. Do not include customer phone numbers, emails, or API keys.');
    err.statusCode = 400;
    throw err;
  }
  if (forMemory && CUSTOMER_OR_FINANCIAL_MEMORY_PATTERN.test(text)) {
    const err = new Error('Store shop preferences and operating rules only. Customer, order, balance, and transaction data stay in MongoDB.');
    err.statusCode = 400;
    throw err;
  }
}

function processingError(source) {
  const err = new Error(
    source?.status === 'failed'
      ? `Geniffy could not process this memory${source.error ? `: ${source.error}` : '.'}`
      : 'Geniffy is still processing this memory. It was not reported as saved; please try again shortly.'
  );
  err.statusCode = 503;
  return err;
}

export async function getSessionMemory() {
  const { apiKey, spaceId } = getConfig();
  if (!apiKey) {
    return {
      connected: false,
      configured: false,
      space: spaceId,
      briefing: '',
      memories: [],
      message: 'Geniffy is not configured. Add GENIFFY_API_KEY in .env to enable Smart Shopkeeper Memory.',
    };
  }

  try {
    const mem = getSpaceClient();
    const [briefingResult, listResult] = await Promise.all([
      mem.briefingFull({ cue: BRIEFING_CUE, budgetChars: 1200 }),
      mem.memories.list({ limit: 25, labels: { app: 'khatabook' } }),
    ]);

    const memories = Array.isArray(listResult?.memories)
      ? listResult.memories.map(serializeMemory)
      : Array.isArray(briefingResult?.memories)
      ? briefingResult.memories.map(serializeMemory)
      : [];

    return {
      connected: true,
      configured: true,
      space: spaceId,
      briefing: briefingResult?.briefing || '',
      memories,
      message: '',
    };
  } catch (error) {
    return {
      connected: false,
      configured: true,
      space: spaceId,
      briefing: '',
      memories: [],
      message: error instanceof GeniffyError
        ? `Geniffy unavailable (${error.status || 'network'}): ${error.message}`
        : 'Could not reach Geniffy right now. Khatabook continues normally.',
    };
  }
}

export async function getRelevantShopkeeperMemory({ purpose = 'general' } = {}) {
  const cleanPurpose = purpose === 'reminder' ? 'reminder' : 'general';
  const { apiKey, spaceId } = getConfig();
  if (!apiKey) {
    return { connected: false, configured: false, space: spaceId, memories: [], message: 'Geniffy is not configured.' };
  }

  try {
    const mem = getSpaceClient();
    const labels = cleanPurpose === 'reminder'
      ? { app: 'khatabook', category: 'reminder' }
      : { app: 'khatabook' };
    const result = await mem.memories.list({ limit: 25, labels });
    return {
      connected: true,
      configured: true,
      space: spaceId,
      purpose: cleanPurpose,
      memories: Array.isArray(result?.memories) ? result.memories.map(serializeMemory) : [],
      message: '',
    };
  } catch {
    return { connected: false, configured: true, space: spaceId, purpose: cleanPurpose, memories: [], message: 'Geniffy is unavailable. The khata workflow continues normally.' };
  }
}

export async function saveShopkeeperMemory({ text, category = 'preference' }) {
  const cleanText = typeof text === 'string' ? text.trim() : '';
  if (cleanText.length < 3 || cleanText.length > 500) {
    const err = new Error('Enter a shopkeeper preference or instruction (3–500 characters).');
    err.statusCode = 400;
    throw err;
  }
  assertSafePreferenceText(cleanText, { forMemory: true });

  const mem = getSpaceClient();
  if (!mem) {
    const err = new Error('Geniffy is not configured. Add GENIFFY_API_KEY in .env first.');
    err.statusCode = 503;
    throw err;
  }

  const cleanCategory = typeof category === 'string' && category.trim()
    ? category.trim().slice(0, 40)
    : 'preference';

  const existing = await mem.memories.list({ limit: 100, labels: { app: 'khatabook', category: cleanCategory } });
  if (existing.memories?.some((memory) => memory.text.trim().toLowerCase() === cleanText.toLowerCase())) {
    return { saved: false, deduplicated: true, ...(await getSessionMemory()) };
  }

  const source = await mem.memories.add({
    text: cleanText,
    title: `Shopkeeper ${cleanCategory}`,
    labels: { ...SHOPKEEPER_LABELS, category: cleanCategory },
    timezone: '+05:30',
  });

  const settledSource = await mem.sources.wait(source.id, {
    timeoutMs: 12000,
    intervalMs: 500,
  });
  if (settledSource.status !== 'learned') throw processingError(settledSource);

  const session = await getSessionMemory();
  return {
    saved: true,
    source: {
      id: settledSource.id,
      status: settledSource.status,
      facts: settledSource.facts ?? null,
    },
    ...session,
  };
}

/** Mirrors only explicit, non-sensitive reminder preferences after MongoDB saves them. */
export async function syncShopReminderPreferences({ reminderLanguage, reminderTone, reminderLength }) {
  if (!REMINDER_LANGUAGES.has(reminderLanguage) || !REMINDER_TONES.has(reminderTone) || !REMINDER_LENGTHS.has(reminderLength)) {
    return { synced: false, reason: 'No valid reminder preference change.' };
  }
  const mem = getSpaceClient();
  if (!mem) return { synced: false, reason: 'Geniffy is not configured.' };

  const text = `For WhatsApp payment reminders, use ${reminderLanguage}, a ${reminderTone} tone, and ${reminderLength} messages.`;
  try {
    const source = await mem.memories.add({
      text,
      title: 'Shop reminder preferences',
      externalId: 'shop-reminder-preferences',
      labels: { ...SHOPKEEPER_LABELS, category: 'reminder', workflow: 'shop-settings' },
      timezone: '+05:30',
    });
    const settledSource = await mem.sources.wait(source.id, { timeoutMs: 12000, intervalMs: 500 });
    if (settledSource.status !== 'learned') throw processingError(settledSource);
    return { synced: true };
  } catch {
    // This mirror is deliberately best-effort; MongoDB remains the system of record.
    return { synced: false, reason: 'Geniffy could not update the shop preference mirror.' };
  }
}

/**
 * Backend-only smoke test for the configured Geniffy space. It never uses Khatabook
 * customer, transaction, shop, or secret data, and it removes its source after testing.
 */
export async function verifyGeniffyIntegration({ runId }) {
  const mem = getSpaceClient();
  if (!mem) {
    const err = new Error('Geniffy is not configured. Add GENIFFY_API_KEY in .env first.');
    err.statusCode = 503;
    throw err;
  }

  const safeRunId = typeof runId === 'string' && /^[a-z0-9-]{8,80}$/i.test(runId)
    ? runId
    : `verify-${Date.now()}`;
  const labels = { app: 'khatabook', purpose: 'verification', run: safeRunId };
  const text = `Khatabook temporary verification preference ${safeRunId}: use the standard reminder template.`;
  let sourceId = null;
  let memoryId = null;
  let primaryError = null;

  try {
    // A read scoped to the configured space verifies the supplied API key before writing.
    await mem.memories.list({ limit: 1, labels: { app: 'khatabook' } });

    const source = await mem.memories.add({
      text,
      title: 'Khatabook temporary Geniffy verification',
      labels,
      timezone: '+05:30',
    });
    sourceId = source.id;

    const settledSource = await mem.sources.wait(source.id, {
      timeoutMs: 15000,
      intervalMs: 500,
    });
    if (settledSource.status !== 'learned') throw processingError(settledSource);

    const page = await mem.memories.list({ limit: 25, labels });
    const createdMemory = page.memories.find((memory) => memory.source?.id === source.id);
    if (!createdMemory) {
      const err = new Error('Geniffy learned the temporary source but it could not be retrieved by its verification label.');
      err.statusCode = 502;
      throw err;
    }
    memoryId = createdMemory.id;

    await mem.memories.delete(memoryId);
    const afterDelete = await mem.memories.list({ limit: 25, labels });
    if (afterDelete.memories.some((memory) => memory.id === memoryId)) {
      const err = new Error('Geniffy accepted deletion but the temporary memory is still retrievable.');
      err.statusCode = 502;
      throw err;
    }

    return {
      authenticated: true,
      sourceStatus: settledSource.status,
      retrieved: true,
      deleted: true,
      memoryId,
    };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    // The source is deleted even after a failed verification so no test text is retained.
    if (sourceId) {
      try {
        await mem.sources.delete(sourceId);
      } catch (cleanupError) {
        if (!primaryError) {
          const err = new Error('Geniffy verification completed but the temporary test source could not be removed.');
          err.statusCode = 502;
          throw err;
        }
      }
    }
  }
}

export async function assistWithMemory({ question }) {
  const cleanQuestion = typeof question === 'string' ? question.trim() : '';
  if (cleanQuestion.length < 2 || cleanQuestion.length > 300) {
    const err = new Error('Enter a question for the assistant (2–300 characters).');
    err.statusCode = 400;
    throw err;
  }
  assertSafePreferenceText(cleanQuestion);

  const mem = getSpaceClient();
  if (!mem) {
    const err = new Error('Geniffy is not configured. Add GENIFFY_API_KEY in .env first.');
    err.statusCode = 503;
    throw err;
  }

  const result = await mem.ask(cleanQuestion);
  return {
    question: result.question || cleanQuestion,
    answer: result.answer ?? null,
    message: result.message ?? null,
    why: result.why ?? null,
    clash: Boolean(result.clash),
    memories: Array.isArray(result.memories) ? result.memories.map(serializeMemory) : [],
  };
}

export async function deleteShopkeeperMemory(rawId) {
  const memoryId = Number(rawId);
  if (!Number.isInteger(memoryId) || memoryId <= 0) {
    const err = new Error('Invalid memory ID.');
    err.statusCode = 400;
    throw err;
  }

  const mem = getSpaceClient();
  if (!mem) {
    const err = new Error('Geniffy is not configured. Add GENIFFY_API_KEY in .env first.');
    err.statusCode = 503;
    throw err;
  }

  await mem.memories.delete(memoryId);
  const session = await getSessionMemory();
  return {
    deleted: true,
    id: memoryId,
    ...session,
  };
}
