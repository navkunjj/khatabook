/**
 * Replaceable LLM provider adapter interface for backend order parsing.
 * Credentials are read exclusively from process.env (populated from server/.env).
 * Never import Geniffy here, and never expose provider keys to frontend code or logs.
 */

export class LlmProviderError extends Error {
  constructor(code, message, statusCode = 500) {
    super(message);
    this.name = 'LlmProviderError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const providerRegistry = new Map();

export function getLlmProviderConfig(env = process.env) {
  const provider = String(env.ORDER_PARSER_PROVIDER || '').trim().toLowerCase();
  const apiKey = String(env.ORDER_PARSER_API_KEY || '').trim();
  const model = String(env.ORDER_PARSER_MODEL || '').trim();
  const baseUrl = String(env.ORDER_PARSER_BASE_URL || '').trim().replace(/\/+$/, '');
  const timeoutMs = Math.min(30000, Math.max(2000, Number(env.ORDER_PARSER_TIMEOUT_MS) || 12000));

  return {
    provider,
    apiKey,
    model,
    baseUrl,
    timeoutMs,
    configured: Boolean(provider && apiKey),
  };
}

export function getLlmProviderStatus(env = process.env) {
  const cfg = getLlmProviderConfig(env);
  return {
    configured: cfg.configured,
    provider: cfg.provider || 'unconfigured',
    model: cfg.model || '',
  };
}

export function registerLlmProvider(name, factory) {
  const key = String(name || '').trim().toLowerCase();
  if (!key || typeof factory !== 'function') {
    throw new Error('Provider name and factory function are required.');
  }
  providerRegistry.set(key, factory);
}

function createOpenAiCompatibleProvider(cfg) {
  const endpoint = `${cfg.baseUrl || 'https://api.openai.com/v1'}/chat/completions`;
  const model = cfg.model || 'gpt-4o-mini';

  return {
    name: cfg.provider || 'openai_compatible',
    isConfigured: () => Boolean(cfg.apiKey),
    async generateJson({ systemPrompt, userPrompt }) {
      if (!cfg.apiKey) {
        throw new LlmProviderError(
          'NOT_CONFIGURED',
          'Order parser AI provider credentials are not configured in server/.env.',
          503
        );
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
          signal: controller.signal,
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new LlmProviderError(
            'PROVIDER_HTTP_ERROR',
            payload?.error?.message || `AI provider returned HTTP ${res.status}.`,
            502
          );
        }

        const content = payload?.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || !content.trim()) {
          throw new LlmProviderError('EMPTY_RESPONSE', 'AI provider returned an empty response.', 502);
        }
        return content;
      } catch (error) {
        if (error instanceof LlmProviderError) throw error;
        if (error?.name === 'AbortError') {
          throw new LlmProviderError('TIMEOUT', 'AI provider request timed out.', 504);
        }
        throw new LlmProviderError('NETWORK_ERROR', 'Could not reach AI provider.', 502);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function toGeminiResponseSchema(schema) {
  if (!schema || typeof schema !== 'object') return undefined;
  const out = {};
  if (schema.type) out.type = String(schema.type).toUpperCase();
  if (Array.isArray(schema.enum)) out.enum = schema.enum;
  if (Array.isArray(schema.required)) out.required = schema.required;
  if (typeof schema.maxItems === 'number') out.maxItems = schema.maxItems;
  if (typeof schema.minimum === 'number') out.minimum = schema.minimum;
  if (typeof schema.maximum === 'number') out.maximum = schema.maximum;
  if (schema.items) out.items = toGeminiResponseSchema(schema.items);
  if (schema.properties && typeof schema.properties === 'object') {
    out.properties = {};
    for (const [key, prop] of Object.entries(schema.properties)) {
      out.properties[key] = toGeminiResponseSchema(prop);
    }
  }
  return out;
}

function createGeminiRestProvider(cfg) {
  const model = cfg.model || 'gemini-3.5-flash-lite';
  const root = cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta';
  const endpoint = `${root}/models/${encodeURIComponent(model)}:generateContent`;

  return {
    name: 'gemini',
    model,
    isConfigured: () => Boolean(cfg.apiKey),
    async generateJson({ systemPrompt, userPrompt, responseSchema }) {
      if (!cfg.apiKey) {
        throw new LlmProviderError(
          'NOT_CONFIGURED',
          'Order parser AI provider credentials are not configured in server/.env.',
          503
        );
      }

      const geminiSchema = toGeminiResponseSchema(responseSchema);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cfg.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0,
              responseMimeType: 'application/json',
              ...(geminiSchema ? { responseSchema: geminiSchema } : {}),
            },
          }),
          signal: controller.signal,
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new LlmProviderError(
            'PROVIDER_HTTP_ERROR',
            payload?.error?.message || `Gemini API returned HTTP ${res.status}.`,
            502
          );
        }

        if (payload?.promptFeedback?.blockReason) {
          throw new LlmProviderError(
            'PROVIDER_BLOCKED',
            `Gemini blocked the request (${payload.promptFeedback.blockReason}).`,
            502
          );
        }

        const candidate = payload?.candidates?.[0];
        if (candidate?.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) {
          throw new LlmProviderError(
            'PROVIDER_INCOMPLETE',
            `Gemini did not complete normally (${candidate.finishReason}).`,
            502
          );
        }

        const content = candidate?.content?.parts
          ?.map((part) => (typeof part?.text === 'string' ? part.text : ''))
          .join('')
          .trim();
        if (!content) {
          throw new LlmProviderError('EMPTY_RESPONSE', 'Gemini API returned an empty response.', 502);
        }
        return content;
      } catch (error) {
        if (error instanceof LlmProviderError) throw error;
        if (error?.name === 'AbortError') {
          throw new LlmProviderError('TIMEOUT', 'AI provider request timed out.', 504);
        }
        throw new LlmProviderError('NETWORK_ERROR', 'Could not reach AI provider.', 502);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

registerLlmProvider('openai', createOpenAiCompatibleProvider);
registerLlmProvider('openai_compatible', createOpenAiCompatibleProvider);
registerLlmProvider('gemini', createGeminiRestProvider);

export function createLlmProvider(overrides = {}) {
  const envConfig = getLlmProviderConfig(overrides.env || process.env);
  const cfg = {
    ...envConfig,
    ...overrides,
    provider: String(overrides.provider ?? envConfig.provider ?? '').trim().toLowerCase(),
    apiKey: String(overrides.apiKey ?? envConfig.apiKey ?? '').trim(),
    configured: Boolean(
      (overrides.provider ?? envConfig.provider) && (overrides.apiKey ?? envConfig.apiKey)
    ),
  };

  if (!cfg.configured) {
    return {
      name: cfg.provider || 'unconfigured',
      isConfigured: () => false,
      async generateJson() {
        throw new LlmProviderError(
          'NOT_CONFIGURED',
          'Order parser AI provider is not configured. Set ORDER_PARSER_PROVIDER and ORDER_PARSER_API_KEY in server/.env.',
          503
        );
      },
    };
  }

  const factory = providerRegistry.get(cfg.provider);
  if (!factory) {
    throw new LlmProviderError(
      'UNSUPPORTED_PROVIDER',
      `Unsupported ORDER_PARSER_PROVIDER "${cfg.provider}".`,
      500
    );
  }

  return factory(cfg);
}
