'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { UiKey } from '@/lib/i18n';
import { toSpeechLang } from '@/lib/speech';

/**
 * The Web Speech API's `SpeechRecognition` is not in the standard DOM types
 * yet, and only Chrome ships it prefixed. This models just the surface this
 * hook actually uses.
 */
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechRecognitionEventLike {
  /** Index of the first result that changed; absent on older implementations. */
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionErrorEventLike {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const withSpeech = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return withSpeech.SpeechRecognition ?? withSpeech.webkitSpeechRecognition ?? null;
}

export function isVoiceInputSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export type VoiceInputStatus = 'idle' | 'listening' | 'error';

/**
 * Stop on their own after this much quiet. A fisherman holding a phone in one
 * hand will not reliably tap "stop", and a mic left open is both a privacy
 * problem and a battery one. Long enough to survive thinking mid-sentence.
 */
const SILENCE_MS = 6_000;
/** Hard ceiling on one dictation, however much is being said. */
const MAX_SESSION_MS = 90_000;

/** The language the browser falls back to when it cannot hear the chosen one. */
const FALLBACK_LANG = 'en-IN';

/**
 * Joins what was already in the box with what was just heard.
 *
 * Dictation appends rather than replaces: a fisherman who typed half a
 * question and then tapped the mic should keep both halves, and tapping the
 * mic twice should not wipe the first attempt.
 */
function joinSpoken(existing: string, addition: string): string {
  const left = existing.trimEnd();
  const right = addition.trim();
  if (left.length === 0) {
    return right;
  }
  if (right.length === 0) {
    return left;
  }
  return `${left} ${right}`;
}

/**
 * The script each locale is written in, for the sanity check below.
 *
 * Not every browser reports `language-not-supported` when it has no
 * recogniser for a language — some quietly listen in their default instead
 * and hand back plausible-looking English. That failure is invisible from the
 * error channel, but obvious in the text: a Kannada speaker's words coming
 * back with no Kannada letter in them did not go through a Kannada
 * recogniser. Checking the script catches the silent case; the error handler
 * catches the loud one.
 */
const LOCALE_SCRIPTS: Readonly<Record<string, RegExp>> = {
  hi: /[ऀ-ॿ]/,
  mr: /[ऀ-ॿ]/,
  bn: /[ঀ-৿]/,
  gu: /[઀-૿]/,
  or: /[଀-୿]/,
  ta: /[஀-௿]/,
  te: /[ఀ-౿]/,
  kn: /[ಀ-೿]/,
  ml: /[ഀ-ൿ]/,
};

/** Maps a SpeechRecognition error code to something worth reading. */
function messageKeyFor(code: string): UiKey {
  switch (code) {
    case 'not-allowed':
    case 'permission-denied':
    case 'service-not-allowed':
      return 'voiceDenied';
    case 'no-speech':
      return 'voiceNoSpeech';
    case 'audio-capture':
      return 'voiceNoMic';
    case 'network':
      return 'voiceNetwork';
    default:
      return 'voiceFailed';
  }
}

export interface VoiceInput {
  status: VoiceInputStatus;
  /** A UI key, so the message is shown in the user's own language. */
  messageKey: UiKey | null;
  /**
   * The locale actually being listened in. Differs from the chosen one when
   * the browser has no recogniser for that language — the UI must say so
   * rather than let someone speak Odia into an English recogniser and wonder
   * why the words come out wrong.
   */
  listeningLocale: string;
  /** `currentText` is what the box already holds, so dictation appends to it. */
  start: (currentText?: string) => void;
  stop: () => void;
}

/**
 * Thin wrapper over the browser's SpeechRecognition — fills the caller's text
 * with what was heard; never sends anything itself. The caller still reviews
 * and submits, the same as if they had typed it.
 *
 * `onAppend` receives only the newly heard text; the caller decides where it
 * goes, so dictation adds to a draft instead of overwriting it.
 */
export function useVoiceInput(locale: string, onAppend: (spoken: string) => void): VoiceInput {
  const [status, setStatus] = useState<VoiceInputStatus>('idle');
  const [messageKey, setMessageKey] = useState<UiKey | null>(null);
  const [listeningLocale, setListeningLocale] = useState(locale);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onAppendRef = useRef(onAppend);
  onAppendRef.current = onAppend;

  /** True between the user tapping the mic and tapping it again (or a timeout). */
  const wantsListeningRef = useRef(false);
  /** Everything finalised in this dictation, across browser-initiated restarts. */
  const finalTextRef = useRef('');
  /** What the box held when the mic was tapped, so appending is stable. */
  const baseTextRef = useRef('');
  /** Set once we have retried in English, so we never loop on the same failure. */
  const triedFallbackRef = useRef(false);
  /** Set once the script check has complained, so it says it only once. */
  const warnedScriptRef = useRef(false);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (sessionTimerRef.current !== null) {
      clearTimeout(sessionTimerRef.current);
      sessionTimerRef.current = null;
    }
  }, []);

  const finish = useCallback(() => {
    wantsListeningRef.current = false;
    clearTimers();
    recognitionRef.current?.stop();
  }, [clearTimers]);

  useEffect(
    () => () => {
      wantsListeningRef.current = false;
      clearTimers();
      recognitionRef.current?.abort();
    },
    [clearTimers],
  );

  // Switching language mid-dictation would leave half a sentence in one
  // recogniser and half in another, so the mic simply stops.
  useEffect(() => {
    if (wantsListeningRef.current) {
      finish();
    }
    setListeningLocale(locale);
  }, [locale, finish]);

  // `onerror` needs to reopen the session it is defined inside, so it reaches
  // the current `openSession` through a ref rather than closing over a stale one.
  const openSessionRef = useRef<((langTag: string) => void) | null>(null);

  /**
   * Opens one recogniser session.
   *
   * Chrome ends a `continuous` session on its own after a stretch of quiet,
   * so a long answer gets cut off mid-sentence unless the session is opened
   * again. `wantsListeningRef` is what separates "the browser gave up" from
   * "the user tapped stop" — only the first is restarted.
   */
  const openSession = useCallback(
    (langTag: string) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        setStatus('error');
        setMessageKey('voiceUnsupported');
        return;
      }

      const recognition = new Ctor();
      recognition.lang = langTag;
      // Keep listening through the pauses in a spoken sentence. With the old
      // `false` the recogniser stopped at the first breath, so anything longer
      // than a few words was truncated.
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event) => {
        // Start at `resultIndex`: everything before it is already in
        // `finalTextRef`. Re-reading the whole list each time was what repeated
        // words back into the box.
        const from = event.resultIndex ?? 0;
        let interim = '';
        for (let i = from; i < event.results.length; i += 1) {
          const result = event.results[i];
          const chunk = result?.[0]?.transcript ?? '';
          if (result?.isFinal) {
            finalTextRef.current = joinSpoken(finalTextRef.current, chunk);
            const expected = LOCALE_SCRIPTS[locale];
            if (expected && !warnedScriptRef.current && !expected.test(finalTextRef.current)) {
              warnedScriptRef.current = true;
              setMessageKey('voiceScriptMismatch');
            }
          } else {
            interim = joinSpoken(interim, chunk);
          }
        }

        onAppendRef.current(
          joinSpoken(baseTextRef.current, joinSpoken(finalTextRef.current, interim)),
        );

        if (silenceTimerRef.current !== null) {
          clearTimeout(silenceTimerRef.current);
        }
        silenceTimerRef.current = setTimeout(() => {
          wantsListeningRef.current = false;
          recognitionRef.current?.stop();
        }, SILENCE_MS);
      };

      recognition.onerror = (event) => {
        // Chrome has no recogniser for every Indian language — Odia is one it
        // does not ship. Rather than show the raw code, retry in English once
        // and say plainly which language it is now listening in, so nobody
        // speaks Odia into an English recogniser without being told.
        if (event.error === 'language-not-supported' && !triedFallbackRef.current) {
          triedFallbackRef.current = true;
          setListeningLocale('en');
          setMessageKey('voiceLangUnsupported');
          recognitionRef.current = null;
          openSessionRef.current?.(FALLBACK_LANG);
          return;
        }
        // `aborted` is what a deliberate stop looks like; it is not a failure.
        if (event.error === 'aborted') {
          return;
        }
        wantsListeningRef.current = false;
        clearTimers();
        setStatus('error');
        setMessageKey(messageKeyFor(event.error));
      };

      recognition.onend = () => {
        if (wantsListeningRef.current) {
          try {
            recognition.start();
            return;
          } catch {
            // Already starting, or the browser refused — fall through and stop.
          }
        }
        clearTimers();
        setStatus((previous) => (previous === 'error' ? previous : 'idle'));
      };

      recognitionRef.current = recognition;
      try {
        recognition.start();
      } catch {
        // `start()` throws if a session is already running; the running one is
        // the one we want, so there is nothing to do.
      }
    },
    [clearTimers, locale],
  );

  openSessionRef.current = openSession;

  const start = useCallback(
    (currentText = '') => {
      if (wantsListeningRef.current) {
        return;
      }
      finalTextRef.current = '';
      baseTextRef.current = currentText;
      triedFallbackRef.current = false;
      warnedScriptRef.current = false;
      wantsListeningRef.current = true;
      setMessageKey(null);
      setListeningLocale(locale);
      setStatus('listening');

      clearTimers();
      sessionTimerRef.current = setTimeout(() => {
        wantsListeningRef.current = false;
        recognitionRef.current?.stop();
      }, MAX_SESSION_MS);

      openSession(toSpeechLang(locale));
    },
    [locale, clearTimers, openSession],
  );

  return {
    status,
    messageKey,
    listeningLocale,
    start,
    stop: finish,
  };
}
