'use client';

import 'leaflet/dist/leaflet.css';

import {
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  describeSafetyAlert,
  greatCircleKm,
  kmToNm,
  routeStatusLabel,
  type CoastalFeature,
  type CoastalFeatureKind,
  type CommunityLayer,
  type CommunityReport,
  type CycloneTrack,
  type GeoPoint,
  type MarineAlert,
  type OceanField,
  type PfzAdvisory,
  type Position,
  type RouteOption,
  type RouteSample,
  type SafetyAlert,
  type SafetyMapFeature,
} from '@saagardrishti/shared';
import L from 'leaflet';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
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

import { CATEGORY_ICON, categoryKey } from './CommunityControls';
import { type MapLayerId } from './mapLayers';
import { optionName, ROUTE_STATUS_STYLE } from './RouteCards';
import { safetyAlertTitle } from './SafetyWatchPanel';
import type { ZoneGeometry } from '@/lib/api';
import { uiText, type Translate, type UiKey } from '@/lib/i18n';
import type { RankedPfz } from '@/lib/pfzRanking';
import { spotLabel } from '@/lib/spotText';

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

/** Minimal escape for text interpolated into a Leaflet divIcon's raw HTML string. */
function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * A tappable "Spot 1 · 42 km" pill on the zone's representative point. The
 * same words as the chat card (`spotLabel`), so the two always agree. A fish
 * marks a spot, a star the recommended one, a warning sign one to avoid —
 * never colour alone.
 */
function pfzChipIcon(zone: RankedPfz, selected: boolean, label: string): L.DivIcon {
  const avoid = zone.advisory.geofenceWarning !== null;
  const classes = ['pfz-chip'];
  if (avoid) {
    classes.push('pfz-chip--avoid');
  } else if (selected) {
    classes.push('pfz-chip--selected');
  } else if (zone.recommended) {
    classes.push('pfz-chip--recommended');
  }
  const sign = avoid ? '⚠' : zone.recommended ? '★' : '🐟';
  return L.divIcon({
    className: '',
    html: `<div class="${classes.join(' ')}" title="${avoid ? escapeHtmlAttr('Avoid: ' + (zone.advisory.geofenceWarning ?? '')) : ''}"><span class="pfz-chip__sign" aria-hidden="true">${sign}</span>${escapeHtmlAttr(label)}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

/**
 * Which zone chips have room for their full label at this zoom. Chips are
 * placed best-first (the selected zone, then by rank); one that would overlap
 * a chip already placed is drawn as just its number, so nothing vanishes and
 * no two labels sit on top of each other. Measured in layer pixels, which
 * depend on the zoom but not on panning, so only a zoom recomputes it.
 */
function useChipRoom(zones: RankedPfz[], selectedId: string | null, labels: string[]): boolean[] {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  useEffect(() => {
    const update = () => setZoom(map.getZoom());
    map.on('zoomend', update);
    return () => {
      map.off('zoomend', update);
    };
  }, [map]);
  return useMemo(() => {
    void zoom;
    const order = zones
      .map((zone, index) => ({ zone, index }))
      .sort(
        (a, b) =>
          Number(b.zone.advisory.id === selectedId) - Number(a.zone.advisory.id === selectedId) ||
          a.zone.rank - b.zone.rank,
      );
    const placed: Array<{ x: number; y: number; w: number }> = [];
    const room = zones.map(() => false);
    for (const { zone, index } of order) {
      const point = map.latLngToLayerPoint([zone.point.latitude, zone.point.longitude]);
      // About 7.5 px a character at 13 px bold, plus the sign and padding.
      const w = (labels[index]?.length ?? 8) * 7.5 + 40;
      const clash = placed.some(
        (other) =>
          Math.abs(other.x - point.x) < (other.w + w) / 2 && Math.abs(other.y - point.y) < 32,
      );
      room[index] = !clash;
      placed.push({ x: point.x, y: point.y, w: clash ? 44 : w });
    }
    return room;
  }, [map, zones, selectedId, labels, zoom]);
}

function ZoneChips({
  zones,
  selectedId,
  t,
  onSelect,
}: {
  zones: RankedPfz[];
  selectedId: string | null;
  t: Translate;
  onSelect: (advisoryId: string, point: GeoPoint) => void;
}) {
  const labels = useMemo(() => zones.map((zone) => spotLabel(zone, t)), [zones, t]);
  const room = useChipRoom(zones, selectedId, labels);
  return (
    <>
      {zones.map((zone, index) => (
        <Marker
          key={`chip-${zone.advisory.id}`}
          position={[zone.point.latitude, zone.point.longitude]}
          title={labels[index]}
          icon={pfzChipIcon(
            zone,
            zone.advisory.id === selectedId,
            room[index] ? (labels[index] ?? '') : String(zone.rank),
          )}
          eventHandlers={{ click: () => onSelect(zone.advisory.id, zone.point) }}
        />
      ))}
    </>
  );
}

export interface MarineMapProps {
  features: CoastalFeature[];
  /** GPS position, or a place resolved from the question when GPS is absent. */
  userLocation: GeoPoint | null;
  /** GPS error of `userLocation`; null when it is not a measurement. */
  accuracyM?: number | null;
  /** What the safety watch found, and the points it may draw for it. */
  safetyAlerts?: SafetyAlert[];
  safetyFeatures?: SafetyMapFeature[];
  /** True when `userLocation` came from text, not the device's GPS. */
  locationIsAssumed: boolean;
  /** Where to centre when the answer is about somewhere the user is not. */
  viewPoint?: GeoPoint | null;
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
  /** Everything compared. Only those with a checked path can be drawn. */
  routeOptions: RouteOption[];
  chosenRoute: RouteOption | null;
  /** Out of date, or read back from the phone. */
  routeDoubtful: boolean;
  onChooseRoute: (optionId: string) => void;
  visibleLayers: MapLayerId[];
  /** Interface language, for the map's own controls and key. */
  locale?: string;
  /** Asked when "show my position" is tapped and no position is known yet. */
  onRequestLocation?: () => void;
  /** User-reported observations and approximate shared activity. */
  community?: CommunityLayer | null;
  /** The community store could not be read: say so, never draw "nobody". */
  communityFailed?: boolean;
  onWithdrawReport?: (reportId: string) => void;
  /** Draw every forecast figure along the chosen route, not only the rough ones. */
  routeDetails?: boolean;
}

/**
 * Community ink: violet, a hue no official layer uses, so a fisherman's
 * report can never be mistaken for an INCOIS zone or an IMD warning.
 * Hazards keep the violet ring but take an amber fill.
 */
const COMMUNITY_INK = {
  report: '#a21caf',
  hazard: '#b45309',
  activity: '#7e22ce',
} as const;

const HAZARD_CATEGORIES = new Set(['ROUGH_SEA', 'FLOATING_OBSTACLE', 'LOCAL_HAZARD']);

function activityIcon(count: number): L.DivIcon {
  return L.divIcon({
    className: '',
    html: `<div style="transform:translate(-50%,-50%);display:flex;align-items:center;gap:2px;padding:2px 7px;border-radius:999px;background:#fff;border:2px dashed ${COMMUNITY_INK.activity};color:${COMMUNITY_INK.activity};font:600 12px/1.4 system-ui,sans-serif;white-space:nowrap">⛵ ${count}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

/**
 * Each kind of danger has its own shape and sign, so it can be told apart
 * without colour: a triangle is an official warning, a square a forecast, a
 * diamond the nearest point of a boundary.
 */
const SAFETY_SIGN: Readonly<
  Record<SafetyMapFeature['kind'], { sign: string; radius: string; turn: number }>
> = {
  official_area: { sign: '⚠', radius: '50%', turn: 0 },
  official_point: { sign: '⚠', radius: '50%', turn: 0 },
  cyclone: { sign: '🌀', radius: '50%', turn: 0 },
  forecast_point: { sign: '≈', radius: '4px', turn: 0 },
  boundary_point: { sign: '⛔', radius: '3px', turn: 45 },
};

/** `label` comes from outside text (zone and storm names), so it is escaped. */
function safetyIcon(kind: SafetyMapFeature['kind'], color: string, label: string): L.DivIcon {
  const { sign, radius, turn } = SAFETY_SIGN[kind];
  // A forecast is read where the boat is; its sign must not cover the boat.
  const lift = kind === 'forecast_point' ? '-160%' : '-50%';
  return L.divIcon({
    className: '',
    html:
      `<div title="${escapeHtmlAttr(label)}" style="transform:translate(-50%,${lift}) rotate(${turn}deg);` +
      `width:28px;height:28px;display:flex;align-items:center;justify-content:center;` +
      `background:#fff;border:3px solid ${color};border-radius:${radius};box-shadow:0 1px 4px rgb(0 0 0/0.4)">` +
      `<span style="transform:rotate(${-turn}deg);font:700 15px/1 system-ui,sans-serif;color:${color}">${sign}</span></div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function CommunityReportPopup({
  report,
  t,
  timeFormat,
  onWithdraw,
}: {
  report: CommunityReport;
  t: Translate;
  timeFormat: Intl.DateTimeFormat;
  onWithdraw?: (id: string) => void;
}) {
  return (
    <div className="space-y-1 text-sm">
      <strong>
        {CATEGORY_ICON[report.category]} {t(categoryKey(report.category))}
      </strong>
      <p className="text-xs font-semibold text-fuchsia-800">{t('userReported')}</p>
      <p className="text-xs">
        {t('reportedAt', { d: timeFormat.format(new Date(report.createdAt)) })}
      </p>
      <p className="text-xs">{t('approxKm', { n: report.positionPrecisionKm })}</p>
      {/* The author's own words: rendered as text, never interpreted. */}
      {report.description ? <p className="italic">“{report.description}”</p> : null}
      {report.mine && onWithdraw ? (
        <button
          type="button"
          onClick={() => onWithdraw(report.id)}
          className="mt-1 min-h-9 rounded border border-slate-400 px-2 text-xs"
        >
          {t('withdrawReport')}
        </button>
      ) : null}
    </div>
  );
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
 * frontend/.env.local and turn the darkening filter off:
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
  pfz: '#0b7f74',
  pfzSelected: '#087f98',
  route: '#1d4ed8',
  /** Routes compared but not chosen: grey, thinner, and underneath. */
  routeOther: '#64748b',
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

/** The chart follows a moving boat only in steps of this size. */
const REFOCUS_KM = 5;

/** The forecast along the chosen route, in the same colours as the sea layers. */
const SAMPLE_INK: Record<RouteSample['level'], string> = {
  low: MAP_INK.waveCalm,
  moderate: MAP_INK.waveModerate,
  high: MAP_INK.waveRough,
  severe: MAP_INK.waveRough,
  unknown: MAP_INK.unknown,
};

/** The figure is written out and rough water gets a sign, so colour is never the only clue. */
function sampleIcon(sample: RouteSample): L.DivIcon {
  const rough = sample.level === 'high' || sample.level === 'severe';
  const text = sample.waveM === null ? '?' : `${rough ? '⚠ ' : ''}${sample.waveM.toFixed(1)} m`;
  return L.divIcon({
    className: '',
    html: `<div style="transform:translate(-50%,-50%);display:inline-block;white-space:nowrap;padding:1px 5px;border-radius:8px;background:#fff;border:2px ${sample.waveM === null ? 'dashed' : 'solid'} ${SAMPLE_INK[sample.level]};color:#0f172a;font-size:11px;font-weight:600">${text}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

const toLatLon = (path: Position[]): Array<[number, number]> =>
  path.map(([lon, lat]) => [lat, lon]);

/** Recentres when a new position arrives, and frames a route when one is drawn. */
function MapFocus({ position, route }: { position: GeoPoint | null; route: Position[] | null }) {
  const map = useMap();
  const shown = useRef<{ position: GeoPoint | null; route: Position[] | null } | null>(null);

  // Leaflet measures its container once. When the panel is shown, resized or
  // laid out after mount, re-measure, or tiles stay grey and maths uses 0×0.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);

  useEffect(() => {
    // Leaflet's fly animation divides by the container size, so on a map that is
    // hidden or not laid out yet (0×0) every frame becomes LatLng(NaN, NaN) and
    // throws. Jump without animating there, and never pass non-finite coords.
    const size = map.getSize();
    const visible = size.x > 0 && size.y > 0;

    // A boat under way moves a little with every fix. Following each one would
    // snatch the chart away from whoever is looking at it.
    const before = shown.current;
    if (
      before &&
      before.route === route &&
      before.position &&
      position &&
      greatCircleKm(before.position, position) < REFOCUS_KM
    ) {
      return;
    }
    shown.current = { position, route };

    if (route && route.length >= 2) {
      const bounds = route
        .filter(([lon, lat]) => Number.isFinite(lat) && Number.isFinite(lon))
        .map(([lon, lat]) => [lat, lon] as [number, number]);
      if (bounds.length >= 2 && visible) {
        map.fitBounds(bounds, { padding: [60, 60], maxZoom: 11 });
        return;
      }
    }
    if (position && Number.isFinite(position.latitude) && Number.isFinite(position.longitude)) {
      const target: [number, number] = [position.latitude, position.longitude];
      if (visible) {
        map.flyTo(target, 9, { duration: 1.2 });
      } else {
        map.setView(target, 9, { animate: false });
      }
    }
  }, [map, position, route]);

  return null;
}

/**
 * Brings a spot into view once, when it is picked on a card or a chip, with
 * the boat or harbour in the frame too. Only on a change of choice: after
 * that the chart is the fisherman's to pan, and a planned route (which fits
 * itself) takes over.
 */
function FocusSpot({ spot, origin }: { spot: RankedPfz | null; origin: GeoPoint | null }) {
  const map = useMap();
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!spot || focused.current === spot.advisory.id) return;
    focused.current = spot.advisory.id;
    const size = map.getSize();
    if (size.x === 0 || size.y === 0) return;
    const points: Array<[number, number]> = spot.advisory.lines
      .flat()
      .map((position): [number, number] => [position[1], position[0]]);
    points.push([spot.point.latitude, spot.point.longitude]);
    if (origin) points.push([origin.latitude, origin.longitude]);
    const finite = points.filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon));
    if (finite.length >= 2) map.fitBounds(finite, { padding: [70, 70], maxZoom: 10 });
  }, [map, spot, origin]);
  return null;
}

export default function MarineMap({
  features,
  userLocation,
  accuracyM = null,
  safetyAlerts = [],
  safetyFeatures = [],
  viewPoint = null,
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
  routeOptions,
  chosenRoute,
  routeDoubtful,
  onChooseRoute,
  visibleLayers,
  locale = 'en',
  onRequestLocation,
  community = null,
  communityFailed = false,
  routeDetails = false,
  onWithdrawReport,
}: MarineMapProps) {
  const shows = (layer: MapLayerId): boolean => visibleLayers.includes(layer);
  const t = uiText(locale);
  const chipZones = useMemo(
    () => rankedPfz.filter((zone) => zone.usable).slice(0, MAP_CHIP_LIMIT),
    [rankedPfz],
  );
  const mapRef = useRef<L.Map | null>(null);
  // On a phone an open key covers the boat; it is one tap away there.
  const [legendOpen, setLegendOpen] = useState(() => window.innerWidth >= 640);
  const timeFormat = new Intl.DateTimeFormat(locale === 'en' ? 'en-IN' : `${locale}-IN`, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const otherRoutes = routeOptions.filter((option) => option.plan && option.id !== chosenRoute?.id);
  const unsure = (option: RouteOption): boolean =>
    routeDoubtful || option.status === 'insufficient_evidence';
  // Every option that is drawn, so that they can be compared without panning.
  const routeFrame = useMemo(() => {
    const points = routeOptions.flatMap((option) => option.plan?.path ?? []);
    return points.length >= 2 ? points : null;
  }, [routeOptions]);
  const communityItems = (community?.reports.length ?? 0) + (community?.activity.length ?? 0);

  // Legend rows for the layers actually drawn, in the map's own ink.
  const alertById = new Map(safetyAlerts.map((alert) => [alert.id, alert]));
  const signs = new Set(safetyFeatures.map((feature) => feature.kind));
  const zoneKinds = new Set(shows('zones') ? zones.map((zone) => zone.kind as string) : []);
  // Only a measurement has an error to draw.
  const showAccuracy = accuracyM !== null && !locationIsAssumed;
  const legend: Array<{ key: UiKey; color: string; line?: boolean; sign?: string }> = [
    ...(userLocation ? [{ key: 'myLocation' as const, color: MAP_INK.position }] : []),
    ...(userLocation && showAccuracy
      ? [{ key: 'legendAccuracy' as const, color: MAP_INK.positionRing, sign: '◌' }]
      : []),
    ...(signs.has('official_area') || signs.has('official_point')
      ? [{ key: 'classOfficial' as const, color: MAP_ALERT_COLORS.severe as string, sign: '⚠' }]
      : []),
    ...(signs.has('cyclone')
      ? [{ key: 'kindCyclone' as const, color: MAP_INK.cyclone, sign: '🌀' }]
      : []),
    ...(signs.has('forecast_point')
      ? [{ key: 'classForecast' as const, color: MAP_INK.waveModerate, sign: '≈' }]
      : []),
    ...(signs.has('boundary_point')
      ? [{ key: 'classBoundary' as const, color: MAP_ALERT_COLORS.severe as string, sign: '⛔' }]
      : []),
    ...(zoneKinds.has('restricted_area')
      ? [
          {
            key: 'titleRestricted' as const,
            color: MAP_ZONE_COLORS.restricted_area as string,
            line: true,
          },
        ]
      : []),
    ...(zoneKinds.has('marine_protected_area')
      ? [
          {
            key: 'titleProtected' as const,
            color: MAP_ZONE_COLORS.marine_protected_area as string,
            line: true,
          },
        ]
      : []),
    ...(shows('features') ? [{ key: 'layerFeatures' as const, color: MAP_INK.harbour }] : []),
    ...(shows('pfz') && pfz.length > 0
      ? [{ key: 'layerPfz' as const, color: MAP_INK.pfz, line: true }]
      : []),
    ...(shows('alerts') && alerts.length > 0
      ? [{ key: 'layerAlerts' as const, color: MAP_ALERT_COLORS.severe as string }]
      : []),
    ...(shows('zones') && zones.length > 0
      ? [{ key: 'layerZones' as const, color: MAP_ZONE_COLORS.eez as string, line: true }]
      : []),
    ...(shows('route') && chosenRoute?.plan
      ? [{ key: 'layerRoute' as const, color: MAP_INK.route, line: true }]
      : []),
    ...(shows('route') && otherRoutes.length > 0
      ? [{ key: 'routeOther' as const, color: MAP_INK.routeOther, line: true }]
      : []),
    ...(shows('route') && [chosenRoute, ...otherRoutes].some((option) => option && unsure(option))
      ? [{ key: 'routeUnsure' as const, color: MAP_INK.route, sign: '┄' }]
      : []),
    ...(shows('cyclones') && cyclones.length > 0
      ? [{ key: 'layerCyclones' as const, color: MAP_INK.cyclone, line: true }]
      : []),
    ...(shows('community') && communityItems > 0
      ? [{ key: 'layerCommunity' as const, color: COMMUNITY_INK.report }]
      : []),
  ];

  function recenter(): void {
    const map = mapRef.current;
    if (!userLocation) {
      onRequestLocation?.();
      return;
    }
    if (!map) {
      return;
    }
    const size = map.getSize();
    const target: [number, number] = [userLocation.latitude, userLocation.longitude];
    if (size.x > 0 && size.y > 0) {
      map.flyTo(target, Math.max(map.getZoom(), 10), { duration: 0.8 });
    } else {
      map.setView(target, 10, { animate: false });
    }
  }

  return (
    <div className="relative h-full w-full">
      {/* Below the zoom buttons, which CSS moves to the top-right corner. */}
      <button
        type="button"
        onClick={recenter}
        aria-label={t('mapRecenter')}
        title={t('mapRecenter')}
        className="map-control-button absolute top-[118px] right-[10px] z-[1000]"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-6 w-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden
        >
          <circle cx="12" cy="12" r="3.5" fill="currentColor" />
          <circle cx="12" cy="12" r="7.5" />
          <path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3" strokeLinecap="round" />
        </svg>
      </button>

      {shows('community') && communityFailed ? (
        <p
          role="status"
          className="absolute top-2.5 left-1/2 z-[1000] -translate-x-1/2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-800 shadow"
        >
          {t('communityLoadFailed')}
        </p>
      ) : null}

      {legend.length > 0 ? (
        <div className="absolute bottom-6 left-2.5 z-[1000] max-w-[12rem] rounded-xl bg-white/95 text-slate-800 shadow-lg">
          <button
            type="button"
            onClick={() => setLegendOpen((open) => !open)}
            aria-expanded={legendOpen}
            className="flex min-h-10 w-full items-center justify-between gap-2 px-3 text-sm font-semibold"
          >
            {t('mapLegend')}
            <span aria-hidden>{legendOpen ? '▾' : '▸'}</span>
          </button>
          {legendOpen ? (
            <ul className="max-h-[38vh] space-y-1 overflow-y-auto px-3 pb-2.5 text-sm">
              {legend.map((row) => (
                <li key={row.key} className="flex items-center gap-2">
                  {row.sign ? (
                    <span
                      aria-hidden
                      className="w-4 shrink-0 text-center font-bold"
                      style={{ color: row.color }}
                    >
                      {row.sign}
                    </span>
                  ) : (
                    <span
                      aria-hidden
                      className={`shrink-0 ${row.line ? 'h-1 w-4 rounded-full' : 'h-3 w-3 rounded-full'}`}
                      style={{ backgroundColor: row.color }}
                    />
                  )}
                  {t(row.key)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <MapContainer
        ref={mapRef}
        center={[DEFAULT_MAP_CENTER.latitude, DEFAULT_MAP_CENTER.longitude]}
        zoom={DEFAULT_MAP_ZOOM}
        scrollWheelZoom
        className={`h-full w-full ${TILES_ARE_PREWASHED ? '' : 'map-light-tiles'}`}
        minZoom={3}
        maxZoom={16}
      >
        <FocusSpot
          spot={rankedPfz.find((zone) => zone.advisory.id === selectedPfzId) ?? null}
          origin={userLocation}
        />
        <TileLayer
          url={TILE_URL}
          attribution={TILE_ATTRIBUTION}
          // OpenStreetMap serves from one host now; the old {s} subdomains are
          // deprecated. A keyed provider that still uses them can set
          // NEXT_PUBLIC_MAP_TILE_SUBDOMAINS.
          {...(TILE_SUBDOMAINS ? { subdomains: TILE_SUBDOMAINS } : {})}
        />

        <MapFocus position={viewPoint ?? userLocation} route={routeFrame} />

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
                  {/* Every area the issuer drew, not only the first. */}
                  {alert.polygon && alert.polygon.length >= 3 ? (
                    <Polygon
                      positions={(alert.polygons ?? [alert.polygon]).map((ring) => [
                        ring.map(([lon, lat]) => [lat, lon] as [number, number]),
                      ])}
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

        {shows('community') && community
          ? community.activity.map((cell) => (
              <Marker
                key={`activity-${cell.position.latitude}-${cell.position.longitude}`}
                position={[cell.position.latitude, cell.position.longitude]}
                icon={activityIcon(cell.participatingVessels)}
              >
                <Popup>
                  <div className="space-y-1 text-sm">
                    <strong>{t('activityVessels', { n: cell.participatingVessels })}</strong>
                    <p className="text-xs font-semibold text-fuchsia-800">{t('userReported')}</p>
                    <p className="text-xs">{t('activityNote')}</p>
                    <p className="text-xs">{t('approxKm', { n: cell.cellSizeKm })}</p>
                  </div>
                </Popup>
              </Marker>
            ))
          : null}

        {shows('community') && community
          ? community.reports.map((report) => (
              <CircleMarker
                key={`report-${report.id}`}
                center={[report.position.latitude, report.position.longitude]}
                radius={8}
                pathOptions={{
                  color: COMMUNITY_INK.report,
                  weight: 2.5,
                  fillColor: HAZARD_CATEGORIES.has(report.category)
                    ? COMMUNITY_INK.hazard
                    : '#ffffff',
                  fillOpacity: 0.95,
                }}
              >
                <Tooltip direction="top">
                  {CATEGORY_ICON[report.category]} {t(categoryKey(report.category))}
                </Tooltip>
                <Popup>
                  <CommunityReportPopup
                    report={report}
                    t={t}
                    timeFormat={timeFormat}
                    {...(onWithdrawReport ? { onWithdraw: onWithdrawReport } : {})}
                  />
                </Popup>
              </CircleMarker>
            ))
          : null}

        {shows('pfz')
          ? pfz.flatMap((advisory) => {
              // Drawn faint and broken, and named as old, so that a line from last
              // week is not taken for a place to fish today.
              const old = rankedPfz.some((zone) => zone.advisory === advisory && !zone.usable);
              return advisory.lines.map((line, index) => (
                <Polyline
                  key={`${advisory.id}-${index}`}
                  positions={line.map(([lon, lat]) => [lat, lon] as [number, number])}
                  pathOptions={
                    old
                      ? { color: '#64748b', weight: 2, opacity: 0.8, dashArray: '4 6' }
                      : advisory.id === selectedPfzId
                        ? // The spot picked on a card or chip stands out from the rest.
                          { color: MAP_INK.pfzSelected, weight: 7, opacity: 1, dashArray: '' }
                        : { color: MAP_INK.pfz, weight: 3.5, opacity: 0.85, dashArray: '' }
                  }
                >
                  <Popup>
                    <strong>
                      {old
                        ? t('pfzOldBadge')
                        : (() => {
                            const ranked = rankedPfz.find((zone) => zone.advisory === advisory);
                            return ranked ? spotLabel(ranked, t) : t('layerPfz');
                          })()}
                    </strong>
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
              ));
            })
          : null}

        {/* Tappable zone chips — the most reachable ones, tap to route. Hidden
            until there is an origin to rank them from: with no location (GPS
            or a place resolved from the question), "nearest" is meaningless,
            and scattering every advisory nationwide is clutter, not a feature. */}
        {shows('pfz') && rankedPfz.some((zone) => zone.distanceKm !== null) ? (
          <ZoneChips zones={chipZones} selectedId={selectedPfzId} t={t} onSelect={onSelectPfz} />
        ) : null}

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

        {shows('route')
          ? otherRoutes.map((option) => (
              <Polyline
                key={`${option.id}:${option.status}:${routeDoubtful}`}
                positions={toLatLon(option.plan?.path ?? [])}
                pathOptions={{
                  color: MAP_INK.routeOther,
                  weight: 3,
                  opacity: 0.85,
                  ...(unsure(option) ? { dashArray: '4 8' } : {}),
                }}
                eventHandlers={{ click: () => onChooseRoute(option.id) }}
              >
                <Tooltip sticky>
                  {optionName(option, t)} · {option.plan?.totalDistanceKm.toFixed(0)} km ·{' '}
                  {ROUTE_STATUS_STYLE[option.status].sign} {routeStatusLabel(option.status, locale)}
                </Tooltip>
              </Polyline>
            ))
          : null}

        {shows('route') && chosenRoute?.plan ? (
          // Keyed, so a change of pattern redraws: Leaflet keeps an old dash.
          <Fragment
            key={`${chosenRoute.id}:${unsure(chosenRoute)}:${chosenRoute.plan.path.length}`}
          >
            {/* A white casing underneath, the way a road is drawn: it separates
                the route from pale sea, pale land and the labels alike. */}
            <Polyline
              positions={toLatLon(chosenRoute.plan.path)}
              interactive={false}
              pathOptions={{ color: MAP_INK.routeCasing, weight: 9, opacity: 0.9 }}
            />
            <Polyline
              positions={toLatLon(chosenRoute.plan.path)}
              pathOptions={{
                color: MAP_INK.route,
                weight: 5,
                opacity: 1,
                ...(unsure(chosenRoute) ? { dashArray: '10 8' } : {}),
              }}
            >
              <Popup>
                <strong>{optionName(chosenRoute, t)}</strong>
                <br />
                <span className="text-xs">
                  {chosenRoute.plan.totalDistanceKm.toFixed(0)} km (
                  {kmToNm(chosenRoute.plan.totalDistanceKm).toFixed(0)} nm)
                  <br />
                  {ROUTE_STATUS_STYLE[chosenRoute.status].sign}{' '}
                  {routeStatusLabel(chosenRoute.status, locale)}
                  <br />
                  {t('safetyDisclaimer')}
                </span>
              </Popup>
            </Polyline>
            {/* Every wave figure along the line is clutter; only rough or
                unread stretches are drawn, unless "Sea along route" is on. */}
            {chosenRoute.samples
              .slice(1, -1)
              .filter(
                (sample) =>
                  routeDetails ||
                  sample.waveM === null ||
                  sample.level === 'high' ||
                  sample.level === 'severe',
              )
              .map((sample) => (
                <Marker
                  key={`${sample.alongKm}:${sample.at}`}
                  position={[sample.point.latitude, sample.point.longitude]}
                  icon={sampleIcon(sample)}
                  interactive={false}
                  keyboard={false}
                />
              ))}
            <CircleMarker
              center={[
                chosenRoute.destination.point.latitude,
                chosenRoute.destination.point.longitude,
              ]}
              radius={8}
              pathOptions={{
                color: MAP_INK.positionRing,
                weight: 2,
                fillColor: MAP_INK.route,
                fillOpacity: 1,
              }}
            >
              {/* A fishing zone already carries its own chip ("Zone 1 · 102 km");
                  a second permanent label there would sit on top of it. */}
              <Tooltip
                permanent={chosenRoute.destination.type !== 'fishing_zone'}
                direction="top"
                offset={[0, -8]}
              >
                ⚑ {optionName(chosenRoute, t)}
              </Tooltip>
            </CircleMarker>
          </Fragment>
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
            {/* Where the GPS says the boat may be. Solid and dark, so it is not
                taken for the search circle above. */}
            {showAccuracy && accuracyM !== null ? (
              <Circle
                center={[userLocation.latitude, userLocation.longitude]}
                radius={accuracyM}
                interactive={false}
                pathOptions={{
                  color: MAP_INK.positionRing,
                  weight: 1.5,
                  dashArray: '2 4',
                  fillColor: MAP_INK.position,
                  fillOpacity: 0.15,
                }}
              />
            ) : null}
            {/* A pulsing halo, so "you" is the first thing found on the chart. */}
            <CircleMarker
              center={[userLocation.latitude, userLocation.longitude]}
              radius={18}
              interactive={false}
              pathOptions={{
                className: 'map-user-halo',
                stroke: false,
                fillColor: locationIsAssumed ? MAP_INK.positionAssumed : MAP_INK.position,
                fillOpacity: 0.3,
              }}
            />
            <CircleMarker
              center={[userLocation.latitude, userLocation.longitude]}
              radius={9}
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

        {/* What the safety watch found. No layer switch and no "seen" button
            takes these away: they go when the danger does. */}
        {safetyFeatures.map((feature) => {
          const alert = alertById.get(feature.alertId);
          if (!alert) {
            return null;
          }
          const color = MAP_ALERT_COLORS[feature.severity] ?? MAP_INK.unknown;
          const title = safetyAlertTitle(alert, t);
          return (
            <Fragment key={`${feature.alertId}-${feature.kind}`}>
              {feature.ring && feature.ring.length >= 3 ? (
                <Polygon
                  positions={feature.ring.map(([lon, lat]) => [lat, lon] as [number, number])}
                  pathOptions={{ color, weight: 3, opacity: 0.9, fillOpacity: 0.1 }}
                />
              ) : null}
              {feature.point ? (
                <Marker
                  position={[feature.point.latitude, feature.point.longitude]}
                  icon={safetyIcon(feature.kind, color, title)}
                  alt={title}
                  zIndexOffset={500}
                >
                  <Popup>
                    <strong>{title}</strong>
                    <p className="text-xs">{describeSafetyAlert(alert, locale)}</p>
                    <p className="text-xs">
                      {t('alertSource')}: {alert.source.name}
                    </p>
                  </Popup>
                </Marker>
              ) : null}
            </Fragment>
          );
        })}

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
