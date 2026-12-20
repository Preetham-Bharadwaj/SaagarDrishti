import type { ConversationTurn } from '@saagardrishti/shared';

import { logger } from '../utils/logger';
import { noteTiming } from '../utils/turnTiming';
import { providerChain, resetProviders, type LlmProviderName } from './providers';

/** How many prior turns to show the model — enough for "what about tomorrow?"
 *  to make sense, not so many it crowds out the actual question or lets old
 *  context leak into an unrelated new one. */
const HISTORY_WINDOW = 4;

/**
 * Failure-tolerant access to the configured language models (Gemini, Groq).
 *
 * Two rules govern every use of a model in this platform:
 *
 *  1. The model never produces marine data. It classifies intent and renders
 *     findings that the agents retrieved from named sources. Prompts state
 *     this explicitly and the rule-based path produces the same content.
 *  2. Any failure — no key, wrong model id, quota, timeout — falls through to
 *     the next configured provider, then to the deterministic path, and is
 *     reported in the answer's metadata rather than surfacing as an error.
 */

export interface LlmFailure {
  ok: false;
  reason: string;
}

export type LlmResult<T> = { ok: true; value: T } | LlmFailure;

export function isLlmEnabled(): boolean {
  return providerChain().length > 0;
}

/** The provider tried first, for the health report. */
export function primaryLlm(): { provider: LlmProviderName; model: string } | null {
  const first = providerChain()[0];
  return first ? { provider: first.name, model: first.model } : null;
}

/** Every configured provider in the order they are tried. */
export function configuredLlms(): Array<{ provider: LlmProviderName; model: string }> {
  return providerChain().map((provider) => ({ provider: provider.name, model: provider.model }));
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} call timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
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
   * Overrides the provider's configured timeout for this one call. A stage
   * with a complete rule-based fallback should fail fast and leave the budget
   * to the stage whose output the user actually reads.
   */
  timeoutMs?: number;
  /**
   * Retry once when the first attempt fails *quickly*.
   *
   * Gemini's 503 "high demand" comes back in well under a second, so one
   * retry costs the user nothing and recovers the most common failure. A slow
   * failure is not retried: the timeout has already spent the user's
   * patience, and a second attempt would double a wait that is already too
   * long.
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
  /** Which provider actually produced the text; never assumed. */
  provider: LlmProviderName;
  model: string;
}

/**
 * Reads the finish reason without trusting its exact shape or casing. Gemini
 * reports MAX_TOKENS; Groq (OpenAI-compatible) reports "length".
 */
function wasTruncated(response: unknown): boolean {
  if (typeof response !== 'object' || response === null) {
    return false;
  }
  const metadata = (response as { response_metadata?: Record<string, unknown> }).response_metadata;
  if (!metadata) {
    return false;
  }
  const reason = metadata.finishReason ?? metadata.finish_reason;
  if (typeof reason !== 'string') {
    return false;
  }
  const upper = reason.toUpperCase();
  return upper.includes('MAX_TOKEN') || upper === 'LENGTH';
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
  const providers = providerChain();
  if (providers.length === 0) {
    return { ok: false, reason: 'No GEMINI_API_KEY or GROQ_API_KEY configured' };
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

  const failures: string[] = [];

  for (const provider of providers) {
    const timeoutMs = options.timeoutMs ?? provider.timeoutMs;

    const attempt = async (): Promise<LlmResult<GeneratedText>> => {
      const askedAt = Date.now();
      try {
        const response = await withTimeout(
          provider.client.invoke(messages),
          timeoutMs,
          provider.name,
        );
        const text = contentToText(response.content).trim();
        if (text.length === 0) {
          return { ok: false, reason: `${provider.name} returned an empty response` };
        }
        return {
          ok: true,
          value: {
            text,
            truncated: wasTruncated(response),
            provider: provider.name,
            model: provider.model,
          },
        };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      } finally {
        noteTiming('model', provider.name, 'ok', askedAt);
      }
    };

    const startedAt = Date.now();
    let result = await attempt();
    if (!result.ok && options.retryFastFailures && Date.now() - startedAt < FAST_FAILURE_MS) {
      logger.debug(
        { provider: provider.name, reason: result.reason },
        'LLM failed fast; retrying once',
      );
      result = await attempt();
    }

    if (result.ok) {
      return result;
    }
    logger.warn(
      { provider: provider.name, model: provider.model, err: result.reason },
      'LLM call failed; trying the next provider',
    );
    failures.push(`${provider.name}: ${result.reason}`);
  }

  return { ok: false, reason: failures.join('; ') };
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
    logger.warn(
      { reason, provider: result.value.provider },
      'Model returned unusable JSON; using rule-based path',
    );
    return { ok: false, reason: `Model returned unusable JSON: ${reason}` };
  }
}

/** Test seam: forces the next call to rebuild every provider client. */
export function resetLlmClient(): void {
  resetProviders();
}
