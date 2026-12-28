import { randomUUID } from 'node:crypto';

import {
  bearsOnTrip,
  strongerReading,
  coverageGap,
  pfzUsable,
  DEFAULT_VESSEL_SPEED_KMH,
  distanceToPath,
  MAX_ROUTE_DISTANCE_KM,
  ROUTE_RULES,
  routeSentence,
  SAFETY_DISCLAIMER,
  SAFETY_RULES,
  WAVE_THRESHOLDS_M,
  type CoastalFeature,
  type CommunityReport,
  type CycloneTrack,
  type DepartureChoice,
  type GeoPoint,
  type MarineAlert,
  type HighSeasReading,
  type Position,
  type RouteAssessment,
  type RouteDataset,
  type RouteDestination,
  type RouteLeg,
  type RouteNote,
  type RouteOption,
  type RoutePlan,
  type RouteRequest,
  type RouteSample,
  type RouteWarning,
  type SafetySourceStatus,
} from '@saagardrishti/shared';

import { alertFeedStatus, findAlertsNear } from './alertService';
import { findReportsNear } from './communityService';
import { findFeatureByName, findFeaturesNearby, listFeatures } from './geoService';
import {
  judgeRoute,
  pathTouchesRing,
  rankOptions,
  readSample,
  samplePoints,
  selectOption,
  tellsToStayAshore,
} from './routeAssessment';
import {
  CoastlineUnavailable,
  placeFacts,
  tracePath,
  type PlaceFacts,
  type TracedPath,
  type TripDays,
} from './routeNetwork';
import { evaluateEvidence } from './safetyEvaluation';
import {
  attempt,
  FORECAST_MAX_AGE_S,
  fromRef,
  bulletinSource,
  readBulletins,
  readHighSeas,
  readCyclones,
  feedSource,
  sourceStatus,
  type BulletinsRead,
} from './safetyMonitor';
import { hasInternationalBoundary } from './zoneService';
import { boundaryVersion } from '../db/boundaryTables';
import {
  fetchMarineForecasts,
  fetchPfzAdvisories,
  fetchWeatherForecasts,
  withDistances,
  type FetchOutcome,
} from '../datasources';
import { bearingDeg, haversineKm, nearestPointOnLines, roundTo } from '../utils/geo';
import { stage } from '../utils/turnTiming';
import { HttpError } from '../utils/httpError';

/**
 * Route assessment: which places a boat could head for, a checked path to
 * each, what the sea will be like along it, and an order to look at them in.
 *
 * What this is NOT: a navigation system. There is no depth, no channel and no
 * traffic data, and the coastline is kilometres coarse. Every result says so,
 * and the interface is required to show it.
 *
 * `routeNetwork` finds and checks the lines, `routeAssessment` judges them
 * (pure), and this file gathers the evidence. No language model is involved.
 */

/** Inland, but this close to a harbour means leaving from that harbour. */
const AT_HARBOUR_KM = 5;
/** A boat this near the coarse coastline may be "on land" in it and still afloat. */
const COAST_ERROR_KM = 10;
/** Warnings without a shape concern a path this close to where they are placed. */
const WARNING_RADIUS_KM = 100;
const REPORT_WINDOW_HOURS = 12;
/** Wave samples per side of the area searched for a calmer path. */
const FIELD_SIDE = 5;
const DEPARTURES_OFFERED = 5;

const toPoint = (feature: CoastalFeature): GeoPoint => ({
  latitude: feature.geometry.coordinates[1],
  longitude: feature.geometry.coordinates[0],
});
const toPosition = (point: GeoPoint): Position => [point.longitude, point.latitude];

// --- Where from ---------------------------------------------------------------------

type Departure =
  | { kind: 'ready'; origin: GeoPoint; harbour: CoastalFeature | null; facts: PlaceFacts }
  /** Inland: the user has to say which harbour they leave from. */
  | { kind: 'choose'; choices: DepartureChoice[] };

async function resolveDeparture(
  request: RouteRequest,
  towards: GeoPoint | null,
): Promise<Departure> {
  const leaveFrom = async (harbour: CoastalFeature): Promise<Departure> => ({
    kind: 'ready',
    origin: toPoint(harbour),
    harbour,
    facts: await placeFacts(toPoint(harbour)),
  });
  if (request.departureHarbourId) {
    const harbour = await harbourById(request.departureHarbourId);
    if (!harbour) throw HttpError.notFound('That departure harbour is not in our list.');
    return leaveFrom(harbour);
  }
  const { origin } = request;
  const facts = await placeFacts(origin);
  const afloat = !facts.onLand || (request.mode === 'return' && facts.coastKm <= COAST_ERROR_KM);
  if (afloat) return { kind: 'ready', origin, harbour: null, facts };

  const nearby = await findFeaturesNearby({
    origin,
    radiusKm: MAX_ROUTE_DISTANCE_KM,
    limit: 50,
  });
  const nearest = nearby[0];
  if (nearest && (nearest.properties.distanceKm ?? Infinity) <= AT_HARBOUR_KM) {
    return leaveFrom(nearest);
  }
  // Nearest overall trip first: from Bengaluru to a zone off Mangaluru the
  // nearest harbour (Beypore) would mean 250 km at sea instead of 25.
  const tripKm = (harbour: CoastalFeature): number =>
    haversineKm(origin, toPoint(harbour)) + (towards ? haversineKm(toPoint(harbour), towards) : 0);
  return {
    kind: 'choose',
    choices: nearby
      .sort((a, b) => tripKm(a) - tripKm(b))
      .slice(0, DEPARTURES_OFFERED)
      .map((harbour) => ({
        id: harbour.properties.id,
        name: harbour.properties.name,
        state: harbour.properties.state,
        distanceKm: roundTo(harbour.properties.distanceKm ?? 0, 0),
      })),
  };
}

async function harbourById(id: string): Promise<CoastalFeature | null> {
  const all = await listFeatures({ limit: 500 });
  return all.find((feature) => feature.properties.id === id) ?? null;
}

// --- Where to -----------------------------------------------------------------------

/** What is known about a destination before where the trip starts is settled. */
type Target = Omit<RouteDestination, 'straightLineKm'>;

const HARBOUR_SOURCE =
  'SaagarDrishti harbour list, positions to about 100 m. Depth and opening hours are not recorded.';

const harbourTarget = (feature: CoastalFeature, homeId?: string): Target => ({
  type: 'harbour',
  id: feature.properties.id,
  name: feature.properties.name,
  point: toPoint(feature),
  source: HARBOUR_SOURCE,
  state: feature.properties.state,
  kind: feature.properties.kind,
  ...(feature.properties.id === homeId ? { home: true } : {}),
});

/** The zone as INCOIS publishes it now, never as the caller remembers it. */
async function zoneTarget(request: RouteRequest): Promise<Target> {
  const { advisories, source } = await fetchPfzAdvisories(request.origin);
  if (source.status === 'unavailable') {
    throw new HttpError(
      503,
      'UPSTREAM_UNAVAILABLE',
      'The INCOIS fishing-zone advisory could not be read, so no route was planned to a zone.',
    );
  }
  const passesBy = (lines: Position[][]): boolean =>
    request.destination !== undefined &&
    (nearestPointOnLines(request.destination, lines)?.distanceKm ?? Infinity) <= 2;
  const zone =
    // Ids are positional in some bulletins, so a point given with one must agree.
    advisories.find(
      (advisory) =>
        advisory.id === request.destinationId &&
        (request.destination === undefined || passesBy(advisory.lines)),
    ) ?? advisories.find((advisory) => passesBy(advisory.lines));
  if (!zone) {
    throw HttpError.notFound(
      'That fishing zone is not in the current INCOIS advisory, so no route was planned.',
    );
  }
  const departing = request.departAt ? new Date(request.departAt) : new Date();
  if (!pfzUsable(zone, { from: departing })) {
    throw HttpError.notFound(
      zone.advisoryDate
        ? `That fishing-zone advisory is dated ${zone.advisoryDate} and does not cover this trip, so no route was planned to it.`
        : 'That fishing-zone advisory has no date, so it cannot be shown to be current and no route was planned to it.',
    );
  }
  const point =
    (request.destination ? nearestPointOnLines(request.destination, zone.lines)?.point : null) ??
    zone.nearestPoint;
  if (!point) throw HttpError.notFound('That fishing zone has no usable position.');
  return {
    type: 'fishing_zone',
    id: zone.id,
    name: request.destinationName ?? null,
    point,
    source: `INCOIS fishing-zone advisory${zone.advisoryDate ? ` of ${zone.advisoryDate}` : ''}`,
  };
}

async function harboursFor(request: RouteRequest): Promise<Target[]> {
  const { origin, homeHarbourId } = request;
  const listed = await findFeaturesNearby({
    origin,
    radiusKm: ROUTE_RULES.harbourRadiusKm,
    limit: 50,
  });
  const fishing = listed.filter(({ properties }) => properties.kind !== 'major_port');
  // A commercial port that is closer than all of them is shown, with what is not
  // known about it, and never suggested: see `in_commercial`.
  const [closest] = listed;
  const nearby = [
    ...(closest && closest !== fishing[0] ? [closest] : []),
    ...fishing.slice(0, ROUTE_RULES.harbourShortlist),
  ].slice(0, ROUTE_RULES.harbourShortlist);
  for (const id of new Set([homeHarbourId, request.alsoHarbourId])) {
    if (!id || nearby.some((feature) => feature.properties.id === id)) continue;
    const extra = await harbourById(id);
    if (extra) nearby.push(extra);
  }
  if (nearby.length === 0) {
    throw HttpError.notFound(
      `No harbour in our list is within ${ROUTE_RULES.harbourRadiusKm} km of that position.`,
    );
  }
  const known = new Set([homeHarbourId, request.alsoHarbourId]);
  return nearby.map((feature) => ({
    ...harbourTarget(feature, homeHarbourId),
    ...(feature.properties.kind === 'major_port' && !known.has(feature.properties.id)
      ? { unasked: true as const }
      : {}),
  }));
}

async function resolveTargets(request: RouteRequest): Promise<Target[]> {
  const { destinationType, destinationId, destination, destinationName } = request;
  if (destinationType === 'fishing_zone') return [await zoneTarget(request)];
  if (destinationId) {
    const harbour = await harbourById(destinationId);
    if (!harbour) throw HttpError.notFound('That harbour is not in our list.');
    return [harbourTarget(harbour, request.homeHarbourId)];
  }
  if (destination) {
    return [
      {
        type: 'marine_point',
        id: null,
        name: destinationName ?? null,
        point: destination,
        source: 'A point given with the request. Nothing is known about it.',
      },
    ];
  }
  if (!destinationName || /^nearest$/i.test(destinationName)) return harboursFor(request);
  const harbour = await findFeatureByName(destinationName);
  if (!harbour) {
    // Never silently route somewhere the caller did not ask for. Name the
    // closest alternative so they can retry deliberately.
    const [nearest] = await findFeaturesNearby({
      origin: request.origin,
      radiusKm: ROUTE_RULES.harbourRadiusKm,
      limit: 1,
    });
    throw HttpError.notFound(
      `No harbour matching "${destinationName}" is in the reference dataset.` +
        (nearest
          ? ` The nearest one is "${nearest.properties.name}" — pass that name, or "nearest", to route there.`
          : ''),
    );
  }
  return [harbourTarget(harbour, request.homeHarbourId)];
}

// --- Evidence ------------------------------------------------------------------------

type Traced = { target: RouteDestination; strategy: RouteOption['strategy']; path: TracedPath };

const fresh = <T>(outcome: FetchOutcome<T> | undefined): T | null =>
  outcome?.ok && (outcome.source.ageSeconds ?? 0) <= FORECAST_MAX_AGE_S ? outcome.value : null;

/** Forecasts along several paths at once: two requests, however many paths. */
async function sampleAll(
  traced: readonly Traced[],
  departAt: Date,
  speedKmh: number,
  days: number,
): Promise<{ samples: RouteSample[][]; sources: SafetySourceStatus[] }> {
  const places = traced.map(({ path }) => samplePoints(path.points, departAt, speedKmh));
  const flat = places.flat().map((place) => place.point);
  const [marine, weather] = await Promise.all([
    attempt('wave forecast along the route', fetchMarineForecasts(flat, days)),
    attempt('wind forecast along the route', fetchWeatherForecasts(flat, days)),
  ]);
  let next = 0;
  const samples = places.map((list) =>
    list.map((place) => {
      const at = next;
      next += 1;
      return readSample(place, fresh(marine?.[at]), fresh(weather?.[at]));
    }),
  );
  return {
    samples,
    sources: [
      fromRef('forecast', 'open-meteo-marine', marine?.[0]?.source),
      fromRef('forecast', 'open-meteo-forecast', weather?.[0]?.source),
    ],
  };
}

/** Wave height over the area, to steer a second path around the roughest of it. */
async function calmerWeight(
  points: readonly GeoPoint[],
  fromMs: number,
  toMs: number,
  days: number,
): Promise<((at: GeoPoint) => number) | null> {
  const lat = points.map((point) => point.latitude);
  const lon = points.map((point) => point.longitude);
  const pad = 0.4;
  const [south, west] = [Math.min(...lat) - pad, Math.min(...lon) - pad];
  const [height, width] = [Math.max(...lat) + pad - south, Math.max(...lon) + pad - west];
  const places = Array.from({ length: FIELD_SIDE * FIELD_SIDE }, (_, i) => ({
    latitude: south + (height * Math.floor(i / FIELD_SIDE)) / (FIELD_SIDE - 1),
    longitude: west + (width * (i % FIELD_SIDE)) / (FIELD_SIDE - 1),
  }));
  const read = await attempt('wave field', fetchMarineForecasts(places, days));
  const anchors = places.flatMap((point, index) => {
    const waves = (fresh(read?.[index])?.hours ?? [])
      .filter(({ time }) => Date.parse(time) >= fromMs - 3_600_000 && Date.parse(time) <= toMs)
      .flatMap((hour) => (hour.waveHeightM === null ? [] : [hour.waveHeightM]));
    return waves.length > 0 ? [{ point, waveM: Math.max(...waves) }] : [];
  });
  if (anchors.length < 3) return null;
  return (at) => {
    let sum = 0;
    let total = 0;
    for (const { point, waveM } of anchors) {
      const x = (at.longitude - point.longitude) * Math.cos((at.latitude * Math.PI) / 180);
      const share = 1 / ((at.latitude - point.latitude) ** 2 + x * x + 1e-4);
      sum += share * waveM;
      total += share;
    }
    // Squared, like the energy in a wave; capped so no cell becomes a wall.
    return Math.min(10, 1 + (sum / total) ** 2);
  };
}

interface SharedEvidence {
  bulletins: BulletinsRead;
  highSeas: HighSeasReading | null;
  tracks: CycloneTrack[] | null;
  feedChecked: boolean;
  boundaryLoaded: boolean;
  boundaryVersion: string | null;
  reports: CommunityReport[] | null;
  alertsAt: (point: GeoPoint) => Promise<MarineAlert[] | null>;
  sources: SafetySourceStatus[];
}

async function gatherShared(
  origin: GeoPoint,
  targets: readonly RouteDestination[],
  viewerId: string | null,
): Promise<SharedEvidence> {
  const reach = Math.max(0, ...targets.map((target) => target.straightLineKm));
  const [feed, bulletins, cyclones, boundary, reports, highSeas, version] = await Promise.all([
    attempt('alert feed status', alertFeedStatus()),
    readBulletins(),
    readCyclones(origin),
    attempt('boundary check', hasInternationalBoundary()),
    attempt(
      'community reports',
      findReportsNear(origin, reach + ROUTE_RULES.communityRadiusKm, {
        limit: 200,
        viewerId,
        sinceHours: REPORT_WINDOW_HOURS,
      }),
    ),
    readHighSeas(origin, new Date()),
    attempt('boundary data version', boundaryVersion()),
  ]);
  const held = new Map<string, Promise<MarineAlert[] | null>>();
  return {
    bulletins,
    highSeas: highSeas.here,
    tracks: cyclones.tracks,
    feedChecked: feed?.status === 'checked',
    boundaryLoaded: boundary === true,
    boundaryVersion: version,
    reports,
    alertsAt: (point) => {
      const key = `${point.latitude.toFixed(2)}:${point.longitude.toFixed(2)}`;
      const work =
        held.get(key) ??
        attempt('official alerts', findAlertsNear(point, WARNING_RADIUS_KM, { limit: 50 }));
      held.set(key, work);
      return work;
    },
    sources: [
      feedSource(feed),
      cyclones.source,
      sourceStatus('saagardrishti-community', 'community', {
        status: reports ? 'checked' : 'unavailable',
        retrievedAt: reports ? new Date().toISOString() : null,
      }),
    ],
  };
}

/** Warnings and reports that concern one path while the boat is on it. */
async function hazardsFor(
  { path, target }: Traced,
  samples: readonly RouteSample[],
  shared: SharedEvidence,
  coast: string | null,
): Promise<{ warnings: RouteWarning[]; reports: number; alertsRead: boolean }> {
  const line = path.points.map(toPosition);
  const departs = new Date(samples[0]?.at ?? Date.now());
  const arrives = Date.parse(samples.at(-1)?.at ?? '') || departs.getTime();
  const places = [0, Math.floor(samples.length / 2), samples.length - 1].flatMap((index) =>
    samples[index] ? [(samples[index] as RouteSample).point] : [],
  );
  const read = await Promise.all(places.map((point) => shared.alertsAt(point)));
  const alerts = new Map<string, MarineAlert>();
  for (const alert of read.flatMap((list) => list ?? [])) {
    // A land warning is told in the answer and the Safety tab; it is no reason against a path.
    if (!bearsOnTrip(alert)) continue;
    // A drawn area concerns the path only if the path enters it.
    const rings = alert.polygons ?? (alert.polygon ? [alert.polygon] : []);
    // One about the harbour concerns the path that starts or ends there.
    if (
      rings.length === 0 ||
      alert.reading?.relevance === 'access' ||
      rings.some((ring) => pathTouchesRing(line, ring))
    ) {
      const held = alerts.get(alert.id);
      alerts.set(alert.id, held ? strongerReading(held, alert) : alert);
    }
  }
  // Nearest approach of each storm to any point of the path.
  const tracks = shared.tracks?.map((track) =>
    samples
      .flatMap(({ point }) => withDistances([track], point))
      .reduce((a, b) =>
        (b.nearestDistanceKm ?? Infinity) < (a.nearestDistanceKm ?? Infinity) ? b : a,
      ),
  );
  const nearReports = (shared.reports ?? []).filter((report) => {
    const off = distanceToPath(report.position, line);
    return !report.mine && off !== null && off.km <= ROUTE_RULES.communityRadiusKm;
  });

  const { hazards } = evaluateEvidence(
    {
      alerts: [...alerts.values()],
      alertsCurrent: shared.feedChecked,
      bulletins: shared.bulletins.bulletins,
      bulletinsCurrent: shared.bulletins.current,
      highSeas: shared.highSeas,
      coast: target.state ?? coast,
      cyclones: tracks ?? null,
      here: null,
      destination: 'not_asked',
      zones: null,
      community: nearReports,
      routeCrossings: null,
    },
    departs,
  );
  return {
    alertsRead: read.every((list) => list !== null) && shared.feedChecked,
    reports: hazards.filter((hazard) => hazard.family === 'community').length,
    warnings: hazards
      .filter(
        (hazard) =>
          hazard.family !== 'community' &&
          // Not in force until the trip is over.
          !(Date.parse(hazard.validFrom ?? '') > arrives),
      )
      .map((hazard) => ({
        id: hazard.id,
        code: hazard.code,
        hazardClass: hazard.hazardClass,
        severity: hazard.severity,
        title: hazard.title,
        description: hazard.description,
        params: hazard.params,
        distanceKm: hazard.distanceKm,
        source: hazard.source,
        validTo: hazard.validTo,
        prohibits:
          hazard.source.official &&
          tellsToStayAshore(
            [hazard.description, ...hazard.evidence.map((item) => item.value)].join('. '),
          ),
      })),
  };
}

// --- Putting it together ----------------------------------------------------------------

const DATASETS: readonly RouteDataset[] = [
  {
    name: 'Natural Earth coastline, 1:50m',
    use: 'Keeping paths off land',
    version: 'via world-atlas',
    limits: 'Several kilometres out in places, with small islands, sandbars and creeks missing.',
  },
  {
    name: 'Boundary agreements of India, and the award of 2014',
    use: 'Keeping paths on this side of a neighbour’s mapped boundary',
    version: null,
    limits:
      'Copied from the published texts. Not a line to navigate by, and none exists with Pakistan.',
  },
  {
    name: 'SaagarDrishti area list',
    use: 'Restricted and protected areas',
    version: null,
    limits: 'Outlines marked as derived are approximate and are not legal boundaries.',
  },
  {
    name: 'SaagarDrishti harbour list',
    use: 'Places to leave from and return to',
    version: null,
    limits: 'Major harbours only. No depth, space or opening hours.',
  },
];

function buildPlan(
  traced: Traced,
  samples: readonly RouteSample[],
  speed: RouteAssessment['speed'],
  notes: readonly RouteNote[],
  worst: RouteOption['worst'],
): RoutePlan {
  const { path, target } = traced;
  let along = 0;
  const legs = path.points.slice(1).map((to, index): RouteLeg => {
    const from = path.points[index] as GeoPoint;
    const distanceKm = haversineKm(from, to);
    const middle = along + distanceKm / 2;
    along += distanceKm;
    // Every sample on the leg, or the nearest one when it is too short to have any.
    const on = samples.filter(
      ({ alongKm }) => alongKm >= middle - distanceKm / 2 && alongKm <= along,
    );
    const nearest = samples.reduce<RouteSample | null>(
      (a, b) => (a && Math.abs(a.alongKm - middle) <= Math.abs(b.alongKm - middle) ? a : b),
      null,
    );
    const used = on.length > 0 ? on : nearest ? [nearest] : [];
    const order = ['unknown', 'low', 'moderate', 'high', 'severe'] as const;
    const waves = used.flatMap((sample) => (sample.waveM === null ? [] : [sample.waveM]));
    return {
      from,
      to,
      distanceKm: roundTo(distanceKm, 2),
      bearingDeg: Math.round(bearingDeg(from, to)),
      maxWaveHeightM: waves.length > 0 ? Math.max(...waves) : null,
      risk: order[Math.max(0, ...used.map((sample) => order.indexOf(sample.level)))] ?? 'unknown',
    };
  });
  return {
    origin: path.points[0] as GeoPoint,
    destination: target.point,
    destinationName: target.name,
    legs,
    path: path.points.map(toPosition),
    totalDistanceKm: path.distanceKm,
    estimatedHours: roundTo(path.distanceKm / speed.kmh, 2),
    assumedSpeedKmh: speed.kmh,
    risk: worst.level,
    avoided: ['land', ...path.avoided],
    caveats: [SAFETY_DISCLAIMER, ...notes.map((note) => routeSentence(note, 'en'))],
  };
}

/** A GPS fix that still says where the boat is. A harbour picked by hand always does. */
function positionUsable(request: RouteRequest, now: Date): boolean {
  if (request.departureHarbourId || request.originSource === 'manual') return true;
  if ((request.accuracyM ?? 0) > SAFETY_RULES.unusableAccuracyM) return false;
  // A caller that gives no time has nothing to check; the app always gives one.
  return (
    request.locatedAt === undefined ||
    now.getTime() - Date.parse(request.locatedAt) <= SAFETY_RULES.positionMaxAgeMs
  );
}

/** The days a trip runs over, for rules that hold only for a season. */
function tripDays(departAt: Date, straightKm: number, kmh: number): TripDays {
  const day = (ms: number): string => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const start = departAt.getTime();
  // By sea it is further than straight across: a rule that may begin before
  // the boat is there counts.
  return { first: day(start), last: day(start + ((straightKm * 2) / kmh) * 3_600_000) };
}

export type AssessResult =
  { assessment: RouteAssessment } | { departureChoices: DepartureChoice[] };

export async function assessRoutes(
  request: RouteRequest,
  viewerId: string | null = null,
  now = new Date(),
): Promise<AssessResult> {
  try {
    return await assess(request, viewerId, now);
  } catch (error) {
    if (error instanceof CoastlineUnavailable) {
      // Without the coastline a line on the map is a guess, so there is none.
      throw new HttpError(
        503,
        'UPSTREAM_UNAVAILABLE',
        'The coastline data could not be read, so no route was planned.',
      );
    }
    throw error;
  }
}

async function assess(
  request: RouteRequest,
  viewerId: string | null,
  now: Date,
): Promise<AssessResult> {
  const returning = request.mode === 'return';
  const targets = await stage('route targets', () => resolveTargets(request));
  const departure = await stage('route departure', () =>
    resolveDeparture(request, targets[0]?.point ?? null),
  );
  if (departure.kind === 'choose') return { departureChoices: departure.choices };

  const { origin, harbour, facts } = departure;
  const speed = {
    kmh: request.speedKmh ?? DEFAULT_VESSEL_SPEED_KMH,
    assumed: request.speedKmh === undefined,
  };
  const departAt = new Date(Math.max(now.getTime(), Date.parse(request.departAt ?? '') || 0));
  const days = Math.min(
    7,
    2 +
      Math.ceil((departAt.getTime() - now.getTime()) / 86_400_000) +
      Math.floor(MAX_ROUTE_DISTANCE_KM / speed.kmh / 24),
  );

  const destinations = targets
    .map((target): RouteDestination => ({
      ...target,
      straightLineKm: roundTo(haversineKm(origin, target.point), 1),
    }))
    // Leaving a harbour for itself is not a trip.
    .filter((target) => target.straightLineKm >= 0.5);
  if (destinations.length === 0) {
    throw HttpError.badRequest('The origin and destination are effectively the same place.');
  }
  // A protected area around the boat, or around a harbour it leaves, is no wall.
  const inside = facts.zones;

  const trace = (target: RouteDestination, weight?: (at: GeoPoint) => number) =>
    stage('route path', () =>
      tracePath({
        origin,
        destination: target.point,
        insideZones: inside,
        days: tripDays(departAt, target.straightLineKm, speed.kmh),
        ...(weight ? { weight } : {}),
      }),
    );
  const [found, shared] = await Promise.all([
    Promise.all(
      destinations.map((target) =>
        target.straightLineKm > MAX_ROUTE_DISTANCE_KM
          ? ({ ok: false, code: 'ex_too_far', name: String(target.straightLineKm) } as const)
          : trace(target),
      ),
    ),
    stage('route evidence', () => gatherShared(origin, destinations, viewerId)),
  ]);

  const excluded: RouteOption[] = [];
  const direct: Traced[] = [];
  found.forEach((result, index) => {
    const target = destinations[index] as RouteDestination;
    if (result.ok) direct.push({ target, strategy: 'shortest', path: result.path });
    else excluded.push(withoutPath(target, result));
  });

  const coast = harbour?.properties.state ?? null;
  const bulletinsHere = bulletinSource(shared.bulletins, coast, now);
  const bulletinsRead = bulletinsHere.status === 'checked';
  const usable = positionUsable(request, now);
  const judge = async (
    traced: Traced,
    samples: RouteSample[],
  ): Promise<{ option: RouteOption; alertsRead: boolean }> => {
    const hazards = await hazardsFor(traced, samples, shared, coast);
    const verdict = judgeRoute({
      samples,
      warnings: hazards.warnings,
      areas: traced.path.areas,
      approximateAreas: traced.path.approximateAreas,
      outsideWaters: traced.path.outsideWaters,
      ...(traced.path.borders ? { borders: traced.path.borders } : {}),
      communityReports: hazards.reports,
      warningsRead: hazards.alertsRead || bulletinsRead,
      positionUsable: usable,
      maxWaveHeightM: request.maxWaveHeightM ?? null,
      returning,
      commercialPort: traced.target.unasked === true,
    });
    const limitations: RouteNote[] = [];
    if (harbour && traced.path.startUncheckedKm > 0) {
      limitations.push({
        code: 'li_approach',
        params: { d: traced.path.startUncheckedKm, name: harbour.properties.name },
      });
    }
    if (traced.target.type === 'harbour') {
      if (traced.path.endUncheckedKm > 0) {
        limitations.push({
          code: 'li_approach',
          params: { d: traced.path.endUncheckedKm, name: traced.target.name ?? '' },
        });
      }
      limitations.push({ code: 'li_harbour' });
    }
    return {
      alertsRead: hazards.alertsRead,
      option: {
        ...verdict,
        id: `${traced.target.type}:${traced.target.id ?? traced.target.point.latitude.toFixed(3)}:${traced.strategy}`,
        destination: traced.target,
        strategy: traced.strategy,
        // Ruled out means not drawn: a line on a map invites being followed.
        plan:
          verdict.status === 'excluded'
            ? null
            : buildPlan(
                traced,
                samples,
                speed,
                [...verdict.reasons, ...limitations, ...generalNotes],
                verdict.worst,
              ),
        limitations,
      },
    };
  };

  const generalNotes: RouteNote[] = [
    ...(harbour && haversineKm(request.origin, origin) >= 0.5
      ? [{ code: 'li_departure' as const, params: { name: harbour.properties.name } }]
      : []),
    { code: 'li_grid' },
    { code: 'li_depth' },
    { code: 'li_speed', params: { v: speed.kmh } },
  ];

  const first = await stage('route forecast', () => sampleAll(direct, departAt, speed.kmh, days));
  const judged = await stage('route assessment', () =>
    Promise.all(
      direct.map((traced, index) => judge(traced, first.samples[index] as RouteSample[])),
    ),
  );

  // A calmer path is looked for only where there is rough water to avoid, or
  // when asked, and is offered only if it really is calmer.
  const worthAvoiding = direct.flatMap((traced, index) => {
    const option = (judged[index] as (typeof judged)[number]).option;
    const rough = (option.worst.waveM ?? 0) >= WAVE_THRESHOLDS_M.slight;
    return option.status !== 'excluded' && (rough || request.preferCalm)
      ? [{ traced, option }]
      : [];
  });
  const best = rankOptions(worthAvoiding.map(({ option }) => option))[0];
  const calmFor = worthAvoiding.find(({ option }) => option === best);
  if (calmFor) {
    const arrives = Date.parse(calmFor.option.samples.at(-1)?.at ?? '');
    const weight = await stage('route calmer field', () =>
      calmerWeight(calmFor.traced.path.points, departAt.getTime(), arrives + 3_600_000, days),
    );
    const result = weight && (await trace(calmFor.traced.target, weight));
    if (result && result.ok) {
      const traced: Traced = { ...calmFor.traced, strategy: 'calmer', path: result.path };
      const { samples } = await sampleAll([traced], departAt, speed.kmh, days);
      const next = await judge(traced, samples[0] as RouteSample[]);
      const [a, b] = [next.option.worst.waveM, calmFor.option.worst.waveM];
      const near =
        result.path.distanceKm <= ROUTE_RULES.calmerAtMostTimes * calmFor.traced.path.distanceKm;
      if (near && a !== null && b !== null && b - a >= ROUTE_RULES.calmerByM) judged.push(next);
    }
  }

  const options = [...rankOptions(judged.map(({ option }) => option)), ...excluded];
  const { selected, why } = selectOption(options, returning, request.preferCalm);
  // The one to look at first leads the list, even if "calmer" was asked for.
  if (selected) options.sort((x, y) => Number(y === selected) - Number(x === selected));

  const alertsRead = judged.length > 0 && judged.every((item) => item.alertsRead);
  const limitations: RouteNote[] = [
    ...generalNotes,
    ...(request.originSource === 'manual' ? [{ code: 'position_manual' as const }] : []),
    ...(alertsRead !== bulletinsRead ? [{ code: 'warnings_partial' as const }] : []),
    ...(shared.tracks === null ? [{ code: 'cyclone_unverified' as const }] : []),
    ...(shared.boundaryLoaded ? [] : [{ code: 'boundary_not_loaded' as const }]),
    // Nothing was ever agreed there, so a path can be checked against nothing.
    ...([origin, ...destinations.map(({ point }) => point)].some(
      (point) => coverageGap(point, [])?.reason === 'unresolved',
    )
      ? [{ code: 'boundary_unresolved' as const }]
      : []),
    { code: 'no_lightning_feed' },
    ...(shared.reports === null ? [{ code: 'community_unavailable' as const }] : []),
  ];
  return {
    assessment: {
      requestId: randomUUID(),
      assessedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ROUTE_RULES.assessmentTtlMs).toISOString(),
      mode: returning ? 'return' : 'outbound',
      origin,
      departure: harbour ? { id: harbour.properties.id, name: harbour.properties.name } : null,
      departAt: departAt.toISOString(),
      speed,
      options,
      selectedId: selected?.id ?? null,
      selection: why,
      limitations,
      sources: [
        ...shared.sources,
        bulletinsHere,
        ...first.sources,
        sourceStatus('saagardrishti-db', 'boundaries', {
          status: 'checked',
          retrievedAt: now.toISOString(),
        }),
      ],
      datasets: [...DATASETS],
      boundaryVersion: shared.boundaryVersion,
    },
  };
}

function withoutPath(
  target: RouteDestination,
  failure: { code: 'ex_no_path' | 'ex_land' | 'ex_restricted' | 'ex_too_far'; name?: string },
): RouteOption {
  const params: Record<string, string | number> =
    failure.code === 'ex_too_far'
      ? { d: Math.round(target.straightLineKm) }
      : failure.name
        ? { name: failure.name }
        : {};
  return {
    id: `${target.type}:${target.id ?? target.point.latitude.toFixed(3)}:shortest`,
    destination: target,
    strategy: 'shortest',
    status: 'excluded',
    plan: null,
    reasons: [{ code: failure.code, params }],
    limitations: [],
    samples: [],
    coverage: 0,
    worst: { level: 'unknown', waveM: null, swellM: null, windKmh: null, gustKmh: null },
    exposure: null,
    warnings: [],
  };
}

/** The option to draw first: the selected one, else the first with a checked path. */
export function leadingOption(assessment: RouteAssessment): RouteOption | null {
  const { options, selectedId } = assessment;
  return (
    options.find((option) => option.id === selectedId) ??
    options.find((option) => option.plan !== null) ??
    null
  );
}
