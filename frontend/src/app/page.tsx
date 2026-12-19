'use client';

import {
  DEFAULT_SEARCH_RADIUS_KM,
  type AssistantMetadata,
  type ChatMessage,
  type ChatSession,
  type CoastalFeature,
  type CommunityLayer,
  type CycloneTrack,
  type GeoPoint,
  type HealthResponse,
  type MarineAlert,
  type OceanField,
  type PfzAdvisory,
  type ProgressStep,
  SAFETY_RULES,
  soundsLikeEmergency,
  type SafetyAlert,
  type SafetyMapFeature,
} from '@saagardrishti/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  activeNav,
  BottomNav,
  PanelTabs,
  SheetHandle,
  type NavTarget,
  type Panel,
  type SheetState,
} from '@/components/AppShell';
import { ChatPanel, type LatestTrip } from '@/components/ChatPanel';
import { CommunityPanel } from '@/components/CommunityPanel';
import { EmergencyBanner } from '@/components/EmergencyBanner';
import { Header } from '@/components/Header';
import { LocationDialog, placeLabel } from '@/components/LocationDialog';
import { SafetyPanel } from '@/components/SafetyPanel';
import { SeaStatus, SevereAlert, seaState } from '@/components/SeaStatus';
import { MapPanel } from '@/components/MapPanel';
import { DEFAULT_VISIBLE_LAYERS, MAP_LAYERS, type MapLayerId } from '@/components/mapLayers';
import { alertFeedState, type AlertFeedStatus } from '@/components/SafetyAlerts';
import { spokenAlert } from '@/components/SafetyWatchPanel';
import type { ConnectionState } from '@/components/StatusBadge';
import * as api from '@/lib/api';
import { rankPfz } from '@/lib/pfzRanking';
import { uiText } from '@/lib/i18n';
import { speakText, stopSpeaking } from '@/lib/speech';
import { useAuth } from '@/hooks/useAuth';
import { LOCATION_PROBLEM_TEXT, useGeolocation } from '@/hooks/useGeolocation';
import { useRoutePlanner } from '@/hooks/useRoutePlanner';
import { useSafetyMonitor } from '@/hooks/useSafetyMonitor';
import { useTripMode } from '@/hooks/useTripMode';

/** Health carries language-model status that the shared type does not model. */
type HealthWithLanguage = HealthResponse & {
  language?: { enabled: boolean; model: string | null; note: string };
};

/** Marks a lost connection, which is said in the reader's own language. */
const NO_CONNECTION = 'NETWORK_ERROR';
/** How often warnings that could not be read, or are old, are asked for again. */
const ALERT_RETRY_MS = 30_000;

/** True when an answer is for a named place, or the port nearest an inland user. */
function isElsewhere(metadata: AssistantMetadata | null | undefined): boolean {
  const source = metadata?.understanding?.place.source;
  return source === 'named' || source === 'nearest_port';
}

function describeError(error: unknown): string {
  if (error instanceof api.ApiRequestError && error.code === NO_CONNECTION) return NO_CONNECTION;
  if (error instanceof api.ApiRequestError || error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong.';
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** What the button asks. English: the planner reads this exactly. */
const WHY_WARNED_QUERY = 'Why did I receive this warning?';

const NO_SAFETY_ALERTS: SafetyAlert[] = [];
const NO_SAFETY_FEATURES: SafetyMapFeature[] = [];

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
  const [features, setFeatures] = useState<CoastalFeature[]>([]);
  const [zones, setZones] = useState<api.ZoneGeometry[]>([]);
  const [alerts, setAlerts] = useState<MarineAlert[]>([]);
  // Whether `alerts` was read for the user's place or is the all-India feed.
  // Only the first may say anything about the sea here.
  const [alertsNear, setAlertsNear] = useState(false);
  const [locale, setLocale] = useState('en');
  // Text handed back to the composer when a send failed, so it is not lost.
  const [failedDraft, setFailedDraft] = useState<string | null>(null);

  const [isSending, setIsSending] = useState(false);
  const [progress, setProgress] = useState<ProgressStep | null>(null);
  // A language picked here is the one to answer in, whatever is typed.
  const [languageChosen, setLanguageChosen] = useState(false);
  const [isLoadingLayers, setIsLoadingLayers] = useState(true);
  const [chatError, setChatError] = useState<string | null>(null);
  const [layerError, setLayerError] = useState<string | null>(null);

  const [visibleLayers, setVisibleLayers] = useState<MapLayerId[]>(DEFAULT_VISIBLE_LAYERS);
  // Mobile is map-first: the chat is a bottom sheet, folded until it is used.
  const [sheet, setSheet] = useState<SheetState>('collapsed');
  // What the left column (desktop) or the sheet (phone) shows.
  const [panel, setPanel] = useState<Panel>('ask');
  const [locationOpen, setLocationOpen] = useState(false);
  const setSheetOpen = useCallback((open: boolean) => {
    setSheet((current) => (open ? (current === 'collapsed' ? 'half' : current) : 'collapsed'));
  }, []);
  const [bootAttempt, setBootAttempt] = useState(0);
  // "unavailable" must never read as "no warnings": the feed was not read.
  const [alertStatus, setAlertStatus] = useState<AlertFeedStatus>('loading');
  const [alertsCheckedAt, setAlertsCheckedAt] = useState<string | null>(null);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertAttempt, setAlertAttempt] = useState(0);
  // Set just before a recheck nobody asked for, which must not blink.
  const quietRecheckRef = useRef(false);

  // Interactive map: PFZ fetched directly (not via chat), plus tap-to-route state.
  const [directPfz, setDirectPfz] = useState<PfzAdvisory[]>([]);
  const [pfzUnread, setPfzUnread] = useState(false);
  const [selectedPfzId, setSelectedPfzId] = useState<string | null>(null);
  const [emergency, setEmergency] = useState(false);
  const [oceanField, setOceanField] = useState<OceanField | null>(null);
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
  const tripMode = useTripMode(position, geolocation.status, geolocation.lowAccuracy);
  const { mode } = tripMode;
  const { user, setLocale: persistLocale } = useAuth();
  const watchingRef = useRef(false);
  // What the safety watch found, kept here because the route planner reads it
  // and the watch in turn checks the planned route.
  const [watchedAlerts, setWatchedAlerts] = useState<SafetyAlert[] | null>(null);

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
      setLayerError(null);
      setChatError(null);

      try {
        const healthResponse = (await api.getHealth()) as HealthWithLanguage;
        setHealth(healthResponse);
        setConnection(healthResponse.status === 'ok' ? 'online' : 'degraded');

        const [newSession, coastalFeatures, zoneGeometries] = await Promise.all([
          api.createSession(),
          api.listFeatures().catch((error: unknown) => {
            setLayerError(describeError(error));
            return [] as CoastalFeature[];
          }),
          api.listZones().catch(() => [] as api.ZoneGeometry[]),
        ]);

        setSession(newSession);
        setLocale(newSession.locale);
        setMessages([]);
        setFeatures(coastalFeatures);
        setZones(zoneGeometries);
      } catch (error) {
        setConnection('offline');
        setChatError(describeError(error));
      } finally {
        setIsLoadingLayers(false);
      }
    }

    void boot();
  }, [bootAttempt]);

  // Position changes: refresh distances and pull alerts that actually apply here.
  useEffect(() => {
    if (!position) {
      setFeatures((previous) =>
        previous.some((feature) => feature.properties.distanceKm !== undefined)
          ? previous.map(({ properties, ...feature }) => {
              const { distanceKm, ...rest } = properties;
              void distanceKm;
              return { ...feature, properties: rest };
            })
          : previous,
      );
      return;
    }

    const controller = new AbortController();

    void (async () => {
      try {
        const nearby = await api.listNearbyFeatures(
          { origin: position, radiusKm: DEFAULT_SEARCH_RADIUS_KM },
          controller.signal,
        );

        setLayerError(null);
        const distanceById = new Map(
          nearby.map((feature) => [feature.properties.id, feature.properties.distanceKm]),
        );
        setFeatures((previous) =>
          previous.map((feature) => {
            const distanceKm = distanceById.get(feature.properties.id);
            return distanceKm === undefined
              ? feature
              : { ...feature, properties: { ...feature.properties, distanceKm } };
          }),
        );
      } catch (error) {
        if (!isAbort(error)) {
          setLayerError(describeError(error));
        }
      }
    })();

    return () => controller.abort();
  }, [position]);

  // Official warnings: near the user when a position is known, otherwise the
  // whole feed. A failed read is reported as unavailable, never as "none".
  useEffect(() => {
    const controller = new AbortController();
    // A boat under way re-reads this every kilometre: keep showing the last
    // answer meanwhile instead of blinking.
    const quiet = quietRecheckRef.current;
    quietRecheckRef.current = false;
    if (!watchingRef.current && !quiet) setAlertStatus('loading');
    void (async () => {
      try {
        const result = position
          ? await api.listAlertsNear(position, 250, controller.signal)
          : await api.listAlerts(controller.signal);
        setAlerts(result.alerts);
        setAlertsNear(position !== null);
        setAlertsCheckedAt(result.feed.checkedAt);
        setAlertStatus(alertFeedState(result.feed, result.alerts.length));
      } catch (error) {
        // A failed recheck leaves what is shown, already marked old or unread.
        if (!isAbort(error) && !quiet) {
          setAlerts([]);
          setAlertsNear(false);
          setAlertStatus('unavailable');
        }
      }
    })();
    return () => controller.abort();
  }, [position, bootAttempt, alertAttempt]);

  // Back in coverage: "could not be loaded" must not outlive the lost signal.
  useEffect(() => {
    const retry = (): void => setAlertAttempt((attempt) => attempt + 1);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, []);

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

  // Fetch PFZ advisories directly so the map has tappable zones before any chat.
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await api.listPfz(position, controller.signal);
        setDirectPfz(result.advisories);
        setPfzUnread(result.availability.state === 'unavailable');
      } catch {
        if (!controller.signal.aborted) setPfzUnread(true);
        // Zones already read stay: each carries its advisory date, and a boat
        // that loses the network at sea still needs to see them.
      }
    })();
    return () => controller.abort();
  }, [position, bootAttempt]);

  // The newest answer drives the map: its agents decided what is relevant.
  const latestMetadata = useMemo(
    () => readMetadata([...messages].reverse().find((message) => message.role === 'assistant')),
    [messages],
  );

  // A chat answer's PFZ wins (the agents chose it); otherwise show what we fetched.
  const answerPfz = latestMetadata?.layers?.pfz;
  const pfz: PfzAdvisory[] = answerPfz?.length ? answerPfz : directPfz;
  const cyclones: CycloneTrack[] = latestMetadata?.layers?.cyclones ?? [];
  const answerAlerts = latestMetadata?.layers?.alerts ?? [];
  const mapAlerts = answerAlerts.length > 0 ? answerAlerts : alerts;

  // When the browser gave no GPS fix, the agents may have resolved a place
  // named in the question instead (e.g. "fishing near Mangaluru tomorrow") —
  // `layers.focus` carries that point. A real GPS fix always wins.
  const resolvedFocus = latestMetadata?.layers?.focus ?? null;
  // "Is it safe near Kochi?" asked in Mangaluru: show Kochi, but keep the
  // user's own marker, distances and routes where the user really is.
  const viewPoint = position !== null && isElsewhere(latestMetadata) ? resolvedFocus : null;
  const effectiveOrigin = position ?? resolvedFocus;
  // A harbour picked from the list is stated, not measured: drawn like an
  // assumed position, with the harbour's name.
  const isManual = geolocation.status === 'manual';
  const locationIsAssumed = isManual || (position === null && resolvedFocus !== null);

  const overlaysOn = visibleLayers.some(
    (layer) => layer === 'sst' || layer === 'currents' || layer === 'waves',
  );

  const fieldCentre = viewPoint ?? effectiveOrigin;

  // Sampling the ocean field makes many forecast calls, so only do it when an
  // overlay is actually switched on.
  useEffect(() => {
    if (!fieldCentre || !overlaysOn) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const field = await api.getOceanField(
          fieldCentre,
          DEFAULT_SEARCH_RADIUS_KM,
          controller.signal,
        );
        setOceanField(field);
      } catch (error) {
        if (!isAbort(error)) {
          setOceanField(null);
        }
      }
    })();
    return () => controller.abort();
  }, [fieldCentre, overlaysOn]);

  // Community layer: read around wherever the map is centred on the user,
  // whenever the layer is on. A failure is shown as "could not load", never
  // as an empty sea.
  const communityOn = visibleLayers.includes('community');
  const originLat = effectiveOrigin?.latitude ?? null;
  const originLon = effectiveOrigin?.longitude ?? null;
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

  // When an answer brings structured results, switch their layers on — a
  // fisherman should never have to find a layer toggle to see the answer.
  const activatedForMessageId = useRef<string | null>(null);
  useEffect(() => {
    const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant');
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
    if (layers.zones.length > 0) wanted.push('zones');
    // An answer about other boats switches the community layer on, and the
    // map re-reads it so the freshest reports are drawn.
    if (layers.community) {
      wanted.push('community');
      setCommunityRefresh((n) => n + 1);
    }
    // Layers the question was about ("show the waves"). Names this map does not
    // have are ignored, and nothing is ever switched off.
    const asked = readMetadata(lastAssistant)?.map?.layers ?? [];
    wanted.push(...MAP_LAYERS.map((layer) => layer.id).filter((id) => asked.includes(id)));
    if (wanted.length > 0) {
      setVisibleLayers((previous) => [...new Set([...previous, ...wanted])]);
    }
  }, [messages]);

  // Honest accessibility ranking + modelled crowd pressure (see lib/pfzRanking).
  const rankedPfz = useMemo(
    // From where the answer is for, so "zone 1" is the same zone in both.
    () => rankPfz(pfz, fieldCentre, features),
    [pfz, fieldCentre, features],
  );

  const planner = useRoutePlanner({
    geolocation,
    fallbackOrigin: effectiveOrigin,
    harbours: features,
    watched: watchedAlerts,
  });
  const { toZone, toShore, adopt, clear: clearRoute } = planner;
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
  const handleReturnToShore = useCallback(() => {
    setSelectedPfzId(null);
    showRouteLayer();
    // On a phone, fold the sheet so the map and the cards are seen.
    setSheetOpen(false);
    toShore();
  }, [showRouteLayer, toShore, setSheetOpen]);

  // Google-Maps-style auto-routing: as soon as a chat answer resolves a
  // position (GPS or a named place) AND names fishing zones, draw a route to
  // the zone the answer is about — the same thing a manual tap does, just
  // triggered by the question itself rather than a click. Runs once per new
  // assistant message so it never fights a route the user then explores
  // manually. Three answers draw none here: one that carries its own route
  // (which is shown instead), one that recommends no zone, and one about a
  // place the user is not at, where a line from there would be no use.
  const autoRoutedMessageId = useRef<string | null>(null);
  useEffect(() => {
    const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant');
    if (!lastAssistant || autoRoutedMessageId.current === lastAssistant.id) {
      return;
    }
    autoRoutedMessageId.current = lastAssistant.id;

    const metadata = readMetadata(lastAssistant);
    const focus = metadata?.layers?.focus ?? null;
    const selectedId = metadata?.map?.selectedPfzId ?? null;
    const ownRoute = metadata?.layers?.routeAssessment ?? null;
    const elsewhere = position !== null && isElsewhere(metadata);
    if (ownRoute) {
      adopt(ownRoute);
      setSelectedPfzId(selectedId);
      return;
    }
    if (elsewhere) {
      clearRoute();
      setSelectedPfzId(selectedId);
      return;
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
  }, [messages, features, position, planForZone, adopt, clearRoute]);

  // --- Safety watch ---------------------------------------------------------
  const [speakWarnings, setSpeakWarnings] = useState(false);
  const handleNews = useCallback(
    (news: SafetyAlert[]) => {
      const wanted: MapLayerId[] = [];
      if (news.some((alert) => alert.hazardClass === 'boundary')) wanted.push('zones');
      if (news.some((alert) => alert.hazardClass === 'community')) wanted.push('community');
      if (news.some((alert) => alert.hazardClass === 'official_warning')) wanted.push('alerts');
      if (wanted.length > 0) {
        setVisibleLayers((previous) => [...new Set([...previous, ...wanted])]);
      }
      // Each alert is read once; it is spoken again only when it is news again.
      if (speakWarnings) {
        speakText(news.map((alert) => spokenAlert(alert, locale)).join(' '), locale);
      }
    },
    [locale, speakWarnings],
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
  useEffect(() => {
    watchingRef.current = watch.running;
  }, [watch.running]);
  const handleSpeakingChange = (on: boolean): void => {
    setSpeakWarnings(on);
    stopSpeaking();
    // Speaking now, inside the tap, is also what lets the browser speak later.
    if (on && watch.result) {
      const unseen = watch.result.alerts.filter((alert) => alert.acknowledgedAt === null);
      speakText(
        unseen.length > 0
          ? unseen.map((alert) => spokenAlert(alert, locale)).join(' ')
          : t('watchActive'),
        locale,
      );
    }
  };

  const handleSelectPfz = useCallback(
    (advisoryId: string, point: GeoPoint) =>
      planForZone(
        advisoryId,
        point,
        rankedPfz.find((zone) => zone.advisory.id === advisoryId)?.rank ?? null,
      ),
    [planForZone, rankedPfz],
  );

  const handleNextBest = useCallback(() => {
    const open = rankedPfz.filter((zone) => zone.usable);
    const currentIndex = open.findIndex((zone) => zone.advisory.id === selectedPfzId);
    const next = open[(currentIndex + 1) % open.length];
    if (next) {
      planForZone(next.advisory.id, next.point, next.rank);
    }
  }, [planForZone, rankedPfz, selectedPfzId]);

  const { home, speedKmh, chosen, assessment } = planner;
  const handleSend = useCallback(
    (content: string) => {
      if (!session) {
        return;
      }
      setSheetOpen(true);
      setPanel('ask');
      setChatError(null);
      // Before anything is sent: help must not wait for an answer or a network.
      if (soundsLikeEmergency(content)) setEmergency(true);
      setIsSending(true);
      setProgress(null);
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

      const ask = async (sessionId: string) => {
        const fix = await positionForQuestion();
        return api.sendMessage(
          {
            sessionId,
            content,
            ...(fix.position ? { location: fix.position } : {}),
            context: {
              ...(fix.position
                ? { locationSource: fix.status === 'manual' ? 'manual' : 'gps' }
                : {}),
              ...(fix.locatedAt ? { locatedAt: fix.locatedAt } : {}),
              ...(fix.accuracyMetres !== null ? { accuracyM: fix.accuracyMetres } : {}),
              ...(fix.manualLabel ? { harbourName: fix.manualLabel } : {}),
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
          setProgress,
        );
      };
      ask(session.id)
        .catch(async (error: unknown) => {
          // This browser no longer owns the chat: it expired, or somebody
          // signed in or out in another tab. The question still deserves an
          // answer, in a new conversation.
          if (!(error instanceof api.ApiRequestError) || error.status !== 404) {
            throw error;
          }
          const { session: fresh } = await api.createSessionWithLocale(session.locale);
          setSession(fresh);
          setMessages([pending]);
          return ask(fresh.id);
        })
        .then((result) => {
          // Swap the echo for the stored message, which carries the real id.
          setMessages((previous) => [
            ...previous.filter((message) => message.id !== pendingId),
            result.userMessage,
            result.assistantMessage,
          ]);
        })
        .catch((error: unknown) => {
          // The whole turn is one transaction, so a failure stored nothing.
          // Drop the echo and hand the words back rather than leaving a
          // question in the thread that the server never kept.
          setMessages((previous) => previous.filter((message) => message.id !== pendingId));
          setFailedDraft(content);
          setChatError(describeError(error));
        })
        .finally(() => setIsSending(false));
    },
    [
      assessment,
      chosen,
      home,
      languageChosen,
      mode,
      monitorId,
      position,
      positionForQuestion,
      selectedPfzId,
      session,
      speedKmh,
      setSheetOpen,
    ],
  );

  const handleLocaleChange = useCallback(
    (next: string) => {
      setLocale(next);
      setLanguageChosen(true);

      // Signed in: remember the choice for future visits and devices.
      if (user) {
        void persistLocale(next).catch(() => undefined);
      }

      // A new session carries the locale; the existing thread keeps its own.
      api
        .createSessionWithLocale(next)
        .then((result) => {
          setSession(result.session);
          setMessages([]);
        })
        .catch((error: unknown) => setChatError(describeError(error)));
    },
    [persistLocale, user],
  );

  const toggleLayer = useCallback((layer: MapLayerId) => {
    setVisibleLayers((previous) =>
      previous.includes(layer) ? previous.filter((item) => item !== layer) : [...previous, layer],
    );
  }, []);

  const handleChooseHarbour = useCallback(
    (feature: CoastalFeature) => {
      const [longitude, latitude] = feature.geometry.coordinates;
      geolocation.setManualPosition({ latitude, longitude }, feature.properties.name);
    },
    [geolocation],
  );

  // Trip cards for the newest answer's own fishing zones.
  const answerRanked = useMemo(
    () => rankPfz(answerPfz ?? [], fieldCentre, features),
    [answerPfz, fieldCentre, features],
  );
  // Someone told to stay ashore is not shown where to go, unless they asked.
  const staysAshore =
    (latestMetadata?.risk?.level === 'high' || latestMetadata?.risk?.level === 'severe') &&
    latestMetadata.understanding?.primary === 'CHECK_FISHING_CONDITIONS';
  const latestTrip: LatestTrip | null =
    answerRanked.length > 0 && !staysAshore
      ? {
          zones: answerRanked,
          seaState: latestMetadata?.risk?.level ?? null,
          canRoute: effectiveOrigin !== null,
          selectedPfzId,
          speedKmh,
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
  const groupedWarnings = new Set(alerts.map((alert) => alert.headline)).size;
  const warningCritical = (watchedAlerts ?? alerts).some(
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

  const isReady = session !== null && connection !== 'offline';
  const languageDisabled =
    health?.language && !health.language.enabled ? health.language.note : null;

  // The sea in a few words, from readings already made by code.
  const placedAlerts = position && alertsNear ? alerts : [];
  const nearbyAlerts = answerAlerts.length > 0 ? answerAlerts : placedAlerts;
  const sea = seaState({
    risk: latestMetadata?.risk ?? null,
    feed: alertStatus,
    nearbyAlerts,
    watchAlerts: watchedAlerts,
    checking: isSending,
  });
  const severeAlerts = nearbyAlerts.filter(
    (alert) => alert.severity === 'severe' || alert.severity === 'extreme',
  );
  const severeCount = new Set(severeAlerts.map((alert) => alert.headline)).size;
  const warningCount = watchedAlerts
    ? watchedAlerts.length
    : alertStatus === 'ok' || (alertStatus !== 'loading' && groupedWarnings > 0)
      ? groupedWarnings
      : null;
  const hasOfficialBoundary = zones.some(
    (zone) => zone.official && zone.kind === 'international_boundary',
  );
  const watchControls = {
    watch,
    manualLabel: geolocation.manualLabel,
    accuracyMetres: geolocation.live?.accuracyM ?? null,
    locationProblem: geolocation.watchProblem
      ? LOCATION_PROBLEM_TEXT[geolocation.watchProblem]
      : null,
    speaking: speakWarnings,
    onSpeakingChange: handleSpeakingChange,
    onAskWhy: () => handleSend(WHY_WARNED_QUERY),
    onReturnToShore: handleReturnToShore,
  };

  const place = placeLabel(
    t,
    geolocation.status,
    geolocation.manualLabel,
    position !== null,
    features,
  );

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

  const sheetHeight =
    sheet === 'full' ? 'max-lg:h-[calc(100%-2.5rem)]' : sheet === 'half' ? 'max-lg:h-[55%]' : '';

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-page">
      <Header
        locale={locale}
        onLocaleChange={handleLocaleChange}
        languageDisabledReason={languageDisabled}
        locationStatus={geolocation.status}
        locationLabel={place.long}
        locationShort={place.short}
        onOpenLocation={() => setLocationOpen(true)}
        warningCount={warningCount}
        warningCritical={warningCritical}
        onOpenWarnings={() => openPanel('safety')}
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
          onChoose={handleChooseHarbour}
          onClear={geolocation.clearPosition}
          onClose={() => setLocationOpen(false)}
        />
      ) : null}

      {emergency ? (
        <EmergencyBanner position={recentFix} locale={locale} onClose={() => setEmergency(false)} />
      ) : null}

      {connection === 'offline' ? (
        <div
          role="alert"
          title={`API: ${api.API_BASE_URL}`}
          className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-danger-soft px-4 py-2 text-sm font-medium text-danger-ink"
        >
          <span>{t('offlineNotice')}</span>
          <button
            type="button"
            onClick={() => setBootAttempt((attempt) => attempt + 1)}
            className="min-h-11 rounded-full border border-danger-ink/50 px-4 text-sm font-semibold hover:bg-white"
          >
            {t('tryAgain')}
          </button>
        </div>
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
          className={`relative z-[1500] order-2 flex min-h-0 flex-col rounded-t-3xl bg-page shadow-[0_-10px_30px_rgb(18_62_80/0.16)] max-lg:-mt-5 lg:order-1 lg:rounded-none lg:border-r lg:border-line lg:shadow-none ${sheetHeight} ${
            sheet === 'collapsed' ? 'max-lg:shrink-0' : ''
          }`}
        >
          <SheetHandle locale={locale} sheet={sheet} onChange={setSheet} />
          <div className="flex shrink-0 flex-col gap-2 px-3 pb-1 lg:px-4 lg:pt-3">
            <PanelTabs
              locale={locale}
              panel={panel}
              onSelect={openPanel}
              safetyBadge={warningCount}
            />
            <SeaStatus
              state={sea}
              locale={locale}
              watching={watch.running}
              onAsk={() => handleSend('Is it safe to go fishing today?')}
              onOpenSafety={() => openPanel('safety')}
            />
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
              isReady={isReady}
              error={
                chatError === NO_CONNECTION
                  ? // The banner above already says it.
                    connection === 'offline'
                    ? null
                    : t('offlineNotice')
                  : chatError
              }
              onSend={handleSend}
              onReturnToShore={handleReturnToShore}
              location={position}
              mode={tripMode.mode}
              latestTrip={latestTrip}
              collapsed={sheet === 'collapsed'}
              locale={locale}
              restoreDraft={failedDraft}
              onDraftRestored={() => setFailedDraft(null)}
              onComposerFocus={() => {
                if (window.matchMedia('(max-width: 1023px)').matches) setSheet('full');
              }}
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
              alerts={mapAlerts}
              // Warnings from an answer say nothing about what the feed left out.
              status={
                answerAlerts.length > 0 &&
                (alertStatus === 'loading' || alertStatus === 'unavailable')
                  ? 'ok'
                  : alertStatus
              }
              checkedAt={alertsCheckedAt}
              watchOpen={alertsOpen}
              onWatchOpenChange={setAlertsOpen}
              onRetry={() => setAlertAttempt((attempt) => attempt + 1)}
              controls={watchControls}
              hasOfficialBoundary={hasOfficialBoundary}
              onEmergency={() => setEmergency(true)}
            />
          </div>
        </aside>

        <div className="order-1 min-h-0 flex-1 lg:order-2">
          <MapPanel
            features={features}
            userLocation={geolocation.live?.point ?? effectiveOrigin}
            accuracyM={geolocation.live?.accuracyM ?? geolocation.accuracyMetres}
            safetyAlerts={watchedAlerts ?? NO_SAFETY_ALERTS}
            safetyFeatures={(watch.running && watch.result?.mapFeatures) || NO_SAFETY_FEATURES}
            viewPoint={viewPoint}
            locationIsAssumed={locationIsAssumed}
            assumedLocationLabel={assumedLocationLabel}
            searchRadiusKm={DEFAULT_SEARCH_RADIUS_KM}
            locale={locale}
            pfz={pfz}
            rankedPfz={rankedPfz}
            pfzUnread={pfzUnread}
            selectedPfzId={selectedPfzId}
            onSelectPfz={handleSelectPfz}
            alerts={mapAlerts}
            zones={zones}
            cyclones={cyclones}
            oceanField={oceanField}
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
            error={layerError === NO_CONNECTION ? t('offlineNotice') : layerError}
            onRequestLocation={geolocation.requestPosition}
            community={community}
            communityFailed={communityFailed}
            onWithdrawReport={handleWithdrawReport}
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
