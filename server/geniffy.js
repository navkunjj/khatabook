import { Geniffy, GeniffyError } from 'geniffy';

const DEFAULT_SPACE_ID = 'khatabook-demo-shop';
const BRIEFING_CUE = 'shopkeeper preferences, WhatsApp reminder language and tone, and store business rules';

const SECRET_OR_PII_PATTERNS = [
  /gnf_live_/i,
  /mongodb\+srv:\/\//i,
  /sk-[a-zA-Z0-9]{16,}/,
  /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
];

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

function assertSafePreferenceText(text) {
  if (SECRET_OR_PII_PATTERNS.some((pattern) => pattern.test(text))) {
    const err = new Error('Save shopkeeper preferences or store rules only. Do not include customer phone numbers, emails, or API keys.');
    err.statusCode = 400;
    throw err;
  }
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
      mem.memories.list({ limit: 25 }),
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

export async function saveShopkeeperMemory({ text, category = 'preference' }) {
  const cleanText = typeof text === 'string' ? text.trim() : '';
  if (cleanText.length < 3 || cleanText.length > 500) {
    const err = new Error('Enter a shopkeeper preference or instruction (3–500 characters).');
    err.statusCode = 400;
    throw err;
  }
  assertSafePreferenceText(cleanText);

  const mem = getSpaceClient();
  if (!mem) {
    const err = new Error('Geniffy is not configured. Add GENIFFY_API_KEY in .env first.');
    err.statusCode = 503;
    throw err;
  }

  const cleanCategory = typeof category === 'string' && category.trim()
    ? category.trim().slice(0, 40)
    : 'preference';

  const source = await mem.memories.add({
    text: cleanText,
    title: `Shopkeeper ${cleanCategory}`,
    labels: { app: 'khatabook', category: cleanCategory },
    timezone: '+05:30',
  });

  const settledSource = await mem.sources
    .wait(source.id, { timeoutMs: 12000, intervalMs: 500 })
    .catch(() => source);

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
