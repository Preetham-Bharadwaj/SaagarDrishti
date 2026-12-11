'use client';

import {
  DEFAULT_SEARCH_RADIUS_KM,
  type AssistantMetadata,
  type ChatMessage,
  type ChatSession,
  type CoastalFeature,
  type CycloneTrack,
  type GeoPoint,
  type HealthResponse,
  type MarineAlert,
  type OceanField,
  type PfzAdvisory,
  type RoutePlan,
} from '@saagardrishti/shared';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AlertStrip } from '@/components/AlertStrip';
import { ChatPanel } from '@/components/ChatPanel';
import { Header } from '@/components/Header';
import { MapPanel } from '@/components/MapPanel';
import { DEFAULT_VISIBLE_LAYERS, type MapLayerId } from '@/components/mapLayers';
import type { ConnectionState } from '@/components/StatusBadge';
import * as api from '@/lib/api';
import { rankPfz } from '@/lib/pfzRanking';
import { uiText } from '@/lib/i18n';
import { useAuth } from '@/lib/useAuth';
import { useGeolocation } from '@/lib/useGeolocation';

type MobileTab = 'chat' | 'map';

/** Health carries language-model status that the shared type does not model. */
type HealthWithLanguage = HealthResponse & {
  language?: { enabled: boolean; model: string | null; note: string };
};

function describeError(error: unknown): string {
  if (error instanceof api.ApiRequestError || error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong.';
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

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
  const [locale, setLocale] = useState('en');
  // Text handed back to the composer when a send failed, so it is not lost.
  const [failedDraft, setFailedDraft] = useState<string | null>(null);

  const [isSending, setIsSending] = useState(false);
  const [isLoadingLayers, setIsLoadingLayers] = useState(true);
  const [chatError, setChatError] = useState<string | null>(null);
  const [layerError, setLayerError] = useState<string | null>(null);

  const [visibleLayers, setVisibleLayers] = useState<MapLayerId[]>(DEFAULT_VISIBLE_LAYERS);
  const [mobileTab, setMobileTab] = useState<MobileTab>('chat');
  const [bootAttempt, setBootAttempt] = useState(0);

  // Interactive map: PFZ fetched directly (not via chat), plus tap-to-route state.
  const [directPfz, setDirectPfz] = useState<PfzAdvisory[]>([]);
  const [selectedPfzId, setSelectedPfzId] = useState<string | null>(null);
  const [interactiveRoute, setInteractiveRoute] = useState<RoutePlan | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [preferCalm, setPreferCalm] = useState(false);
  const [oceanField, setOceanField] = useState<OceanField | null>(null);

  const t = uiText(locale);
  const geolocation = useGeolocation();
  const { position } = geolocation;
  const { user, setLocale: persistLocale } = useAuth();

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

        const [newSession, coastalFeatures, zoneGeometries, alertResult] = await Promise.all([
          api.createSession(),
          api.listFeatures().catch((error: unknown) => {
            setLayerError(describeError(error));
            return [] as CoastalFeature[];
          }),
          api.listZones().catch(() => [] as api.ZoneGeometry[]),
          api.listAlerts().catch(() => ({ alerts: [] as MarineAlert[], bySeverity: null })),
        ]);

        setSession(newSession);
        setLocale(newSession.locale);
        setMessages([]);
        setFeatures(coastalFeatures);
        setZones(zoneGeometries);
        setAlerts(alertResult.alerts);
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
        const [nearby, nearbyAlerts] = await Promise.all([
          api.listNearbyFeatures(
            { origin: position, radiusKm: DEFAULT_SEARCH_RADIUS_KM },
            controller.signal,
          ),
          api.listAlertsNear(position, 250, controller.signal).catch(() => [] as MarineAlert[]),
        ]);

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
        setAlerts(nearbyAlerts);
      } catch (error) {
        if (!isAbort(error)) {
          setLayerError(describeError(error));
        }
      }
    })();

    return () => controller.abort();
  }, [position]);

  // Fetch PFZ advisories directly so the map has tappable zones before any chat.
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await api.listPfz(position, controller.signal);
        setDirectPfz(result.advisories);
      } catch (error) {
        if (!isAbort(error)) {
          setDirectPfz([]);
        }
      }
    })();
    return () => controller.abort();
  }, [position, bootAttempt]);

  const overlaysOn = visibleLayers.some(
    (layer) => layer === 'sst' || layer === 'currents' || layer === 'waves',
  );

  // Sampling the ocean field makes many forecast calls, so only do it when an
  // overlay is actually switched on.
  useEffect(() => {
    if (!position || !overlaysOn) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const field = await api.getOceanField(
          position,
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
  }, [position, overlaysOn]);

  // The newest answer drives the map: its agents decided what is relevant.
  const latestMetadata = useMemo(
    () => readMetadata([...messages].reverse().find((message) => message.role === 'assistant')),
    [messages],
  );

  // A chat answer's PFZ wins (the agents chose it); otherwise show what we fetched.
  const answerPfz = latestMetadata?.layers?.pfz ?? [];
  const pfz: PfzAdvisory[] = answerPfz.length > 0 ? answerPfz : directPfz;
  const cyclones: CycloneTrack[] = latestMetadata?.layers?.cyclones ?? [];
  const route: RoutePlan | null = latestMetadata?.layers?.route ?? null;
  const answerAlerts = latestMetadata?.layers?.alerts ?? [];
  const mapAlerts = answerAlerts.length > 0 ? answerAlerts : alerts;

  // When the browser gave no GPS fix, the agents may have resolved a place
  // named in the question instead (e.g. "fishing near Mangaluru tomorrow") —
  // `layers.focus` carries that point. A real GPS fix always wins.
  const resolvedFocus = latestMetadata?.layers?.focus ?? null;
  const effectiveOrigin = position ?? resolvedFocus;
  const locationIsAssumed = position === null && resolvedFocus !== null;
  const assumedLocationLabel = locationIsAssumed ? (latestMetadata?.assumedLocation ?? null) : null;

  // Honest accessibility ranking + modelled crowd pressure (see lib/pfzRanking).
  const rankedPfz = useMemo(
    () => rankPfz(pfz, effectiveOrigin, features),
    [pfz, effectiveOrigin, features],
  );

  const planForZone = useCallback(
    (advisoryId: string, point: GeoPoint, calm: boolean, origin?: GeoPoint) => {
      const from = origin ?? effectiveOrigin;
      if (!from) {
        setRouteError('Share your location to plan a route to a zone.');
        return;
      }
      setSelectedPfzId(advisoryId);
      setRouteError(null);
      setRouteLoading(true);
      api
        .planRoute({ origin: from, destination: point, preferCalm: calm })
        .then((plan) => setInteractiveRoute(plan))
        .catch((error: unknown) => {
          setInteractiveRoute(null);
          setRouteError(describeError(error));
        })
        .finally(() => setRouteLoading(false));
    },
    [effectiveOrigin],
  );

  // Google-Maps-style auto-routing: as soon as a chat answer resolves a
  // position (GPS or a named place) AND names fishing zones, draw a route to
  // the best-ranked one automatically — the same thing a manual tap does, just
  // triggered by the question itself rather than a click. Runs once per new
  // assistant message so it never fights a route the user then explores
  // manually, and skips answers that are not about fishing zones at all.
  const autoRoutedMessageId = useRef<string | null>(null);
  useEffect(() => {
    const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant');
    if (!lastAssistant || autoRoutedMessageId.current === lastAssistant.id) {
      return;
    }
    autoRoutedMessageId.current = lastAssistant.id;

    const metadata = readMetadata(lastAssistant);
    const focus = metadata?.layers?.focus ?? null;
    const zonesForAnswer = metadata?.layers?.pfz ?? [];
    if (!focus || zonesForAnswer.length === 0) {
      return;
    }

    const ranked = rankPfz(zonesForAnswer, focus, features);
    const top = ranked[0];
    if (top) {
      planForZone(top.advisory.id, top.point, preferCalm, focus);
    }
  }, [messages, features, preferCalm, planForZone]);

  const handleSelectPfz = useCallback(
    (advisoryId: string, point: GeoPoint) => planForZone(advisoryId, point, preferCalm),
    [planForZone, preferCalm],
  );

  const handleNextBest = useCallback(() => {
    if (rankedPfz.length === 0) {
      return;
    }
    const currentIndex = rankedPfz.findIndex((zone) => zone.advisory.id === selectedPfzId);
    const next = rankedPfz[(currentIndex + 1) % rankedPfz.length] ?? rankedPfz[0];
    if (next) {
      planForZone(next.advisory.id, next.point, preferCalm);
    }
  }, [planForZone, preferCalm, rankedPfz, selectedPfzId]);

  const handleToggleCalm = useCallback(
    (next: boolean) => {
      setPreferCalm(next);
      const selected = rankedPfz.find((zone) => zone.advisory.id === selectedPfzId);
      if (selected) {
        planForZone(selected.advisory.id, selected.point, next);
      }
    },
    [planForZone, rankedPfz, selectedPfzId],
  );

  const handleClearRoute = useCallback(() => {
    setInteractiveRoute(null);
    setSelectedPfzId(null);
    setRouteError(null);
  }, []);

  const handleSend = useCallback(
    (content: string) => {
      if (!session) {
        return;
      }
      setChatError(null);
      setIsSending(true);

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

      api
        .sendMessage({
          sessionId: session.id,
          content,
          ...(position ? { location: position } : {}),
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
    [position, session],
  );

  const handleLocaleChange = useCallback(
    (next: string) => {
      setLocale(next);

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

  const isReady = session !== null && connection !== 'offline';
  const languageDisabled =
    health?.language && !health.language.enabled ? health.language.note : null;

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <Header
        connection={connection}
        health={health}
        locale={locale}
        onLocaleChange={handleLocaleChange}
        languageDisabledReason={languageDisabled}
      />

      {connection === 'offline' ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-signal-coral/30 bg-signal-coral/10 px-4 py-2.5 text-sm text-signal-coral sm:px-6">
          <span>
            Cannot reach the API at {api.API_BASE_URL}. Start it with{' '}
            <code className="rounded bg-abyss-950/60 px-1 py-0.5 text-xs">npm run dev:api</code>.
          </span>
          <button
            type="button"
            onClick={() => setBootAttempt((attempt) => attempt + 1)}
            className="rounded-lg border border-signal-coral/50 px-2.5 py-1 text-xs transition hover:bg-signal-coral/20"
          >
            Retry
          </button>
        </div>
      ) : null}

      <AlertStrip alerts={mapAlerts} locale={locale} />

      <div className="flex shrink-0 items-center gap-1 border-b border-abyss-800 bg-abyss-900/30 p-1.5 lg:hidden">
        {(['chat', 'map'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setMobileTab(tab)}
            className={`flex-1 rounded-lg py-1.5 text-sm font-medium capitalize transition ${
              mobileTab === tab
                ? 'bg-abyss-800 text-foam-100'
                : 'text-foam-300/60 hover:text-foam-100'
            }`}
          >
            {tab === 'chat' ? t('tabChat') : t('tabMap')}
          </button>
        ))}
        <Link
          href="/dashboard"
          className="rounded-lg px-3 py-1.5 text-sm font-medium text-foam-300/60 transition hover:text-foam-100"
        >
          {t('tabDashboard')}
        </Link>
      </div>

      <main className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className={`min-h-0 ${mobileTab === 'chat' ? 'block' : 'hidden'} lg:block`}>
          <ChatPanel
            messages={messages}
            isSending={isSending}
            isReady={isReady}
            error={chatError}
            onSend={handleSend}
            location={position}
            locationStatus={geolocation.status}
            locationError={geolocation.error}
            onRequestLocation={geolocation.requestPosition}
            onClearLocation={geolocation.clearPosition}
            locale={locale}
            restoreDraft={failedDraft}
            onDraftRestored={() => setFailedDraft(null)}
          />
        </div>

        <div className={`min-h-0 ${mobileTab === 'map' ? 'block' : 'hidden'} lg:block`}>
          <MapPanel
            features={features}
            userLocation={effectiveOrigin}
            locationIsAssumed={locationIsAssumed}
            assumedLocationLabel={assumedLocationLabel}
            searchRadiusKm={DEFAULT_SEARCH_RADIUS_KM}
            locale={locale}
            pfz={pfz}
            rankedPfz={rankedPfz}
            selectedPfzId={selectedPfzId}
            onSelectPfz={handleSelectPfz}
            alerts={mapAlerts}
            zones={zones}
            cyclones={cyclones}
            oceanField={oceanField}
            route={route}
            interactiveRoute={interactiveRoute}
            routeLoading={routeLoading}
            routeError={routeError}
            onNextBest={handleNextBest}
            onClearRoute={handleClearRoute}
            preferCalm={preferCalm}
            onToggleCalm={handleToggleCalm}
            visibleLayers={visibleLayers}
            onToggleLayer={toggleLayer}
            isLoading={isLoadingLayers}
            error={layerError}
          />
        </div>
      </main>
    </div>
  );
}
