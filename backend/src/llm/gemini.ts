import { env } from '../config/env';
import type { LlmResult } from './client';

/**
 * Lists the Gemini models the configured key may call.
 *
 * Google's model line changes often and a stale id is the most common cause of
 * a dead Gemini path, so this is exposed as `npm run models:list`.
 */
export async function listAvailableModels(): Promise<LlmResult<string[]>> {
  if (env.gemini.apiKey === null) {
    return { ok: false, reason: 'No GEMINI_API_KEY configured' };
  }

  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      // Header, not query string, so the key never lands in a proxy or access log.
      headers: { 'x-goog-api-key': env.gemini.apiKey },
      signal: AbortSignal.timeout(env.gemini.timeoutMs),
    });
    if (!response.ok) {
      return { ok: false, reason: `HTTP ${response.status} ${response.statusText}` };
    }
    const body = (await response.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const names = (body.models ?? [])
      .filter((model) => model.supportedGenerationMethods?.includes('generateContent') ?? true)
      .map((model) => (model.name ?? '').replace(/^models\//, ''))
      .filter((name) => name.length > 0)
      .sort();
    return { ok: true, value: names };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
