'use client';

import {
  MAX_MESSAGE_LENGTH,
  type AssistantMetadata,
  type Capability,
  type ChatMessage,
  type Clarification,
  type CoastalFeature,
  type GeoPoint,
  type ProgressStep,
  type RiskLevel,
  type SeaReading,
  type TurnFinding,
  type TripAssessment,
} from '@saagardrishti/shared';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { FoundSoFar } from './FoundSoFar';
import { MessageBubble } from './MessageBubble';
import { TripCards } from './TripCards';
import type { GeolocationStatus, LocationProblem } from '@/hooks/useGeolocation';
import type { TripMode } from '@/hooks/useTripMode';
import { uiText, type Translate, type UiKey } from '@/lib/i18n';
import { QUESTION_MOST_PX } from '@/hooks/useSheetFit';
import { nextActions, type ActionId } from '@/lib/followUps';
import { PROGRESS_TEXT } from '@/lib/i18nAssistant';
import type { RankedPfz } from '@/lib/pfzRanking';

/** Places the assistant offered when it had to ask which one was meant. */
function placeOptions(message: ChatMessage): string[] {
  const { clarification } = message.metadata as { clarification?: Clarification | null };
  return clarification?.options ?? [];
}

const isEmergency = ({ metadata }: ChatMessage): boolean =>
  (metadata as Partial<AssistantMetadata>).emergency === true;

type QuickActionId = ActionId;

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
  goToday: { label: 'qaGoToday', query: 'Can I go fishing today?' },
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
  tomorrow: { label: 'nxTomorrow', query: 'What about tomorrow?' },
  bestTime: { label: 'nxBestTime', query: 'What is the best time to go fishing?' },
  why: { label: 'nxWhy', query: 'Why?' },
  waves: { label: 'nxWaves', query: 'How are the waves?' },
  wind: { label: 'nxWind', query: 'How is the wind?' },
  howLong: { label: 'nxHowLong', query: 'How long will it take to get there?' },
  whenBack: { label: 'nxReturn', query: 'When should I be back?' },
  compare: { label: 'nxCompare', query: 'Compare the fishing zones.' },
};

/** Answered on the phone, from what was saved (`offlineChat.ts`). */
export const READ_SAVED_QUERY = 'Show my saved trip.';

/** A tapped button is shown as it was labelled, not as the English it sends. */
const LABEL_OF = new Map<string, UiKey>([
  ...Object.values(QUICK_ACTIONS).map(({ label, query }) => [query, label] as const),
  ['Why did I receive this warning?', 'watchWhy'],
  [READ_SAVED_QUERY, 'voiceReadSaved'],
]);
function asAsked(message: ChatMessage, t: Translate): ChatMessage {
  const label = message.role === 'user' ? LABEL_OF.get(message.content) : undefined;
  return label ? { ...message, content: t(label) } : message;
}

/** What each button asks for, so that "Ask next" never offers what was just answered. */
const ACTION_CAPABILITY: Partial<Record<QuickActionId, Capability>> = {
  findZones: 'FIND_PFZ',
  goToday: 'CHECK_FISHING_CONDITIONS',
  returnShore: 'RETURN_TO_SHORE',
  nearbyFishers: 'FIND_NEARBY_FISHERMEN',
  warnings: 'CHECK_OFFICIAL_WARNINGS',
  restricted: 'CHECK_BOUNDARY',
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
  tomorrow: '📅',
  bestTime: '🕒',
  why: '❓',
  waves: '🌊',
  wind: '💨',
  howLong: '⏱️',
  whenBack: '⚓',
  compare: '⚖️',
};

export interface LatestTrip {
  zones: RankedPfz[];
  trip?: TripAssessment | null;
  /** The route has been looked at since the answer was written. */
  news?: boolean;
  /** The day the answer is for, when that is not today. */
  day?: string | null;
  seaState: RiskLevel | null;
  canRoute: boolean;
  selectedPfzId: string | null;
  onShowOnMap: (advisoryId: string, point: GeoPoint) => void;
  onCompare: () => void;
  /** The boat speed set in the route planner, for the trip-time line. */
  speedKmh?: number | null;
  /** The checked way by sea that is drawn, and the zone it goes to. */
  way?: { zoneId: string; km: number } | null;
  /** Km by sea of every zone whose way was checked for this answer. */
  ways?: Readonly<Record<string, number>>;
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

function lastAnswer(messages: ChatMessage[]): Partial<AssistantMetadata> | undefined {
  const answer = [...messages].reverse().find((message) => message.role === 'assistant');
  return answer?.metadata as Partial<AssistantMetadata> | undefined;
}

/** What the phone can offer when the answer needs to know where the boat is. */
function positionActions(message: ChatMessage): NonNullable<Clarification['actions']> {
  const { clarification } = message.metadata as { clarification?: Clarification | null };
  return clarification?.actions ?? [];
}

const NO_CHANGES: HarbourChange[] = [];
const NOTHING_FOUND: TurnFinding[] = [];

/** Below this height a thread shows an answer, or the question above it, not both. */
const ROOM_FOR_BOTH_PX = 190;

/** After this long, say plainly that a source is slow, rather than spin. */
const SLOW_MS = 20_000;

/** A change of harbour in the thread. What stands above it is for the old one. */
export interface HarbourChange {
  after: string;
  name: string;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  isSending: boolean;
  /** What the backend is doing for the question in flight. */
  progress?: ProgressStep | null;
  /** The forecast, already read while the rest is being checked. */
  reading?: SeaReading | null;
  /** What else is settled so far: place and day, zones, warnings. */
  found?: TurnFinding[];
  /** The user's own place in words, for a finding that is about it. */
  ownPlace?: string | null;
  /** Where the departure harbour was changed, after which message. */
  harbourChanges?: HarbourChange[];
  isReady: boolean;
  error: string | null;
  onSend: (content: string) => void;
  /** Planned straight away, without waiting for an answer to be written. */
  onReturnToShore: () => void;
  location: GeoPoint | null;
  mode: TripMode | null;
  /*
   * Location is chosen from the header (LocationDialog), and offered here only when
   * an answer needs it. The others are accepted, unused, so older callers compile.
   */
  locationStatus?: GeolocationStatus;
  locationProblem?: LocationProblem | null;
  lowAccuracy?: boolean;
  accuracyMetres?: number | null;
  manualLabel?: string | null;
  onRequestLocation?: () => void;
  /** Opens the dialog where a harbour or a place can be picked instead. */
  onChoosePlace?: () => void;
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
  /** Opens the folded sheet, to read on where the conversation was left. */
  onUnfold?: () => void;
  locale?: string;
  restoreDraft?: string | null;
  onDraftRestored?: () => void;
  /** Unused: community controls now live in the Community panel. */
  communitySlot?: ReactNode;
  /** On a phone, typing opens the sheet fully so the keyboard cannot cover the thread. */
  onComposerFocus?: () => void;
  /** Something is being typed. */
  onTyping?: () => void;
  /** "Talk to SaagarDrishti", above the message box: the one microphone on this screen. */
  talkButton?: ReactNode;
  /** A voice conversation is open: it has the microphone, and on a phone the box's place. */
  talking?: boolean;
  /** Raised to put the cursor in the message box. */
  focusBox?: number;
  /** No connection: only the saved trip can be asked about, and only that is offered. */
  offline?: { hasTrip: boolean; onOpenTrip: () => void } | null;
}

export function ChatPanel({
  messages,
  isSending,
  progress = null,
  reading = null,
  found = NOTHING_FOUND,
  ownPlace = null,
  harbourChanges = NO_CHANGES,
  isReady,
  error,
  onSend,
  onReturnToShore,
  onRequestLocation,
  onChoosePlace,
  location,
  mode,
  latestTrip,
  collapsed = false,
  onUnfold,
  locale = 'en',
  restoreDraft = null,
  onDraftRestored,
  onComposerFocus,
  onTyping,
  talkButton = null,
  talking = false,
  focusBox = 0,
  offline = null,
}: ChatPanelProps) {
  const t = uiText(locale);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusBox > 0) inputRef.current?.focus();
  }, [focusBox]);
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
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (restoreDraft) {
      setDraft(restoreDraft);
      onDraftRestored?.();
    }
  }, [restoreDraft, onDraftRestored]);

  // A new question stands at the top of the thread, with what is being read
  // below it, and its answer comes in under it: whoever reads sees what was asked.
  // Only a long question, or a very low sheet, gives the top to the answer. It is kept there while the sheet changes size
  // and the cards below arrive, until a hand scrolls; after that nothing moves.
  const scrolledByHand = useRef(false);
  const newest = messages.at(-1);
  useEffect(() => {
    const container = scrollRef.current;
    // The welcome screen starts at its top, with its greeting in view.
    if (!container || !newest) return;
    if (newest.role === 'user') scrolledByHand.current = false;
    const place = (): void => {
      if (scrolledByHand.current || container.clientHeight === 0) return;
      const last = (role: 'user' | 'assistant') =>
        [...container.querySelectorAll<HTMLElement>(`[data-role="${role}"]`)].at(-1);
      const question = last('user');
      const answer = newest.role === 'assistant' ? last('assistant') : undefined;
      const answerFirst =
        answer !== undefined &&
        (container.clientHeight < ROOM_FOR_BOTH_PX ||
          (question?.offsetHeight ?? 0) > Math.min(QUESTION_MOST_PX, container.clientHeight / 3));
      const top = answerFirst ? answer : (question ?? answer);
      if (!top) return;
      container.scrollTop +=
        top.getBoundingClientRect().top - container.getBoundingClientRect().top - 8;
    };
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const watcher = new ResizeObserver(place);
    watcher.observe(container);
    for (const child of container.children) watcher.observe(child);
    return () => watcher.disconnect();
  }, [newest, isSending]);
  const byHand = (): void => {
    scrolledByHand.current = true;
  };

  const canSend = isReady && !isSending && draft.trim().length > 0;
  const order = ORDER[mode ?? 'unknown'];
  const lastQuestion = [...messages].reverse().find((message) => message.role === 'user');
  const newestAnswer = lastAnswer(messages);
  const answered = newestAnswer?.understanding?.primary ?? null;
  const followUps = (offline ? [] : nextActions(newestAnswer, mode === 'sea', order))
    .filter(
      (id) =>
        QUICK_ACTIONS[id].query !== lastQuestion?.content && ACTION_CAPABILITY[id] !== answered,
    )
    .slice(0, 3);

  function submit(content: string): void {
    const trimmed = content.trim();
    if (!isReady || isSending || trimmed.length === 0) {
      return;
    }
    onSend(trimmed);
    setDraft('');
    // The phone's keyboard takes half the screen, where the answer and the map belong.
    if (window.matchMedia?.('(max-width: 1023px)').matches) inputRef.current?.blur();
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
        className={`flex min-w-0 gap-1.5 rounded-2xl border p-2.5 max-sm:min-h-16 max-sm:items-center sm:min-h-24 sm:flex-col sm:items-start sm:p-3.5 text-left shadow-soft transition disabled:cursor-not-allowed disabled:opacity-50 ${
          urgent
            ? 'border-caution bg-caution-soft hover:border-caution-ink col-span-2'
            : 'border-line bg-surface hover:border-ocean'
        }`}
      >
        <span
          aria-hidden
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xl max-sm:h-8 max-sm:w-8 max-sm:text-lg ${
            urgent ? 'bg-white' : 'bg-ocean-soft'
          }`}
        >
          {ACTION_ICON[id]}
        </span>
        <span className="max-w-full min-w-0 text-base leading-snug font-semibold break-words text-ink max-sm:text-sm">
          {t(card.title)}
        </span>
        <span className="text-sm text-muted max-sm:hidden">{t(card.desc)}</span>
      </button>
    );
  };

  return (
    <section className="flex h-full min-h-0 flex-col">
      {/* Once there is an answer, its map matters more than what else to ask. */}
      {collapsed && messages.length === 0 && !offline && !talking ? (
        <div className="flex shrink-0 gap-2 no-scrollbar overflow-x-auto px-3 pt-1 pb-2 lg:hidden">
          {order.slice(0, 4).map((id) => quickActionButton(id))}
        </div>
      ) : null}

      {/* Folded, the conversation is still there: its last lines, one tap away. */}
      {collapsed && messages.length > 0 && !talking && onUnfold ? (
        <button
          type="button"
          data-last-words
          onClick={onUnfold}
          aria-label={t('sheetExpand')}
          className="mx-3 mb-1 flex shrink-0 items-center gap-2 rounded-2xl bg-ocean-soft px-3 py-1.5 text-left lg:hidden"
        >
          <span className="min-w-0 flex-1 text-[13px] leading-snug">
            {lastQuestion ? (
              <span className="block truncate text-muted">{asAsked(lastQuestion, t).content}</span>
            ) : null}
            {lastMessage?.role === 'assistant' ? (
              <span className="block truncate font-medium text-ink">{lastMessage.content}</span>
            ) : null}
          </span>
          <span aria-hidden className="text-ocean">
            ▴
          </span>
        </button>
      ) : null}

      <div
        ref={scrollRef}
        data-thread
        onWheel={byHand}
        onTouchMove={byHand}
        onKeyDown={(event) => {
          if (/^(Arrow|Page|Home|End)/.test(event.key)) byHand();
        }}
        // The scrollbar itself, not something in the thread.
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) byHand();
        }}
        className={`min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 [overflow-anchor:none] max-lg:space-y-3 max-lg:pt-1 max-lg:pb-2 ${
          collapsed ? 'max-lg:hidden' : ''
        }`}
      >
        {messages.length === 0 && !isSending && offline ? (
          <div className="mx-auto max-w-xl space-y-3 py-2">
            <p className="text-base text-ink">{t(offline.hasTrip ? 'offChatNote' : 'ocNoTrip')}</p>
            {offline.hasTrip ? (
              <button
                type="button"
                onClick={offline.onOpenTrip}
                className="min-h-11 rounded-full bg-ocean px-4 text-sm font-semibold text-white"
              >
                {t('offOpen')}
              </button>
            ) : null}
          </div>
        ) : messages.length === 0 && !isSending ? (
          <div className="mx-auto max-w-xl space-y-4 py-2 max-lg:space-y-3 max-lg:py-0">
            <div>
              <h2 className="text-2xl leading-snug font-bold text-ink max-sm:text-lg">
                {t('welcomeHello')}
              </h2>
              <p className="mt-1.5 text-base text-muted max-sm:hidden">{t('welcomeSub')}</p>
            </div>
            {mode === 'sea' ? (
              <p className="rounded-xl bg-caution-soft px-3 py-2 text-sm font-medium text-caution-ink">
                {t('wAtSeaNote')}
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-2.5">
              {(mode === 'sea' ? WELCOME_SEA : WELCOME_SHORE).map(welcomeCard)}
            </div>
            <details className="group">
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-medium text-ocean-dark">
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
                message={asAsked(message, t)}
                question={message.role === 'assistant' ? (messages[index - 1]?.content ?? '') : ''}
                uiLocale={locale}
                trip={message === lastMessage ? (latestTrip?.trip ?? null) : null}
              />
              {message === lastMessage && message.role === 'assistant' ? (
                <div data-choices className="flex flex-wrap gap-2">
                  {placeOptions(message).map((place) => (
                    <button
                      key={place}
                      type="button"
                      disabled={isSending}
                      onClick={() => onSend(place)}
                      className="min-h-11 rounded-full border border-ocean/40 bg-ocean-soft px-4 text-sm font-medium text-ocean-dark hover:border-ocean disabled:opacity-50"
                    >
                      {isEmergency(message) ? null : <span aria-hidden>⚓ </span>}
                      {place}
                    </button>
                  ))}
                  {positionActions(message).map((action) => (
                    <button
                      key={action}
                      type="button"
                      onClick={action === 'locate' ? onRequestLocation : onChoosePlace}
                      className="min-h-11 rounded-full border border-ocean/40 bg-ocean-soft px-4 text-sm font-medium text-ocean-dark hover:border-ocean"
                    >
                      <span aria-hidden>{action === 'locate' ? '📍 ' : '🗺️ '}</span>
                      {t(action === 'locate' ? 'askUpdateLocation' : 'askChoosePlace')}
                    </button>
                  ))}
                </div>
              ) : null}
              {/* The reasons for a decision are words: its zones were shown with it. */}
              {message === lastMessage &&
              message.role === 'assistant' &&
              answered !== 'EXPLAIN_DECISION' &&
              latestTrip ? (
                <TripCards
                  zones={latestTrip.zones}
                  trip={latestTrip.trip ?? null}
                  news={latestTrip.news ?? false}
                  day={latestTrip.day ?? null}
                  seaState={latestTrip.seaState}
                  canRoute={latestTrip.canRoute}
                  selectedPfzId={latestTrip.selectedPfzId}
                  onShowOnMap={latestTrip.onShowOnMap}
                  onCompare={latestTrip.onCompare}
                  compare={answered === 'COMPARE_PFZ'}
                  speedKmh={latestTrip.speedKmh ?? null}
                  way={latestTrip.way ?? null}
                  {...(latestTrip.ways ? { ways: latestTrip.ways } : {})}
                  locale={locale}
                />
              ) : null}
              {harbourChanges
                .filter(({ after }) => after === message.id)
                .map(({ name }) => (
                  <p
                    key={name}
                    role="status"
                    className="flex items-center gap-3 text-center text-sm font-medium text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line"
                  >
                    <span>
                      <span aria-hidden>⚓ </span>
                      {t('harbourChanged', { name })}
                    </span>
                  </p>
                ))}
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
              {/* One line: what the server says it is doing now, and nothing it did not report. */}
              <p className="text-base font-medium text-ink">
                {t(progress ? PROGRESS_TEXT[progress] : 'loadGeneral')}
              </p>
              <FoundSoFar
                found={found}
                reading={reading}
                ownPlace={ownPlace}
                locale={locale}
                t={t}
              />
              {slow ? <p className="text-sm text-muted">{t('loadSlow')}</p> : null}
            </div>
          </div>
        ) : null}

        {error && !isSending ? (
          <FoundSoFar
            found={found}
            reading={reading}
            ownPlace={ownPlace}
            stopped
            locale={locale}
            t={t}
          />
        ) : null}

        {followUps.length > 0 && !isSending && lastMessage?.role === 'assistant' ? (
          <div className="space-y-2 pt-1">
            <p className="text-sm font-medium text-muted">{t('askNext')}</p>
            <div className="flex flex-wrap gap-2">
              {followUps.map((id) => quickActionButton(id))}
            </div>
          </div>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="mx-3 mb-1 shrink-0 rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger-ink lg:mx-4"
        >
          {error}
        </p>
      ) : null}

      <form
        onSubmit={handleSubmit}
        className={`shrink-0 px-3 pt-1 pb-2 lg:px-4 lg:pt-2 lg:pb-3 max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:items-end max-lg:gap-x-2 max-lg:pb-1.5 ${talking ? 'max-lg:hidden' : 'max-lg:grid'}`}
      >
        {talking ? null : talkButton}
        <div className="flex items-end gap-1.5 rounded-3xl border border-line bg-surface p-1.5 shadow-float focus-within:border-ocean max-lg:p-0.5 max-lg:shadow-soft">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value.slice(0, MAX_MESSAGE_LENGTH));
              onTyping?.();
            }}
            onKeyDown={handleKeyDown}
            onFocus={onComposerFocus}
            rows={1}
            placeholder={
              offline ? t('offAskHint') : isReady ? t('placeholderSea') : t('connecting')
            }
            disabled={!isReady}
            aria-label={t('ask')}
            className="max-h-36 min-h-11 flex-1 resize-none bg-transparent px-3 py-2.5 text-base text-ink placeholder:text-muted/80 placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap max-sm:placeholder:text-[0.9rem] focus-visible:outline-none! disabled:cursor-not-allowed disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!canSend}
            // With nothing typed the microphone beside it is the one to press.
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ocean text-white transition hover:bg-ocean-dark disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted max-lg:disabled:hidden"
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
        <p className="mt-1.5 px-2 text-xs leading-snug text-muted lg:mt-2 max-lg:order-4 max-lg:col-span-2 max-lg:mt-1 max-lg:text-[11px] max-lg:leading-tight">
          ⚠ {t('safetyDisclaimer')}
        </p>
      </form>
    </section>
  );
}
