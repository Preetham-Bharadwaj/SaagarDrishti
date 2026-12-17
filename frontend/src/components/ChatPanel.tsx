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
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { MessageBubble } from './MessageBubble';
import { TripCards } from './TripCards';
import {
  LOCATION_PROBLEM_TEXT,
  type GeolocationStatus,
  type LocationProblem,
} from '@/hooks/useGeolocation';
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
}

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
  locationStatus: GeolocationStatus;
  locationProblem: LocationProblem | null;
  lowAccuracy: boolean;
  accuracyMetres: number | null;
  manualLabel: string | null;
  onRequestLocation: () => void;
  onClearLocation: () => void;
  harbours: CoastalFeature[];
  onChooseHarbour: (feature: CoastalFeature) => void;
  mode: TripMode | null;
  onModeChange: (mode: TripMode) => void;
  /** Fishing zones from the newest answer, shown as cards beneath it. */
  latestTrip: LatestTrip | null;
  /**
   * Mobile bottom sheet folded down: only quick actions and the composer
   * show. Applied with a `max-lg:` class, so it never hides the desktop panel.
   */
  collapsed?: boolean;
  /** Unfolds the mobile sheet, so a reply shown in the thread is seen. */
  onExpand?: () => void;
  locale?: string;
  restoreDraft?: string | null;
  onDraftRestored?: () => void;
  /** Community controls (share an observation, location sharing). */
  communitySlot?: ReactNode;
}

function HarbourPicker({
  harbours,
  onChoose,
  label,
}: {
  harbours: CoastalFeature[];
  onChoose: (feature: CoastalFeature) => void;
  label: string;
}) {
  const sorted = useMemo(
    () =>
      [...harbours].sort(
        (a, b) =>
          a.properties.state.localeCompare(b.properties.state) ||
          a.properties.name.localeCompare(b.properties.name),
      ),
    [harbours],
  );
  if (sorted.length === 0) {
    return null;
  }
  return (
    <select
      aria-label={label}
      value=""
      onChange={(event) => {
        const feature = sorted.find((entry) => entry.properties.id === event.target.value);
        if (feature) onChoose(feature);
      }}
      className="min-h-11 rounded-lg border border-abyss-600 bg-abyss-950 px-3 text-sm text-foam-100"
    >
      <option value="" disabled>
        {label}
      </option>
      {sorted.map((feature) => (
        <option key={feature.properties.id} value={feature.properties.id}>
          {feature.properties.name} — {feature.properties.state}
        </option>
      ))}
    </select>
  );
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
  locationStatus,
  locationProblem,
  lowAccuracy,
  accuracyMetres,
  manualLabel,
  onRequestLocation,
  onClearLocation,
  harbours,
  onChooseHarbour,
  mode,
  onModeChange,
  latestTrip,
  collapsed = false,
  onExpand,
  locale = 'en',
  restoreDraft = null,
  onDraftRestored,
  communitySlot,
}: ChatPanelProps) {
  const t = uiText(locale);
  const [draft, setDraft] = useState('');
  // The hook hands back the whole line it has built (what was already typed
  // plus what has been heard so far), so dictation adds to a draft.
  const voice = useVoiceInput(locale, (text) => setDraft(text.slice(0, MAX_MESSAGE_LENGTH)));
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
    if (!container) {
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

  const located = location !== null;
  const lastMessage = messages[messages.length - 1];

  const locationBar = (
    <div className="shrink-0 space-y-2 border-b border-abyss-800 bg-abyss-900/50 px-4 py-2.5">
      {located ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-signal-teal/50 bg-signal-teal/10 px-3 text-sm text-signal-teal">
            <span className="h-2 w-2 rounded-full bg-signal-teal" aria-hidden />
            {locationStatus === 'manual' && manualLabel
              ? t('chosenHarbour', { name: manualLabel })
              : `${location.latitude.toFixed(3)}, ${location.longitude.toFixed(3)}`}
          </span>
          <button
            type="button"
            onClick={onClearLocation}
            className="min-h-9 rounded-full px-2 text-sm text-foam-300 underline decoration-dotted underline-offset-2 hover:text-foam-100"
          >
            {t('clear')}
          </button>
          {/* Shore / sea: detected when the backend geometry is clear,
              otherwise the question is asked and the user's answer wins. */}
          <div
            role="radiogroup"
            aria-label={t('modeQuestion')}
            className="ml-auto flex rounded-full border border-abyss-600 p-0.5"
          >
            {(['shore', 'sea'] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={mode === option}
                onClick={() => onModeChange(option)}
                className={`min-h-9 rounded-full px-3 text-sm font-medium transition ${
                  mode === option ? 'bg-signal-teal text-abyss-950' : 'text-foam-300'
                }`}
              >
                {option === 'shore' ? t('modeShore') : t('modeSea')}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-foam-100">{t('locationTitle')}</p>
          <p className="text-sm text-foam-300">
            {locationProblem ? t(LOCATION_PROBLEM_TEXT[locationProblem]) : t('locationExplain')}
          </p>
          <div className="flex flex-wrap gap-2">
            {locationProblem !== 'unsupported' ? (
              <button
                type="button"
                onClick={onRequestLocation}
                disabled={locationStatus === 'locating'}
                className="min-h-11 rounded-lg bg-signal-teal px-4 text-sm font-semibold text-abyss-950 hover:brightness-110 disabled:cursor-wait disabled:opacity-70"
              >
                {locationStatus === 'locating' ? t('locating') : t('useMyLocation')}
              </button>
            ) : null}
            <HarbourPicker
              harbours={harbours}
              onChoose={onChooseHarbour}
              label={t('chooseHarbour')}
            />
          </div>
        </div>
      )}
      {located && mode === null ? (
        <p className="text-sm font-medium text-signal-amber">{t('modeQuestion')}</p>
      ) : null}
      {lowAccuracy && accuracyMetres !== null ? (
        <p className="text-sm text-signal-amber">
          {t('locationLowAccuracy', { n: (accuracyMetres / 1000).toFixed(1) })}
        </p>
      ) : null}
    </div>
  );

  const quickActionButton = (id: QuickActionId, large: boolean) => (
    <button
      key={id}
      type="button"
      disabled={!isReady && QUICK_ACTIONS[id].query !== null}
      onClick={() => runQuickAction(id)}
      className={`flex items-center gap-2.5 rounded-xl border text-left font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
        large
          ? `min-h-14 px-3.5 py-2.5 text-base ${
              id === 'returnShore'
                ? 'border-signal-amber/60 bg-signal-amber/15 text-foam-100 hover:bg-signal-amber/25'
                : 'border-abyss-600 bg-abyss-900/80 text-foam-100 hover:border-signal-teal/60'
            }`
          : 'min-h-11 border-abyss-600 bg-abyss-900/80 px-3 text-sm text-foam-100 hover:border-signal-teal/60'
      }`}
    >
      <span aria-hidden className={large ? 'text-xl' : 'text-base'}>
        {ACTION_ICON[id]}
      </span>
      {t(QUICK_ACTIONS[id].label)}
    </button>
  );

  return (
    <section className="flex h-full min-h-0 flex-col">
      <div className={collapsed ? 'max-lg:hidden' : ''}>
        {locationBar}
        {communitySlot}
      </div>

      {collapsed ? (
        <div className="flex shrink-0 gap-2 overflow-x-auto px-3 py-2 lg:hidden">
          {order.map((id) => (
            <span key={id} className="shrink-0">
              {quickActionButton(id, false)}
            </span>
          ))}
        </div>
      ) : null}

      {
        <div
          ref={scrollRef}
          className={`min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 ${
            collapsed ? 'max-lg:hidden' : ''
          }`}
        >
          {messages.length === 0 && !isSending ? (
            <div className="mx-auto max-w-lg space-y-4 py-2">
              <div>
                <h2 className="text-xl font-semibold text-foam-100">{t('welcomeTitle')}</h2>
                <p className="mt-1 text-base text-foam-300">{t('welcomeHint')}</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                {order.map((id) => quickActionButton(id, true))}
              </div>
            </div>
          ) : (
            messages.map((message, index) => (
              <div key={message.id} className="space-y-3">
                <MessageBubble
                  message={message}
                  question={
                    message.role === 'assistant' ? (messages[index - 1]?.content ?? '') : ''
                  }
                  uiLocale={locale}
                />
                {message === lastMessage && message.role === 'assistant'
                  ? placeOptions(message).map((place) => (
                      <button
                        key={place}
                        type="button"
                        disabled={isSending}
                        onClick={() => onSend(place)}
                        className="mr-2 min-h-11 rounded-lg border border-abyss-600 px-3 text-sm text-foam-100 hover:border-signal-teal/60 disabled:opacity-50"
                      >
                        {place}
                      </button>
                    ))
                  : null}
                {message === lastMessage && message.role === 'assistant' && latestTrip ? (
                  <TripCards
                    zones={latestTrip.zones}
                    seaState={latestTrip.seaState}
                    canRoute={latestTrip.canRoute}
                    selectedPfzId={latestTrip.selectedPfzId}
                    onShowOnMap={latestTrip.onShowOnMap}
                    onCompare={latestTrip.onCompare}
                    locale={locale}
                  />
                ) : null}
              </div>
            ))
          )}

          {isSending ? (
            <div className="flex justify-start" aria-live="polite">
              <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-sm border border-abyss-700 bg-abyss-800/70 px-4 py-3.5">
                {[0, 150, 300].map((delay) => (
                  <span
                    key={delay}
                    className="h-2 w-2 animate-bounce rounded-full bg-foam-300/80"
                    style={{ animationDelay: `${delay}ms` }}
                  />
                ))}
                {progress ? (
                  <span className="ml-1.5 text-sm text-foam-300">{t(PROGRESS_TEXT[progress])}</span>
                ) : null}
              </div>
            </div>
          ) : null}

          {messages.length > 0 && !isSending && lastMessage?.role === 'assistant' ? (
            <div className="space-y-2">
              <p className="text-sm font-medium text-foam-300">{t('askNext')}</p>
              <div className="flex flex-wrap gap-2">
                {followUps.map((id) => quickActionButton(id, false))}
              </div>
            </div>
          ) : null}
        </div>
      }

      {voice.messageKey ? (
        <p className="shrink-0 border-t border-signal-amber/30 bg-signal-amber/10 px-4 py-2 text-sm text-signal-amber">
          {t(voice.messageKey, { lang: chosenLabel })}
        </p>
      ) : null}

      {voice.status === 'listening' ? (
        <p className="flex shrink-0 items-center gap-2 border-t border-signal-teal/30 bg-signal-teal/10 px-4 py-2 text-sm text-signal-teal">
          <span className="h-2 w-2 animate-pulse rounded-full bg-signal-teal" aria-hidden />
          {t('voiceListeningIn', { lang: listeningLabel })}
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="shrink-0 border-t border-signal-coral/30 bg-signal-coral/10 px-4 py-2 text-sm text-signal-coral"
        >
          {error}
        </p>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-abyss-800 bg-abyss-900/60 px-3 py-2.5"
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
            className="max-h-32 min-h-12 flex-1 resize-none rounded-xl border border-abyss-600 bg-abyss-950 px-3.5 py-3 text-base text-foam-100 placeholder:text-foam-300/50 focus:border-signal-teal/70 focus:ring-1 focus:ring-signal-teal/50 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          />
          {micSupported ? (
            <button
              type="button"
              onClick={() => (voice.status === 'listening' ? voice.stop() : voice.start(draft))}
              disabled={!isReady}
              aria-label={voice.status === 'listening' ? t('stopListening') : t('speak')}
              title={voice.status === 'listening' ? t('stopListening') : t('speak')}
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border transition disabled:cursor-not-allowed disabled:opacity-40 ${
                voice.status === 'listening'
                  ? 'animate-pulse border-signal-coral/70 bg-signal-coral/25 text-signal-coral'
                  : 'border-abyss-600 bg-abyss-900 text-foam-100 hover:border-signal-teal/60 hover:text-signal-teal'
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
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-signal-teal text-abyss-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label={t('send')}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-6 w-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              <path d="M4 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </form>
    </section>
  );
}
