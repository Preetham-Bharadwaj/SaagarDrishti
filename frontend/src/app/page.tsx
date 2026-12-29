'use client';

import {
  bearsOnTrip,
  decidesTrip,
  isSevereAlert,
  DEFAULT_SEARCH_RADIUS_KM,
  type AssistantMetadata,
  type Capability,
  type DepartureHarbour,
  type ChatMessage,
  type ChatSession,
  type CoastalFeature,
  type CommunityLayer,
  type CycloneTrack,
  type GeoPoint,
  greatCircleKm,
  type HealthResponse,
  type MarineAlert,
  type OceanField,
  type PfzAdvisory,
  type ProgressStep,
  SAFETY_RULES,
  aboutAnotherVessel,
  dangerAsked,
  dangerGuide,
  dangerOver,
  emergencySpoken,
  levelAsRead,
  readDanger,
  replyToDanger,
  soundsLikeEmergency,
  SUPPORTED_LOCALES,
  type EmergencyPlace,
  safetyLimitation,
  emergencyText,
  withoutConnection,
  type SafetyAlert,
  type SafetyLimitationCode,
  type SafetyMapFeature,
  type SeaReading,
  type TurnFinding,
  type WindField,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  activeNav,
  BottomNav,
  PanelTabs,
  SHEET_HEIGHT,
  SheetHandle,
  type NavTarget,
  type Panel,
  type SheetState,
} from '@/components/AppShell';
import {
  ChatPanel,
  READ_SAVED_QUERY,
  type HarbourChange,
  type LatestTrip,
} from '@/components/ChatPanel';
import { CommunityPanel } from '@/components/CommunityPanel';
import { EmergencyBanner } from '@/components/EmergencyBanner';
import { HarbourInvite } from '@/components/HarbourInvite';
import { Header } from '@/components/Header';
import { LocationDialog, placeLabel } from '@/components/LocationDialog';
import { SafetyPanel } from '@/components/SafetyPanel';
import { SeaStatus, SevereAlert, seaState } from '@/components/SeaStatus';
import { MapPanel } from '@/components/MapPanel';
import { NetNote, OfflineStrip, type GpsNote, type NetState } from '@/components/OfflineStrip';
import { FamilyTripCard } from '@/components/FamilyTripCard';
import { TripPictureCard } from '@/components/TripPictureCard';
import type { OfflineKit } from '@/components/SavedTripCard';
import { PlaceStrip } from '@/components/PlaceStrip';
import type { FetchState } from '@/components/map/LayerPanel';
import {
  DEFAULT_VISIBLE_LAYERS,
  layersForAnswer,
  MAP_LAYERS,
  withLayers,
  type MapLayerId,
} from '@/components/mapLayers';
import {
  alertFeedState,
  type AlertFeedStatus,
  type WarningsAbout,
} from '@/components/SafetyAlerts';
import { spokenAlert } from '@/components/SafetyWatchPanel';
import { TalkButton, VoicePanel } from '@/components/VoicePanel';
import type { ConnectionState } from '@/components/StatusBadge';
import * as api from '@/lib/api';
import { rankPfz } from '@/lib/pfzRanking';
import { uiText, type UiKey } from '@/lib/i18n';
import { silenceAll, speakText, SPEECH_PRIORITY, stopSpeaking } from '@/lib/speech';
import { useAuth } from '@/hooks/useAuth';
import { useFamilyTrip } from '@/hooks/useFamilyTrip';
import { useConnection } from '@/hooks/useConnection';
import { LOCATION_PROBLEM_TEXT, LOW_ACCURACY_METRES, useGeolocation } from '@/hooks/useGeolocation';
import { useMapReference, type MapReference } from '@/hooks/useMapReference';
import { useOfflineTrip } from '@/hooks/useOfflineTrip';
import { useRoutePlanner } from '@/hooks/useRoutePlanner';
import { useSafetyMonitor } from '@/hooks/useSafetyMonitor';
import { useSheetFit } from '@/hooks/useSheetFit';
import { useTripMode } from '@/hooks/useTripMode';
import { useVoiceConversation } from '@/hooks/useVoiceConversation';
import { lookForNewVersion, startOfflineApp } from '@/lib/offlineApp';
import { warningEnded } from '@/lib/offlineTrip';
import { phoneIsInland } from '@/lib/onLand';
import { lastReached } from '@/lib/reach';
import { sameTrip, tripMoved, type TripPlace } from '@/lib/tripPlace';
import type { TurnResult } from '@/lib/voiceConversation';
import {
  currentTrip,
  TRIP_TIMEZONE,
  tripTime,
  withoutDistances,
  type TripContext,
} from '@/lib/tripContext';

/** The warnings themselves, or the reasons of a decision, are what these questions want. */
const ASKED_FOR_WARNINGS: ReadonlySet<Capability> = new Set([
  'CHECK_OFFICIAL_WARNINGS',
  'CHECK_CYCLONE',
  'EXPLAIN_ALERT',
  'EXPLAIN_DECISION',
]);

/** What a voice conversation needs to know of an answer. The words are the chat's own. */
function spokenTurn(question: string, message: ChatMessage): TurnResult {
  const metadata = message.metadata as Partial<AssistantMetadata>;
  const { region, risk, trip, layers } = metadata;
  return {
    kind: 'answer',
    content: message.content,
    locale: metadata.locale ?? 'en',
    place:
      region?.seas.join() ?? metadata.assumedLocation ?? metadata.understanding?.place?.label ?? '',
    emergency: metadata.emergency === true || soundsLikeEmergency(question),
    danger:
      trip?.verdict === 'not_advised' ||
      risk?.level === 'high' ||
      risk?.level === 'severe' ||
      (layers?.alerts ?? []).some(decidesTrip),
    whole: ASKED_FOR_WARNINGS.has(metadata.understanding?.primary ?? 'GENERAL_MARINE_QUERY'),
    options: metadata.clarification?.options ?? [],
  };
}

/** Health carries language-model status that the shared type does not model. */
type HealthWithLanguage = HealthResponse & {
  language?: { enabled: boolean; model: string | null; note: string };
};

/** Marks a lost connection, which is said in the reader's own language. */
const NO_CONNECTION = 'NETWORK_ERROR';
/** How often warnings that could not be read, or are old, are asked for again. */
const ALERT_RETRY_MS = 30_000;

/** Further than this from every harbour, nobody is about to set out from here. */
const INLAND_KM = 50;
/** What the way-back button asks when the phone is not known to be at sea. */
const RETURN_QUERY = 'Route me back to the nearest harbour.';

/** Warnings are read for 250 km around: a boat this far on is still under the same ones. */
const SAME_WARNINGS_KM = 50;

/** Whether warnings read for one place still hold at another. `null` is no place: all India. */
const sameForWarnings = (a: GeoPoint | null, b: GeoPoint | null): boolean =>
  a === b || (a !== null && b !== null && greatCircleKm(a, b) <= SAME_WARNINGS_KM);

/** Nearer than this, the place asked about is the place the trip leaves from. */
const SAME_PLACE_KM = 3;

/**
 * The place an answer is for, when that is not where the user is or leaves
 * from: one named in this question or an earlier one, or the port nearest to
 * somebody inland. It is looked at, and never becomes the user's position.
 */
function viewedFrom(
  position: GeoPoint | null,
  metadata: AssistantMetadata | null | undefined,
): GeoPoint | null {
  const source = metadata?.understanding?.place.source;
  const focus = metadata?.layers?.focus ?? null;
  if (!position || !focus || (source !== 'named' && source !== 'nearest_port')) return null;
  return greatCircleKm(position, focus) > SAME_PLACE_KM ? focus : null;
}

/** The language last picked, for a start with no server to say which it was. */
const LOCALE_KEY = 'saagardrishti.locale';
function storedLocale(): string | null {
  try {
    const code = window.localStorage.getItem(LOCALE_KEY);
    return SUPPORTED_LOCALES.some((entry) => entry.code === code) ? code : null;
  } catch {
    return null;
  }
}

/** The first question to the server may wait this long: a sleeping one wakes slowly. */
const FIRST_ANSWER_MS = 30_000;
/** Answers made on the phone itself. They are no assessment and never move the map. */
const OFFLINE_ID = 'offline-';

/** A code to say in the reader's language. What went wrong inside is not for them. */
function describeError(error: unknown): string {
  if (error instanceof api.ApiRequestError && error.code === NO_CONNECTION) return NO_CONNECTION;
  return error instanceof api.ApiRequestError && error.status === 429 ? 'sendBusy' : 'sendFailed';
}

/** The one thing missing from the map that matters most, as words to show. */
function mapNotice(unread: readonly MapReference[], visible: readonly MapLayerId[]): UiKey | null {
  if (visible.includes('features') && unread.includes('harbours')) return 'mapHarboursUnread';
  if (visible.includes('zones') && unread.includes('lines')) return 'mapLinesUnread';
  if (visible.includes('features') && unread.includes('distances')) return 'mapDistancesUnread';
  return null;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** What the button asks. English: the planner reads this exactly. */
const WHY_WARNED_QUERY = 'Why did I receive this warning?';

const NO_SAFETY_ALERTS: SafetyAlert[] = [];
const NO_SAFETY_FEATURES: SafetyMapFeature[] = [];
// One empty list each, so that the map sees "still nothing" and not a change.
const NO_CYCLONES: CycloneTrack[] = [];
const NO_ALERTS: MarineAlert[] = [];

/** Narrows the free-form metadata column to the assistant shape. */
function readMetadata(message: ChatMessage | undefined): AssistantMetadata | null {
  if (!message || message.role !== 'assistant') {
    return null;
  }
  const metadata = message.metadata;
  return typeof metadata.phase === 'number' && Array.isArray(metadata.trace)
    ? (metadata as unknown as AssistantMetadata)
    : null;
}

export default function HomePage() {
  const [health, setHealth] = useState<HealthWithLanguage | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('checking');
  const [session, setSession] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [alerts, setAlerts] = useState<MarineAlert[]>([]);
  // Whether `alerts` was read for the user's place or is the all-India feed.
  // Only the first may say anything about the sea here.
  const [alertsNear, setAlertsNear] = useState(false);
  const [locale, setLocale] = useState('en');
  // Text handed back to the composer when a send failed, so it is not lost.
  const [failedDraft, setFailedDraft] = useState<string | null>(null);

  const [isSending, setIsSending] = useState(false);
  const [progress, setProgress] = useState<ProgressStep | null>(null);
  const [reading, setReading] = useState<SeaReading | null>(null);
  const [found, setFound] = useState<TurnFinding[]>([]);
  /** The question on its way is about the trip already on the map. */
  const [tripPending, setTripPending] = useState(false);
  // Where in the thread the departure harbour was changed.
  const [harbourChanges, setHarbourChanges] = useState<HarbourChange[]>([]);
  // The question in flight. Only a reply to the newest one is ever shown.
  const [request, setRequest] = useState(0);
  const requestRef = useRef(0);
  const inFlight = useRef<{ controller: AbortController; pendingId: string; text: string } | null>(
    null,
  );
  // A language picked here is the app's, and that of a question which shows none of
  // its own. One plainly typed in another language is answered in that language.
  const [languageChosen, setLanguageChosen] = useState(false);
  const chosenLocale = useRef<string | null>(null);
  const [isLoadingLayers, setIsLoadingLayers] = useState(true);
  const [chatError, setChatError] = useState<string | null>(null);

  const [visibleLayers, setVisibleLayers] = useState<MapLayerId[]>(DEFAULT_VISIBLE_LAYERS);
  // Mobile is map-first: the chat is a bottom sheet, folded until it is used.
  const [sheet, setSheet] = useState<SheetState>('collapsed');
  // What the left column (desktop) or the sheet (phone) shows.
  const [panel, setPanel] = useState<Panel>('ask');
  const [locationOpen, setLocationOpen] = useState(false);
  const closeLocation = useCallback(() => setLocationOpen(false), []);
  // Pulled up by hand, it stays up; opened only to type in, it comes back down
  // so that an answer and its map are seen together.
  const keptOpen = useRef(false);
  const sheetBox = useRef<HTMLElement>(null);
  const handleSheet = useCallback((next: SheetState) => {
    keptOpen.current = next === 'full';
    setSheet(next);
  }, []);
  const setSheetOpen = useCallback((open: boolean) => {
    setSheet((current) => (open ? (current === 'collapsed' ? 'half' : current) : 'collapsed'));
  }, []);
  const [bootAttempt, setBootAttempt] = useState(0);
  // "unavailable" must never read as "no warnings": the feed was not read.
  const [alertStatus, setAlertStatus] = useState<AlertFeedStatus>('loading');
  const [alertsCheckedAt, setAlertsCheckedAt] = useState<string | null>(null);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertAttempt, setAlertAttempt] = useState(0);
  // Where and when the warnings on screen were read.
  const alertsReadFor = useRef<{ place: GeoPoint | null; at: number } | null>(null);
  const [alertsReadAt, setAlertsReadAt] = useState<number | null>(null);
  const [showPlan, setShowPlan] = useState(0);
  // Set just before a recheck nobody asked for, which must not blink.
  const quietRecheckRef = useRef(false);

  // Interactive map: PFZ fetched directly (not via chat), plus tap-to-route state.
  const [readPfz, setReadPfz] = useState<{ for: GeoPoint | null; list: PfzAdvisory[] }>({
    for: null,
    list: [],
  });
  const [pfzUnread, setPfzUnread] = useState(false);
  const [selectedPfzId, setSelectedPfzId] = useState<string | null>(null);
  const [emergency, setEmergency] = useState(false);
  /** Whether a reading lies well inside the land, worked out here while the server is silent. */
  const [inlandFix, setInlandFix] = useState<{ key: string; inland: boolean } | null>(null);
  const [oceanField, setOceanField] = useState<OceanField | null>(null);
  const [fieldState, setFieldState] = useState<FetchState>('idle');
  const [windField, setWindField] = useState<WindField | null>(null);
  const [windState, setWindState] = useState<FetchState>('idle');
  // Layers switched on by hand: an answer may add to the map, never take these.
  const pickedLayers = useRef(new Set<MapLayerId>());
  // Community reports read directly, so a report just shared appears at once.
  const [fetchedCommunity, setFetchedCommunity] = useState<CommunityLayer | null>(null);
  const [communityFailed, setCommunityFailed] = useState(false);
  const [communityRefresh, setCommunityRefresh] = useState(0);

  const t = uiText(locale);
  // Screen readers and browser translation choose a voice and fonts by this.
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const geolocation = useGeolocation();
  const { position, positionForQuestion } = geolocation;
  const {
    features,
    zones,
    unread: mapUnread,
    readHarbours,
    readLines,
    retry: retryMap,
  } = useMapReference(position);
  const tripMode = useTripMode(position, geolocation.status, geolocation.lowAccuracy);
  const { mode } = tripMode;
  const { user, setLocale: persistLocale } = useAuth();
  const watchingRef = useRef(false);
  // What the safety watch found, kept here because the route planner reads it
  // and the watch in turn checks the planned route.
  const [watchedAlerts, setWatchedAlerts] = useState<SafetyAlert[] | null>(null);
  // Which boundary data that check used: a route checked against other data is old.
  const [watchedBoundaries, setWatchedBoundaries] = useState<string | null>(null);

  // Read again whatever is on screen once the server answers again (see `onReturn`).
  const [refreshed, setRefreshed] = useState(0);
  const onReturn = useRef<() => void>(() => undefined);
  /** A chat was opened. Known before the page is drawn again, unlike `session`. */
  const begun = useRef(false);
  const net = useConnection(useCallback(() => onReturn.current(), []));
  const { lose, found: serverFound } = net;
  const [newVersion, setNewVersion] = useState(false);
  useEffect(() => startOfflineApp(() => setNewVersion(true)), []);
  // Fetched while there is a connection, so that it is there when there is none.
  useEffect(() => {
    // Not there: `answerHere` says so.
    const timer = window.setTimeout(
      () => void import('@/lib/offlineChat').catch(() => undefined),
      4_000,
    );
    return () => window.clearTimeout(timer);
  }, []);

  // Keyed on the attempt number so StrictMode's double mount creates one session.
  const bootedAttemptRef = useRef(-1);

  useEffect(() => {
    if (bootedAttemptRef.current === bootAttempt) {
      return;
    }
    bootedAttemptRef.current = bootAttempt;

    async function boot(): Promise<void> {
      setConnection('checking');
      setIsLoadingLayers(true);
      setChatError(null);

      const controller = new AbortController();
      const limit = setTimeout(() => controller.abort(), FIRST_ANSWER_MS);
      try {
        const healthResponse = (await api.getHealth(controller.signal)) as HealthWithLanguage;
        setHealth(healthResponse);
        setConnection(healthResponse.status === 'ok' ? 'online' : 'degraded');

        // The language last picked on this phone, the same with and without internet.
        chosenLocale.current ??= storedLocale();
        // The chat never waits for the map: a boundary list that did not come once
        // kept the whole page on "Connecting…". Each says for itself when it is unread.
        void Promise.all([readHarbours(), readLines()]).finally(() => setIsLoadingLayers(false));
        const newSession = chosenLocale.current
          ? (await api.createSessionWithLocale(chosenLocale.current, controller.signal)).session
          : await api.createSession(controller.signal);

        setSession(newSession);
        begun.current = true;
        // One picked while this was loading, or before a failed try, stands.
        setLocale(chosenLocale.current ?? newSession.locale);
        setMessages((previous) => previous.filter(({ id }) => id.startsWith(OFFLINE_ID)));
        serverFound();
      } catch (error) {
        setConnection('offline');
        setChatError(isAbort(error) ? NO_CONNECTION : describeError(error));
        const known = chosenLocale.current ?? storedLocale();
        if (known) {
          chosenLocale.current = known;
          setLocale(known);
        }
        setIsLoadingLayers(false);
        lose();
      } finally {
        clearTimeout(limit);
      }
    }

    void boot();
  }, [bootAttempt, readHarbours, readLines, lose, serverFound]);

  // Official warnings: near the user when a position is known, otherwise the
  // whole feed, which is only ever shown as an overview of India. A failed read is
  // reported as unavailable, never as "none".
  useEffect(() => {
    const controller = new AbortController();
    // A boat under way re-reads this every kilometre: keep showing the last
    // answer meanwhile instead of blinking.
    const quiet = quietRecheckRef.current;
    quietRecheckRef.current = false;
    if (!watchingRef.current && !quiet) {
      setAlertStatus('loading');
      // What was read for the place before says nothing about this one, and the
      // all-India list is not to stand under a harbour's name while its own is read.
      setAlertsNear(false);
      const before = alertsReadFor.current;
      if (before && !sameForWarnings(before.place, position)) setAlerts(NO_ALERTS);
    }
    void (async () => {
      try {
        const result = position
          ? await api.listAlertsNear(position, 250, controller.signal)
          : await api.listAlerts(controller.signal);
        setAlerts(result.alerts);
        alertsReadFor.current = { place: position, at: Date.now() };
        setAlertsReadAt(Date.now());
        setAlertsNear(position !== null);
        setAlertsCheckedAt(result.feed.checkedAt);
        setAlertStatus(alertFeedState(result.feed, result.alerts.length));
      } catch (error) {
        // A failed recheck leaves what is shown, already marked old or unread.
        const read = alertsReadFor.current;
        const samePlace = read !== null && sameForWarnings(read.place, position);
        if (isAbort(error) || quiet) return;
        if (samePlace && api.isUnreachable(error)) {
          // A lost signal ends no warning: those last read here stay, marked as old.
          setAlertsNear(position !== null);
          setAlertStatus('stale');
        } else {
          setAlerts([]);
          setAlertsNear(false);
          setAlertStatus('unavailable');
        }
      }
    })();
    return () => controller.abort();
  }, [position, bootAttempt, alertAttempt]);

  // The server reads the official feed shortly after it starts, so an early
  // "could not be loaded" or "old" is asked again until it has been read.
  useEffect(() => {
    if (alertStatus !== 'unavailable' && alertStatus !== 'stale') return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      quietRecheckRef.current = true;
      setAlertAttempt((attempt) => attempt + 1);
    }, ALERT_RETRY_MS);
    return () => clearInterval(timer);
  }, [alertStatus]);

  // The newest answer drives the map: its agents decided what is relevant.
  // An answer for a place the user has since left stays in the chat only.
  const answers = useMemo(
    () => messages.filter(({ id }) => !id.startsWith(OFFLINE_ID)),
    [messages],
  );
  const lastAnswer = useMemo(
    () => [...answers].reverse().find((message) => message.role === 'assistant'),
    [answers],
  );
  const [leftBehind, setLeftBehind] = useState<string | null>(null);
  const latestMetadata = useMemo(
    () => (lastAnswer && lastAnswer.id === leftBehind ? null : readMetadata(lastAnswer)),
    [lastAnswer, leftBehind],
  );

  const answerShown = messages.filter(({ role }) => role === 'assistant').at(-1)?.id ?? null;
  useSheetFit(sheetBox, sheet === 'half' && panel === 'ask', answerShown);

  // A chat answer's PFZ wins (the agents chose it); otherwise show what we fetched.
  const answerPfz = latestMetadata?.layers?.pfz;
  const cyclones: CycloneTrack[] = latestMetadata?.layers?.cyclones ?? NO_CYCLONES;
  const answerAlerts = latestMetadata?.layers?.alerts ?? NO_ALERTS;

  // When the browser gave no GPS fix, the agents may have resolved a place
  // named in the question instead (e.g. "fishing near Mangaluru tomorrow") —
  // `layers.focus` carries that point. A real GPS fix always wins.
  const resolvedFocus = latestMetadata?.layers?.focus ?? null;
  // "Is it safe near Kochi?" asked in Mangaluru: show Kochi, but keep the
  // user's own marker, distances and routes where the user really is.
  const viewed = viewedFrom(position, latestMetadata);
  const viewLat = viewed?.latitude ?? null;
  const viewLon = viewed?.longitude ?? null;
  // The same place in the next answer is the same point: nothing is read again.
  const viewPoint = useMemo(
    () => (viewLat === null || viewLon === null ? null : { latitude: viewLat, longitude: viewLon }),
    [viewLat, viewLon],
  );
  const effectiveOrigin = position ?? resolvedFocus;
  // A harbour picked from the list is stated, not measured: drawn like an
  // assumed position, with the harbour's name.
  const isManual = geolocation.status === 'manual';
  const locationIsAssumed = isManual || (position === null && resolvedFocus !== null);

  // Fishing zones read directly, so the map has some to tap before any chat:
  // those off the place being looked at.
  const zonesFor = viewPoint ?? position;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await api.listPfz(zonesFor, controller.signal);
        if (controller.signal.aborted) return;
        setReadPfz({ for: zonesFor, list: result.advisories });
        setPfzUnread(result.availability.state === 'unavailable');
      } catch {
        if (!controller.signal.aborted) setPfzUnread(true);
        // Zones already read stay: each carries its advisory date, and a boat
        // that loses the network at sea still needs to see them.
      }
    })();
    return () => controller.abort();
  }, [zonesFor, bootAttempt, refreshed]);
  // Until the zones have been read for the new place, the old distances go.
  const directPfz = useMemo(
    () => (readPfz.for === zonesFor ? readPfz.list : withoutDistances(readPfz.list)),
    [readPfz, zonesFor],
  );
  const pfz: PfzAdvisory[] = answerPfz?.length ? answerPfz : directPfz;

  // Official warnings for the place being looked at. The user's own stay read
  // beside them, for the red banner and the bell. With no place of one's own known,
  // the place asked about is the only one there is: "Can I go from Jakhau?" once left
  // the Safety tab with snow warnings for Ladakh.
  const focusLat = position ? null : (resolvedFocus?.latitude ?? null);
  const focusLon = position ? null : (resolvedFocus?.longitude ?? null);
  const askedPoint = useMemo(
    () =>
      viewPoint ??
      (focusLat === null || focusLon === null ? null : { latitude: focusLat, longitude: focusLon }),
    [focusLat, focusLon, viewPoint],
  );
  const [viewedAlerts, setViewedAlerts] = useState<{
    for: GeoPoint;
    alerts: MarineAlert[];
    status: AlertFeedStatus;
    checkedAt: string | null;
  } | null>(null);
  useEffect(() => {
    if (!askedPoint) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const { alerts: near, feed } = await api.listAlertsNear(askedPoint, 250, controller.signal);
        if (controller.signal.aborted) return;
        setViewedAlerts({
          for: askedPoint,
          alerts: near,
          status: alertFeedState(feed, near.length),
          checkedAt: feed.checkedAt,
        });
      } catch {
        if (controller.signal.aborted) return;
        // The same place as before: what was read there stays, marked as old.
        setViewedAlerts((before) =>
          before?.for === askedPoint && before.status !== 'unavailable'
            ? { ...before, status: before.alerts.length > 0 ? 'stale' : 'unavailable' }
            : { for: askedPoint, alerts: [], status: 'unavailable', checkedAt: null },
        );
      }
    })();
    return () => controller.abort();
  }, [askedPoint, alertAttempt]);
  const there = viewedAlerts?.for === askedPoint ? viewedAlerts : null;
  const hereAlerts = askedPoint ? (there?.alerts ?? NO_ALERTS) : alerts;
  // With neither, the list is all of India's: an overview, and nobody's own warnings.
  const placeKnown = position !== null || askedPoint !== null;
  // Read before the connection went: real, but newer ones may be missing. An empty list
  // then says nothing at all.
  const sinceLost = (status: AlertFeedStatus, held: number, readAt: number | null) =>
    net.lostSince !== null &&
    (status === 'ok' || status === 'partial') &&
    (readAt ?? 0) <= net.lostSince
      ? held > 0
        ? 'stale'
        : 'unavailable'
      : status;
  const ownStatus: AlertFeedStatus = sinceLost(alertStatus, alerts.length, alertsReadAt);
  const hereStatus: AlertFeedStatus = askedPoint
    ? sinceLost(there?.status ?? 'loading', hereAlerts.length, null)
    : ownStatus;
  const mapAlerts = answerAlerts.length > 0 ? answerAlerts : hereAlerts;

  const overlaysOn = visibleLayers.some(
    (layer) => layer === 'sst' || layer === 'currents' || layer === 'waves',
  );

  const fieldCentre = viewPoint ?? effectiveOrigin;
  // The time the answer is for. The pictures of the sea and the way there are
  // read for the same one, and go back to now with the next answer or harbour.
  const time = useMemo(() => tripTime(latestMetadata), [latestMetadata]);

  // Reading the sea or the wind around a place makes many forecast calls, so
  // only when that picture is actually on.
  useEffect(() => {
    if (!fieldCentre || !overlaysOn) {
      return;
    }
    const controller = new AbortController();
    // Another hour's picture must not stand there while this one is fetched.
    setOceanField(null);
    setFieldState('loading');
    void (async () => {
      try {
        const field = await api.getOceanField(
          fieldCentre,
          DEFAULT_SEARCH_RADIUS_KM,
          controller.signal,
          time.hour,
        );
        if (controller.signal.aborted) return;
        setOceanField(field);
        setFieldState('ready');
      } catch (error) {
        if (!isAbort(error) && !controller.signal.aborted) {
          setOceanField(null);
          setFieldState('failed');
        }
      }
    })();
    return () => controller.abort();
  }, [fieldCentre, overlaysOn, time.hour, refreshed]);

  const windOn = visibleLayers.includes('wind');
  useEffect(() => {
    if (!fieldCentre || !windOn) {
      return;
    }
    const controller = new AbortController();
    setWindField(null);
    setWindState('loading');
    void (async () => {
      try {
        const field = await api.getWindField(fieldCentre, controller.signal, time.hour);
        if (controller.signal.aborted) return;
        setWindField(field);
        setWindState('ready');
      } catch (error) {
        if (!isAbort(error) && !controller.signal.aborted) {
          setWindField(null);
          setWindState('failed');
        }
      }
    })();
    return () => controller.abort();
  }, [fieldCentre, windOn, time.hour, refreshed]);

  // Community layer: read around wherever the map is centred on the user,
  // whenever the layer is on. A failure is shown as "could not load", never
  // as an empty sea.
  const communityOn = visibleLayers.includes('community');
  const originLat = fieldCentre?.latitude ?? null;
  const originLon = fieldCentre?.longitude ?? null;
  // Reports from the last place are not about this one, not even meanwhile.
  useEffect(() => setFetchedCommunity(null), [originLat, originLon]);
  useEffect(() => {
    if (!communityOn || originLat === null || originLon === null) {
      return;
    }
    const centre = { latitude: originLat, longitude: originLon };
    const controller = new AbortController();
    void (async () => {
      try {
        const [reports, activity] = await Promise.all([
          api.listCommunityReportsNear(centre, 25, controller.signal),
          api.listCommunityActivityNear(centre, 25, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setFetchedCommunity({ reports, activity, evidence: null });
        setCommunityFailed(false);
      } catch (error) {
        if (!isAbort(error)) {
          setFetchedCommunity(null);
          setCommunityFailed(true);
        }
      }
    })();
    return () => controller.abort();
  }, [communityOn, originLat, originLon, communityRefresh]);
  const answerCommunity = latestMetadata?.layers?.community ?? null;
  const community = fetchedCommunity ?? answerCommunity;
  const refreshCommunity = useCallback(() => setCommunityRefresh((n) => n + 1), []);
  const handleWithdrawReport = useCallback(
    (reportId: string) => {
      void api
        .withdrawCommunityReport(reportId)
        .catch(() => undefined)
        .finally(refreshCommunity);
    },
    [refreshCommunity],
  );
  const assumedLocationLabel = isManual
    ? geolocation.manualLabel
    : locationIsAssumed
      ? (latestMetadata?.assumedLocation ?? null)
      : null;

  // The map shows what the newest answer is about: its layers come on and those
  // of the question before go, except what was switched on by hand, the trip
  // already drawn, and dangers (see `layersForAnswer`).
  const activatedForMessageId = useRef<string | null>(null);
  const selectedPfzIdRef = useRef(selectedPfzId);
  useEffect(() => {
    selectedPfzIdRef.current = selectedPfzId;
  }, [selectedPfzId]);
  useEffect(() => {
    const lastAssistant = [...answers].reverse().find((message) => message.role === 'assistant');
    const layers = readMetadata(lastAssistant)?.layers;
    if (!lastAssistant || !layers || activatedForMessageId.current === lastAssistant.id) {
      return;
    }
    activatedForMessageId.current = lastAssistant.id;
    const wanted: MapLayerId[] = [];
    if (layers.pfz.length > 0) wanted.push('pfz');
    if (layers.route) wanted.push('route');
    if (layers.cyclones.length > 0) wanted.push('cyclones');
    if (layers.alerts.length > 0) wanted.push('alerts');
    // An answer about other boats switches the community layer on, and the
    // map re-reads it so the freshest reports are drawn.
    if (layers.community) {
      wanted.push('community');
      setCommunityRefresh((n) => n + 1);
    }
    // Layers the question was about ("show the waves"), and boundaries when an
    // area to stay out of is near. Names this map does not
    // have are ignored.
    const asked = readMetadata(lastAssistant)?.map?.layers ?? [];
    wanted.push(...MAP_LAYERS.map((layer) => layer.id).filter((id) => asked.includes(id)));
    const kept: MapLayerId[] = [...pickedLayers.current];
    // A whole sea: the storms, and the trip put away (not dropped) until asked again.
    const wholeSea = readMetadata(lastAssistant)?.region != null;
    if (wholeSea) wanted.push('cyclones');
    else if (selectedPfzIdRef.current) kept.push('pfz', 'route');
    setVisibleLayers((previous) => layersForAnswer(previous, wanted, kept));
  }, [answers]);

  const rankedPfz = useMemo(
    // From where the answer is for, so "zone 1" is the same zone in both.
    () => rankPfz(pfz, fieldCentre, features),
    [pfz, fieldCentre, features],
  );

  const routePlanner = useRoutePlanner({
    geolocation,
    departAt: time.departAt,
    fallbackOrigin: effectiveOrigin,
    harbours: features,
    watched: watchedAlerts,
    boundaryVersion: watchedBoundaries,
  });
  // Asked about again in the chat, or planned again by hand: either way what is
  // on the map is the old trip until the new one arrives.
  const planner = useMemo(
    () => ({ ...routePlanner, loading: routePlanner.loading || tripPending }),
    [routePlanner, tripPending],
  );
  const { toZone, toShore, adopt, leaveFrom, clear: clearRoute } = planner;

  // --- Without a connection -------------------------------------------------
  const offline = net.lost || connection === 'offline';
  const { conversation: talk, talking, ports: talkPorts } = useVoiceConversation(locale, !offline);
  // Another account is another conversation.
  const account = user?.id ?? null;
  useEffect(() => talk.end, [account, talk]);
  const offlineTrip = useOfflineTrip({
    planner: routePlanner,
    features,
    zones,
    advisories: pfz,
    warnings: {
      list: placeKnown ? hereAlerts : NO_ALERTS,
      feed: {
        status: !placeKnown
          ? 'unavailable'
          : hereStatus === 'ok'
            ? 'checked'
            : hereStatus === 'loading'
              ? 'unavailable'
              : hereStatus,
        checkedAt: there ? there.checkedAt : alertsCheckedAt,
      },
    },
    account: user?.id ?? null,
  });
  const { pack, open: openTrip } = offlineTrip;
  const checkRouteAgain = planner.checkAgain;
  const routeShown = planner.assessment !== null && planner.onMap;
  useEffect(() => {
    // Everything on screen is asked for again, each source for itself, and says for
    // itself whether it could be read. A route is only ever offered anew. Nothing that
    // was written, shared or measured meanwhile is sent.
    onReturn.current = () => {
      if (!begun.current) {
        setBootAttempt((attempt) => attempt + 1);
        return;
      }
      setConnection('online');
      setChatError((error) => (error === NO_CONNECTION ? null : error));
      quietRecheckRef.current = alertsReadFor.current !== null;
      setAlertAttempt((attempt) => attempt + 1);
      setRefreshed((count) => count + 1);
      retryMap();
      lookForNewVersion();
      if (routeShown) checkRouteAgain();
    };
  }, [checkRouteAgain, retryMap, routeShown]);

  // One judgement of the trip, read by the chat, the cards, the map, the route
  // panel and the details. It follows the zone chosen and the way there.
  const judged = useMemo(
    () =>
      currentTrip({
        answered: latestMetadata?.trip ?? null,
        ranked: rankedPfz,
        selectedId: selectedPfzId,
        assessment: planner.assessment,
        checking: planner.loading && selectedPfzId !== null,
        outdated: planner.saved || planner.trigger !== null,
        saved: planner.saved,
      }),
    [
      latestMetadata,
      rankedPfz,
      selectedPfzId,
      planner.assessment,
      planner.loading,
      planner.saved,
      planner.trigger,
    ],
  );
  // What was decided with a connection is no go-ahead without one.
  const trip = useMemo(
    () => (judged && offline ? withoutConnection(judged) : judged),
    [judged, offline],
  );
  const showRouteLayer = useCallback(() => {
    setVisibleLayers((previous) => [...new Set([...previous, 'route' as const])]);
  }, []);
  const planForZone = useCallback(
    (advisoryId: string, point: GeoPoint, rank: number | null, origin?: GeoPoint) => {
      setSelectedPfzId(advisoryId);
      showRouteLayer();
      toZone(advisoryId, point, rank, origin);
    },
    [showRouteLayer, toZone],
  );
  // Google-Maps-style auto-routing: as soon as a chat answer resolves a
  // position (GPS or a named place) AND names fishing zones, draw a route to
  // the zone the answer is about — the same thing a manual tap does, just
  // triggered by the question itself rather than a click. Runs once per new
  // assistant message so it never fights a route the user then explores
  // manually. Three answers draw none here: one that carries its own route
  // (which is shown instead), one that recommends no zone, and one about a
  // place the user is not at, where a line from there would be no use.
  const autoRoutedMessageId = useRef<string | null>(null);
  const selectedElsewhere = useRef(false);
  useEffect(() => {
    const lastAssistant = [...answers].reverse().find((message) => message.role === 'assistant');
    if (!lastAssistant || autoRoutedMessageId.current === lastAssistant.id) {
      return;
    }
    autoRoutedMessageId.current = lastAssistant.id;

    const metadata = readMetadata(lastAssistant);
    const focus = metadata?.layers?.focus ?? null;
    const selectedId = metadata?.map?.selectedPfzId ?? null;
    const ownRoute = metadata?.layers?.routeAssessment ?? null;
    const viewing = viewedFrom(position, metadata);
    if (ownRoute) {
      adopt(ownRoute, viewing ?? undefined);
      setSelectedPfzId(selectedId);
      return;
    }
    if (viewing) {
      clearRoute();
      setSelectedPfzId(selectedId);
      selectedElsewhere.current = true;
      return;
    }
    // Back to the user's own sea: a zone off the place asked about before
    // would stand here as "Zone 46 · 702 km".
    if (selectedElsewhere.current) {
      selectedElsewhere.current = false;
      setSelectedPfzId(null);
    }
    const selected = rankPfz(metadata?.layers?.pfz ?? [], focus, features).find(
      (zone) => zone.advisory.id === selectedId,
    );
    if (focus && selected) {
      planForZone(
        selected.advisory.id,
        selected.point,
        selected.rank,
        position ? undefined : focus,
      );
    }
  }, [answers, features, position, planForZone, adopt, clearRoute]);

  // Another harbour, or another coast: the route, the chosen zone and the
  // reading of the sea that were for the old place go with it.
  const tripPlace = useRef<TripPlace | null>(null);
  const geoStatus = geolocation.status;
  useEffect(() => {
    // While looking, what is held is still the old place.
    if (!position || geoStatus === 'locating') return;
    const now = { point: position, status: geoStatus };
    const moved = tripMoved(tripPlace.current, now);
    tripPlace.current = now;
    if (!moved) return;
    clearRoute();
    setSelectedPfzId(null);
    setLeftBehind(lastAnswer?.id ?? null);
  }, [position, geoStatus, clearRoute, lastAnswer]);

  // --- Safety watch ---------------------------------------------------------
  const [speakWarnings, setSpeakWarnings] = useState(false);
  const handleNews = useCallback(
    (news: SafetyAlert[], gaps: SafetyLimitationCode[]) => {
      const wanted: MapLayerId[] = [];
      if (news.some((alert) => alert.hazardClass === 'boundary')) wanted.push('zones');
      if (news.some((alert) => alert.hazardClass === 'community')) wanted.push('community');
      if (news.some((alert) => alert.hazardClass === 'official_warning')) wanted.push('alerts');
      if (wanted.length > 0) {
        setVisibleLayers((previous) => [...new Set([...previous, ...wanted])]);
      }
      // Each alert is read once; it is spoken again only when it is news again. Somebody
      // talking with the app is not looking at it, so they are told as well.
      if (speakWarnings || talk.isActive()) {
        speakText(
          [
            ...news.map((alert) => spokenAlert(alert, locale)),
            ...gaps.map((code) => safetyLimitation(code, locale)),
          ].join(' '),
          locale,
          undefined,
          news.some(({ severity }) => severity === 'extreme' || severity === 'severe')
            ? SPEECH_PRIORITY.critical
            : SPEECH_PRIORITY.safety,
        );
      }
    },
    [locale, speakWarnings, talk],
  );
  const chosenZone = rankedPfz.find((zone) => zone.advisory.id === selectedPfzId)?.point ?? null;
  const watch = useSafetyMonitor({
    geolocation,
    mode,
    destination: chosenZone,
    route: planner.chosen?.plan?.path ?? null,
    onNews: handleNews,
  });
  const monitorId = watch.result?.monitorId ?? null;
  const watchAlerts = watch.running ? (watch.result?.alerts ?? null) : null;
  useEffect(() => setWatchedAlerts(watchAlerts), [watchAlerts]);
  const watchBoundaries = watch.result?.boundaryVersion ?? null;
  useEffect(() => setWatchedBoundaries(watchBoundaries), [watchBoundaries]);
  useEffect(() => {
    watchingRef.current = watch.running;
  }, [watch.running]);
  const handleSpeakingChange = (on: boolean): void => {
    setSpeakWarnings(on);
    silenceAll();
    // Speaking now, inside the tap, is also what lets the browser speak later.
    if (on && watch.result) {
      const unseen = watch.result.alerts.filter((alert) => alert.acknowledgedAt === null);
      speakText(
        unseen.length > 0
          ? unseen.map((alert) => spokenAlert(alert, locale)).join(' ')
          : t('watchActive'),
        locale,
        undefined,
        SPEECH_PRIORITY.safety,
      );
    }
  };

  const handleSelectPfz = useCallback(
    (advisoryId: string, point: GeoPoint) =>
      planForZone(
        advisoryId,
        point,
        rankedPfz.find((zone) => zone.advisory.id === advisoryId)?.rank ?? null,
        // A zone off the place looked at is reached from there.
        viewPoint ?? undefined,
      ),
    [planForZone, rankedPfz, viewPoint],
  );

  const handleNextBest = useCallback(() => {
    const open = rankedPfz.filter((zone) => zone.usable);
    const currentIndex = open.findIndex((zone) => zone.advisory.id === selectedPfzId);
    const next = open[(currentIndex + 1) % open.length];
    if (next) {
      planForZone(next.advisory.id, next.point, next.rank, viewPoint ?? undefined);
    }
  }, [planForZone, rankedPfz, selectedPfzId, viewPoint]);

  const { home, speedKmh, chosen, assessment } = planner;
  // The trip being talked about, in one place (see `TripContext`).
  const context: TripContext = {
    harbourId:
      geolocation.status === 'manual' && home && home.name === geolocation.manualLabel
        ? home.id
        : null,
    place: fieldCentre,
    timezone: TRIP_TIMEZONE,
    ...time,
    zoneId: selectedPfzId,
    routeId: chosen?.id ?? null,
    request,
  };
  const startRequest = useCallback((): number => {
    requestRef.current += 1;
    setRequest(requestRef.current);
    return requestRef.current;
  }, []);
  /** Lets go of the question in flight, and returns its words. */
  const dropRequest = useCallback((): string | null => {
    const waiting = inFlight.current;
    if (!waiting) return null;
    inFlight.current = null;
    startRequest();
    waiting.controller.abort();
    setMessages((previous) => previous.filter(({ id }) => id !== waiting.pendingId));
    setIsSending(false);
    setProgress(null);
    setReading(null);
    setFound([]);
    setTripPending(false);
    return waiting.text;
  }, [startRequest]);
  // "Back to my place": the next question is about it again, whatever was
  // talked about before.
  const ownPlace = useRef(false);
  const handleBackToOwn = useCallback(() => {
    ownPlace.current = true;
    clearRoute();
    setSelectedPfzId(null);
    selectedElsewhere.current = false;
    setLeftBehind(lastAnswer?.id ?? null);
  }, [clearRoute, lastAnswer]);
  /** Whether the trip on screen is the one just asked about. If not it goes now. */
  const settleTrip = useCallback(
    (asked: Extract<TurnFinding, { kind: 'place' }>) => {
      if (asked.trip === null) {
        setTripPending(false);
        return;
      }
      const focus = latestMetadata?.layers?.focus ?? null;
      const answeredFor = latestMetadata?.understanding?.timeWindow?.fromIso ?? null;
      const shown = assessment
        ? { origin: assessment.origin, at: assessment.departAt, mode: assessment.mode }
        : focus && answeredFor
          ? { origin: focus, at: answeredFor, mode: asked.trip }
          : null;
      if (!shown) return;
      const same = sameTrip(shown, asked);
      setTripPending(same && assessment !== null && !planner.saved);
      if (same) return;
      clearRoute();
      setSelectedPfzId(null);
      selectedElsewhere.current = false;
      setLeftBehind(lastAnswer?.id ?? null);
    },
    [assessment, clearRoute, lastAnswer, latestMetadata, planner.saved],
  );
  /** Another harbour, by the user's own words: as if it had been picked from the list. */
  const moveDeparture = useCallback(
    ({ id, name, point }: DepartureHarbour) => {
      clearRoute();
      setSelectedPfzId(null);
      selectedElsewhere.current = false;
      // This answer is for the new harbour, so it is not one left behind.
      tripPlace.current = { point, status: 'manual' };
      geolocation.setManualPosition(point, name);
      leaveFrom({ id, name });
    },
    [clearRoute, geolocation, leaveFrom],
  );
  /** "Is someone in danger right now?" was asked last, and stands open. */
  const dangerOpen = useRef(false);
  /** With no connection: from the saved trip, or that it cannot be known. Never queued. */
  const answerHere = useCallback(
    async (content: string): Promise<TurnResult> => {
      const mine = `${OFFLINE_ID}${Date.now()}`;
      const said = (
        role: 'user' | 'assistant',
        text: string,
        metadata: Partial<AssistantMetadata> = {},
      ): ChatMessage => ({
        id: `${mine}-${role}`,
        sessionId: session?.id ?? OFFLINE_ID,
        role,
        content: text,
        location: null,
        metadata,
        createdAt: new Date().toISOString(),
      });
      if (!talk.isActive()) setSheetOpen(true);
      setPanel('ask');
      setChatError(null);
      stopSpeaking();
      setMessages((previous) => [...previous, said('user', content)]);
      const danger = readDanger(content);
      const told = dangerOpen.current ? replyToDanger(content) : null;
      const active = danger === 'active' || told === 'yes';
      const emergency = active || danger === 'suspected';
      dangerOpen.current = emergency && !active;
      let reply: string;
      let options: string[] = [];
      if (emergency) setEmergency(true);
      if (active) {
        reply = emergencyText(locale, {
          kind: aboutAnotherVessel(content) ? 'other_vessel' : 'unknown',
        });
      } else if (danger === 'suspected') {
        ({ text: reply, options } = dangerAsked(locale));
      } else if (told === 'no') {
        setEmergency(false);
        reply = dangerOver(locale);
      } else if (danger === 'hypothetical') {
        reply = dangerGuide(locale);
      } else {
        try {
          const { answerOffline } = await import('@/lib/offlineChat');
          reply = answerOffline(content, {
            link: net.link,
            lastAt: lastReached() ?? pack?.savedAt ?? null,
            trip: pack,
            locale,
          });
        } catch {
          // Its rules had not been fetched yet when the connection went.
          reply = `${t('offTitle')} ${t('offLive')}`;
        }
      }
      setMessages((previous) => [
        ...previous,
        said('assistant', reply, {
          ...(emergency ? { emergency } : {}),
          ...(options.length > 0
            ? { clarification: { missing: 'danger', question: reply, options } }
            : {}),
        }),
      ]);
      return {
        kind: 'answer',
        content: reply,
        locale,
        place: OFFLINE_ID,
        emergency,
        danger: true,
        whole: true,
        options,
      };
    },
    [locale, net.link, pack, session, setSheetOpen, t, talk],
  );
  /** The newest question, for a voice conversation begun while it is being answered. */
  const newestTurn = useRef<Promise<TurnResult> | null>(null);
  /** Asks, and tells what became of it. A spoken question is not handed back as a draft. */
  const handleSend = useCallback(
    (content: string, placeId?: string, spoken = false): Promise<TurnResult> => {
      if (offline) return answerHere(content);
      if (!session) return Promise.resolve({ kind: 'failed' });
      const mine = startRequest();
      const isNewest = (): boolean => requestRef.current === mine;
      // Talking, the map stays in view: the answer is heard, and shown in the voice panel.
      if (!talk.isActive()) setSheetOpen(true);
      setPanel('ask');
      setChatError(null);
      // Before anything is sent: help must not wait for an answer or a network.
      const told = dangerOpen.current ? replyToDanger(content) : null;
      if (soundsLikeEmergency(content) || told === 'yes') setEmergency(true);
      else if (told === 'no') setEmergency(false);
      dangerOpen.current = readDanger(content) === 'suspected';
      setIsSending(true);
      setProgress(null);
      setReading(null);
      setFound([]);
      // The same words again are about the same trip. For others the server says
      // within a second which place and day they are about.
      const before = messages.filter(({ role }) => role === 'user').at(-1)?.content;
      setTripPending(assessment !== null && !planner.saved && content === before);
      stopSpeaking();

      // Echo the question into the thread straight away. A turn can take the
      // better part of a minute, and the composer has already been cleared by
      // the time this runs — without the echo the fisherman watches their own
      // question disappear and has nothing on screen but a row of dots.
      const pendingId = `pending-${Date.now()}`;
      const pending: ChatMessage = {
        id: pendingId,
        sessionId: session.id,
        role: 'user',
        content,
        location: position ?? null,
        metadata: {},
        createdAt: new Date().toISOString(),
      };
      setMessages((previous) => [...previous, pending]);
      const controller = new AbortController();
      inFlight.current = { controller, pendingId, text: content };

      const ask = async (sessionId: string) => {
        const fix = await positionForQuestion();
        return api.sendMessage(
          {
            sessionId,
            content,
            locale,
            ...(fix.position ? { location: fix.position } : {}),
            context: {
              ...(fix.position
                ? { locationSource: fix.status === 'manual' ? 'manual' : 'gps' }
                : {}),
              ...(fix.locatedAt ? { locatedAt: fix.locatedAt } : {}),
              ...(fix.accuracyMetres !== null ? { accuracyM: fix.accuracyMetres } : {}),
              ...(fix.manualLabel ? { harbourName: fix.manualLabel } : {}),
              ...(ownPlace.current ? { ownPlace: true } : {}),
              ...(placeId ? { placeId } : {}),
              ...(mode ? { mode } : {}),
              ...(selectedPfzId ? { selectedPfzId } : {}),
              ...(monitorId ? { monitorId } : {}),
              ...(home ? { homeHarbourId: home.id } : {}),
              ...(speedKmh ? { speedKmh } : {}),
              ...(chosen && assessment
                ? {
                    route: {
                      destinationType: chosen.destination.type,
                      destinationId: chosen.destination.id,
                      destination: chosen.destination.point,
                      origin: assessment.origin,
                      mode: assessment.mode,
                      assessedAt: assessment.assessedAt,
                      waveM: chosen.worst.waveM,
                      windKmh: chosen.worst.gustKmh ?? chosen.worst.windKmh,
                    },
                  }
                : {}),
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              languageChosen,
            },
          },
          (step) => {
            if (!isNewest()) return;
            setProgress(step);
            talk.progress();
          },
          {
            signal: controller.signal,
            onReading: (figures) => {
              if (isNewest()) setReading(figures);
            },
            onFound: (item) => {
              if (!isNewest()) return;
              setFound((previous) => [...previous.filter(({ kind }) => kind !== item.kind), item]);
              if (item.kind === 'place') settleTrip(item);
            },
          },
        );
      };
      const turn = ask(session.id)
        .catch(async (error: unknown) => {
          // This browser no longer owns the chat: it expired, or somebody
          // signed in or out in another tab. The question still deserves an
          // answer, in a new conversation.
          if (!isNewest() || !(error instanceof api.ApiRequestError) || error.status !== 404) {
            throw error;
          }
          const { session: fresh } = await api.createSessionWithLocale(locale);
          setSession(fresh);
          setMessages([pending]);
          return ask(fresh.id);
        })
        .then((result): TurnResult => {
          if (!isNewest()) return { kind: 'dropped' };
          ownPlace.current = false;
          // With something to show on the map, the two share the screen.
          const drawn = result.assistantMessage.metadata as Partial<AssistantMetadata>;
          // "Leave from Malpe instead." The answer that says so is already for there.
          if (drawn.departure) moveDeparture(drawn.departure);
          if (talk.isActive() && drawn.understanding?.primary === 'COMPARE_PFZ') {
            // What was asked for is the comparison, and that is in the chat.
            setSheet('full');
          } else {
            // Opened only to type in, it always comes back down: the map stays in view.
            const share = !keptOpen.current;
            setSheet((current) => {
              // Read out while talking, so there it stays as it is, folded.
              if (talk.isActive())
                return share && Boolean(drawn.layers?.focus) && current === 'full'
                  ? 'collapsed'
                  : current;
              // Folded away while it was waited for: an answer is never left unseen.
              if (current === 'collapsed') return 'half';
              return share && current === 'full' ? 'half' : current;
            });
          }
          // Swap the echo for the stored message, which carries the real id.
          setMessages((previous) => [
            ...previous.filter((message) => message.id !== pendingId),
            result.userMessage,
            result.assistantMessage,
          ]);
          dangerOpen.current = drawn.clarification?.missing === 'danger';
          return spokenTurn(content, result.assistantMessage);
        })
        .catch((error: unknown): TurnResult => {
          if (!isNewest()) return { kind: 'dropped' };
          // The whole turn is one transaction, so a failure stored nothing.
          // Drop the echo and hand the words back rather than leaving a
          // question in the thread that the server never kept.
          setMessages((previous) => previous.filter((message) => message.id !== pendingId));
          if (!spoken) setFailedDraft(content);
          setChatError(describeError(error));
          return { kind: 'failed' };
        })
        .finally(() => {
          if (!isNewest()) return;
          inFlight.current = null;
          newestTurn.current = null;
          setIsSending(false);
          setTripPending(false);
        });
      newestTurn.current = turn;
      return turn;
    },
    [
      answerHere,
      assessment,
      chosen,
      home,
      languageChosen,
      locale,
      mode,
      monitorId,
      offline,
      position,
      positionForQuestion,
      selectedPfzId,
      session,
      speedKmh,
      setSheetOpen,
      settleTrip,
      messages,
      moveDeparture,
      planner.saved,
      startRequest,
      talk,
    ],
  );
  /** Typed or tapped. While a conversation is open its answer is read out as well. */
  const ask = useCallback(
    (content: string, placeId?: string): void => {
      const turn = handleSend(content, placeId);
      if (talk.isActive()) talk.follow(turn);
    },
    [handleSend, talk],
  );
  talkPorts.current = {
    // What was said last is what is asked, whatever is still on its way.
    send: (text) => {
      dropRequest();
      return handleSend(text, undefined, true);
    },
    cancel: () => void dropRequest(),
    showEmergency: () => setEmergency(true),
    // Never where the boat is: whether this phone is on it has not been checked yet.
    emergencyWords: (language, said) =>
      readDanger(said) === 'suspected' ? dangerAsked(language).text : emergencySpoken(language),
    showMap: () => setSheet('collapsed'),
  };
  const [focusBox, setFocusBox] = useState(0);
  const handleTalk = useCallback(() => {
    keptOpen.current = false;
    setPanel('ask');
    setSheet('collapsed');
    talk.start(newestTurn.current);
  }, [talk]);

  const handleReturnToShore = useCallback(() => {
    // A phone that is not known to be at sea has no way back to draw. The answer asks
    // where the boat is; it never plans a trip out instead.
    if (mode !== 'sea' || offline) {
      ask(RETURN_QUERY);
      return;
    }
    setSelectedPfzId(null);
    showRouteLayer();
    // On a phone, fold the sheet so the map and the cards are seen.
    setSheetOpen(false);
    toShore();
  }, [ask, mode, offline, showRouteLayer, toShore, setSheetOpen]);

  // The language is how things are said, never what is talked about: the chat,
  // the trip, the map and a question on its way all stay. The next question
  // carries the new language to the same conversation.
  const handleLocaleChange = useCallback(
    (next: string) => {
      chosenLocale.current = next;
      setLocale(next);
      setLanguageChosen(true);
      try {
        window.localStorage.setItem(LOCALE_KEY, next);
      } catch {
        // Private mode: it holds for this visit.
      }

      // Signed in: remember the choice for future visits and devices.
      if (user) {
        void persistLocale(next).catch(() => undefined);
      }
    },
    [persistLocale, user],
  );

  // What the map could not be drawn with, by name. Not for a layer that is off,
  // and not beside the notice that nothing at all can be reached.
  const mapError = offline ? null : mapNotice(mapUnread, visibleLayers);

  const toggleLayer = useCallback(
    (layer: MapLayerId) => {
      const on = !visibleLayers.includes(layer);
      if (on) pickedLayers.current.add(layer);
      else pickedLayers.current.delete(layer);
      const next = on
        ? withLayers(visibleLayers, [layer])
        : visibleLayers.filter((item) => item !== layer);
      // Two pictures of one sea are not both kept.
      for (const picked of pickedLayers.current) {
        if (!next.includes(picked)) pickedLayers.current.delete(picked);
      }
      setVisibleLayers(next);
    },
    [visibleLayers],
  );

  // From the map button a refusal would go unseen, so the dialog that explains
  // it, and lists the harbours to pick instead, opens with it.
  const { requestPosition, problem: locationProblem } = geolocation;
  const askedFromMap = useRef(false);
  const handleLocateFromMap = useCallback(() => {
    askedFromMap.current = true;
    requestPosition();
  }, [requestPosition]);
  useEffect(() => {
    if (geoStatus === 'locating' || !askedFromMap.current) return;
    askedFromMap.current = false;
    if (locationProblem) setLocationOpen(true);
  }, [geoStatus, locationProblem]);

  // On a phone an opened map panel and the conversation do not share the screen.
  const handleMapExpand = useCallback(() => {
    if (window.matchMedia?.('(max-width: 1023px)').matches) setSheet('collapsed');
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedPfzId(null);
    clearRoute();
  }, [clearRoute]);

  const handleChooseHarbour = useCallback(
    (feature: CoastalFeature) => {
      const [longitude, latitude] = feature.geometry.coordinates;
      const { name } = feature.properties;
      const same = geolocation.status === 'manual' && geolocation.manualLabel === name;
      geolocation.setManualPosition({ latitude, longitude }, name);
      leaveFrom(feature.properties);
      if (same) return;
      // Everything for the old harbour goes now, not once the new one is read.
      // A question on its way was asked from there: its words are handed back.
      const unanswered = dropRequest();
      if (unanswered) setFailedDraft(unanswered);
      clearRoute();
      setSelectedPfzId(null);
      setLeftBehind(lastAnswer?.id ?? null);
      const after = [...messages].reverse().find(({ id }) => !id.startsWith('pending-'))?.id;
      if (after) {
        setHarbourChanges((previous) => [
          ...previous.filter((change) => change.after !== after),
          { after, name },
        ]);
      }
    },
    [clearRoute, dropRequest, geolocation, lastAnswer, leaveFrom, messages],
  );

  // Trip cards for the newest answer's own fishing zones.
  const answerRanked = useMemo(
    () => rankPfz(answerPfz ?? [], fieldCentre, features),
    [answerPfz, fieldCentre, features],
  );
  // The ways checked since this answer, so that comparing the zones can give their hours.
  const [checkedWays, setCheckedWays] = useState<{ of: string; km: Record<string, number> }>({
    of: '',
    km: {},
  });
  const waysOf = `${lastAnswer?.id ?? ''}|${originLat}|${originLon}|${time.departAt ?? ''}`;
  const checkedWay = planner.chosen;
  useEffect(() => {
    const { id, type } = checkedWay?.destination ?? {};
    const km = checkedWay?.plan?.totalDistanceKm;
    if (planner.loading || planner.saved || type !== 'fishing_zone' || !id || !km) return;
    setCheckedWays((previous) => ({
      of: waysOf,
      km: { ...(previous.of === waysOf ? previous.km : {}), [id]: km },
    }));
  }, [checkedWay, planner.loading, planner.saved, waysOf]);
  // Someone told to stay ashore is not shown where to go, unless they asked.
  const staysAshore =
    (latestMetadata?.risk?.level === 'high' || latestMetadata?.risk?.level === 'severe') &&
    latestMetadata.understanding?.primary === 'CHECK_FISHING_CONDITIONS';
  const latestTrip: LatestTrip | null =
    answerRanked.length > 0 && !staysAshore
      ? {
          zones: answerRanked,
          trip,
          // Said under the answer only when the route has changed what it told.
          news:
            trip !== null &&
            trip.route !== latestMetadata?.trip?.route &&
            (trip.route === 'insufficient_evidence' || trip.route === 'excluded'),
          day: time.hour,
          seaState: levelAsRead(latestMetadata?.risk),
          canRoute: effectiveOrigin !== null,
          selectedPfzId,
          speedKmh,
          way:
            planner.chosen?.plan && planner.chosen.destination.id !== null
              ? {
                  zoneId: planner.chosen.destination.id,
                  km: planner.chosen.plan.totalDistanceKm,
                }
              : null,
          ways: checkedWays.of === waysOf ? checkedWays.km : {},
          onShowOnMap: (advisoryId, point) => {
            setVisibleLayers((previous) => [
              ...new Set([...previous, 'pfz' as const, 'route' as const]),
            ]);
            handleSelectPfz(advisoryId, point);
            // On a phone, fold the sheet so the route is actually visible.
            setSheetOpen(false);
          },
          onCompare: () =>
            setVisibleLayers((previous) => [...new Set([...previous, 'pfz' as const])]),
        }
      : null;

  // A running watch knows more than the official feed: count what it found.
  // The bell is the user's own place, or the one asked about while none is known. The
  // all-India list is never counted: "13" beside a bell reads as 13 for this boat.
  const ownAlerts = position ? alerts : askedPoint ? hereAlerts : NO_ALERTS;
  const groupedWarnings = new Set(ownAlerts.filter(bearsOnTrip).map((alert) => alert.headline))
    .size;
  const warningCritical = (watchedAlerts ?? ownAlerts.filter(decidesTrip)).some(
    (alert) => alert.severity === 'extreme' || alert.severity === 'severe',
  );

  // Read out to rescuers, so only a measurement that is still recent.
  const measured = geolocation.live ?? {
    point: position,
    at: geolocation.locatedAt,
  };
  const recentFix =
    emergency &&
    measured.at !== null &&
    Date.now() - Date.parse(measured.at) <= SAFETY_RULES.positionMaxAgeMs
      ? measured.point
      : null;

  // The server knows whether the phone is on land. Until it has said so the banner gives
  // the numbers alone. With no connection the phone looks at the coast it carries: well
  // inside the land its reading is left out, and otherwise given with its own warning.
  const emergencyWords = messages.filter(({ role }) => role === 'user').at(-1)?.content ?? '';
  const serverSilent = !latestMetadata?.emergencyPlace && (offline || chatError !== null);
  const fixKey = recentFix && serverSilent ? `${recentFix.latitude},${recentFix.longitude}` : null;
  useEffect(() => {
    if (!fixKey) return;
    let wanted = true;
    const [latitude, longitude] = fixKey.split(',').map(Number) as [number, number];
    void phoneIsInland({ latitude, longitude }).then((inland) => {
      if (wanted) setInlandFix({ key: fixKey, inland });
    });
    return () => {
      wanted = false;
    };
  }, [fixKey]);
  const emergencyKind =
    latestMetadata?.emergencyPlace ??
    (fixKey !== null && inlandFix?.key === fixKey && !inlandFix.inland ? 'phone' : 'unknown');
  const emergencyPlace: EmergencyPlace = aboutAnotherVessel(emergencyWords)
    ? { kind: 'other_vessel' }
    : recentFix && emergencyKind === 'phone'
      ? { kind: 'phone', ...recentFix, accuracyM: geolocation.accuracyMetres }
      : { kind: 'unknown' };

  // Without a connection the saved trip can still be asked about.
  const isReady = offline || session !== null;
  const englishOnly = health?.language ? !health.language.enabled : false;

  // The sea in a few words, from readings already made by code.
  const placedAlerts = position && alertsNear ? alerts : [];
  // A severe warning where the boat is stays up while another coast is asked about.
  const nearbyAlerts = [
    ...new Map(
      // A land warning is listed in Safety; it is no danger at sea.
      [...placedAlerts, ...(askedPoint ? hereAlerts : []), ...answerAlerts]
        .filter((alert) => bearsOnTrip(alert) && !warningEnded(alert))
        .map((alert) => [alert.id, alert]),
    ).values(),
  ];
  const sea = seaState({
    risk: latestMetadata?.risk ?? null,
    feed: hereStatus,
    official: latestMetadata?.safety?.officialWarnings ?? null,
    nearbyAlerts,
    watchAlerts: watchedAlerts,
    checking: isSending,
  });
  const severeAlerts = nearbyAlerts.filter((alert) => decidesTrip(alert) && isSevereAlert(alert));
  const severeCount = new Set(severeAlerts.map((alert) => alert.headline)).size;
  const bellStatus = position ? ownStatus : hereStatus;
  const warningCount = watchedAlerts
    ? watchedAlerts.length
    : placeKnown && (bellStatus === 'ok' || (bellStatus !== 'loading' && groupedWarnings > 0))
      ? groupedWarnings
      : null;
  const hasOfficialBoundary = zones.some((zone) => zone.kind === 'international_boundary');
  const watchControls = {
    watch,
    manualLabel: geolocation.manualLabel,
    accuracyMetres: geolocation.live?.accuracyM ?? null,
    locationProblem: geolocation.watchProblem
      ? LOCATION_PROBLEM_TEXT[geolocation.watchProblem]
      : null,
    speaking: speakWarnings,
    onSpeakingChange: handleSpeakingChange,
    onAskWhy: () => ask(WHY_WARNED_QUERY),
    onReturnToShore: handleReturnToShore,
  };

  // The map goes to each answer that has something to show on it.
  const region = latestMetadata?.region ?? null;
  const answerKey =
    latestMetadata?.layers?.focus || latestMetadata?.layers?.pfz.length || region
      ? (lastAnswer?.id ?? null)
      : null;

  const place = placeLabel(
    t,
    geolocation.status,
    geolocation.manualLabel,
    position !== null,
    features,
  );

  // Far from the sea, or not located: nothing is "near" until a harbour is picked.
  const inland = useMemo(() => {
    if (geoStatus === 'locating' || geoStatus === 'manual' || features.length === 0) return null;
    if (!position) return [];
    if (mode !== 'shore') return null;
    const nearest = features
      .map((feature) => {
        const [longitude, latitude] = feature.geometry.coordinates;
        return { feature, km: greatCircleKm(position, { latitude, longitude }) };
      })
      .sort((a, b) => a.km - b.km)
      .slice(0, 3);
    return (nearest[0]?.km ?? 0) > INLAND_KM ? nearest : null;
  }, [features, geoStatus, mode, position]);

  const openPanel = (next: Panel): void => {
    setPanel(next);
    setSheet((current) => (current === 'collapsed' ? 'half' : current));
    if (next === 'community') {
      setVisibleLayers((previous) => [...new Set([...previous, 'community' as const])]);
    }
  };
  const handleNav = (target: NavTarget): void => {
    if (target === 'map') setSheet('collapsed');
    else openPanel(target);
  };

  const handleOpenTrip = useCallback(() => {
    if (!openTrip()) return;
    setSelectedPfzId(null);
    setVisibleLayers((previous) => [
      ...new Set([...previous, 'pfz' as const, 'route' as const, 'zones' as const]),
    ]);
    setSheet('collapsed');
    setShowPlan((count) => count + 1);
  }, [openTrip]);
  const offlineKit: OfflineKit = {
    offline,
    pack,
    open: offlineTrip.isOpen,
    saving: offlineTrip.saving,
    trouble: offlineTrip.trouble,
    onSave: () => void offlineTrip.save(),
    onOpen: handleOpenTrip,
    onRemove: offlineTrip.remove,
  };
  const netState: NetState = offline
    ? 'offline'
    : net.justBack && planner.loading
      ? 'updating'
      : net.link === 'weak'
        ? 'weak'
        : 'online';
  // Nothing read since the page opened: the warnings kept with the trip are the last known.
  const fromPack = offline && alertsReadAt === null && pack !== null && pack.warnings.checkedAt;
  const savedWarning = useMemo(() => {
    if (!offline) return null;
    const known = fromPack ? pack.warnings.list : placeKnown ? hereAlerts : NO_ALERTS;
    const worst = known
      .filter((alert) => bearsOnTrip(alert) && !warningEnded(alert))
      .sort((a, b) => Number(isSevereAlert(b)) - Number(isSevereAlert(a)))[0];
    return worst
      ? { alert: worst, readAt: fromPack ? pack.warnings.checkedAt : alertsCheckedAt }
      : null;
  }, [alertsCheckedAt, fromPack, hereAlerts, offline, pack, placeKnown]);
  const gpsNote = ((): GpsNote => {
    const { live, locatedAt, accuracyMetres, status, manualLabel, problem } = geolocation;
    const at = live?.at ?? locatedAt;
    if (status === 'manual' && manualLabel && !live) return { kind: 'harbour', name: manualLabel };
    if (!at || (!live && status !== 'granted')) {
      return { kind: 'none', problem: problem ? LOCATION_PROBLEM_TEXT[problem] : null };
    }
    const accuracyM = Math.ceil(live?.accuracyM ?? accuracyMetres ?? 0);
    const old = Date.now() - Date.parse(at) > SAFETY_RULES.positionMaxAgeMs;
    return {
      kind: old ? 'old' : accuracyM > LOW_ACCURACY_METRES ? 'poor' : 'fix',
      at,
      accuracyM,
    };
  })();
  // What the map is drawn with when the lists themselves could not be read.
  const mapFeatures = useMemo(
    () =>
      features.length > 0 || !offlineTrip.isOpen || !pack?.harbour ? features : [pack.harbour],
    [features, offlineTrip.isOpen, pack],
  );
  const mapZones = zones.length > 0 || !offlineTrip.isOpen || !pack ? zones : pack.boundaries;

  const nearestHarbour = useCallback(
    (at: GeoPoint) =>
      features
        .map((feature) => {
          const [longitude, latitude] = feature.geometry.coordinates;
          return { feature, km: greatCircleKm(at, { latitude, longitude }) };
        })
        .sort((a, b) => a.km - b.km)[0],
    [features],
  );
  // "Tell my family": the harbour left from, and the zone chosen, if any.
  const family = useFamilyTrip();
  const familyHarbour = (() => {
    const at = viewPoint ?? position ?? resolvedFocus;
    const near = at && nearestHarbour(at);
    if (!near || near.km > INLAND_KM) return null;
    const [longitude, latitude] = near.feature.geometry.coordinates;
    return { name: near.feature.properties.name, point: { latitude, longitude } };
  })();
  const familyZone = rankedPfz.find((zone) => zone.advisory.id === selectedPfzId)?.point ?? null;
  // The harbour at the place looked at, for "Leave from here".
  const viewedHarbour = useMemo(() => {
    const at = viewPoint ?? (position === null ? resolvedFocus : null);
    const near = at && nearestHarbour(at);
    return near && near.km <= SAME_PLACE_KM ? near.feature : null;
  }, [nearestHarbour, position, resolvedFocus, viewPoint]);
  // The coast whose official bulletin is offered. From far inland there is none.
  const coast = useMemo(() => {
    const at = viewPoint ?? position ?? resolvedFocus;
    const near = at && nearestHarbour(at);
    return near && near.km <= 300 ? near.feature.properties.state : null;
  }, [nearestHarbour, position, resolvedFocus, viewPoint]);
  const placeAsked = latestMetadata?.understanding?.place;
  const viewing =
    placeAsked?.source === 'named' && (viewPoint !== null || position === null)
      ? (latestMetadata?.assumedLocation ?? placeAsked.label)?.split(',')[0]
      : null;
  // Whose warnings the Safety tab shows, so that they are never taken for another place's.
  const warningsAbout: WarningsAbout = fromPack
    ? { name: pack.harbour?.properties.name ?? null }
    : askedPoint
      ? { name: viewing ?? latestMetadata?.assumedLocation?.split(',')[0] ?? null }
      : position
        ? { name: isManual ? geolocation.manualLabel : null }
        : 'india';

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page">
      <Header
        locale={locale}
        onLocaleChange={handleLocaleChange}
        englishOnly={englishOnly}
        locationStatus={geolocation.status}
        locationLabel={place.long}
        locationShort={place.short}
        onOpenLocation={() => setLocationOpen(true)}
        warningCount={warningCount}
        warningCritical={warningCritical}
        onOpenWarnings={() => openPanel('safety')}
        net={netState}
      />
      {locationOpen ? (
        <LocationDialog
          locale={locale}
          harbours={features}
          status={geolocation.status}
          problem={geolocation.problem}
          located={position !== null}
          lowAccuracy={geolocation.lowAccuracy}
          accuracyMetres={geolocation.accuracyMetres}
          mode={tripMode.mode}
          onModeChange={tripMode.setMode}
          onUseGps={geolocation.requestPosition}
          position={position}
          onChoose={handleChooseHarbour}
          onAsk={({ id, name, district, state }) =>
            ask(`Can I go fishing near ${[name, district, state].filter(Boolean).join(', ')}?`, id)
          }
          onClear={geolocation.clearPosition}
          onClose={closeLocation}
        />
      ) : null}

      {emergency ? (
        <EmergencyBanner
          place={emergencyPlace}
          locale={locale}
          onClose={() => setEmergency(false)}
        />
      ) : null}

      {offline ? (
        <OfflineStrip
          link={net.link}
          lastAt={lastReached() ?? pack?.savedAt ?? null}
          warning={savedWarning}
          gps={gpsNote}
          hasTrip={pack !== null}
          tripOpen={offlineTrip.isOpen}
          onEmergency={() => setEmergency(true)}
          onOpenTrip={handleOpenTrip}
          onRetry={() => (session ? net.tryNow() : setBootAttempt((attempt) => attempt + 1))}
          locale={locale}
        />
      ) : net.justBack ? (
        <NetNote text={t(planner.loading && planner.saved ? 'netUpdating' : 'offBack')} />
      ) : net.link === 'weak' ? (
        <NetNote text={t('offWeak')} />
      ) : newVersion ? (
        <NetNote
          text={t('offNewVersion')}
          action={{ label: t('offReload'), onClick: () => window.location.reload() }}
        />
      ) : null}

      {family.state === 'due' || family.state === 'late' || family.state === 'ashore' ? (
        <NetNote
          text={t(family.state === 'ashore' ? 'famAskShore' : 'famAsk')}
          action={{ label: t('safetyTitle'), onClick: () => openPanel('safety') }}
        />
      ) : null}

      {severeAlerts[0] ? (
        <SevereAlert
          alert={severeAlerts[0]}
          count={severeCount}
          locale={locale}
          onMore={() => openPanel('safety')}
        />
      ) : null}

      {/*
        Desktop: ~40% conversation, ~60% map. Phone: the map first, with the
        conversation (or Community, or Safety) as a sheet that is folded,
        half or full, and a bottom bar to move between them.
      */}
      <main className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(380px,40fr)_minmax(0,60fr)]">
        <aside
          ref={sheetBox}
          className={`relative z-[1500] order-2 flex min-h-0 flex-col rounded-t-2xl phone-compact bg-page shadow-[0_-10px_30px_rgb(18_62_80/0.16)] max-lg:-mt-5 lg:order-1 lg:rounded-none lg:border-r lg:border-line lg:shadow-none ${SHEET_HEIGHT[sheet]}`}
        >
          <SheetHandle locale={locale} sheet={sheet} onChange={handleSheet} />
          <div className="flex shrink-0 flex-col gap-2 px-3 pb-1 max-lg:gap-1.5 lg:px-4 lg:pt-3">
            <PanelTabs
              locale={locale}
              panel={panel}
              onSelect={openPanel}
              safetyBadge={warningCount}
            />
            <SeaStatus
              state={sea}
              day={time.hour}
              trip={trip}
              updating={tripPending}
              locale={locale}
              watch={watch.state}
              onOpenSafety={() => openPanel('safety')}
            />
            {viewing && !emergency ? (
              <PlaceStrip
                viewing={viewing}
                leaving={position ? place.long : null}
                onLeaveHere={() =>
                  viewedHarbour ? handleChooseHarbour(viewedHarbour) : setLocationOpen(true)
                }
                onBack={handleBackToOwn}
                locale={locale}
              />
            ) : null}
            {/* While talking the map needs the room, and an answer asks when it has to. */}
            {inland && messages.length === 0 && panel === 'ask' && !talking ? (
              <HarbourInvite
                nearest={inland}
                onChoose={handleChooseHarbour}
                onOther={() => setLocationOpen(true)}
                locale={locale}
              />
            ) : null}
          </div>

          <div
            className={`min-h-0 flex-1 ${
              // Folded on a phone, the composer is always there to ask with.
              panel === 'ask' ? '' : sheet === 'collapsed' ? 'lg:hidden' : 'hidden'
            }`}
          >
            <ChatPanel
              messages={messages}
              isSending={isSending}
              progress={progress}
              reading={reading}
              found={found}
              ownPlace={position ? place.long : null}
              harbourChanges={harbourChanges}
              isReady={isReady}
              error={
                chatError === NO_CONNECTION
                  ? // The banner above already says it.
                    offline
                    ? null
                    : t('offlineNotice')
                  : chatError && t(chatError as 'sendFailed' | 'sendBusy')
              }
              onSend={ask}
              onReturnToShore={handleReturnToShore}
              onRequestLocation={geolocation.requestPosition}
              onChoosePlace={() => setLocationOpen(true)}
              location={position}
              mode={tripMode.mode}
              latestTrip={latestTrip}
              collapsed={sheet === 'collapsed'}
              onUnfold={() => setSheetOpen(true)}
              locale={locale}
              restoreDraft={failedDraft}
              onDraftRestored={() => setFailedDraft(null)}
              offline={offline ? { hasTrip: pack !== null, onOpenTrip: handleOpenTrip } : null}
              onComposerFocus={() => {
                talk.pause();
                if (window.matchMedia('(max-width: 1023px)').matches) setSheet('full');
              }}
              onTyping={talk.pause}
              talkButton={
                <TalkButton
                  conversation={talk}
                  locale={locale}
                  ready={isReady}
                  onStart={handleTalk}
                />
              }
              talking={talking}
              focusBox={focusBox}
            />
          </div>
          {/* Mounted while hidden, so what they read is ready when opened. */}
          <div
            className={`min-h-0 flex-1 overflow-y-auto px-4 py-3 ${
              panel === 'community' && sheet !== 'collapsed' ? '' : 'hidden'
            } ${panel === 'community' ? 'lg:block' : ''}`}
          >
            <CommunityPanel
              locale={locale}
              community={community}
              failed={communityFailed}
              hasPlace={effectiveOrigin !== null}
              signedIn={user !== null}
              position={position}
              hasGps={geolocation.status === 'granted'}
              accuracyMetres={geolocation.accuracyMetres}
              onChanged={() => {
                setVisibleLayers((previous) => [...new Set([...previous, 'community' as const])]);
                refreshCommunity();
              }}
              onWithdrawReport={handleWithdrawReport}
            />
          </div>
          <div
            className={`min-h-0 flex-1 overflow-y-auto px-4 py-3 ${
              panel === 'safety' && sheet !== 'collapsed' ? '' : 'hidden'
            } ${panel === 'safety' ? 'lg:block' : ''}`}
          >
            <SafetyPanel
              locale={locale}
              alerts={fromPack ? pack.warnings.list : mapAlerts}
              // Warnings from an answer say nothing about what the feed left out.
              status={
                fromPack
                  ? pack.warnings.list.length > 0
                    ? 'stale'
                    : 'unavailable'
                  : answerAlerts.length > 0 &&
                      (hereStatus === 'loading' || hereStatus === 'unavailable')
                    ? offline
                      ? 'stale'
                      : 'ok'
                    : hereStatus
              }
              checkedAt={fromPack || (there ? there.checkedAt : alertsCheckedAt)}
              about={warningsAbout}
              onChoosePlace={() => setLocationOpen(true)}
              onUseGps={handleLocateFromMap}
              watchOpen={alertsOpen}
              onWatchOpenChange={setAlertsOpen}
              onRetry={() => setAlertAttempt((attempt) => attempt + 1)}
              controls={watchControls}
              hasOfficialBoundary={hasOfficialBoundary}
              coast={coast}
              onEmergency={() => setEmergency(true)}
              family={
                <FamilyTripCard
                  kit={family}
                  harbour={familyHarbour?.name ?? null}
                  zone={familyZone}
                  locale={locale}
                />
              }
              picture={
                <TripPictureCard
                  harbour={familyHarbour}
                  backBy={family.trip && family.state !== 'home' ? family.trip.backBy : null}
                  locale={locale}
                />
              }
            />
          </div>
          {/* Under every panel: whoever is listened to can always see it and end it. */}
          {talking ? (
            <div className="shrink-0 px-3 pt-1 pb-2 lg:px-4">
              <VoicePanel
                conversation={talk}
                onEmergency={() => setEmergency(true)}
                locale={locale}
                progress={progress}
                hasTrip={pack !== null}
                onAsk={ask}
                onReadSaved={() => ask(READ_SAVED_QUERY)}
                onLocaleChange={handleLocaleChange}
                onType={() => {
                  talk.end();
                  setFocusBox((count) => count + 1);
                }}
              />
              {/* Beside the message box on a wider screen, and that is away here. */}
              <p className="mt-1.5 px-2 text-xs leading-snug text-muted lg:hidden">
                ⚠ {t('safetyDisclaimer')}
              </p>
            </div>
          ) : null}
        </aside>

        <div className="order-1 min-h-0 flex-1 phone-compact lg:order-2">
          <MapPanel
            features={mapFeatures}
            userLocation={geolocation.live?.point ?? effectiveOrigin}
            accuracyM={geolocation.live?.accuracyM ?? geolocation.accuracyMetres}
            safetyAlerts={watchedAlerts ?? NO_SAFETY_ALERTS}
            safetyFeatures={(watch.running && watch.result?.mapFeatures) || NO_SAFETY_FEATURES}
            viewPoint={viewPoint}
            viewedName={viewing ?? null}
            locationIsAssumed={locationIsAssumed}
            assumedLocationLabel={assumedLocationLabel}
            locale={locale}
            covered={sheet !== 'collapsed'}
            hidden={sheet === 'full'}
            emergency={emergency}
            rankedPfz={rankedPfz}
            pfzUnread={pfzUnread}
            selectedPfzId={context.zoneId}
            trip={trip}
            hour={context.hour}
            atHarbour={context.harbourId}
            onExpand={handleMapExpand}
            onSelectPfz={handleSelectPfz}
            onClearSelection={handleClearSelection}
            alerts={mapAlerts}
            alertStatus={hereStatus}
            zones={mapZones}
            askedBoundary={latestMetadata?.map?.boundary ?? null}
            cyclones={cyclones}
            region={region}
            oceanField={oceanField}
            fieldState={fieldState}
            windField={windField}
            windState={windState}
            answerKey={answerKey}
            planner={planner}
            onNextBest={handleNextBest}
            watching={watch.running}
            onOpenWatch={() => {
              setAlertsOpen(true);
              openPanel('safety');
            }}
            visibleLayers={visibleLayers}
            onToggleLayer={toggleLayer}
            isLoading={isLoadingLayers}
            error={mapError && t(mapError)}
            onRetry={retryMap}
            onRequestLocation={handleLocateFromMap}
            community={community}
            communityFailed={communityFailed}
            onWithdrawReport={handleWithdrawReport}
            offline={offlineKit}
            attempt={refreshed}
            showPlan={showPlan}
          />
        </div>
      </main>
      <BottomNav
        locale={locale}
        active={activeNav(panel, sheet)}
        onSelect={handleNav}
        safetyBadge={warningCount}
      />
    </div>
  );
}
