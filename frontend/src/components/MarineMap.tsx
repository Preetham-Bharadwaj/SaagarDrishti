'use client';

import 'leaflet/dist/leaflet.css';

import {
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  PFZ_REACH_KM,
  type CoastalFeature,
  type CommunityLayer,
  type CycloneTrack,
  type GeoPoint,
  type MarineAlert,
  type OceanField,
  type PfzAdvisory,
  type Position,
  type RegionAnswer,
  type RouteOption,
  type SafetyAlert,
  type SafetyMapFeature,
  type WindField,
} from '@saagardrishti/shared';
import type L from 'leaflet';
import { memo, useMemo, useRef } from 'react';
import { MapContainer } from 'react-leaflet';

import { Basemap } from './map/Basemap';
import type { BasemapId } from './map/basemaps';
import { Limits, WatchFindings } from './map/Hazards';
import { MapMarks } from './map/MapMarks';
import { OfflineCoast, SavedZoneLine } from './map/OfflineCoast';
import { People, You } from './map/People';
import { isDoubtful, RouteLines, routeLabel } from './map/RouteLines';
import { sampledLayer, seaMarks, SeaPicture } from './map/SeaPicture';
import { ViewDirector } from './map/ViewDirector';
import { ZoneLines } from './map/ZoneLines';
import type { MapLayerId } from './mapLayers';
import type { ZoneGeometry } from '@/lib/api';
import { uiText } from '@/lib/i18n';
import { pointsAlong, regionPoints, resultPoints } from '@/lib/mapDetail';
import type { RankedPfz } from '@/lib/pfzRanking';

export interface MarineMapProps {
  basemap: BasemapId;
  onChlorophyll: (read: boolean) => void;
  onBasemapUnreachable: (view: BasemapId) => void;
  features: CoastalFeature[];
  /** GPS position, or a place resolved from the question when GPS is absent. */
  userLocation: GeoPoint | null;
  /** GPS error of `userLocation`; null when it is not a measurement. */
  accuracyM: number | null;
  /** What the safety watch found, and the points it may draw for it. */
  safetyAlerts: SafetyAlert[];
  safetyFeatures: SafetyMapFeature[];
  /** True when `userLocation` was picked or read from text, not measured. */
  locationIsAssumed: boolean;
  /** Where to look when the answer is about somewhere the user is not. */
  viewPoint: GeoPoint | null;
  viewedName?: string | null;
  /** Name of an assumed location, e.g. "Chennai Port". */
  assumedLocationLabel: string | null;
  rankedPfz: RankedPfz[];
  selectedPfzId: string | null;
  /** The zone that may be called recommended, if any: see `zoneStanding`. */
  pickedPfzId?: string | null;
  onSelectPfz: (advisoryId: string, point: GeoPoint) => void;
  alerts: MarineAlert[];
  zones: ZoneGeometry[];
  /** The boundary the answer is about: framed and drawn stronger. */
  askedBoundary?: { neighbour: string; nearest: GeoPoint } | null;
  cyclones: CycloneTrack[];
  /** A whole-sea answer: the map frames the sea and the storms over it, nothing else. */
  region?: RegionAnswer | null;
  /** Sampled sea conditions: temperature, currents and waves. */
  oceanField: OceanField | null;
  windField: WindField | null;
  windMoving: boolean;
  /** Everything compared. Only those with a checked path can be drawn. */
  routeOptions: RouteOption[];
  chosenRoute: RouteOption | null;
  /** Out of date, or read back from the phone. */
  routeDoubtful: boolean;
  /** The trip on the map is being worked out again. */
  routeUpdating?: boolean;
  onChooseRoute: (optionId: string) => void;
  onOpenRoute: () => void;
  /** Write the forecast along the chosen route, and not only its rough parts. */
  routeDetails: boolean;
  visibleLayers: MapLayerId[];
  locale: string;
  /** Asked when "show my position" is tapped and no position is known yet. */
  onRequestLocation?: () => void;
  community: CommunityLayer | null;
  onWithdrawReport?: (reportId: string) => void;
  /** Changes with each answer that has something to show. */
  answerKey: string | null;
  /** The card or panel that lies over the map, if any. */
  cover: 'card' | 'plan' | null;
  /** A harbour just picked, with no answer for it yet: the map goes to it. */
  atHarbour?: string | null;
  /** The map's pictures cannot be fetched: the plain coastline is drawn under them. */
  plainCoast?: boolean;
  /** Counts the times the connection came back. */
  attempt?: number;
  /** The zone of the saved trip, when the list it came from is not here. */
  savedZone?: PfzAdvisory | null;
}

const NO_FEATURES: CoastalFeature[] = [];
const NO_ALERTS: MarineAlert[] = [];
const NO_RANKED: RankedPfz[] = [];
const NO_LIMITS: ZoneGeometry[] = [];
const NO_CYCLONES: CycloneTrack[] = [];
/** Closer than this, a position and a harbour are the same place. */
const SAME_PLACE_DEG = 0.02;
/** Where the route's own label may stand, best first. */
const LABEL_PLACES = [0.5, 0.4, 0.6, 0.3, 0.7];
/** Close enough together that no name slips across the line between two. */
const ALONG = Array.from({ length: 31 }, (_, index) => index / 30);

/** Memoised: while an answer is being written the page draws itself many times. */
export default memo(function MarineMap(props: MarineMapProps) {
  const {
    basemap,
    onBasemapUnreachable,
    onChlorophyll,
    features,
    userLocation,
    accuracyM,
    safetyAlerts,
    safetyFeatures,
    locationIsAssumed,
    viewPoint,
    viewedName = null,
    assumedLocationLabel,
    rankedPfz,
    selectedPfzId,
    pickedPfzId = null,
    onSelectPfz,
    alerts,
    zones,
    askedBoundary = null,
    cyclones,
    region = null,
    oceanField,
    windField,
    windMoving,
    routeOptions,
    chosenRoute,
    routeDoubtful,
    routeUpdating = false,
    onChooseRoute,
    onOpenRoute,
    routeDetails,
    visibleLayers,
    locale,
    onRequestLocation,
    community,
    onWithdrawReport,
    answerKey,
    cover,
    atHarbour = null,
    plainCoast = false,
    attempt = 0,
    savedZone = null,
  } = props;
  const shows = (layer: MapLayerId): boolean => visibleLayers.includes(layer);
  const t = useMemo(() => uiText(locale), [locale]);
  const mapRef = useRef<L.Map | null>(null);
  const fitRef = useRef<(() => void) | null>(null);

  const showRoute = shows('route');
  const showZones = shows('pfz');
  const drawnZones = showZones ? rankedPfz : NO_RANKED;
  const current = useMemo(() => drawnZones.filter((zone) => zone.usable), [drawnZones]);
  const selectedId = current.some((zone) => zone.advisory.id === selectedPfzId)
    ? selectedPfzId
    : null;
  const route = showRoute ? chosenRoute : null;
  const samplesShown = routeDetails || shows('waves');

  const routeMark = useMemo(() => {
    if (!route?.plan) return null;
    const samples = route.samples
      .slice(1, -1)
      // Rough water is a danger and always marked; the rest is there to be asked for.
      .filter(({ level }) => samplesShown || level === 'high' || level === 'severe');
    return {
      label: routeUpdating ? `⟳ ${t('tripUpdating')}` : routeLabel(route, routeDoubtful, t, locale),
      doubtful: routeUpdating || isDoubtful(route, routeDoubtful),
      spots: pointsAlong(route.plan.path, LABEL_PLACES).map(({ point }) => point),
      along: pointsAlong(route.plan.path, ALONG).map(({ point }) => point),
      samples,
      onOpen: onOpenRoute,
    };
  }, [route, routeDoubtful, routeUpdating, samplesShown, onOpenRoute, t, locale]);

  // Asked about, with no position and no harbour picked: a pin, and nobody's place.
  const onlyAsked = viewPoint === null && viewedName !== null && locationIsAssumed;
  // The harbour the user picked is drawn as a harbour, not as a second dot on it.
  const pickedHarbour = useMemo(
    () =>
      locationIsAssumed && userLocation && !onlyAsked
        ? (features.find(
            ({ geometry: { coordinates } }) =>
              Math.abs(coordinates[0] - userLocation.longitude) < SAME_PLACE_DEG &&
              Math.abs(coordinates[1] - userLocation.latitude) < SAME_PLACE_DEG,
          ) ?? null)
        : null,
    [features, locationIsAssumed, onlyAsked, userLocation],
  );
  const headedFor = route?.destination.type === 'fishing_zone' ? null : route?.destination.id;
  const keyHarbourIds = useMemo(
    () =>
      new Set([pickedHarbour?.properties.id, headedFor].filter((id): id is string => Boolean(id))),
    [pickedHarbour, headedFor],
  );
  // The harbour left from stays on the map whatever is switched off.
  const harbours = useMemo(
    () =>
      visibleLayers.includes('features')
        ? features
        : keyHarbourIds.size > 0
          ? features.filter(({ properties }) => keyHarbourIds.has(properties.id))
          : NO_FEATURES,
    [features, keyHarbourIds, visibleLayers],
  );

  const layer = sampledLayer(visibleLayers);
  const marks = useMemo(
    () => seaMarks(layer, oceanField, windField, t),
    [layer, oceanField, windField, t],
  );

  const origin = viewPoint ?? userLocation;
  const asked = useMemo(
    // With no place of the user's own known, the place asked about is all there is.
    () => {
      const point = viewPoint ?? (locationIsAssumed ? userLocation : null);
      return point && viewedName ? { point, name: viewedName } : null;
    },
    [locationIsAssumed, userLocation, viewPoint, viewedName],
  );
  // A harbour or a named place is said by its name: it is not where somebody is.
  const measuredFrom = useMemo(
    () =>
      userLocation && (!locationIsAssumed || assumedLocationLabel)
        ? { point: userLocation, name: locationIsAssumed ? assumedLocationLabel : null }
        : null,
    [userLocation, locationIsAssumed, assumedLocationLabel],
  );
  const harbourFirst = atHarbour !== null && !answerKey && !selectedId && routeOptions.length === 0;
  const results = useMemo(
    () =>
      region
        ? regionPoints(region, visibleLayers.includes('cyclones') ? cyclones : [])
        : askedBoundary && origin
          ? // Both ends of the distance that was asked for.
            [origin, askedBoundary.nearest].map(({ longitude, latitude }): Position => [
              longitude,
              latitude,
            ])
          : harbourFirst
            ? []
            : resultPoints({
                routes: showRoute
                  ? routeOptions.flatMap(({ plan }) => (plan ? [plan.path] : []))
                  : [],
                zones: current.map(({ advisory, wayKm, usable }) => ({
                  id: advisory.id,
                  lines: advisory.lines,
                  distanceKm: wayKm,
                  usable,
                })),
                selectedId,
                origin,
                reachKm: PFZ_REACH_KM,
                storms: visibleLayers.includes('cyclones')
                  ? cyclones.flatMap(({ observed, forecast }) => {
                      const latest = observed.at(-1) ?? forecast[0];
                      return latest ? [[latest.position.longitude, latest.position.latitude]] : [];
                    })
                  : [],
              }),
    [
      region,
      askedBoundary,
      harbourFirst,
      showRoute,
      routeOptions,
      current,
      selectedId,
      origin,
      visibleLayers,
      cyclones,
    ],
  );
  const routeKey = showRoute ? routeOptions.map(({ id }) => id).join() : '';

  function recenter(): void {
    const map = mapRef.current;
    if (!userLocation) {
      onRequestLocation?.();
      return;
    }
    if (!map) return;
    const size = map.getSize();
    const target: [number, number] = [userLocation.latitude, userLocation.longitude];
    if (size.x > 0 && size.y > 0) map.flyTo(target, Math.max(map.getZoom(), 11), { duration: 0.8 });
    else map.setView(target, 11, { animate: false });
  }

  return (
    <div className="marine-map relative h-full w-full" data-view={basemap}>
      <MapContainer
        ref={mapRef}
        center={[DEFAULT_MAP_CENTER.latitude, DEFAULT_MAP_CENTER.longitude]}
        zoom={DEFAULT_MAP_ZOOM}
        scrollWheelZoom
        zoomControl={false}
        className="marine-canvas h-full w-full"
        minZoom={4}
        maxZoom={16}
      >
        {plainCoast ? <OfflineCoast /> : null}
        <Basemap view={basemap} attempt={attempt} onUnreachable={onBasemapUnreachable} />
        <ViewDirector
          results={results}
          focus={origin}
          asked={`${answerKey ?? ''}/${selectedId ?? ''}/${routeKey}/${atHarbour ?? ''}`}
          cover={cover}
          fitRef={fitRef}
        />
        <SeaPicture
          layer={layer}
          chlorophyll={shows('chlorophyll')}
          onChlorophyll={onChlorophyll}
          field={oceanField}
          wind={windField}
          moving={windMoving}
        />
        <Limits
          zones={shows('zones') ? zones : NO_LIMITS}
          alerts={shows('alerts') ? alerts : NO_ALERTS}
          cyclones={shows('cyclones') ? cyclones : NO_CYCLONES}
          from={measuredFrom}
          asked={shows('zones') ? askedBoundary : null}
          locale={locale}
          t={t}
        />
        {savedZone && showZones ? <SavedZoneLine zone={savedZone} locale={locale} t={t} /> : null}
        <ZoneLines zones={drawnZones} selectedId={selectedId} onSelect={onSelectPfz} t={t} />
        {showRoute ? (
          <RouteLines
            options={routeOptions}
            chosen={route}
            outdated={routeDoubtful}
            updating={routeUpdating}
            onChoose={onChooseRoute}
            onOpen={onOpenRoute}
            locale={locale}
            t={t}
          />
        ) : null}
        {shows('community') && community ? (
          <People
            community={community}
            locale={locale}
            t={t}
            {...(onWithdrawReport ? { onWithdraw: onWithdrawReport } : {})}
          />
        ) : null}
        {userLocation && !pickedHarbour && !onlyAsked ? (
          <You
            position={userLocation}
            accuracyM={locationIsAssumed ? null : accuracyM}
            assumedName={locationIsAssumed ? (assumedLocationLabel ?? t('myLocation')) : null}
            t={t}
          />
        ) : null}
        <MapMarks
          zones={current}
          selectedId={selectedId}
          pickedId={pickedPfzId}
          onSelectZone={onSelectPfz}
          harbours={harbours}
          keyHarbourIds={keyHarbourIds}
          alerts={shows('alerts') ? alerts : NO_ALERTS}
          position={pickedHarbour || onlyAsked ? null : userLocation}
          asked={asked}
          route={routeMark}
          seaMarks={marks}
          t={t}
        />
        <WatchFindings alerts={safetyAlerts} features={safetyFeatures} locale={locale} t={t} />
      </MapContainer>

      <div className="map-controls absolute top-[4.25rem] right-3 z-[1000] flex flex-col gap-2 max-lg:top-[3.25rem] max-lg:right-2">
        <button
          type="button"
          onClick={recenter}
          aria-label={t('mapRecenter')}
          title={t('mapRecenter')}
          className="map-control"
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="3.5" fill="currentColor" />
            <circle cx="12" cy="12" r="7.5" />
            <path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => fitRef.current?.()}
          aria-label={t('mapFit')}
          title={t('mapFit')}
          className="map-control"
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          </svg>
        </button>
        {/* Hidden where the map is low or a card lies over it: two fingers do the same there. */}
        <div
          className={`map-zoom flex flex-col overflow-hidden rounded-2xl bg-white shadow-float ${
            cover ? 'max-lg:hidden' : ''
          }`}
        >
          <button
            type="button"
            onClick={() => mapRef.current?.fire('byhand').zoomIn()}
            aria-label={t('mapZoomIn')}
            title={t('mapZoomIn')}
            className="map-control map-control--joined"
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          <span className="mx-2.5 h-px bg-line" aria-hidden />
          <button
            type="button"
            onClick={() => mapRef.current?.fire('byhand').zoomOut()}
            aria-label={t('mapZoomOut')}
            title={t('mapZoomOut')}
            className="map-control map-control--joined"
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M5 12h14" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
});
