/**
 * Prints the Gemini models the configured key may call.
 *
 *   npm run models:list
 *
 * Google's model line changes often, and a stale GEMINI_MODEL is the most
 * common reason the language path silently falls back to the rule-based
 * writer. This answers the question directly instead of guessing.
 */
import { env } from '../config/env';
import { listAvailableModels } from './gemini';
import { logger } from '../utils/logger';

async function main(): Promise<void> {
  if (!env.gemini.enabled) {
    logger.warn(
      'No GEMINI_API_KEY is set. SaagarDrishti runs fully without one, using its ' +
        'deterministic planner and English response writer.',
    );
    return;
  }

  const result = await listAvailableModels();

  if (!result.ok) {
    logger.error({ reason: result.reason }, 'Could not list models');
    process.exitCode = 1;
    return;
  }

  const configured = env.gemini.model;
  const matches = result.value.filter((name) => name === configured);

  logger.info({ count: result.value.length }, 'Models available to this key');
  for (const name of result.value) {
    const marker = name === configured ? ' <- GEMINI_MODEL' : '';
    process.stdout.write(`  ${name}${marker}\n`);
  }

  if (matches.length === 0) {
    logger.warn(
      { configured },
      'The configured GEMINI_MODEL is not in this list. It may still resolve as an ' +
        'alias; if the language path is falling back, set GEMINI_MODEL to one of the names above.',
    );
  }
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Model listing failed');
  process.exitCode = 1;
});
