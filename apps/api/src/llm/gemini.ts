import type { ConversationTurn } from '@saagardrishti/shared';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';

import { env } from '../config/env';
import { logger } from '../utils/logger';

/** How many prior turns to show the model — enough for "what about tomorrow?"
 *  to make sense, not so many it crowds out the actual question or lets old
 *  context leak into an unrelated new one. */
const HISTORY_WINDOW = 4;

/**
 * Thin, failure-tolerant wrapper around Gemini.
 *
 * Two rules govern every use of the model in this platform:
 *
 *  1. The model never produces marine data. It classifies intent and renders
 *     findings that the agents retrieved from named sources. Prompts state
 *     this explicitly and the rule-based path produces the same content.
 *  2. Any failure — no key, wrong model id, quota, timeout — degrades to the
 *     deterministic path and is reported in the answer's metadata rather than
 *     surfacing as an error to the user.
 */

export interface LlmFailure {
  ok: false;
  reason: string;
}

export type LlmResult<T> = { ok: true; value: T } | LlmFailure;

let client: ChatGoogleGenerativeAI | null = null;
let clientError: string | null = null;

function getClient(): ChatGoogleGenerativeAI | null {
  if (!env.gemini.enabled || env.gemini.apiKey === null) {
    return null;
  }
  if (client) {
    return client;
  }
  if (clientError !== null) {
    return null;
  }
  try {
    client = new ChatGoogleGenerativeAI({
      apiKey: env.gemini.apiKey,
      model: env.gemini.model,
      temperature: 0.2,
      maxOutputTokens: env.gemini.maxOutputTokens,
      // Deliberately 1, not higher. A single chat turn calls Gemini at up to
      // THREE sequential pipeline stages (detect_language, plan_query, respond
      // — see orchestrator/graph.ts), each with its own `withTimeout` budget.
      // Raising this to retry transient failures was tried and reverted: a 503
      // from Google normally fails fast (under a second) and falls back to the
      // deterministic path almost immediately, but extra retries can turn a
      // *slow/hanging* failure into one that burns the full timeout on EVERY
      // retry attempt — and with 3 sequential stages, that compounds into a
      // 60–90s wait before the user sees anything, which is worse than the
      // fast, clean fallback this was meant to improve on. If Gemini is down,
      // failing fast here and once per stage is the better user experience.
      maxRetries: 1,
    });
    return client;
  } catch (error) {
    clientError = error instanceof Error ? error.message : String(error);
    logger.warn({ err: error }, 'Could not construct the Gemini client');
    return null;
  }
}

export function isLlmEnabled(): boolean {
  return getClient() !== null;
}

export function llmModelName(): string | null {
  return isLlmEnabled() ? env.gemini.model : null;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) =>
      setTimeout(() => reject(new Error(`Gemini call timed out after ${ms}ms`)), ms),
    ),
  ]);
}

/**
 * A failure faster than this is upstream rejecting us (503 "high demand", 429,
 * a bad model id) rather than a slow generation, so retrying it is cheap.
 */
const FAST_FAILURE_MS = 8_000;

export interface GenerateOptions {
  /** Prior turns, so a follow-up reads against what came before. */
  history?: ConversationTurn[];
  /**
   * Overrides GEMINI_TIMEOUT_MS for this one call. A stage with a complete
   * rule-based fallback should fail fast and leave the budget to the stage
   * whose output the user actually reads.
   */
  timeoutMs?: number;
  /**
   * Retry once when the first attempt fails *quickly*.
   *
   * Google's 503 "high demand" comes back in well under a second, so one
   * retry costs the user nothing and recovers the most common failure. A slow
   * failure is not retried: the timeout has already spent the user's
   * patience, and a second attempt would double a wait that is already too
   * long. This is the bounded version of the blanket `maxRetries` that was
   * tried and reverted (see getClient above).
   */
  retryFastFailures?: boolean;
}

export interface GeneratedText {
  text: string;
  /**
   * True when the model stopped because it hit its output cap, so the text is
   * cut off mid-sentence. Callers must not present truncated output as a
   * complete answer — a marine brief ends with its mandatory safety caveats.
   */
  truncated: boolean;
}

/** Reads the finish reason without trusting its exact shape or casing. */
function wasTruncated(response: unknown): boolean {
  if (typeof response !== 'object' || response === null) {
    return false;
  }
  const metadata = (response as { response_metadata?: Record<string, unknown> }).response_metadata;
  if (!metadata) {
    return false;
  }
  const reason = metadata.finishReason ?? metadata.finish_reason;
  return typeof reason === 'string' && reason.toUpperCase().includes('MAX_TOKEN');
}

function contentToText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === 'string'
          ? part
          : typeof part === 'object' && part !== null && 'text' in part
            ? String((part as { text: unknown }).text)
            : '',
      )
      .join('');
  }
  return '';
}

export async function generateText(
  systemPrompt: string,
  userPrompt: string,
  options: GenerateOptions = {},
): Promise<LlmResult<GeneratedText>> {
  const model = getClient();
  if (!model) {
    return { ok: false, reason: clientError ?? 'No GEMINI_API_KEY configured' };
  }

  // Recent turns only, and only real content — lets the model read a
  // follow-up ("what about tomorrow?") against what was actually asked and
  // answered before, without it being asked to re-derive any fact itself.
  const recentHistory = (options.history ?? [])
    .slice(-HISTORY_WINDOW)
    .filter((turn) => turn.content.trim().length > 0)
    .map((turn) => ({ role: turn.role, content: turn.content }));

  const messages = [
    { role: 'system', content: systemPrompt },
    ...recentHistory,
    { role: 'user', content: userPrompt },
  ];
  const timeoutMs = options.timeoutMs ?? env.gemini.timeoutMs;

  async function attempt(): Promise<LlmResult<GeneratedText>> {
    try {
      const response = await withTimeout(model!.invoke(messages), timeoutMs);
      const text = contentToText(response.content).trim();
      if (text.length === 0) {
        return { ok: false, reason: 'Gemini returned an empty response' };
      }
      return { ok: true, value: { text, truncated: wasTruncated(response) } };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  const startedAt = Date.now();
  let result = await attempt();

  if (!result.ok && options.retryFastFailures && Date.now() - startedAt < FAST_FAILURE_MS) {
    logger.debug({ reason: result.reason }, 'Gemini failed fast; retrying once');
    result = await attempt();
  }

  if (!result.ok) {
    logger.warn(
      { err: result.reason, model: env.gemini.model },
      'Gemini call failed; using rule-based path',
    );
  }
  return result;
}

/** Strips ``` fences the model sometimes wraps JSON in. */
export function stripCodeFence(text: string): string {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?\s*```\s*$/.exec(text);
  return (fenced?.[1] ?? text).trim();
}

export async function generateJson<T>(
  systemPrompt: string,
  userPrompt: string,
  validate: (raw: unknown) => T,
  options: GenerateOptions = {},
): Promise<LlmResult<T>> {
  const result = await generateText(
    `${systemPrompt}\n\nRespond with JSON only. No prose, no code fences.`,
    userPrompt,
    options,
  );
  if (!result.ok) {
    return result;
  }

  try {
    // Truncation needs no special handling here: cut-off JSON does not parse,
    // and the failure is reported below like any other.
    const parsed: unknown = JSON.parse(stripCodeFence(result.value.text));
    return { ok: true, value: validate(parsed) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logger.warn({ reason }, 'Gemini returned unusable JSON; using rule-based path');
    return { ok: false, reason: `Model returned unusable JSON: ${reason}` };
  }
}

/**
 * Lists the models the configured key may call.
 *
 * Google's model line changes often and a stale id is the most common cause of
 * a dead LLM path, so this is exposed as `npm run models:list` and surfaced in
 * the health endpoint's error text.
 */
export async function listAvailableModels(): Promise<LlmResult<string[]>> {
  if (env.gemini.apiKey === null) {
    return { ok: false, reason: 'No GEMINI_API_KEY configured' };
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(env.gemini.apiKey)}`,
      { signal: AbortSignal.timeout(env.gemini.timeoutMs) },
    );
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

/** Test seam: forces the next getClient() call to rebuild. */
export function resetLlmClient(): void {
  client = null;
  clientError = null;
}
