import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatGroq } from '@langchain/groq';

import { env } from '../config/env';
import { logger } from '../utils/logger';

export type LlmProviderName = 'gemini' | 'groq';

export interface LlmProvider {
  name: LlmProviderName;
  model: string;
  timeoutMs: number;
  client: BaseChatModel;
}

/*
 * maxRetries is deliberately 1 for both providers. A single chat turn calls the
 * model at up to THREE sequential pipeline stages (detect_language, plan_query,
 * respond — see orchestrator/graph.ts), each with its own timeout. Blanket
 * retries were tried and reverted: they turn a slow, hanging failure into one
 * that burns the full timeout on every attempt, compounding into a 60–90s wait.
 * Failing fast and falling through to the next provider, then the
 * deterministic writer, is the better experience for a fisherman on a slow link.
 */

function buildGemini(): LlmProvider | null {
  if (env.gemini.apiKey === null) {
    return null;
  }
  return {
    name: 'gemini',
    model: env.gemini.model,
    timeoutMs: env.gemini.timeoutMs,
    client: new ChatGoogleGenerativeAI({
      apiKey: env.gemini.apiKey,
      model: env.gemini.model,
      temperature: 0.2,
      maxOutputTokens: env.gemini.maxOutputTokens,
      maxRetries: 1,
    }),
  };
}

function buildGroq(): LlmProvider | null {
  if (env.groq.apiKey === null) {
    return null;
  }
  return {
    name: 'groq',
    model: env.groq.model,
    timeoutMs: env.groq.timeoutMs,
    client: new ChatGroq({
      apiKey: env.groq.apiKey,
      model: env.groq.model,
      temperature: 0.2,
      maxTokens: env.groq.maxOutputTokens,
      maxRetries: 1,
    }),
  };
}

const BUILDERS: Record<LlmProviderName, () => LlmProvider | null> = {
  gemini: buildGemini,
  groq: buildGroq,
};

let chain: LlmProvider[] | null = null;

/** Configured providers, `LLM_PROVIDER` first. Empty when no key is set. */
export function providerChain(): LlmProvider[] {
  if (chain) {
    return chain;
  }
  const order: LlmProviderName[] =
    env.llm.primary === 'groq' ? ['groq', 'gemini'] : ['gemini', 'groq'];
  chain = [];
  for (const name of order) {
    try {
      const provider = BUILDERS[name]();
      if (provider) {
        chain.push(provider);
      }
    } catch (error) {
      logger.warn({ err: error, provider: name }, 'Could not construct the LLM client');
    }
  }
  return chain;
}

/** Test seam: forces the next providerChain() call to rebuild. */
export function resetProviders(): void {
  chain = null;
}
