'use client';

import {
  MAX_MESSAGE_LENGTH,
  SUPPORTED_LOCALES,
  type ChatMessage,
  type Clarification,
  type CoastalFeature,
  type GeoPoint,
  type ProgressStep,
  type RiskLevel,
} from '@saagardrishti/shared';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { MessageBubble } from './MessageBubble';
import { TripCards } from './TripCards';
import type { GeolocationStatus, LocationProblem } from '@/hooks/useGeolocation';
import type { TripMode } from '@/hooks/useTripMode';
import { uiText, type UiKey } from '@/lib/i18n';
import { PROGRESS_TEXT } from '@/lib/i18nAssistant';
import type { RankedPfz } from '@/lib/pfzRanking';
import { isVoiceInputSupported, useVoiceInput } from '@/hooks/useVoiceInput';

/** Places the assistant offered when it had to ask which one was meant. */
function placeOptions(message: ChatMessage): string[] {
  const { clarification } = message.metadata as { clarification?: Clarification | null };
  return clarification?.options ?? [];
}

type QuickActionId =
  'findZones' | 'goToday' | 'returnShore' | 'nearbyFishers' | 'warnings' | 'restricted';

/**
 * What each quick action asks. Sent in English on purpose: the rule-based
 * planner (the fallback when the model is slow or unreachable) recognises
 * these phrasings, and Latin-script text is answered in the session's chosen
 * language, so the reply still comes back in the fisherman's own language.
 * "Nearby fishermen" is answered by the Community Agent from what other
 * fishermen chose to share — never from a guess at who is out.
 */
const QUICK_ACTIONS: Record<QuickActionId, { label: UiKey; query: string }> = {
  findZones: {
    label: 'qaFindZones',
    query: 'Where are the nearest fishing zones today, and which one should I go to?',
  },
  goToday: { label: 'qaGoToday', query: 'Is it safe to go fishing today?' },
  returnShore: { label: 'qaReturnShore', query: 'Route me back to the nearest harbour.' },
  nearbyFishers: {
    label: 'qaNearbyFishers',
    query: 'Are there other fishermen near me, and what are they reporting?',
  },
  warnings: {
    label: 'qaWarnings',
    query: 'Are there any marine warnings for my area right now?',
  },
  restricted: {
    label: 'qaRestricted',
    query: 'Am I near any restricted waters or maritime boundary?',
  },
};

/** At sea, getting back and staying clear of hazards come first. */
const ORDER: Record<TripMode | 'unknown', QuickActionId[]> = {
  sea: ['returnShore', 'warnings', 'restricted', 'findZones', 'goToday', 'nearbyFishers'],
  shore: ['findZones', 'goToday', 'warnings', 'returnShore', 'restricted', 'nearbyFishers'],
  unknown: ['findZones', 'goToday', 'returnShore', 'nearbyFishers', 'warnings', 'restricted'],
};

const ACTION_ICON: Record<QuickActionId, string> = {
  findZones: '🐟',
  goToday: '⛵',
  returnShore: '⚓',
  nearbyFishers: '👥',
  warnings: '⚠️',
  restricted: '🚧',
};

export interface LatestTrip {
  zones: RankedPfz[];
  seaState: RiskLevel | null;
  canRoute: boolean;
  selectedPfzId: string | null;
  onShowOnMap: (advisoryId: string, point: GeoPoint) => void;
  onCompare: () => void;
  /** The boat speed set in the route planner, for the trip-time line. */
  speedKmh?: number | null;
}

/** The four welcome cards: what most fishermen come to ask. */
type WelcomeId = 'findZones' | 'goToday' | 'nearbyFishers' | 'returnShore';
const WELCOME_CARDS: Record<WelcomeId, { title: UiKey; desc: UiKey }> = {
  findZones: { title: 'wFindSpots', desc: 'wFindDesc' },
  goToday: { title: 'qaGoToday', desc: 'wGoDesc' },
  nearbyFishers: { title: 'qaNearbyFishers', desc: 'wNearbyDesc' },
  returnShore: { title: 'qaReturnShore', desc: 'wReturnDesc' },
};
const WELCOME_SHORE = ['findZones', 'goToday', 'nearbyFishers', 'returnShore'] as const;
/** At sea the way home comes first, full width. */
const WELCOME_SEA = ['returnShore', 'goToday', 'findZones', 'nearbyFishers'] as const;

/**
 * A friendly line while an answer is being made, chosen from the words of
 * the question only. It claims nothing about progress: the server's own
 * progress report, when it sends one, is shown under it.
 */
function loadingKey(question: string | undefined): UiKey {
  const q = (question ?? '').toLowerCase();
  if (
    q === QUICK_ACTIONS.returnShore.query.toLowerCase() ||
    /back to (shore|harbour|port)|return/.test(q)
  ) {
    return 'loadReturn';
  }
  if (
    q === QUICK_ACTIONS.nearbyFishers.query.toLowerCase() ||
    /fishermen|boats near|community/.test(q)
  ) {
    return 'loadNearby';
  }
  if (/zone|spot|pfz|fish(ing)? (zone|area)/.test(q)) return 'loadSpots';
  if (/safe|weather|wind|wave|sea|go fishing|warning/.test(q)) return 'loadChecking';
  return 'loadGeneral';
}

/** After this long, say plainly that a source is slow, rather than spin. */
const SLOW_MS = 20_000;

interface ChatPanelProps {
  messages: ChatMessage[];
  isSending: boolean;
  /** What the backend is doing for the question in flight. */
  progress?: ProgressStep | null;
  isReady: boolean;
  error: string | null;
  onSend: (content: string) => void;
  /** Planned straight away, without waiting for an answer to be written. */
  onReturnToShore: () => void;
  location: GeoPoint | null;
  mode: TripMode | null;
  /*
   * Location is now chosen from the header (LocationDialog). These are
   * accepted, unused, so older callers keep compiling.
   */
  locationStatus?: GeolocationStatus;
  locationProblem?: LocationProblem | null;
  lowAccuracy?: boolean;
  accuracyMetres?: number | null;
  manualLabel?: string | null;
  onRequestLocation?: () => void;
  onClearLocation?: () => void;
  harbours?: CoastalFeature[];
  onChooseHarbour?: (feature: CoastalFeature) => void;
  onModeChange?: (mode: TripMode) => void;
  /** Fishing zones from the newest answer, shown as cards beneath it. */
  latestTrip: LatestTrip | null;
  /**
   * Mobile bottom sheet folded down: only quick actions and the composer
   * show. Applied with a `max-lg:` class, so it never hides the desktop panel.
   */
  collapsed?: boolean;
  locale?: string;
  restoreDraft?: string | null;
  onDraftRestored?: () => void;
  /** Unused: community controls now live in the Community panel. */
  communitySlot?: ReactNode;
  /** On a phone, typing opens the sheet fully so the keyboard cannot cover the thread. */
  onComposerFocus?: () => void;
}

export function ChatPanel({
  messages,
  isSending,
  progress = null,
  isReady,
  error,
  onSend,
  onReturnToShore,
  location,
  mode,
  latestTrip,
  collapsed = false,
  locale = 'en',
  restoreDraft = null,
  onDraftRestored,
  onComposerFocus,
}: ChatPanelProps) {
  const t = uiText(locale);
  const [draft, setDraft] = useState('');
  // The hook hands back the whole line it has built (what was already typed
  // plus what has been heard so far), so dictation adds to a draft.
  const voiceCancelled = useRef(false);
  const draftBeforeVoice = useRef('');
  const voice = useVoiceInput(locale, (text) => {
    // A late result after Cancel must not put the words back.
    if (!voiceCancelled.current) setDraft(text.slice(0, MAX_MESSAGE_LENGTH));
  });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Started only by a tap on the mic, never on load.
  const startVoice = (): void => {
    voiceCancelled.current = false;
    draftBeforeVoice.current = draft;
    voice.start(draft);
  };
  const cancelVoice = (): void => {
    voiceCancelled.current = true;
    voice.stop();
    setDraft(draftBeforeVoice.current);
  };
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!isSending) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [isSending]);
  // The box grows with what is typed, up to its max height.
  useEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
    // A scrollbar only once the text is taller than the box may grow.
    box.style.overflowY = box.scrollHeight > 144 ? 'auto' : 'hidden';
  }, [draft]);
  // The language the recogniser is actually listening in — not always the one
  // chosen, because no browser ships a recogniser for every Indian language.
  const listeningLabel =
    SUPPORTED_LOCALES.find((entry) => entry.code === voice.listeningLocale)?.endonym ??
    voice.listeningLocale;
  const chosenLabel = SUPPORTED_LOCALES.find((entry) => entry.code === locale)?.endonym ?? locale;
  // Decided after mount, never during render, or hydration mismatches.
  const [micSupported, setMicSupported] = useState(false);
  useEffect(() => setMicSupported(isVoiceInputSupported()), []);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (restoreDraft) {
      setDraft(restoreDraft);
      onDraftRestored?.();
    }
  }, [restoreDraft, onDraftRestored]);

  // Scroll so the fisherman's own question sits at the top of the thread,
  // with the answer below it.
  useEffect(() => {
    const container = scrollRef.current;
    // The welcome screen starts at its top, with its greeting in view.
    if (!container || (messages.length === 0 && !isSending)) {
      return;
    }
    // Not `:last-of-type`: each message sits in its own wrapper, so every one
    // matches, and the first question came back to the top after each answer.
    const lastQuestion = [...container.querySelectorAll<HTMLElement>('[data-role="user"]')].at(-1);
    container.scrollTop = lastQuestion
      ? Math.min(lastQuestion.offsetTop - container.offsetTop - 8, container.scrollHeight)
      : container.scrollHeight;
  }, [messages, isSending]);

  const canSend = isReady && !isSending && draft.trim().length > 0;
  const order = ORDER[mode ?? 'unknown'];
  const lastQuestion = [...messages].reverse().find((message) => message.role === 'user');
  const followUps = order
    .filter((id) => QUICK_ACTIONS[id].query !== lastQuestion?.content)
    .slice(0, 3);

  function submit(content: string): void {
    const trimmed = content.trim();
    if (!isReady || isSending || trimmed.length === 0) {
      return;
    }
    onSend(trimmed);
    setDraft('');
  }

  function runQuickAction(id: QuickActionId): void {
    if (id === 'returnShore' && location !== null) {
      onReturnToShore();
      return;
    }
    submit(QUICK_ACTIONS[id].query);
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

  const lastMessage = messages[messages.length - 1];

  const quickActionButton = (id: QuickActionId) => (
    <button
      key={id}
      type="button"
      disabled={!isReady}
      onClick={() => runQuickAction(id)}
      className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-sm font-medium text-ink shadow-soft transition hover:border-ocean hover:text-ocean disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span aria-hidden>{ACTION_ICON[id]}</span>
      {t(QUICK_ACTIONS[id].label)}
    </button>
  );

  const welcomeCard = (id: WelcomeId) => {
    const card = WELCOME_CARDS[id];
    const urgent = id === 'returnShore' && mode === 'sea';
    return (
      <button
        key={id}
        type="button"
        disabled={!isReady}
        onClick={() => runQuickAction(id)}
        className={`flex min-h-24 flex-col items-start gap-1.5 rounded-2xl border p-3.5 text-left shadow-soft transition disabled:cursor-not-allowed disabled:opacity-50 ${
          urgent
            ? 'border-caution bg-caution-soft hover:border-caution-ink sm:col-span-2'
            : 'border-line bg-surface hover:border-ocean'
        }`}
      >
        <span
          aria-hidden
          className={`flex h-10 w-10 items-center justify-center rounded-xl text-xl ${
            urgent ? 'bg-white' : 'bg-ocean-soft'
          }`}
        >
          {ACTION_ICON[id]}
        </span>
        <span className="text-base font-semibold text-ink">{t(card.title)}</span>
        <span className="text-sm text-muted">{t(card.desc)}</span>
      </button>
    );
  };

  const listening = voice.status === 'listening';

  return (
    <section className="flex h-full min-h-0 flex-col">
      {collapsed ? (
        <div className="flex shrink-0 gap-2 overflow-x-auto px-3 pt-1 pb-2 [scrollbar-width:none] lg:hidden">
          {order.slice(0, 4).map((id) => quickActionButton(id))}
        </div>
      ) : null}

      <div
        ref={scrollRef}
        className={`min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 ${
          collapsed ? 'max-lg:hidden' : ''
        }`}
      >
        {messages.length === 0 && !isSending ? (
          <div className="mx-auto max-w-xl space-y-4 py-2">
            <div>
              <h2 className="text-2xl leading-snug font-bold text-ink">{t('welcomeHello')}</h2>
              <p className="mt-1.5 text-base text-muted">{t('welcomeSub')}</p>
            </div>
            {mode === 'sea' ? (
              <p className="rounded-xl bg-caution-soft px-3 py-2 text-sm font-medium text-caution-ink">
                {t('wAtSeaNote')}
              </p>
            ) : null}
            <div className="grid gap-2.5 sm:grid-cols-2">
              {(mode === 'sea' ? WELCOME_SEA : WELCOME_SHORE).map(welcomeCard)}
            </div>
            <details className="group">
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-medium text-ocean">
                {t('wMore')}
                <span aria-hidden className="transition group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <div className="mt-2 flex flex-wrap gap-2">
                {(['warnings', 'restricted'] as const).map((id) => quickActionButton(id))}
              </div>
            </details>
          </div>
        ) : (
          messages.map((message, index) => (
            <div key={message.id} className="space-y-3">
              <MessageBubble
                message={message}
                question={message.role === 'assistant' ? (messages[index - 1]?.content ?? '') : ''}
                uiLocale={locale}
              />
              {message === lastMessage && message.role === 'assistant' ? (
                <div className="flex flex-wrap gap-2">
                  {placeOptions(message).map((place) => (
                    <button
                      key={place}
                      type="button"
                      disabled={isSending}
                      onClick={() => onSend(place)}
                      className="min-h-11 rounded-full border border-ocean/40 bg-ocean-soft px-4 text-sm font-medium text-ocean-dark hover:border-ocean disabled:opacity-50"
                    >
                      <span aria-hidden>⚓ </span>
                      {place}
                    </button>
                  ))}
                </div>
              ) : null}
              {message === lastMessage && message.role === 'assistant' && latestTrip ? (
                <TripCards
                  zones={latestTrip.zones}
                  seaState={latestTrip.seaState}
                  canRoute={latestTrip.canRoute}
                  selectedPfzId={latestTrip.selectedPfzId}
                  onShowOnMap={latestTrip.onShowOnMap}
                  onCompare={latestTrip.onCompare}
                  speedKmh={latestTrip.speedKmh ?? null}
                  locale={locale}
                />
              ) : null}
            </div>
          ))
        )}

        {isSending ? (
          <div className="flex items-start gap-3" aria-live="polite" role="status">
            <span
              aria-hidden
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ocean-soft"
            >
              <span className="h-3 w-3 animate-ping rounded-full bg-ocean/70" />
            </span>
            <div className="space-y-0.5">
              <p className="text-base font-medium text-ink">
                {t(loadingKey(lastQuestion?.content))}
              </p>
              {/* What the server says it is doing now; nothing is shown that it did not report. */}
              {progress ? <p className="text-sm text-muted">{t(PROGRESS_TEXT[progress])}</p> : null}
              {slow ? <p className="text-sm text-muted">{t('loadSlow')}</p> : null}
            </div>
          </div>
        ) : null}

        {messages.length > 0 && !isSending && lastMessage?.role === 'assistant' ? (
          <div className="space-y-2 pt-1">
            <p className="text-sm font-medium text-muted">{t('askNext')}</p>
            <div className="flex flex-wrap gap-2">
              {followUps.map((id) => quickActionButton(id))}
            </div>
          </div>
        ) : null}
      </div>

      {voice.messageKey ? (
        <p className="mx-3 mb-1 shrink-0 rounded-xl bg-caution-soft px-3 py-2 text-sm text-caution-ink">
          {t(voice.messageKey, { lang: chosenLabel })}
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mx-3 mb-1 shrink-0 rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger-ink"
        >
          {error}
        </p>
      ) : null}

      <form onSubmit={handleSubmit} className="shrink-0 px-3 pt-1 pb-2">
        {listening ? (
          <div className="mb-2 flex flex-wrap items-center gap-2 rounded-2xl border border-ocean/30 bg-ocean-soft px-3 py-2">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" aria-hidden />
            <span className="min-w-0 flex-1 text-sm text-ocean-dark" role="status">
              <span className="font-semibold">
                {t('voiceListeningIn', { lang: listeningLabel })}
              </span>
              <span className="block text-xs">{t('voiceHint')}</span>
            </span>
            <button
              type="button"
              onClick={cancelVoice}
              className="min-h-11 rounded-full px-3 text-sm font-medium text-ink hover:bg-white"
            >
              {t('voiceCancel')}
            </button>
            <button
              type="button"
              onClick={voice.stop}
              className="min-h-11 rounded-full bg-ocean px-4 text-sm font-semibold text-white"
            >
              {t('voiceStop')}
            </button>
          </div>
        ) : null}
        <div className="flex items-end gap-1.5 rounded-3xl border border-line bg-surface p-1.5 shadow-float focus-within:border-ocean">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value.slice(0, MAX_MESSAGE_LENGTH))}
            onKeyDown={handleKeyDown}
            onFocus={onComposerFocus}
            rows={1}
            placeholder={isReady ? t('placeholderSea') : t('connecting')}
            disabled={!isReady}
            aria-label={t('ask')}
            className="max-h-36 min-h-11 flex-1 resize-none bg-transparent px-3 py-2.5 text-base text-ink placeholder:text-muted/80 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          />
          {micSupported ? (
            <button
              type="button"
              onClick={() => (listening ? voice.stop() : startVoice())}
              disabled={!isReady}
              aria-label={listening ? t('stopListening') : t('speak')}
              aria-pressed={listening}
              title={listening ? t('stopListening') : t('speak')}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${
                listening ? 'bg-danger-ink text-white' : 'text-ink hover:bg-surface-2'
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden
              >
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" strokeLinecap="round" />
              </svg>
            </button>
          ) : null}
          <button
            type="submit"
            disabled={!canSend}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ocean text-white transition hover:bg-ocean-dark disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted"
            aria-label={t('send')}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              aria-hidden
            >
              <path d="M12 19V5M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        {/* Said once, here, and always in view, instead of under every answer. */}
        <p className="mt-1.5 px-2 text-xs leading-snug text-muted">⚠ {t('safetyDisclaimer')}</p>
      </form>
    </section>
  );
}
