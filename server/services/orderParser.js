import { createOrderRequest } from '../orders.js';
import { createLlmProvider, getLlmProviderStatus, LlmProviderError } from './llmProvider.js';

export const PARSER_INTENTS = [
  'create_order',
  'browse_catalog',
  'price_inquiry',
  'check_total',
  'confirm_order',
  'cancel_order',
  'needs_clarification',
  'not_an_order',
];
export const PARSER_LANGUAGES = ['en', 'hi', 'hinglish', 'unknown'];

const FORBIDDEN_TOP_LEVEL_KEYS = new Set([
  'status',
  'decision',
  'accept',
  'reject',
  'accepted',
  'rejected',
  'complete',
  'completed',
  'price',
  'total',
  'totalPrice',
  'totalAmount',
  'amount',
  'available',
  'inStock',
  'udhaar',
  'jama',
]);

const FORBIDDEN_ITEM_KEYS = new Set([
  'price',
  'unitPrice',
  'total',
  'amount',
  'available',
  'inStock',
  'stock',
]);

const VAGUE_QUANTITY_WORDS = new Set([
  'some',
  'few',
  'little',
  'bit',
  'any',
  'unknown',
  'unspecified',
  'tbd',
  'na',
  'n/a',
  '?',
  'thoda',
  'thodi',
  'thode',
  'kuch',
  'zara',
  'jara',
  'थोड़ा',
  'थोड़ी',
  'थोड़े',
  'कुछ',
  'ज़रा',
]);

const VAGUE_PRODUCT_WORDS = new Set([
  'item',
  'items',
  'product',
  'products',
  'stuff',
  'things',
  'groceries',
  'samaan',
  'samagri',
  'सामान',
  'चीज़ें',
  'कुछ',
]);

export const PARSED_ORDER_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'language', 'items', 'notes', 'clarificationQuestion', 'ambiguities'],
  properties: {
    intent: {
      type: 'string',
      enum: PARSER_INTENTS,
    },
    language: {
      type: 'string',
      enum: PARSER_LANGUAGES,
    },
    items: {
      type: 'array',
      maxItems: 50,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'quantity', 'unit'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 120 },
          quantity: { type: 'string', maxLength: 40 },
          unit: { type: 'string', maxLength: 30 },
        },
      },
    },
    notes: { type: 'string', maxLength: 500 },
    clarificationQuestion: { type: 'string', maxLength: 300 },
    ambiguities: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', maxLength: 160 },
    },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
};

const ORDER_PARSER_SYSTEM_PROMPT = `You are a strict shopping-assistant parser for an Indian kirana (grocery) shop.
Customer messages may be in English, Hindi (Devanagari), or Hinglish (Romanized Hindi).
Messages can be pasted shopping lists with one item per line, numbered or bulleted lines, commas, or mixed separators. Extract every item in order, including quantities and units. Treat a clear shopping list as an order request even without a separate instruction. If an item is missing its quantity, ask for clarification; never silently omit list items.

Your ONLY job is to extract structured intent and product entities as JSON from the customer's message.

STRICT RULES:
1. Return ONLY valid JSON matching the exact schema. No markdown, no explanations.
2. Allowed "intent" values:
   - "create_order": Customer is clearly ordering one or more specific products with clear quantities (e.g. "2 kg rice aur 1 milk packet bhej do", "1 kg chini chahiye").
   - "browse_catalog": Customer wants to see the shop's product list / menu / rates (e.g. "Products dikhao", "Kya kya milta hai?", "Show product catalog").
   - "price_inquiry": Customer is asking the price, rate, or availability of one or more specific products without placing an order yet, including a message containing only a product name (e.g. "चावल", "Rice ka price?", "Bhai chini aur chawal ka rate kya hai?").
   - "check_total": Customer is asking for the total amount of their current pending quotation (e.g. "Mera total kitna hua?", "Total bill batao").
   - "confirm_order": Customer explicitly wants to confirm their current quotation (e.g. "Order confirm karo", "Haan confirm kar do").
   - "cancel_order": Customer wants to cancel their current quotation or order (e.g. "Cancel kar do", "Order cancel karo").
   - "needs_clarification": Customer wants to order, but product name(s) or quantity/quantities are missing, vague, or ambiguous (e.g. "aata bhej do", "thoda chini", "kuch samaan chahiye").
   - "not_an_order": Greeting or unrelated message.
3. Allowed "language" values: "en", "hi", "hinglish", "unknown".
4. Extract each item with:
   - "name": concise product name as stated by the customer (preserve Hindi/Hinglish word or brand if mentioned).
   - "quantity": numeric or clear count/amount string for orders (e.g. "2", "500", "1.5"), or "" for price_inquiry if no quantity was asked.
   - "unit": unit if stated (e.g. "kg", "g", "L", "ml", "packet", "bottle", "dozen", "piece", "pouch"), otherwise "".
5. Extract optional delivery/packing instructions into "notes" (e.g. "evening pickup", "deliver to house"). Use "" if none.
6. NEVER invent products, quantities, prices, stock availability, or totals.
7. NEVER accept, reject, or set any order status.
8. When "intent" is "needs_clarification", preserve identifiable product names in items with empty quantity where needed, list unclear points in "ambiguities" and write a polite, short "clarificationQuestion" in the same language as the customer (Hindi, Hinglish, or English).
9. When "intent" is anything other than "needs_clarification", set "clarificationQuestion" to "" and "ambiguities" to [].`;

export class OrderParserError extends Error {
  constructor(code, message, statusCode = 422, details = undefined) {
    super(message);
    this.name = 'OrderParserError';
    this.code = code;
    this.statusCode = statusCode;
    if (details !== undefined) this.details = details;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stripJsonFences(text) {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function defaultClarificationQuestion(language, ambiguities = []) {
  const detail = ambiguities.length ? ` (${ambiguities.join('; ')})` : '';
  if (language === 'hi') {
    return `कृपया उत्पाद का नाम और सही मात्रा बताएं${detail}।`;
  }
  if (language === 'hinglish') {
    return `Kripya product ka naam aur exact quantity batayein${detail}.`;
  }
  return `Please clarify the product name and exact quantity${detail}.`;
}

function hasVagueText(value, set) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[.!,]+$/g, '');
  return set.has(normalized);
}

function normalizeParsedItem(rawItem, idx) {
  if (!isPlainObject(rawItem)) {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', `Parsed item #${idx + 1} must be an object.`);
  }

  for (const key of Object.keys(rawItem)) {
    if (FORBIDDEN_ITEM_KEYS.has(key)) {
      throw new OrderParserError(
        'FORBIDDEN_AI_FIELD',
        `AI output included forbidden item field "${key}".`
      );
    }
  }

  if (typeof rawItem.name !== 'string') {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', `Parsed item #${idx + 1} is missing product name.`);
  }
  const name = rawItem.name.trim().slice(0, 120);
  if (!name) {
    throw new OrderParserError('INCOMPLETE_AI_OUTPUT', `Parsed item #${idx + 1} has empty product name.`);
  }

  const rawQty = rawItem.quantity;
  let quantity = '';
  if (typeof rawQty === 'number') {
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      throw new OrderParserError('INCOMPLETE_AI_OUTPUT', `Parsed item "${name}" has invalid quantity.`);
    }
    quantity = String(rawQty);
  } else if (typeof rawQty === 'string') {
    quantity = rawQty.trim().slice(0, 40);
  } else if (rawQty !== undefined && rawQty !== null) {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', `Parsed item "${name}" has invalid quantity type.`);
  }

  let unit = '';
  if (rawItem.unit !== undefined && rawItem.unit !== null) {
    if (typeof rawItem.unit !== 'string') {
      throw new OrderParserError('MALFORMED_AI_OUTPUT', `Parsed item "${name}" has invalid unit type.`);
    }
    unit = rawItem.unit.trim().slice(0, 30);
  }

  return { name, quantity, unit };
}

/**
 * Strictly validates and normalizes raw LLM output before any downstream order creation.
 * Throws OrderParserError if output is malformed, incomplete, or attempts forbidden actions.
 */
export function validateParsedOrderOutput(rawOutput) {
  let parsed = rawOutput;
  if (typeof rawOutput === 'string') {
    const cleanJson = stripJsonFences(rawOutput);
    if (!cleanJson) {
      throw new OrderParserError('MALFORMED_AI_OUTPUT', 'AI returned an empty response.');
    }
    try {
      parsed = JSON.parse(cleanJson);
    } catch {
      throw new OrderParserError('MALFORMED_AI_OUTPUT', 'AI output is not valid JSON.');
    }
  }

  if (!isPlainObject(parsed)) {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', 'AI output must be a JSON object.');
  }

  for (const key of Object.keys(parsed)) {
    if (FORBIDDEN_TOP_LEVEL_KEYS.has(key)) {
      throw new OrderParserError(
        'FORBIDDEN_AI_FIELD',
        `AI output is not allowed to set "${key}".`
      );
    }
  }

  if (!PARSER_INTENTS.includes(parsed.intent)) {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', 'AI output has invalid or missing intent.');
  }

  const language = PARSER_LANGUAGES.includes(parsed.language) ? parsed.language : 'unknown';

  if (parsed.notes !== undefined && parsed.notes !== null && typeof parsed.notes !== 'string') {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', 'AI output field "notes" must be a string.');
  }
  const notes = typeof parsed.notes === 'string' ? parsed.notes.trim().slice(0, 500) : '';

  if (
    parsed.clarificationQuestion !== undefined &&
    parsed.clarificationQuestion !== null &&
    typeof parsed.clarificationQuestion !== 'string'
  ) {
    throw new OrderParserError(
      'MALFORMED_AI_OUTPUT',
      'AI output field "clarificationQuestion" must be a string.'
    );
  }
  let clarificationQuestion =
    typeof parsed.clarificationQuestion === 'string'
      ? parsed.clarificationQuestion.trim().slice(0, 300)
      : '';

  if (parsed.ambiguities !== undefined && !Array.isArray(parsed.ambiguities)) {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', 'AI output field "ambiguities" must be an array.');
  }
  const ambiguities = Array.isArray(parsed.ambiguities)
    ? parsed.ambiguities
        .filter((a) => typeof a === 'string' && a.trim())
        .map((a) => a.trim().slice(0, 160))
        .slice(0, 10)
    : [];

  let confidence = null;
  if (parsed.confidence !== undefined && parsed.confidence !== null) {
    if (typeof parsed.confidence !== 'number' || !Number.isFinite(parsed.confidence) || parsed.confidence < 0 || parsed.confidence > 1) {
      throw new OrderParserError('MALFORMED_AI_OUTPUT', 'AI output field "confidence" must be between 0 and 1.');
    }
    confidence = parsed.confidence;
  }

  if (parsed.items !== undefined && !Array.isArray(parsed.items)) {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', 'AI output field "items" must be an array.');
  }
  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  if (rawItems.length > 50) {
    throw new OrderParserError('MALFORMED_AI_OUTPUT', 'Parsed items exceed maximum limit of 50.');
  }

  const items = rawItems.map(normalizeParsedItem);
  let intent = parsed.intent;

  if (intent === 'price_inquiry' && items.length === 0) {
    throw new OrderParserError(
      'INCOMPLETE_AI_OUTPUT',
      'AI output marked "price_inquiry" without any product names.'
    );
  }

  if (intent === 'create_order') {
    if (items.length === 0) {
      throw new OrderParserError(
        'INCOMPLETE_AI_OUTPUT',
        'AI output marked "create_order" without any items.'
      );
    }

    const detectedAmbiguities = [];
    for (const item of items) {
      if (!item.quantity) {
        throw new OrderParserError(
          'INCOMPLETE_AI_OUTPUT',
          `AI output marked "create_order" with missing quantity for "${item.name}".`
        );
      }
      if (hasVagueText(item.name, VAGUE_PRODUCT_WORDS)) {
        detectedAmbiguities.push(`specific product name needed instead of "${item.name}"`);
      }
      if (hasVagueText(item.quantity, VAGUE_QUANTITY_WORDS)) {
        detectedAmbiguities.push(`exact quantity needed for "${item.name}"`);
      }
    }

    if (detectedAmbiguities.length > 0) {
      intent = 'needs_clarification';
      ambiguities.push(...detectedAmbiguities);
      if (!clarificationQuestion) {
        clarificationQuestion = defaultClarificationQuestion(language, detectedAmbiguities);
      }
    }
  }

  if (intent === 'needs_clarification' && !clarificationQuestion) {
    clarificationQuestion = defaultClarificationQuestion(language, ambiguities);
  }

  if (intent !== 'needs_clarification') {
    clarificationQuestion = '';
  }

  return {
    intent,
    language,
    items,
    notes,
    clarificationQuestion,
    ambiguities: [...new Set(ambiguities)].slice(0, 10),
    confidence,
  };
}

export function createOrderParser({ provider, env } = {}) {
  const activeProvider = provider || createLlmProvider({ env });

  return {
    providerName: activeProvider.name,
    isConfigured: () =>
      typeof activeProvider.isConfigured === 'function' ? activeProvider.isConfigured() : true,

    async parseMessage(messageText, { context = {} } = {}) {
      const cleanMessage = typeof messageText === 'string' ? messageText.trim() : '';
      if (!cleanMessage) {
        throw new OrderParserError('EMPTY_MESSAGE', 'Customer message text is required.', 400);
      }
      if (cleanMessage.length > 8192) {
        throw new OrderParserError(
          'MESSAGE_TOO_LONG',
          'Customer message exceeds the supported length.',
          400
        );
      }

      if (typeof activeProvider.isConfigured === 'function' && !activeProvider.isConfigured()) {
        throw new OrderParserError(
          'AI_NOT_CONFIGURED',
          'AI order parser is not configured. Set ORDER_PARSER_PROVIDER and ORDER_PARSER_API_KEY in server/.env.',
          503
        );
      }

      const previousProduct = context.topic === 'product' && typeof context.product === 'string'
        ? context.product.trim().slice(0, 120) : '';
      const previousContext = previousProduct ? `\nPrevious verified product (context only): ${JSON.stringify(previousProduct)}. Use it only when the latest message clearly refers back to that product; never invent a quantity or confirm an order.` : '';
      const rawOutput = await activeProvider.generateJson({
        systemPrompt: ORDER_PARSER_SYSTEM_PROMPT,
        userPrompt: `Customer Telegram message:\n"""\n${cleanMessage}\n"""${previousContext}`,
        responseSchema: PARSED_ORDER_JSON_SCHEMA,
      });

      return validateParsedOrderOutput(rawOutput);
    },
  };
}

/**
 * Full pipeline:
 * Telegram message -> AI Parser -> JSON Schema Validation -> Existing createOrderRequest -> MongoDB.
 * Never creates Udhaar/Jama entries, never calls Geniffy, and never lets AI accept/reject orders.
 */
export async function processTelegramOrderMessage(
  { text, customerName, customerPhone = '', telegram = {}, idempotencyKey } = {},
  { parser, provider, env, createOrder = createOrderRequest } = {}
) {
  const orderParser = parser || createOrderParser({ provider, env });
  const parsed = await orderParser.parseMessage(text);

  if (parsed.intent === 'not_an_order') {
    return {
      outcome: 'ignored',
      parsed,
      order: null,
    };
  }

  if (parsed.intent === 'needs_clarification') {
    return {
      outcome: 'clarification_required',
      parsed,
      clarificationQuestion: parsed.clarificationQuestion,
      order: null,
    };
  }

  const order = await createOrder(
    {
      customerName,
      customerPhone,
      items: parsed.items,
      notes: parsed.notes,
      source: 'telegram',
      telegram,
    },
    { idempotencyKey }
  );

  return {
    outcome: 'created',
    parsed,
    order,
  };
}

export function getOrderParserStatus(env = process.env) {
  return getLlmProviderStatus(env);
}

export { LlmProviderError };
