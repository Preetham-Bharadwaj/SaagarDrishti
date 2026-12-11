'use client';

import 'leaflet/dist/leaflet.css';

import {
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  type CoastalFeature,
  type CoastalFeatureKind,
  type CycloneTrack,
  type GeoPoint,
  type MarineAlert,
  type OceanField,
  type PfzAdvisory,
  type RoutePlan,
} from '@saagardrishti/shared';
import L from 'leaflet';
import { Fragment, useEffect } from 'react';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Pane,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';

import { type MapLayerId } from './mapLayers';
import type { ZoneGeometry } from '@/lib/api';
import type { PressureLevel, RankedPfz } from '@/lib/pfzRanking';

/** Cap how many zone chips are drawn, so the map near a busy coast stays legible. */
const MAP_CHIP_LIMIT = 16;

/**
 * Chlorophyll-a overlay — a real NASA satellite raster, not sampled points.
 *
 * Ocean-colour chlorophyll only exists as gappy satellite swaths, so it reads
 * far better as a continuous colour field than as dots, and a tile layer covers
 * the whole map rather than a grid near the user. Source: NASA EOSDIS GIBS,
 * VIIRS/NOAA-20 Chlorophyll-a (configurable). It is drawn in its own Leaflet
 * pane so the dark-tile CSS filter (which only targets the base tile pane) does
 * not invert its colours.
 */
const GIBS_CHL_LAYER =
  process.env.NEXT_PUBLIC_GIBS_CHLOROPHYLL_LAYER ?? 'VIIRS_NOAA20_Chlorophyll_a';
const GIBS_CHL_ATTRIBUTION = 'Chlorophyll: NASA EOSDIS GIBS · VIIRS/NOAA-20';

/** Most recent day satellite ocean-colour is reliably published (UTC, with lag). */
function recentOceanColourDate(): string {
  const d = new Date(Date.now() - 2 * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function gibsChlorophyllUrl(): string {
  return (
    `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${GIBS_CHL_LAYER}` +
    `/default/${recentOceanColourDate()}/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png`
  );
}

/** Linear blend between two hex colours, t in [0,1]. */
function mix(from: string, to: string, t: number): string {
  const clamp = Math.max(0, Math.min(1, t));
  const a = [
    parseInt(from.slice(1, 3), 16),
    parseInt(from.slice(3, 5), 16),
    parseInt(from.slice(5, 7), 16),
  ];
  const b = [
    parseInt(to.slice(1, 3), 16),
    parseInt(to.slice(3, 5), 16),
    parseInt(to.slice(5, 7), 16),
  ];
  const c = a.map((channel, i) => Math.round(channel + ((b[i] as number) - channel) * clamp));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/** SST colour ramp: cool blue → warm orange over roughly 22–32 °C. */
function sstColor(celsius: number): string {
  return mix(MAP_INK.sstCool, MAP_INK.sstWarm, (celsius - 22) / 10);
}

/** Wave colour ramp by significant height: calm green → rough crimson. */
function waveColor(metres: number): string {
  if (metres >= 2.5) {
    return MAP_INK.waveRough;
  }
  if (metres >= 1.25) {
    return MAP_INK.waveModerate;
  }
  return MAP_INK.waveCalm;
}

/** An arrow pointing along a current's heading, sized a little by speed. */
function currentArrowIcon(headingDeg: number, speedKmh: number): L.DivIcon {
  const size = Math.round(16 + Math.min(10, speedKmh * 4));
  return L.divIcon({
    className: '',
    // A white halo, not a black one: the arrow sits on pale water now.
    html: `<div style="transform:translate(-50%,-50%) rotate(${headingDeg}deg);font-size:${size}px;line-height:1;color:${MAP_INK.current};text-shadow:0 0 3px rgba(255,255,255,0.9)">↑</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

/**
 * Pressure meter colours — low (calm/quiet) to high (busy).
 *
 * Drawn as an 8px dot inside the now-white PFZ chip, so these are the darker
 * steps of the signal palette: the brand lime and amber are pitched for navy
 * and a dot that small simply disappears against white.
 */
const PRESSURE_DOT: Record<PressureLevel, string> = {
  low: '#4d7c0f',
  medium: '#b45309',
  high: '#be123c',
};

/** Risk → colour for the route badge, matching the rest of the signal palette. */
const RISK_COLOR: Record<string, string> = {
  low: '#a3e635',
  moderate: '#fbbf24',
  high: '#f97316',
  severe: '#fb7185',
  unknown: '#94a3b8',
};

/** A tappable "PFZ 1 · 42 km" pill, drawn on the zone's representative point. */
/** Minimal escape for text interpolated into a Leaflet divIcon's raw HTML string. */
function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function pfzChipIcon(zone: RankedPfz, selected: boolean): L.DivIcon {
  const avoid = zone.advisory.geofenceWarning !== null;
  const classes = ['pfz-chip'];
  if (avoid) {
    classes.push('pfz-chip--avoid');
  } else if (selected) {
    classes.push('pfz-chip--selected');
  } else if (zone.recommended) {
    classes.push('pfz-chip--recommended');
  }
  const dot = avoid ? '#e11d48' : PRESSURE_DOT[zone.pressure.level];
  const meta =
    zone.distanceKm === null
      ? ''
      : `<span class="pfz-chip__meta">${zone.distanceKm.toFixed(0)} km</span>`;
  const star = avoid ? '⚠ ' : zone.recommended ? '★ ' : '';
  return L.divIcon({
    className: '',
    html: `<div class="${classes.join(' ')}" title="${avoid ? escapeHtmlAttr('Avoid: ' + (zone.advisory.geofenceWarning ?? '')) : ''}"><span class="pfz-chip__dot" style="background:${dot}"></span>${star}PFZ ${zone.rank}${meta}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export interface MarineMapProps {
  features: CoastalFeature[];
  /** GPS position, or a place resolved from the question when GPS is absent. */
  userLocation: GeoPoint | null;
  /** True when `userLocation` came from text, not the device's GPS. */
  locationIsAssumed: boolean;
  /** Human-readable place name for an assumed location, e.g. "Mangaluru, Karnataka". */
  assumedLocationLabel: string | null;
  searchRadiusKm: number;
  pfz: PfzAdvisory[];
  /** Ranked zones for the tappable chips + pressure meters. */
  rankedPfz: RankedPfz[];
  selectedPfzId: string | null;
  onSelectPfz: (advisoryId: string, point: GeoPoint) => void;
  alerts: MarineAlert[];
  zones: ZoneGeometry[];
  cyclones: CycloneTrack[];
  /** Sampled sea conditions for the SST / currents / waves overlays. */
  oceanField: OceanField | null;
  /** Route drawn from the latest chat answer, if any. */
  route: RoutePlan | null;
  /** Route the user planned by tapping a zone; takes visual priority. */
  interactiveRoute: RoutePlan | null;
  visibleLayers: MapLayerId[];
}

/**
 * Basemap tiles.
 *
 * Defaults to OpenStreetMap: genuinely free, no API key, and it will not start
 * demanding one. OSM tiles are light, and the map is deliberately light too —
 * `globals.css` washes the tile pane out into a quiet basemap so the fishing
 * zones, route and warnings are the only strong colours on it.
 *
 * The provider is configurable because tile terms change — CARTO's keyless
 * basemaps, used here previously, now watermark every tile with
 * "API KEY REQUIRED". To use a keyed provider instead, set these in
 * apps/web/.env.local and turn the darkening filter off:
 *
 *   NEXT_PUBLIC_MAP_TILE_URL=https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?api_key=YOUR_KEY
 *   NEXT_PUBLIC_MAP_TILE_ATTRIBUTION=&copy; OpenStreetMap contributors &copy; CARTO
 *   NEXT_PUBLIC_MAP_TILE_SUBDOMAINS=a,b,c,d
 *
 * A provider whose tiles are already quiet needs no wash; set
 * NEXT_PUBLIC_MAP_TILE_PREWASHED=true to turn the filter off. Pointing this at
 * a DARK basemap will not work without also retuning `MAP_INK` below, which is
 * pitched for a pale background.
 *
 * OSM's tile policy suits development and light use; a deployed app with real
 * traffic should move to a provider with a usage agreement.
 */
const TILE_URL =
  process.env.NEXT_PUBLIC_MAP_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

const TILE_ATTRIBUTION =
  process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION ??
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const TILE_SUBDOMAINS = process.env.NEXT_PUBLIC_MAP_TILE_SUBDOMAINS?.split(',')
  .map((entry) => entry.trim())
  .filter((entry) => entry.length > 0);

/** True when the provider's tiles are already muted and need no wash. */
const TILES_ARE_PREWASHED = process.env.NEXT_PUBLIC_MAP_TILE_PREWASHED === 'true';

/**
 * The palette for everything DRAWN on the map.
 *
 * Deliberately not `MAP_LAYERS`' colours. Those are pitched for the dark
 * shell — the brand lime, teal and sky are bright because they sit on navy —
 * and on a pale basemap they turn into washed-out pastels that a fisherman
 * squinting at a phone in daylight cannot pick out. Each entry here is the
 * darker step of the same hue, so the legend chips and the map still read as
 * the same colour language while both are legible on their own background.
 *
 * The chips keep `MAP_LAYERS`; only the map uses this.
 */
const MAP_INK = {
  port: '#0369a1',
  harbour: '#4d7c0f',
  landing: '#b45309',
  pfz: '#4d7c0f',
  route: '#0e7490',
  /** Drawn under the route line so it stays visible over land, sea and labels. */
  routeCasing: '#ffffff',
  cyclone: '#c2410c',
  current: '#0f766e',
  position: '#0891b2',
  positionAssumed: '#b45309',
  /** Ring around the position dot; dark, because the dot sits on pale water. */
  positionRing: '#0f172a',
  sstCool: '#0284c7',
  sstWarm: '#ea580c',
  waveCalm: '#4d7c0f',
  waveModerate: '#b45309',
  waveRough: '#be123c',
  unknown: '#475569',
} as const;

/** Maritime zones, in the light-map palette. See `MAP_INK`. */
const MAP_ZONE_COLORS: Record<string, string> = {
  eez: '#7c3aed',
  territorial_waters: '#2563eb',
  contiguous_zone: '#4f46e5',
  international_boundary: '#be123c',
  restricted_area: '#c2410c',
  marine_protected_area: '#047857',
};

/** Alert severities, in the light-map palette. See `MAP_INK`. */
const MAP_ALERT_COLORS: Record<string, string> = {
  extreme: '#9f1239',
  severe: '#e11d48',
  moderate: '#b45309',
  minor: '#4d7c0f',
  unknown: '#475569',
};

const KIND_STYLE: Record<CoastalFeatureKind, { color: string; label: string }> = {
  major_port: { color: MAP_INK.port, label: 'Major port' },
  fishing_harbour: { color: MAP_INK.harbour, label: 'Fishing harbour' },
  landing_centre: { color: MAP_INK.landing, label: 'Landing centre' },
};

/** Recentres when a new position arrives, and frames a route when one is drawn. */
function MapFocus({ position, route }: { position: GeoPoint | null; route: RoutePlan | null }) {
  const map = useMap();

  useEffect(() => {
    if (route && route.path.length >= 2) {
      const bounds = route.path.map(([lon, lat]) => [lat, lon] as [number, number]);
      map.fitBounds(bounds, { padding: [60, 60], maxZoom: 11 });
      return;
    }
    if (position) {
      map.flyTo([position.latitude, position.longitude], 9, { duration: 1.2 });
    }
  }, [map, position, route]);

  return null;
}

export default function MarineMap({
  features,
  userLocation,
  locationIsAssumed,
  assumedLocationLabel,
  searchRadiusKm,
  pfz,
  rankedPfz,
  selectedPfzId,
  onSelectPfz,
  alerts,
  zones,
  cyclones,
  oceanField,
  route,
  interactiveRoute,
  visibleLayers,
}: MarineMapProps) {
  const shows = (layer: MapLayerId): boolean => visibleLayers.includes(layer);

  // The zone the user tapped drives the map; fall back to a chat-answer route.
  const activeRoute = interactiveRoute ?? route;

  return (
    <div className="relative h-full w-full">
      {activeRoute && activeRoute.path.length >= 2 ? (
        <div className="pointer-events-none absolute top-3 left-1/2 z-[1000] -translate-x-1/2">
          <div className="flex items-center gap-2 rounded-full border border-signal-teal/40 bg-abyss-900/90 px-3 py-1.5 text-[11px] font-medium text-foam-100 shadow-lg">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: RISK_COLOR[activeRoute.risk] ?? '#94a3b8' }}
              aria-hidden
            />
            <span className="text-signal-teal">
              {interactiveRoute ? 'Planned route' : 'Suggested route'}
            </span>
            <span className="opacity-50">|</span>
            <span>{activeRoute.totalDistanceKm.toFixed(0)} km</span>
            {activeRoute.estimatedHours !== null ? (
              <span className="opacity-70">· ~{activeRoute.estimatedHours.toFixed(1)} hrs</span>
            ) : null}
            {activeRoute.destinationName ? (
              <span className="opacity-70">· {activeRoute.destinationName}</span>
            ) : null}
          </div>
        </div>
      ) : null}

      <MapContainer
        center={[DEFAULT_MAP_CENTER.latitude, DEFAULT_MAP_CENTER.longitude]}
        zoom={DEFAULT_MAP_ZOOM}
        scrollWheelZoom
        className={`h-full w-full ${TILES_ARE_PREWASHED ? '' : 'map-light-tiles'}`}
        minZoom={3}
        maxZoom={16}
      >
        <TileLayer
          url={TILE_URL}
          attribution={TILE_ATTRIBUTION}
          // OpenStreetMap serves from one host now; the old {s} subdomains are
          // deprecated. A keyed provider that still uses them can set
          // NEXT_PUBLIC_MAP_TILE_SUBDOMAINS.
          {...(TILE_SUBDOMAINS ? { subdomains: TILE_SUBDOMAINS } : {})}
        />

        <MapFocus position={userLocation} route={activeRoute} />

        {/* Chlorophyll raster — own pane, above base tiles, below markers, and
            outside the basemap wash so its ocean-colour palette stays true. */}
        {shows('chlorophyll') ? (
          <Pane name="chlorophyll-pane" style={{ zIndex: 250 }}>
            <TileLayer
              url={gibsChlorophyllUrl()}
              attribution={GIBS_CHL_ATTRIBUTION}
              maxNativeZoom={7}
              opacity={0.72}
              // L2 swaths leave transparent gaps; never fill them with a colour.
              className="chlorophyll-tiles"
            />
          </Pane>
        ) : null}

        {/* Sampled ocean overlays sit just above the tiles, beneath markers. */}
        {shows('sst') && oceanField
          ? oceanField.points.map((sample, index) =>
              sample.sstC === null ? null : (
                <CircleMarker
                  key={`sst-${index}`}
                  center={[sample.point.latitude, sample.point.longitude]}
                  radius={11}
                  pathOptions={{
                    color: sstColor(sample.sstC),
                    weight: 0,
                    fillColor: sstColor(sample.sstC),
                    fillOpacity: 0.5,
                  }}
                >
                  <Tooltip direction="top">{sample.sstC.toFixed(1)}&deg;C</Tooltip>
                </CircleMarker>
              ),
            )
          : null}

        {shows('waves') && oceanField
          ? oceanField.points.map((sample, index) =>
              sample.waveHeightM === null ? null : (
                <CircleMarker
                  key={`wave-${index}`}
                  center={[sample.point.latitude, sample.point.longitude]}
                  radius={9}
                  pathOptions={{
                    color: waveColor(sample.waveHeightM),
                    weight: 1.5,
                    fillColor: waveColor(sample.waveHeightM),
                    fillOpacity: 0.3,
                  }}
                >
                  <Tooltip direction="top">{sample.waveHeightM.toFixed(1)} m waves</Tooltip>
                </CircleMarker>
              ),
            )
          : null}

        {shows('currents') && oceanField
          ? oceanField.points.map((sample, index) =>
              sample.currentKmh === null || sample.currentDirectionDeg === null ? null : (
                <Marker
                  key={`cur-${index}`}
                  position={[sample.point.latitude, sample.point.longitude]}
                  icon={currentArrowIcon(sample.currentDirectionDeg, sample.currentKmh)}
                >
                  <Tooltip direction="top">{sample.currentKmh.toFixed(1)} km/h current</Tooltip>
                </Marker>
              ),
            )
          : null}

        {/* Boundaries sit underneath everything else. */}
        {shows('zones')
          ? zones.map((zone) =>
              zone.rings.map((ring, index) => (
                <Polygon
                  key={`${zone.id}-${index}`}
                  positions={ring.map(
                    ([lon, lat]) => [lat as number, lon as number] as [number, number],
                  )}
                  pathOptions={{
                    color: MAP_ZONE_COLORS[zone.kind] ?? MAP_ZONE_COLORS.eez,
                    weight: 1.5,
                    opacity: 0.75,
                    fillOpacity: 0.06,
                    dashArray: zone.official ? undefined : '4 4',
                  }}
                >
                  <Popup>
                    <strong>{zone.name}</strong>
                    <br />
                    <span className="text-xs">{zone.kind.replace(/_/g, ' ')}</span>
                    {zone.official ? null : (
                      <>
                        <br />
                        <span className="text-xs">Approximate — not an official boundary</span>
                      </>
                    )}
                  </Popup>
                </Polygon>
              )),
            )
          : null}

        {shows('alerts')
          ? alerts.map((alert) => {
              const color = MAP_ALERT_COLORS[alert.severity] ?? MAP_INK.unknown;
              return (
                <Fragment key={alert.id}>
                  {alert.polygon && alert.polygon.length >= 3 ? (
                    <Polygon
                      positions={alert.polygon.map(([lon, lat]) => [lat, lon] as [number, number])}
                      pathOptions={{ color, weight: 1.5, opacity: 0.85, fillOpacity: 0.14 }}
                    >
                      <Popup>
                        <strong>{alert.headline}</strong>
                        <br />
                        <span className="text-xs">
                          {alert.severity} · {alert.issuedBy}
                        </span>
                      </Popup>
                    </Polygon>
                  ) : null}
                  {alert.centroid ? (
                    <CircleMarker
                      center={[alert.centroid.latitude, alert.centroid.longitude]}
                      radius={7}
                      pathOptions={{
                        color: '#ffffff',
                        weight: 2,
                        fillColor: color,
                        fillOpacity: 0.95,
                      }}
                    >
                      <Popup>
                        <strong>{alert.headline}</strong>
                        <br />
                        <span className="text-xs">
                          {alert.severity} · {alert.issuedBy}
                        </span>
                        {alert.areas.length > 0 ? (
                          <>
                            <br />
                            <span className="text-xs">{alert.areas.slice(0, 3).join(', ')}</span>
                          </>
                        ) : null}
                      </Popup>
                    </CircleMarker>
                  ) : null}
                </Fragment>
              );
            })
          : null}

        {shows('pfz')
          ? pfz.flatMap((advisory) =>
              advisory.lines.map((line, index) => (
                <Polyline
                  key={`${advisory.id}-${index}`}
                  positions={line.map(([lon, lat]) => [lat, lon] as [number, number])}
                  pathOptions={{ color: MAP_INK.pfz, weight: 3.5, opacity: 0.9 }}
                >
                  <Popup>
                    <strong>Potential fishing zone</strong>
                    <br />
                    <span className="text-xs">
                      INCOIS advisory
                      {advisory.advisoryDate ? ` · ${advisory.advisoryDate}` : ''}
                      {advisory.distanceKm !== null
                        ? ` · ${advisory.distanceKm.toFixed(1)} km away`
                        : ''}
                    </span>
                  </Popup>
                </Polyline>
              )),
            )
          : null}

        {/* Tappable zone chips — the most reachable ones, tap to route. Hidden
            until there is an origin to rank them from: with no location (GPS
            or a place resolved from the question), "nearest" is meaningless,
            and scattering every advisory nationwide is clutter, not a feature. */}
        {shows('pfz') && rankedPfz.some((zone) => zone.distanceKm !== null)
          ? rankedPfz
              .slice(0, MAP_CHIP_LIMIT)
              .map((zone) => (
                <Marker
                  key={`chip-${zone.advisory.id}`}
                  position={[zone.point.latitude, zone.point.longitude]}
                  icon={pfzChipIcon(zone, zone.advisory.id === selectedPfzId)}
                  eventHandlers={{ click: () => onSelectPfz(zone.advisory.id, zone.point) }}
                />
              ))
          : null}

        {shows('cyclones')
          ? cyclones.map((track) => {
              const points = [...track.observed, ...track.forecast];
              if (points.length < 2) {
                return null;
              }
              return (
                <Polyline
                  key={track.name}
                  positions={points.map(
                    (fix) => [fix.position.latitude, fix.position.longitude] as [number, number],
                  )}
                  pathOptions={{
                    color: MAP_INK.cyclone,
                    weight: 3,
                    opacity: 0.95,
                    dashArray: '6 4',
                  }}
                >
                  <Popup>
                    <strong>{track.name}</strong>
                    <br />
                    <span className="text-xs">
                      IMD track
                      {track.nearestDistanceKm !== null
                        ? ` · nearest ${track.nearestDistanceKm.toFixed(0)} km`
                        : ''}
                    </span>
                  </Popup>
                </Polyline>
              );
            })
          : null}

        {shows('route') && activeRoute && activeRoute.path.length >= 2 ? (
          <>
            {/* A white casing underneath, the way a road is drawn: it separates
                the route from pale sea, pale land and the labels alike. */}
            <Polyline
              positions={activeRoute.path.map(([lon, lat]) => [lat, lon] as [number, number])}
              pathOptions={{ color: MAP_INK.routeCasing, weight: 8, opacity: 0.9 }}
            />
            <Polyline
              positions={activeRoute.path.map(([lon, lat]) => [lat, lon] as [number, number])}
              pathOptions={{ color: MAP_INK.route, weight: 4, opacity: 1 }}
            >
              <Popup>
                <strong>{interactiveRoute ? 'Planned route' : 'Suggested route'}</strong>
                <br />
                <span className="text-xs">
                  {activeRoute.totalDistanceKm.toFixed(0)} km
                  {activeRoute.estimatedHours !== null
                    ? ` · ~${activeRoute.estimatedHours.toFixed(1)} h`
                    : ''}
                  {` · ${activeRoute.risk} sea state`}
                </span>
              </Popup>
            </Polyline>
          </>
        ) : null}

        {userLocation ? (
          <>
            <Circle
              center={[userLocation.latitude, userLocation.longitude]}
              radius={searchRadiusKm * 1000}
              pathOptions={{
                color: locationIsAssumed ? MAP_INK.positionAssumed : MAP_INK.position,
                weight: 1.5,
                opacity: 0.55,
                fillColor: locationIsAssumed ? MAP_INK.positionAssumed : MAP_INK.position,
                fillOpacity: 0.07,
                dashArray: locationIsAssumed ? '6 5' : undefined,
              }}
            />
            <CircleMarker
              center={[userLocation.latitude, userLocation.longitude]}
              radius={7}
              pathOptions={{
                color: MAP_INK.positionRing,
                weight: 2.5,
                fillColor: locationIsAssumed ? MAP_INK.positionAssumed : MAP_INK.position,
                fillOpacity: 1,
              }}
            >
              <Popup>
                {locationIsAssumed ? (
                  <>
                    <strong>Assumed position</strong>
                    <br />
                    <span className="text-xs">
                      {assumedLocationLabel ?? 'Named in your question'} — not a GPS fix
                    </span>
                  </>
                ) : (
                  <strong>Your position</strong>
                )}
                <br />
                {userLocation.latitude.toFixed(4)}&deg;N, {userLocation.longitude.toFixed(4)}&deg;E
              </Popup>
            </CircleMarker>
          </>
        ) : null}

        {shows('features')
          ? features.map((feature) => {
              const [longitude, latitude] = feature.geometry.coordinates;
              const style = KIND_STYLE[feature.properties.kind];
              return (
                <CircleMarker
                  key={feature.properties.id}
                  center={[latitude, longitude]}
                  radius={5}
                  pathOptions={{
                    color: '#ffffff',
                    weight: 1.5,
                    fillColor: style.color,
                    fillOpacity: 0.95,
                  }}
                >
                  <Popup>
                    <strong>{feature.properties.name}</strong>
                    <br />
                    <span className="text-xs">
                      {style.label} · {feature.properties.state}
                    </span>
                    {feature.properties.distanceKm === undefined ? null : (
                      <>
                        <br />
                        <span className="text-xs">
                          {feature.properties.distanceKm.toFixed(1)} km from your position
                        </span>
                      </>
                    )}
                  </Popup>
                </CircleMarker>
              );
            })
          : null}
      </MapContainer>
    </div>
  );
}
