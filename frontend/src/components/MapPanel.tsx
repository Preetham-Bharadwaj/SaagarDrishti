'use client';

import {
  countryName,
  coverageGap,
  PFZ_REACH_KM,
  safetyLimitation,
  safetySentence,
  seaOfPoint,
  type CoastalFeature,
  type CommunityLayer,
  type CycloneTrack,
  type GeoPoint,
  type MarineAlert,
  type OceanField,
  type RegionAnswer,
  type RouteOption,
  type SafetyAlert,
  type SafetyMapFeature,
  type TripAssessment,
  type WindField,
} from '@saagardrishti/shared';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { BasemapId } from './map/basemaps';
import { LayerPanel, layerReadings, READING_TEXT, SeaKey, type FetchState } from './map/LayerPanel';
import { RegionNote } from './map/RegionNote';
import { ZoneCard } from './map/ZoneCard';
import { MAP_LAYERS, SEA_LAYERS, type MapLayerId } from './mapLayers';
import { RoutePanel, type RouteView } from './RoutePanel';
import type { OfflineKit } from './SavedTripCard';
import type { AlertFeedStatus } from './SafetyAlerts';
import type { RoutePlanner } from '@/hooks/useRoutePlanner';
import type { ZoneGeometry } from '@/lib/api';
import { uiText } from '@/lib/i18n';
import type { RankedPfz } from '@/lib/pfzRanking';
import { dayText } from '@/lib/tripContext';

interface MapPanelProps {
  features: CoastalFeature[];
  userLocation: GeoPoint | null;
  /** GPS error of `userLocation`; null when it is not a measurement. */
  accuracyM?: number | null;
  safetyAlerts?: SafetyAlert[];
  safetyFeatures?: SafetyMapFeature[];
  /** Where to centre when the answer is about somewhere the user is not. */
  viewPoint?: GeoPoint | null;
  /** What that place is called, for its own mark on the map. */
  viewedName?: string | null;
  locationIsAssumed: boolean;
  assumedLocationLabel: string | null;
  rankedPfz: RankedPfz[];
  pfzUnread: boolean;
  selectedPfzId: string | null;
  /** The one judgement of the trip, read by the cards, the marks and the panel. */
  trip?: TripAssessment | null;
  /** The hour that was asked about. Null is now. */
  hour?: string | null;
  /** A harbour just picked, with no answer for it yet. */
  atHarbour?: string | null;
  onSelectPfz: (advisoryId: string, point: GeoPoint) => void;
  /** Puts the zone's card away, and the route to it. */
  onClearSelection: () => void;
  alerts: MarineAlert[];
  alertStatus: AlertFeedStatus;
  zones: ZoneGeometry[];
  /** The boundary the answer is about, if it is about one. */
  askedBoundary?: { neighbour: string; nearest: GeoPoint } | null;
  cyclones: CycloneTrack[];
  /** The answer is about a whole sea: the map frames it and says which outlook it read. */
  region?: RegionAnswer | null;
  oceanField: OceanField | null;
  fieldState: FetchState;
  windField: WindField | null;
  windState: FetchState;
  /** Changes with each answer that has something to show on the map. */
  answerKey: string | null;
  planner: RoutePlanner;
  onNextBest: () => void;
  /** The safety watch runs, so changes on the route are noticed. */
  watching: boolean;
  onOpenWatch: () => void;
  visibleLayers: MapLayerId[];
  onToggleLayer: (layer: MapLayerId) => void;
  isLoading: boolean;
  /** What could not be read for the map, in words. */
  error: string | null;
  onRetry?: () => void;
  /** Interface language, for the chart's own labels. */
  locale?: string;
  /** On a phone: the sheet is open and covers much of the map. */
  covered?: boolean;
  /** Someone called for help: no fishing zone is offered over the map meanwhile. */
  emergency?: boolean;
  /** On a phone: hardly a strip of the map is left, with no room for cards. */
  hidden?: boolean;
  /** Something on the map was opened: on a phone the sheet makes room for it. */
  onExpand?: () => void;
  onRequestLocation?: () => void;
  community?: CommunityLayer | null;
  communityFailed?: boolean;
  onWithdrawReport?: (reportId: string) => void;
  /** The trip kept for use without internet, and whether there is any now. */
  offline?: OfflineKit | null;
  /** Counts the times the connection came back. */
  attempt?: number;
  /** Changes when the saved trip was opened from outside the map. */
  showPlan?: number;
}

const NO_OPTIONS: RouteOption[] = [];
const NO_FINDINGS: SafetyAlert[] = [];
const NO_MAP_FEATURES: SafetyMapFeature[] = [];

/** Leaflet touches `window` on import, so the map loads only in the browser. */
/** With the signal gone before the map had arrived it is tried again, not given up. */
const MAP_AGAIN_MS = 10_000;
const loadMap = (): Promise<typeof import('./MarineMap')> =>
  import('./MarineMap').catch(
    () => new Promise((resolve) => setTimeout(() => resolve(loadMap()), MAP_AGAIN_MS)),
  );
const MarineMap = dynamic(loadMap, {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-[#a9d3e4]" aria-hidden />,
});

/** The ordinary map, with its town names. The others are there to be picked. */
const FIRST_VIEW: BasemapId = 'standard';

/** Where the conversation is a sheet over the map, and not a column beside it. */
const isPhone = (): boolean => window.matchMedia?.('(max-width: 1023px)').matches ?? false;

export function MapPanel(props: MapPanelProps) {
  const {
    features,
    userLocation,
    accuracyM = null,
    safetyAlerts = NO_FINDINGS,
    safetyFeatures = NO_MAP_FEATURES,
    viewPoint = null,
    viewedName = null,
    locationIsAssumed,
    assumedLocationLabel,
    rankedPfz,
    pfzUnread,
    selectedPfzId,
    trip = null,
    hour = null,
    atHarbour = null,
    onSelectPfz,
    onClearSelection,
    alerts,
    alertStatus,
    zones,
    askedBoundary = null,
    cyclones,
    region = null,
    oceanField,
    fieldState,
    windField,
    windState,
    answerKey,
    planner,
    onNextBest,
    watching,
    onOpenWatch,
    visibleLayers,
    onToggleLayer,
    isLoading,
    error,
    onRetry,
    locale = 'en',
    covered = false,
    emergency = false,
    hidden = false,
    onExpand,
    onRequestLocation,
    community = null,
    communityFailed = false,
    onWithdrawReport,
    offline = null,
    attempt = 0,
    showPlan = 0,
  } = props;
  const isOffline = offline?.offline ?? false;
  const t = uiText(locale);
  // Layers switch on by themselves when an answer needs them (see page.tsx),
  // so the list stays folded away until someone wants it. One state for all of
  // them: two panels open at once left hardly any map between them.
  const [open, setOpen] = useState<'layers' | RouteView | null>(null);
  const layersOpen = open === 'layers';
  const planOpen = open === 'route' || open === 'zones';
  const show = useCallback(
    (next: 'layers' | RouteView | null) => {
      setOpen(next);
      if (next) onExpand?.();
    },
    [onExpand],
  );
  // The sheet and a panel never share a phone's screen: the one opened last stays.
  useEffect(() => {
    if (covered && isPhone()) setOpen(null);
  }, [covered]);
  // A whole-sea answer draws the storms over that sea only, as its words do.
  const regionStorms = useMemo(
    () =>
      region
        ? cyclones.filter(({ observed, forecast }) => {
            const latest = observed.at(-1) ?? forecast[0];
            return !latest || region.seas.includes(seaOfPoint(latest.position));
          })
        : cyclones,
    [cyclones, region],
  );
  // A whole-sea answer is not about the trip: its panel closes, the trip stays saved.
  useEffect(() => {
    if (region) setOpen(null);
  }, [region]);
  const [basemap, setBasemap] = useState<BasemapId>(FIRST_VIEW);
  const [chlorophyllRead, setChlorophyllRead] = useState(true);
  const [unreachable, setUnreachable] = useState<BasemapId[]>([]);
  const [windMoving, setWindMoving] = useState(true);

  const pickBasemap = useCallback((view: BasemapId) => {
    setUnreachable((views) => views.filter((other) => other !== view));
    setBasemap(view);
  }, []);
  // An empty sea helps nobody: fall back to the other provider, and say so.
  // Not with no connection at all: then neither can answer, and nobody chose another.
  const offlineRef = useRef(isOffline);
  useEffect(() => {
    offlineRef.current = isOffline;
  }, [isOffline]);
  const handleUnreachable = useCallback((view: BasemapId) => {
    setUnreachable((views) => [...new Set([...views, view])]);
    if (offlineRef.current) return;
    setBasemap((current) =>
      current !== view ? current : view === 'standard' ? 'marine' : 'standard',
    );
  }, []);
  useEffect(() => {
    if (attempt === 0) return;
    setUnreachable([]);
  }, [attempt]);
  const plainCoast = isOffline || unreachable.length > 1;

  const selected = visibleLayers.includes('pfz')
    ? rankedPfz.find((zone) => zone.usable && zone.advisory.id === selectedPfzId)
    : undefined;
  // A newly picked zone shows its card, not the plan of the one before.
  const selectedId = selected?.advisory.id ?? null;
  const before = useRef(selectedId);
  useEffect(() => {
    if (before.current !== selectedId && selectedId !== null) setOpen(null);
    before.current = selectedId;
  }, [selectedId]);
  const cardOpen = selected !== undefined && open === null;
  const { open: openSaved, onMap } = planner;
  const openPlan = useCallback(() => {
    openSaved();
    show('route');
  }, [openSaved, show]);
  const planShown = useRef(0);
  useEffect(() => {
    if (planShown.current === showPlan) return;
    planShown.current = showPlan;
    show('route');
  }, [showPlan, show]);
  const changePlan = useCallback(
    (view: RouteView | null, byItself = false) => {
      // The conversation is being read: the folded title is notice enough.
      if (byItself && covered && isPhone()) return;
      if (view === 'route') openSaved();
      show(view);
    },
    [covered, openSaved, show],
  );
  const pick = useCallback(
    (id: string, point: GeoPoint) => {
      setOpen(null);
      onSelectPfz(id, point);
    },
    [onSelectPfz],
  );

  const options = (onMap ? planner.assessment?.options : null) ?? NO_OPTIONS;
  const readings = layerReadings({
    harbours: features.length,
    zones: rankedPfz.filter((zone) => zone.usable).length,
    pfzUnread,
    alerts: alerts.length,
    alertStatus,
    limits: zones.length,
    cyclones: cyclones.length,
    routes: options.filter((option) => option.plan).length,
    community: community
      ? community.reports.length +
        community.activity.reduce((sum, cell) => sum + cell.participatingVessels, 0)
      : null,
    communityFailed,
    hasPlace: (viewPoint ?? userLocation) !== null,
    fieldState,
    field: oceanField,
    windState,
    wind: windField,
    chlorophyllRead,
  });
  // What the lines on the map do not say about the water being looked at.
  const boundaryGap = useMemo(() => {
    const at = viewPoint ?? userLocation;
    if (!at || zones.length === 0) return null;
    const loaded = zones.flatMap(({ kind, neighbour }) =>
      kind === 'international_boundary' && neighbour ? [neighbour] : [],
    );
    const gap = coverageGap(at, loaded);
    if (gap?.reason === 'unresolved') {
      return safetySentence(locale, 'boundary_unresolved', {
        country: countryName(gap.neighbour, locale),
      });
    }
    return gap ? safetyLimitation('boundary_not_loaded', locale) : null;
  }, [viewPoint, userLocation, zones, locale]);
  const seaLayer = MAP_LAYERS.find(
    ({ id }) => SEA_LAYERS.includes(id) && visibleLayers.includes(id),
  );
  const seaReading = seaLayer ? readings[seaLayer.id].reading : null;

  return (
    <section
      className={`relative flex h-full min-h-0 flex-col ${hidden ? 'map-section--strip' : ''}`}
    >
      {/* Loading says itself with a moving line, needing no translation. */}
      {isLoading ? (
        <span className="absolute inset-x-0 top-0 z-[1001] block h-0.5 overflow-hidden" aria-hidden>
          <span className="block h-full w-1/3 animate-map-loading bg-ocean/80" />
        </span>
      ) : null}

      {error ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-x-3 border-b border-danger/30 bg-danger-soft px-4 py-1 text-sm text-danger-ink"
        >
          <span>{error}</span>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-11 px-2 font-semibold underline underline-offset-2"
            >
              {t('tryAgain')}
            </button>
          ) : null}
        </div>
      ) : null}

      {plainCoast ? (
        <p
          role="status"
          className="border-b border-line bg-caution-soft px-4 py-1 text-xs font-medium text-caution-ink"
        >
          {t('offMap')}
        </p>
      ) : null}

      <div className="map-frame relative min-h-0 flex-1 overflow-hidden">
        <MarineMap
          basemap={basemap}
          onChlorophyll={setChlorophyllRead}
          onBasemapUnreachable={handleUnreachable}
          features={features}
          userLocation={userLocation}
          accuracyM={accuracyM}
          safetyAlerts={safetyAlerts}
          safetyFeatures={safetyFeatures}
          viewPoint={viewPoint}
          viewedName={viewedName}
          locationIsAssumed={locationIsAssumed}
          assumedLocationLabel={assumedLocationLabel}
          rankedPfz={rankedPfz}
          selectedPfzId={selectedPfzId}
          onSelectPfz={pick}
          alerts={alerts}
          zones={zones}
          askedBoundary={askedBoundary}
          cyclones={regionStorms}
          region={region ?? null}
          oceanField={oceanField}
          windField={windField}
          windMoving={windMoving}
          routeOptions={options}
          chosenRoute={onMap ? planner.chosen : null}
          routeDoubtful={planner.saved || planner.trigger !== null}
          routeUpdating={planner.loading && planner.chosen !== null}
          onChooseRoute={planner.choose}
          onOpenRoute={openPlan}
          // Reading the plan is when the sea along the way is wanted.
          routeDetails={open === 'route' && planner.chosen !== null}
          visibleLayers={visibleLayers}
          locale={locale}
          answerKey={answerKey}
          cover={planOpen ? 'plan' : cardOpen ? 'card' : null}
          atHarbour={atHarbour}
          pickedPfzId={trip?.verdict === 'recommended' ? (trip.zone?.id ?? null) : null}
          {...(onRequestLocation ? { onRequestLocation } : {})}
          community={community}
          {...(onWithdrawReport ? { onWithdrawReport } : {})}
          plainCoast={plainCoast}
          attempt={attempt}
          savedZone={
            offline?.open &&
            offline.pack?.zone &&
            !rankedPfz.some(({ advisory }) => advisory.id === offline.pack?.zone?.id)
              ? offline.pack.zone
              : null
          }
        />
        <button
          type="button"
          onClick={() => show('layers')}
          aria-expanded={layersOpen}
          aria-label={t('mapLayers')}
          title={t('mapLayers')}
          className="map-control absolute top-3 right-3 z-[1000] max-lg:top-2 max-lg:right-2"
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="m12 3 9 5-9 5-9-5 9-5Z" />
            <path d="m3 13 9 5 9-5" />
          </svg>
        </button>

        {region ? <RegionNote region={region} locale={locale} /> : null}

        {communityFailed && visibleLayers.includes('community') ? (
          <p
            role="status"
            className="absolute top-16 left-3 z-[1000] max-w-[60%] rounded-full bg-white px-3 py-1.5 text-xs font-medium text-caution-ink shadow-float"
          >
            {t('communityLoadFailed')}
          </p>
        ) : null}

        {cardOpen && selected && !emergency ? (
          <ZoneCard
            zone={selected}
            trip={trip}
            planner={planner}
            onPlan={openPlan}
            onClose={onClearSelection}
            locale={locale}
            compact={covered}
            offline={offline}
          />
        ) : null}

        {/* The key to the picture of the sea that is on. With a zone's card
            open it moves to the top, where nothing else is then. */}
        {seaLayer && open === null ? (
          <div
            className={`absolute left-3 z-[1000] w-[14rem] max-w-[calc(100%-5.5rem)] rounded-2xl bg-white/95 p-3 shadow-float ${
              cardOpen ? 'top-3' : 'bottom-7 max-lg:bottom-11'
            }`}
          >
            <p className="text-sm font-semibold text-ink">{t(seaLayer.textKey)}</p>
            {seaReading === 'ready' ? (
              <SeaKey
                layer={seaLayer.id}
                field={oceanField}
                wind={windField}
                locale={locale}
                t={t}
                hour={hour}
                brief
              />
            ) : seaReading === 'failed' && hour ? (
              <p role="status" className="text-xs font-medium text-caution-ink">
                {t('layerNotAsked', { d: dayText(hour, locale, true) })}
              </p>
            ) : (
              <p role="status" className="text-xs font-medium text-caution-ink">
                {t((seaReading && READING_TEXT[seaReading]) ?? 'layerLoading')}
              </p>
            )}
          </div>
        ) : null}

        {/* A whole-sea answer has no trip to show: the saved one waits, unshown. */}
        {cardOpen || layersOpen || region ? null : (
          <RoutePanel
            emergency={emergency}
            locale={locale}
            rankedPfz={rankedPfz}
            pfzUnread={pfzUnread}
            hasPlace={(viewPoint ?? userLocation) !== null}
            trip={trip}
            selectedPfzId={selectedPfzId}
            onSelectPfz={pick}
            planner={planner}
            onNextBest={onNextBest}
            watching={watching}
            onOpenWatch={onOpenWatch}
            view={open === 'route' || open === 'zones' ? open : null}
            onViewChange={changePlan}
            offline={offline}
          />
        )}

        {layersOpen ? (
          <LayerPanel
            basemap={basemap}
            onBasemap={pickBasemap}
            unreachable={unreachable}
            visible={visibleLayers}
            readings={readings}
            onToggle={onToggleLayer}
            field={oceanField}
            wind={windField}
            hour={hour}
            limits={zones}
            boundaryGap={boundaryGap}
            zonesNear={
              rankedPfz.filter(
                ({ usable, wayKm }) => usable && wayKm !== null && wayKm <= PFZ_REACH_KM,
              ).length
            }
            windMoving={windMoving}
            onWindMoving={setWindMoving}
            onClose={() => setOpen(null)}
            locale={locale}
          />
        ) : null}
      </div>
    </section>
  );
}
