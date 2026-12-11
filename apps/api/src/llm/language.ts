import { SUPPORTED_LOCALES } from '@saagardrishti/shared';

import { generateJson, isLlmEnabled } from './gemini';

/**
 * Language detection.
 *
 * Indian languages each occupy their own Unicode block, so script detection is
 * exact and free for native-script input — no model call, no latency, no
 * failure mode. The model is consulted only for the genuinely ambiguous cases:
 * Devanagari (Hindi vs Marathi) and Latin-script transliteration
 * ("mausam kaisa hai"), which fishermen commonly type.
 */

interface ScriptRange {
  locale: string;
  /** Inclusive Unicode code-point range of the script block. */
  from: number;
  to: number;
  /** True when more than one supported language shares the block. */
  ambiguous?: boolean;
}

const SCRIPT_RANGES: readonly ScriptRange[] = [
  { locale: 'hi', from: 0x0900, to: 0x097f, ambiguous: true }, // Devanagari: hi, mr
  { locale: 'bn', from: 0x0980, to: 0x09ff },
  { locale: 'gu', from: 0x0a80, to: 0x0aff },
  { locale: 'or', from: 0x0b00, to: 0x0b7f },
  { locale: 'ta', from: 0x0b80, to: 0x0bff },
  { locale: 'te', from: 0x0c00, to: 0x0c7f },
  { locale: 'kn', from: 0x0c80, to: 0x0cff },
  { locale: 'ml', from: 0x0d00, to: 0x0d7f },
];

export interface LanguageDetection {
  locale: string;
  /** How the language was determined, surfaced in the answer metadata. */
  method: 'script' | 'model' | 'default';
  ambiguous: boolean;
}

export function detectScript(text: string): { locale: string; ambiguous: boolean } | null {
  const counts = new Map<string, { count: number; ambiguous: boolean }>();

  for (const character of text) {
    const code = character.codePointAt(0);
    if (code === undefined) {
      continue;
    }
    const range = SCRIPT_RANGES.find((candidate) => code >= candidate.from && code <= candidate.to);
    if (range) {
      const entry = counts.get(range.locale) ?? { count: 0, ambiguous: range.ambiguous ?? false };
      entry.count += 1;
      counts.set(range.locale, entry);
    }
  }

  let best: { locale: string; count: number; ambiguous: boolean } | null = null;
  for (const [locale, entry] of counts) {
    if (!best || entry.count > best.count) {
      best = { locale, count: entry.count, ambiguous: entry.ambiguous };
    }
  }

  // A couple of stray characters is not a language signal.
  return best && best.count >= 2 ? { locale: best.locale, ambiguous: best.ambiguous } : null;
}

const SUPPORTED_CODES = new Set<string>(SUPPORTED_LOCALES.map((entry) => entry.code));

/**
 * The supported languages that share one script block, keyed by the locale
 * `detectScript` reports for it. Only Devanagari is shared today.
 */
const SHARED_SCRIPT_LOCALES: Readonly<Record<string, readonly string[]>> = {
  hi: ['hi', 'mr'],
};

function validateDetection(raw: unknown): { locale: string } {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Expected an object');
  }
  const locale = (raw as { locale?: unknown }).locale;
  if (typeof locale !== 'string' || !SUPPORTED_CODES.has(locale)) {
    throw new Error('Model returned an unsupported locale');
  }
  return { locale };
}

/**
 * Resolves the language to answer in.
 *
 * `preferred` is the session locale, which the user may have chosen explicitly
 * in the UI; when they have, it wins over detection.
 */
export async function detectLanguage(
  text: string,
  preferred: string | null,
): Promise<LanguageDetection> {
  const script = detectScript(text);

  if (script && !script.ambiguous) {
    return { locale: script.locale, method: 'script', ambiguous: false };
  }

  // The user's own choice settles an ambiguous script: if they picked Marathi
  // and typed Devanagari, there is nothing for the model to decide. Skipping
  // the call matters — a turn makes several sequential model calls, and the
  // one that renders the answer is the one that must not run out of budget.
  if (
    script?.ambiguous === true &&
    preferred !== null &&
    (SHARED_SCRIPT_LOCALES[script.locale] ?? []).includes(preferred)
  ) {
    return { locale: preferred, method: 'default', ambiguous: false };
  }

  const needsModel = script?.ambiguous === true || (script === null && preferred === null);

  if (needsModel && isLlmEnabled()) {
    const options = SUPPORTED_LOCALES.map((entry) => `${entry.code} (${entry.label})`).join(', ');
    const result = await generateJson(
      'You identify the language of a short message from a fisherman on the Indian coast. ' +
        `Choose exactly one of: ${options}. ` +
        'Latin-script transliteration of an Indian language counts as that language, not English. ' +
        'Reply as {"locale":"<code>"}.',
      text.slice(0, 500),
      validateDetection,
      // Short: script detection and the session locale both stand behind this,
      // so waiting on it only delays the answer itself.
      { timeoutMs: 6_000 },
    );
    if (result.ok) {
      return { locale: result.value.locale, method: 'model', ambiguous: false };
    }
  }

  if (script) {
    return { locale: script.locale, method: 'script', ambiguous: script.ambiguous };
  }
  if (preferred !== null && SUPPORTED_CODES.has(preferred)) {
    return { locale: preferred, method: 'default', ambiguous: false };
  }
  return { locale: 'en', method: 'default', ambiguous: false };
}

export function localeLabel(code: string): string {
  return SUPPORTED_LOCALES.find((entry) => entry.code === code)?.label ?? code;
}
