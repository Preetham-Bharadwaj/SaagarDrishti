'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { UiKey } from '@/lib/i18n';
import { heardInAnotherScript, listen, PROBLEM_KEYS, type Listening } from '@/lib/listening';

export { isVoiceInputSupported } from '@/lib/listening';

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
const FALLBACK_LOCALE = 'en';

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
  /** Closes the microphone at once, for someone else who needs it. */
  cancel: () => void;
}

/**
 * Dictation: fills the caller's text with what was heard and never sends anything itself.
 * The caller still reviews and submits, the same as if they had typed it. Hands-free
 * talking is `useVoiceConversation`.
 *
 * `onAppend` receives what the box held together with the newly heard text, so dictation
 * adds to a draft instead of overwriting it.
 */
export function useVoiceInput(locale: string, onAppend: (spoken: string) => void): VoiceInput {
  const [status, setStatus] = useState<VoiceInputStatus>('idle');
  const [messageKey, setMessageKey] = useState<UiKey | null>(null);
  const [listeningLocale, setListeningLocale] = useState(locale);

  const onAppendRef = useRef(onAppend);
  onAppendRef.current = onAppend;
  const session = useRef<Listening | null>(null);

  const stop = useCallback(() => session.current?.stop(), []);
  const cancel = useCallback(() => {
    session.current?.cancel();
    session.current = null;
    setStatus('idle');
  }, []);
  useEffect(() => () => session.current?.cancel(), []);

  // Switching language mid-dictation would leave half a sentence in one
  // recogniser and half in another, so the mic simply stops.
  useEffect(() => {
    session.current?.stop();
    setListeningLocale(locale);
  }, [locale]);

  const start = useCallback(
    (currentText = '') => {
      if (session.current) return;
      setMessageKey(null);
      setListeningLocale(locale);
      setStatus('listening');
      const add = (spoken: string): void => {
        const box = currentText.trimEnd();
        onAppendRef.current(box && spoken ? `${box} ${spoken}` : box || spoken);
      };
      let warned = false;
      const open = (hears: string): void => {
        session.current = listen({
          locale: hears,
          silenceMs: () => SILENCE_MS,
          maxMs: MAX_SESSION_MS,
          patienceMs: 0,
          onHeard: ({ final, interim }) => {
            add([final, interim].filter(Boolean).join(' '));
            if (!warned && hears === locale && heardInAnotherScript(locale, final)) {
              warned = true;
              setMessageKey('voiceScriptMismatch');
            }
          },
          onDone: (end) => {
            session.current = null;
            // Rather than show a raw code, listen in English once and say plainly which
            // language it is now, so that nobody speaks Odia into an English recogniser
            // without being told.
            if (end === 'language' && hears !== FALLBACK_LOCALE) {
              setListeningLocale(FALLBACK_LOCALE);
              setMessageKey('voiceLangUnsupported');
              open(FALLBACK_LOCALE);
              return;
            }
            if (end === 'silence' || end === 'stopped' || end === 'limit') {
              setStatus('idle');
              return;
            }
            setStatus('error');
            setMessageKey(end === 'quiet' ? 'voiceNoSpeech' : PROBLEM_KEYS[end]);
          },
        });
      };
      open(locale);
    },
    [locale],
  );

  return { status, messageKey, listeningLocale, start, stop, cancel };
}
