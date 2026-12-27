'use client';

import { SUPPORTED_LOCALES, type ProgressStep } from '@saagardrishti/shared';
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';

import { useMicLevel } from '@/hooks/useMicLevel';
import { uiText, type UiKey } from '@/lib/i18n';
import { PROGRESS_TEXT } from '@/lib/i18nAssistant';
import { pickVoice } from '@/lib/speech';
import type { VoiceConversation, VoiceState } from '@/lib/voiceConversation';

/** "Conversation ended" stands this long. */
const ENDED_MS = 5_000;
/** Offered when the chosen language cannot be heard, or has no voice on this device. */
const WIDELY_HEARD = ['en', 'hi'];

const nameOf = (locale: string): string =>
  SUPPORTED_LOCALES.find(({ code }) => code === locale)?.endonym ?? locale;

const MIC = (
  <>
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" strokeLinecap="round" />
  </>
);
const ICONS = {
  mic: MIC,
  pause: <path d="M9 5v14M15 5v14" strokeLinecap="round" strokeWidth="3" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />,
  ask: (
    <>
      <path d="M4 5h16v11H9l-5 4V5Z" strokeLinejoin="round" />
      <path d="M12 8v5M9.5 10.5h5" strokeLinecap="round" />
    </>
  ),
  repeat: <path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v4h4" strokeLinecap="round" strokeLinejoin="round" />,
  type: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" strokeLinecap="round" />
    </>
  ),
  end: <path d="m6 6 12 12M18 6 6 18" strokeLinecap="round" strokeWidth="2.6" />,
  voice: (
    <path
      d="M4 9v6h4l5 4V5L8 9H4ZM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
} satisfies Record<string, ReactNode>;

function Icon({ name, className }: { name: keyof typeof ICONS; className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden
    >
      {ICONS[name]}
    </svg>
  );
}

/** One of the big buttons, in the same place whatever is going on. */
function Control({
  icon,
  label,
  onClick,
  disabled = false,
  tone = 'plain',
}: {
  icon: keyof typeof ICONS;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'plain' | 'main' | 'end';
}) {
  const colours = {
    plain: 'bg-ocean-soft text-ocean-dark',
    main: 'bg-ocean text-white',
    end: 'bg-danger-ink text-white',
  }[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-w-0 flex-1 flex-col items-center gap-1 rounded-2xl p-1 text-ink disabled:opacity-35"
    >
      <span className={`flex h-13 w-13 items-center justify-center rounded-full ${colours}`}>
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <span className="max-w-full text-center text-xs leading-tight font-semibold break-words">
        {label}
      </span>
    </button>
  );
}

const LISTENING: readonly VoiceState[] = ['listening', 'detecting_end_of_speech'];

/** "Talk to SaagarDrishti", beside the message box while no conversation is open. */
export function TalkButton({
  conversation,
  locale,
  ready,
  onStart,
}: {
  conversation: VoiceConversation;
  locale: string;
  ready: boolean;
  onStart: () => void;
}) {
  const t = uiText(locale);
  const view = useSyncExternalStore(conversation.subscribe, conversation.view, conversation.view);
  const ended = view.state === 'ended';
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!ended) return;
    // The panel that had the keyboard is gone. Nothing is taken from someone typing.
    if (document.activeElement === document.body) button.current?.focus({ preventScroll: true });
    const timer = setTimeout(conversation.dismiss, ENDED_MS);
    return () => clearTimeout(timer);
  }, [conversation, ended]);
  const words = ended
    ? t('voiceEnded')
    : view.notice && t(view.notice, { lang: nameOf(view.locale) });

  return (
    // On a phone it stands beside the message box, as a round microphone.
    <div className="mb-2 max-lg:contents">
      <button
        ref={button}
        type="button"
        onClick={onStart}
        disabled={!ready}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-ocean px-4 text-base font-semibold text-white shadow-soft transition hover:bg-ocean-dark disabled:cursor-not-allowed disabled:opacity-50 max-lg:order-2 max-lg:h-12 max-lg:w-12 max-lg:px-0"
      >
        <Icon name="mic" className="h-5 w-5 shrink-0" />
        <span className="max-lg:sr-only">{t('voiceTalk')}</span>
      </button>
      <p
        role="status"
        className={`text-center text-sm font-medium text-muted max-lg:order-3 max-lg:col-span-2 ${words ? 'mt-1.5' : ''}`}
      >
        {words}
      </p>
    </div>
  );
}

/**
 * The open conversation. Every word on it comes from the conversation itself; what it says
 * it is doing is what the server says it is doing.
 */
export function VoicePanel({
  conversation,
  locale,
  progress,
  hasTrip,
  onAsk,
  onReadSaved,
  onLocaleChange,
  onType,
  onEmergency,
}: {
  conversation: VoiceConversation;
  locale: string;
  /** What the server is doing for the question in flight. */
  progress: ProgressStep | null;
  /** A trip is saved on this phone. */
  hasTrip: boolean;
  onAsk: (content: string) => void;
  onReadSaved: () => void;
  onLocaleChange: (locale: string) => void;
  /** Ends the conversation and goes to the message box. */
  onType: () => void;
  /** Shows the rescue numbers, for whoever is not understood. */
  onEmergency: () => void;
}) {
  const t = uiText(locale);
  const view = useSyncExternalStore(conversation.subscribe, conversation.view, conversation.view);
  const { state, notice, answer, noVoice, unsure } = view;
  const listening = LISTENING.includes(state);

  const ring = useRef<HTMLSpanElement>(null);
  useMicLevel(listening, {
    onLevel: (level) => {
      const element = ring.current;
      if (!element) return;
      element.dataset.measured = 'true';
      element.style.transform = `scale(${1 + level * 0.5})`;
    },
    onTalking: conversation.soundNow,
  });

  // The button that was tapped is gone, so the keyboard goes on from the new one.
  const orb = useRef<HTMLButtonElement>(null);
  useEffect(() => orb.current?.focus({ preventScroll: true }), []);

  const noticeText = notice && t(notice, { lang: nameOf(view.locale) });

  const paused = state === 'paused' || state === 'error' || state === 'offline';
  const status: string =
    state === 'requesting_permission'
      ? t('voiceAllowMic')
      : state === 'processing'
        ? t(progress ? PROGRESS_TEXT[progress] : 'loadGeneral')
        : state === 'speaking'
          ? t('voiceSpeaking')
          : state === 'offline'
            ? t('voiceOffline')
            : state === 'error'
              ? (noticeText ?? t('voiceFailed'))
              : state === 'paused'
                ? t('voicePaused')
                : // The language that is really listened in: no browser hears them all.
                  t('voiceListeningIn', { lang: nameOf(view.locale) });
  // Said above already, or not of this moment.
  const aside =
    state === 'offline' || state === 'error' || notice === 'voicePaused' ? null : noticeText;

  const tapOrb = (): void => {
    if (paused) conversation.start();
    else if (state === 'speaking' || state === 'processing') conversation.interrupt();
    else conversation.pause();
  };
  const orbLabel: UiKey = paused
    ? 'voiceResumeMic'
    : state === 'speaking' || state === 'processing'
      ? 'voiceInterrupt'
      : 'voicePauseMic';

  // With no voice for the language the answer has to be read, also where the chat is folded.
  const toRead =
    noVoice && answer && state !== 'processing' && state !== 'speaking' ? answer.content : null;
  const others = view.cannotHear
    ? WIDELY_HEARD.filter((code) => code !== locale)
    : toRead
      ? WIDELY_HEARD.filter((code) => code !== noVoice && pickVoice(code) !== null)
      : [];
  const offered = state === 'processing' ? [] : (answer?.options ?? []);
  const words =
    state === 'speaking' ? view.saying : view.heard && !paused ? `“${view.heard}”` : null;

  return (
    <section
      aria-label={t('voiceTalk')}
      data-voice={state}
      onKeyDown={(event) => {
        if (event.key === 'Escape') conversation.end();
      }}
      className="rounded-3xl border border-ocean/30 bg-surface p-3 shadow-float"
    >
      <div className="flex items-start gap-3">
        <button
          ref={orb}
          type="button"
          onClick={tapOrb}
          aria-label={t(orbLabel)}
          className={`relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full text-white ${
            paused ? 'bg-muted' : state === 'speaking' ? 'bg-ocean-dark' : 'bg-ocean'
          }`}
        >
          {listening ? (
            <span
              ref={ring}
              aria-hidden
              className="absolute inset-0 -z-0 rounded-full bg-ocean/30 transition-transform duration-100 motion-safe:not-data-measured:animate-ping motion-reduce:hidden"
            />
          ) : null}
          {state === 'processing' ? (
            <span
              aria-hidden
              className="absolute -inset-1 rounded-full border-3 border-ocean/25 border-t-ocean motion-safe:animate-spin"
            />
          ) : null}
          <Icon name={state === 'speaking' ? 'voice' : 'mic'} className="relative h-7 w-7" />
          {paused ? (
            <span aria-hidden className="absolute h-1 w-9 rotate-45 rounded-full bg-white" />
          ) : null}
        </button>

        <div className="min-w-0 flex-1">
          <p role="status" className="text-base leading-snug font-semibold text-ink">
            {status}
          </p>
          {words ? (
            <p
              lang={state === 'speaking' ? (answer?.locale ?? locale) : view.locale}
              className="mt-0.5 max-h-24 overflow-y-auto text-base leading-snug break-words text-ink/90"
            >
              {words}
            </p>
          ) : null}
          {aside ? <p className="mt-0.5 text-sm font-medium text-caution-ink">{aside}</p> : null}
          {unsure && !words?.includes(unsure) ? (
            <p lang={view.locale} className="mt-0.5 text-sm break-words text-ink/80">
              “{unsure}”
            </p>
          ) : null}
          {!words && !aside && !paused && state !== 'processing' ? (
            <p className="mt-0.5 text-sm text-muted">{t('voiceSayIt')}</p>
          ) : null}
          {state === 'paused' ? <p className="text-sm text-muted">{t('voiceTapAgain')}</p> : null}
        </div>
        <button
          type="button"
          onClick={onEmergency}
          aria-label={t('safetyEmergency')}
          title={t('safetyEmergency')}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-danger-ink bg-surface text-sm font-bold text-danger-ink"
        >
          SOS
        </button>
      </div>

      {toRead ? (
        <div className="mt-2 rounded-2xl bg-surface-2 p-3 lg:hidden">
          <p
            lang={answer?.locale}
            className="max-h-36 overflow-y-auto text-base leading-relaxed whitespace-pre-line text-ink"
          >
            {toRead}
          </p>
        </div>
      ) : null}
      {toRead && noVoice ? (
        <p className="mt-2 text-sm text-muted">{t('voiceNoVoice', { lang: nameOf(noVoice) })}</p>
      ) : null}

      {offered.length > 0 || others.length > 0 || (state === 'offline' && hasTrip) ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {offered.map((place) => (
            <button
              key={place}
              type="button"
              onClick={() => onAsk(place)}
              className="min-h-11 rounded-full border border-ocean/40 bg-ocean-soft px-4 text-sm font-medium text-ocean-dark"
            >
              {answer?.emergency ? null : <span aria-hidden>⚓ </span>}
              {place}
            </button>
          ))}
          {others.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => onLocaleChange(code)}
              className="min-h-11 rounded-full border border-ocean/40 bg-ocean-soft px-4 text-sm font-medium text-ocean-dark"
            >
              {t('voiceTalkIn', { lang: nameOf(code) })}
            </button>
          ))}
          {state === 'offline' && hasTrip ? (
            <button
              type="button"
              onClick={onReadSaved}
              className="min-h-11 rounded-full bg-ocean px-4 text-sm font-semibold text-white"
            >
              {t('voiceReadSaved')}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex items-start gap-1">
        {paused ? (
          <Control
            icon="mic"
            label={t('voiceResumeMic')}
            tone="main"
            onClick={() => conversation.start()}
          />
        ) : state === 'speaking' ? (
          <Control
            icon="stop"
            label={t('voiceStopSpeaking')}
            tone="main"
            onClick={conversation.stopSpeaking}
          />
        ) : (
          <Control
            icon="pause"
            label={t('voicePauseMic')}
            onClick={conversation.pause}
            disabled={state === 'processing'}
          />
        )}
        {state === 'speaking' || state === 'processing' ? (
          <Control icon="ask" label={t('voiceInterrupt')} onClick={conversation.interrupt} />
        ) : (
          <Control
            icon="repeat"
            label={t('voiceRepeat')}
            onClick={conversation.repeat}
            disabled={answer === null}
          />
        )}
        <Control icon="type" label={t('voiceTypeInstead')} onClick={onType} />
        <Control icon="end" label={t('voiceEnd')} tone="end" onClick={conversation.end} />
      </div>

      {/* Until the first answer; after that it has been read. */}
      {answer === null && state !== 'speaking' ? (
        <p className="mt-2 text-xs leading-snug text-muted">{t('voicePrivacy')}</p>
      ) : null}
    </section>
  );
}
