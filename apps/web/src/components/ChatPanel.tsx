'use client';

import {
  MAX_MESSAGE_LENGTH,
  SUPPORTED_LOCALES,
  type ChatMessage,
  type GeoPoint,
} from '@saagardrishti/shared';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';

import { MessageBubble } from './MessageBubble';
import type { GeolocationStatus } from '@/lib/useGeolocation';
import { uiText } from '@/lib/i18n';
import { isVoiceInputSupported, useVoiceInput } from '@/lib/useVoiceInput';

interface ChatPanelProps {
  messages: ChatMessage[];
  isSending: boolean;
  isReady: boolean;
  error: string | null;
  onSend: (content: string) => void;
  location: GeoPoint | null;
  locationStatus: GeolocationStatus;
  locationError: string | null;
  onRequestLocation: () => void;
  onClearLocation: () => void;
  /** Drives the speech-recognition language; defaults to English. */
  locale?: string;
  /** Text from a send that failed, handed back so the words are not lost. */
  restoreDraft?: string | null;
  onDraftRestored?: () => void;
}

export function ChatPanel({
  messages,
  isSending,
  isReady,
  error,
  onSend,
  location,
  locationStatus,
  locationError,
  onRequestLocation,
  onClearLocation,
  locale = 'en',
  restoreDraft = null,
  onDraftRestored,
}: ChatPanelProps) {
  const t = uiText(locale);
  const suggestions = [t('suggestionSafety'), t('suggestionHarbours'), t('suggestionWaves')];
  const [draft, setDraft] = useState('');
  // The hook hands back the whole line it has built (what was already
  // typed plus what has been heard so far), so dictation adds to a draft
  // rather than wiping it.
  const voice = useVoiceInput(locale, (text) => setDraft(text.slice(0, MAX_MESSAGE_LENGTH)));
  // The language the recogniser is actually listening in — not always the
  // one chosen, because no browser ships a recogniser for every Indian
  // language. Someone speaking Odia into an English recogniser has to be
  // told, or they will blame themselves for the words coming out wrong.
  const listeningLabel =
    SUPPORTED_LOCALES.find((entry) => entry.code === voice.listeningLocale)?.endonym ??
    voice.listeningLocale;
  const chosenLabel = SUPPORTED_LOCALES.find((entry) => entry.code === locale)?.endonym ?? locale;
  // Decided after mount, never during render: the server has no `window`, so
  // feature-detecting inline would make the server and client markup differ
  // and React would throw a hydration mismatch.
  const [micSupported, setMicSupported] = useState(false);
  useEffect(() => setMicSupported(isVoiceInputSupported()), []);
  const scrollRef = useRef<HTMLDivElement>(null);

  // A failed send gives the words back instead of making them type again.
  useEffect(() => {
    if (restoreDraft) {
      setDraft(restoreDraft);
      onDraftRestored?.();
    }
  }, [restoreDraft, onDraftRestored]);

  // Scroll so the fisherman's own question sits at the top of the thread,
  // with the answer below it — scrolling to the very bottom instead pushed
  // the question they just asked off the screen behind a long answer.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) {
      return;
    }
    const lastQuestion = container.querySelector<HTMLElement>('[data-role="user"]:last-of-type');
    container.scrollTop = lastQuestion
      ? Math.min(lastQuestion.offsetTop - container.offsetTop - 8, container.scrollHeight)
      : container.scrollHeight;
  }, [messages, isSending]);

  const canSend = isReady && !isSending && draft.trim().length > 0;

  function submit(content: string): void {
    const trimmed = content.trim();
    if (!isReady || isSending || trimmed.length === 0) {
      return;
    }
    onSend(trimmed);
    setDraft('');
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    submit(draft);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit(draft);
    }
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-abyss-800 bg-abyss-900/40 px-4 py-2.5">
        <h2 className="text-sm font-medium text-foam-100">{t('ask')}</h2>

        {location ? (
          <button
            type="button"
            onClick={onClearLocation}
            className="rounded-full border border-signal-teal/40 bg-signal-teal/10 px-2.5 py-1 text-xs text-signal-teal transition hover:bg-signal-teal/20"
          >
            {location.latitude.toFixed(3)}, {location.longitude.toFixed(3)} · {t('clear')}
          </button>
        ) : (
          <button
            type="button"
            onClick={onRequestLocation}
            disabled={locationStatus === 'locating'}
            className="rounded-full border border-abyss-700 bg-abyss-900 px-2.5 py-1 text-xs text-foam-300 transition hover:border-signal-teal/50 hover:text-signal-teal disabled:cursor-not-allowed disabled:opacity-60"
          >
            {locationStatus === 'locating' ? t('locating') : t('useMyLocation')}
          </button>
        )}
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 && !isSending ? (
          <div className="mx-auto max-w-md space-y-4 py-8 text-center">
            <p className="text-sm text-foam-300/80">{t('emptyHint')}</p>
            <div className="flex flex-col gap-2">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={!isReady}
                  onClick={() => submit(suggestion)}
                  className="rounded-xl border border-abyss-700 bg-abyss-900/60 px-3 py-2 text-left text-sm text-foam-300 transition hover:border-signal-teal/50 hover:text-foam-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message, index) => (
            <MessageBubble
              key={message.id}
              message={message}
              question={message.role === 'assistant' ? (messages[index - 1]?.content ?? '') : ''}
              uiLocale={locale}
            />
          ))
        )}

        {isSending ? (
          <div className="flex justify-start">
            <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-sm border border-abyss-700 bg-abyss-800/70 px-3.5 py-3">
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-foam-300/70"
                  style={{ animationDelay: `${delay}ms` }}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {voice.messageKey ? (
        <p className="shrink-0 border-t border-signal-amber/30 bg-signal-amber/10 px-4 py-2 text-xs text-signal-amber">
          {t(voice.messageKey, { lang: chosenLabel })}
        </p>
      ) : null}

      {voice.status === 'listening' ? (
        <p className="flex shrink-0 items-center gap-2 border-t border-signal-teal/30 bg-signal-teal/10 px-4 py-2 text-xs text-signal-teal">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-signal-teal" aria-hidden />
          {t('voiceListeningIn', { lang: listeningLabel })}
        </p>
      ) : null}

      {locationError ? (
        <p className="shrink-0 border-t border-signal-amber/30 bg-signal-amber/10 px-4 py-2 text-xs text-signal-amber">
          {locationError}
        </p>
      ) : null}

      {error ? (
        <p className="shrink-0 border-t border-signal-coral/30 bg-signal-coral/10 px-4 py-2 text-xs text-signal-coral">
          {error}
        </p>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-abyss-800 bg-abyss-900/40 px-4 py-3"
      >
        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value.slice(0, MAX_MESSAGE_LENGTH))}
            onKeyDown={handleKeyDown}
            rows={1}
            placeholder={isReady ? t('placeholder') : t('connecting')}
            disabled={!isReady}
            aria-label={t('ask')}
            className="max-h-32 min-h-[2.75rem] flex-1 resize-none rounded-xl border border-abyss-700 bg-abyss-950 px-3.5 py-3 text-sm text-foam-100 placeholder:text-foam-300/40 focus:border-signal-teal/60 focus:ring-1 focus:ring-signal-teal/40 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          />
          {micSupported ? (
            <button
              type="button"
              onClick={() => (voice.status === 'listening' ? voice.stop() : voice.start(draft))}
              disabled={!isReady}
              aria-label={voice.status === 'listening' ? t('stopListening') : t('speak')}
              title={voice.status === 'listening' ? t('stopListening') : t('speak')}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition disabled:cursor-not-allowed disabled:opacity-40 ${
                voice.status === 'listening'
                  ? 'animate-pulse border-signal-coral/60 bg-signal-coral/20 text-signal-coral'
                  : 'border-abyss-700 bg-abyss-900 text-foam-300 hover:border-signal-teal/50 hover:text-signal-teal'
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" strokeLinecap="round" />
              </svg>
            </button>
          ) : null}
          <button
            type="submit"
            disabled={!canSend}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-signal-teal text-abyss-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label={t('send')}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M4 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        <p className="mt-1.5 text-[10px] text-foam-300/40">{t('sendHint')}</p>
      </form>
    </section>
  );
}
