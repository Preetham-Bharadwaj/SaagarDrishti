import {
  DEFAULT_SIMULATION_CLEARANCE,
  DEFAULT_SIMULATION_GPS_ACCURACY,
  isAreaKind,
  SIMULATION_LABEL,
  type GeofenceSimulation,
  type GeoPoint,
  type PfzAdvisory,
  type Position,
  type SimulationClearance,
  type SimulationFrame,
  type SimulationGpsAccuracy,
  type SimulationScenarioId,
  type SimulationShape,
  type TrackFix,
} from '@saagardrishti/shared';

import { publicAlerts, reconcileAlerts, type StoredAlert } from './alertLifecycle';
import { pfzRestrictions } from './pfzRestrictions';
import { closestClosedArea, tracePath } from './routeNetwork';
import { evaluateEvidence } from './safetyEvaluation';
import { boundaryGaps } from './safetyMonitor';
import { readTrack } from './track';
import { evaluateZones, type ZoneMemory } from './zoneProximity';
import {
  listZoneGeometries,
  measureTrack,
  restrictedAreasCrossed,
  surveyZones,
} from './zoneService';
import { env } from '../config/env';
import { DATASET_SOURCES, type BoundaryFeature } from '../db/boundarySources';
import { boundaryTables } from '../db/boundaryTables';
import { UnsafeDatabaseError } from '../db/databaseTarget';
import { importDataset } from '../db/importBoundaries';
import { pool, query } from '../db/pool';
import { inSandbox } from '../db/sandbox';
import { bearingDeg, destinationPoint, haversineKm, roundTo } from '../utils/geo';
import { HttpError } from '../utils/httpError';

/**
 * The geofencing demonstration: what the app does near a boundary, without a
 * boat near one.
 *
 * The positions, the test areas and the fishing lines are made up. Everything
 * that judges them is what judges a real position: the same queries, the same
 * thresholds, the same alerts. It all happens in a database sandbox that is
 * rolled back (`db/sandbox.ts`); there is no watch, account or report in it.
 *
 * The one real thing shown is the published line between India and Sri Lanka.
 * Its positions are in this repository, and no boundary is invented for a demo.
 */

// --- Invented things -------------------------------------------------------------------

/** Open water off Kerala, far from any listed area or boundary. */
const AREA_AT: GeoPoint = { latitude: 9.7, longitude: 75.8 };
/** In the Gulf of Mannar, on the Indian side of the published line. */
const GULF_OF_MANNAR: GeoPoint = { latitude: 8.95, longitude: 79.3 };

const STEP_MINUTES = 4;

interface TestArea {
  name: string;
  west: number;
  east: number;
  south: number;
  north: number;
  /** A hole in it, so that what lies inside is closed off all round. */
  hole?: number;
  fishing?: 'prohibited' | 'permitted' | 'unknown';
  transit?: 'prohibited' | 'permitted' | 'unknown';
  validTo?: string;
}

const box = (w: number, s: number, e: number, n: number): Position[] => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
  [w, s],
];

async function addArea(area: TestArea): Promise<void> {
  const { west, south, east, north, hole } = area;
  const rings = [box(west, south, east, north)];
  if (hole) rings.push(box(west + hole, south + hole, east - hole, north - hole).reverse());
  await query(
    `INSERT INTO maritime_zones (name, kind, official, authority, source, usage_note,
                                 fishing_rule, transit_rule, valid_to, geom)
     VALUES ($1, 'restricted_area', true, 'Simulation', 'Simulation', 'Made up for a demonstration',
             $2, $3, $4::date, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($5), 4326))::geography)`,
    [
      area.name,
      area.fishing ?? 'prohibited',
      area.transit ?? 'prohibited',
      area.validTo ?? null,
      JSON.stringify({ type: 'Polygon', coordinates: rings }),
    ],
  );
}

const TEST_AREA: TestArea = {
  name: 'TEST AREA (simulated)',
  west: AREA_AT.longitude - 0.04,
  east: AREA_AT.longitude + 0.04,
  south: AREA_AT.latitude - 0.04,
  north: AREA_AT.latitude + 0.04,
};

async function addPublishedLine(): Promise<BoundaryFeature[]> {
  const source = DATASET_SOURCES.find(({ definition }) => definition.id === 'un-treaty-lines');
  if (!source?.builtIn) throw new Error('The treaty lines are missing from the build');
  const features = source.builtIn();
  await importDataset(source.definition, features, { allowFewer: true });
  return features;
}

/** The same line moved over, standing for a source that does not agree. */
async function addDisagreeingLine(features: BoundaryFeature[]): Promise<void> {
  const treaty = DATASET_SOURCES.find(({ definition }) => definition.id === 'un-treaty-lines');
  if (!treaty) return;
  await importDataset(
    {
      ...treaty.definition,
      id: 'simulated-second-source',
      name: 'A second source (simulated)',
      authority: 'research_grade',
    },
    features
      .filter(({ properties }) => properties.neighbour === 'LK')
      .map((feature) => ({
        ...feature,
        properties: { ...feature.properties, key: `simulated-${feature.properties.key}` },
        geometry: {
          ...feature.geometry,
          coordinates: (feature.geometry.coordinates as Position[]).map(([x, y]) => [x - 0.03, y]),
        } as BoundaryFeature['geometry'],
      })),
    { allowFewer: true },
  );
}

// --- A made-up boat through the real checks -------------------------------------------------

interface Step {
  point: GeoPoint;
  accuracyM?: number;
  /** The phone has no connection: nothing can be checked. */
  offline?: boolean;
}

async function sail(steps: readonly Step[]): Promise<SimulationFrame[]> {
  const frames: SimulationFrame[] = [];
  const start = Date.now() - steps.length * STEP_MINUTES * 60_000;
  let memory: Record<string, ZoneMemory> = {};
  let alerts: StoredAlert[] = [];
  const sent: TrackFix[] = [];

  for (const [index, { point, accuracyM = 15, offline = false }] of steps.entries()) {
    const at = new Date(start + index * STEP_MINUTES * 60_000);
    const before = steps[index - 1]?.point;
    const moved = before ? haversineKm(before, point) : 0;
    const survey = offline ? null : await surveyZones(point);
    const track = readTrack(sent.slice(-6), {
      point,
      accuracyKm: accuracyM / 1000,
      atMs: at.getTime(),
    });
    const zones =
      survey &&
      evaluateZones({
        survey,
        position: point,
        accuracyKm: accuracyM / 1000,
        headingDeg: before && moved > 0 ? bearingDeg(before, point) : null,
        speedKmh: before ? (moved / STEP_MINUTES) * 60 : null,
        track: { fixes: track.fixes, legs: await measureTrack(track.fixes) },
        memory,
        distances: env.safety,
        now: at,
      });
    if (zones) memory = zones.memory;
    const evaluation = evaluateEvidence(
      {
        alerts: null,
        alertsCurrent: false,
        bulletins: null,
        bulletinsCurrent: false,
        highSeas: null,
        coast: null,
        cyclones: null,
        here: null,
        destination: 'not_asked',
        zones,
        community: null,
        routeCrossings: null,
      },
      at,
    );
    const { stored, ended } = reconcileAlerts(alerts, evaluation.hazards, evaluation.evaluated, at);
    alerts = stored;
    const nearest = zones?.findings.find(({ kind }) => kind !== 'eez') ?? null;
    frames.push({
      minute: index * STEP_MINUTES,
      position: { latitude: roundTo(point.latitude, 5), longitude: roundTo(point.longitude, 5) },
      accuracyM,
      checked: !offline,
      nearest: nearest && {
        name: nearest.name,
        area: isAreaKind(nearest.kind),
        distanceKm: nearest.distanceKm,
        movement: nearest.movement ?? 'unknown',
        uncertain: nearest.uncertain,
        possibleCrossing: nearest.possibleCrossing === true,
        inside: nearest.inside,
      },
      alerts: publicAlerts(stored),
      ended,
      limitations: zones ? boundaryGaps(survey, track, zones) : ['zones_unavailable'],
    });
    sent.push({ ...point, accuracyM, at: at.toISOString() });
  }
  return frames;
}

/**
 * Points at these distances from the nearest line, on a straight course across
 * it. Below zero is the far side.
 */
async function acrossTheLine(distancesKm: readonly number[]): Promise<GeoPoint[]> {
  const { zones } = await surveyZones(GULF_OF_MANNAR, 100);
  const nearest = zones.find(({ kind }) => kind === 'international_boundary')?.nearestPoint;
  if (!nearest) throw new Error('The published line is not where the demonstration expects it');
  const back = bearingDeg(nearest, GULF_OF_MANNAR);
  return distancesKm.map((km) =>
    destinationPoint(nearest, km < 0 ? (back + 180) % 360 : back, Math.abs(km)),
  );
}

/** Points west of the test area's edge by these distances; below zero is inside it. */
const westOfArea = (distancesKm: readonly number[]): GeoPoint[] => {
  const edge = { latitude: AREA_AT.latitude, longitude: TEST_AREA.west };
  return distancesKm.map((km) => destinationPoint(edge, km < 0 ? 90 : 270, Math.abs(km)));
};

// --- The scenarios ---------------------------------------------------------------------------

type Result = Partial<Pick<GeofenceSimulation, 'frames' | 'zones' | 'route'>>;

interface Scenario {
  title: string;
  setup: string;
  expected: string;
  run: (clearanceM: SimulationClearance, gpsAccuracyM: SimulationGpsAccuracy) => Promise<Result>;
}

const steps = (points: readonly GeoPoint[], rest: Partial<Step> = {}): Step[] =>
  points.map((point) => ({ point, ...rest }));

const isoDay = (offsetDays: number): string =>
  new Date(Date.now() + 5.5 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

/**
 * A trip from the west of the test area to its east, or into the middle of it.
 * The way the app plans is judged against the margin; when it comes too close,
 * another way that keeps the margin is looked for. Only a way that keeps it is
 * drawn, and its distance is measured again from the line drawn.
 */
async function routeTo(
  destination: GeoPoint,
  clearanceM: SimulationClearance,
  gpsAccuracyM: SimulationGpsAccuracy,
): Promise<GeofenceSimulation['route']> {
  const origin: GeoPoint = { latitude: AREA_AT.latitude, longitude: AREA_AT.longitude - 0.15 };
  const asPosition = (point: GeoPoint): Position => [point.longitude, point.latitude];
  const straightCrosses = await restrictedAreasCrossed(
    [asPosition(origin), asPosition(destination)],
    { prohibitedOnly: true },
  );
  const REASONS = {
    ex_no_path: 'No way by sea was found that keeps out of the closed area.',
    ex_restricted: 'The destination is inside an area closed to boats.',
    ex_land: 'No way by sea was found.',
    margin: `No way by sea was found that keeps ${clearanceM} m from the closed area.`,
  };
  const measured = async (points: GeoPoint[], distanceKm: number) => ({
    path: points.map(asPosition),
    distanceKm,
    closestM: (await closestClosedArea(points))?.metres ?? null,
  });
  const keeps = (way: { closestM: number | null }): boolean =>
    way.closestM === null || way.closestM >= clearanceM;

  const ordinary = await tracePath({ origin, destination, insideZones: [] });
  const planned = ordinary.ok
    ? await measured(ordinary.path.points, ordinary.path.distanceKm)
    : null;
  let suggested = planned && keeps(planned) ? planned : null;
  let avoided = ordinary.ok ? ordinary.path.avoided : [];
  let failure: keyof typeof REASONS | null = ordinary.ok ? null : ordinary.code;
  if (planned && !suggested) {
    const around = await tracePath({ origin, destination, insideZones: [], clearanceM });
    if (around.ok) {
      const way = await measured(around.path.points, around.path.distanceKm);
      // Measured again from what would be drawn: a way that does not keep the
      // margin after all is not offered.
      if (keeps(way)) {
        suggested = way;
        avoided = around.path.avoided;
      } else failure = 'margin';
    } else failure = around.code === 'ex_no_path' ? 'margin' : around.code;
  }
  return {
    origin,
    destination,
    clearanceM,
    planned: planned && { ...planned, tooClose: !keeps(planned) },
    outcome: !suggested ? 'none' : suggested === planned ? 'kept' : 'rerouted',
    straightCrosses,
    path: suggested?.path ?? null,
    distanceKm: suggested?.distanceKm ?? null,
    closestM: suggested?.closestM ?? null,
    avoided: suggested ? avoided : [],
    reason: suggested ? null : REASONS[failure ?? 'ex_no_path'],
    // The line keeps the margin; the boat on it is known only to within its GPS
    // error. Planned and never changed by it: GPS error is not folded into the margin.
    gpsAccuracyM,
    gpsBeyondMargin: gpsAccuracyM >= clearanceM,
  };
}

const APPROACH = [11, 9.5, 8, 6.5, 5, 3.5, 2];

const SCENARIOS: Readonly<Record<SimulationScenarioId, Scenario>> = {
  far_from_boundary: {
    title: 'Far from the boundary',
    setup: 'A boat 35 km from the published India–Sri Lanka line, sailing along it.',
    expected: 'No warning. The app never says the boat is safe or clear of the boundary.',
    run: async () => {
      await addPublishedLine();
      return { frames: await sail(steps(await acrossTheLine([35, 34.5, 35, 34.5]))) };
    },
  },
  approaching_boundary: {
    title: 'Approaching a mapped boundary',
    setup: 'A boat sailing from 11 km to 2 km from the published India–Sri Lanka line.',
    expected:
      // The warning comes before 5 km when the line is under half an hour away.
      'A warning once inside 10 km, because at this speed the line is under half an hour away, and a stronger one at 2 km: each said once. The line is called mapped, not official.',
    run: async () => {
      await addPublishedLine();
      return { frames: await sail(steps(await acrossTheLine(APPROACH))) };
    },
  },
  approaching_restriction: {
    title: 'Approaching a closed area',
    setup: 'A boat sailing towards a made-up area that an authority has closed.',
    expected: 'A warning from 5 km, then that the boat is inside it, with what is not allowed.',
    run: async () => {
      await addArea(TEST_AREA);
      return { frames: await sail(steps(westOfArea([7, 5.5, 4, 2.5, 1, -0.5, -1.5]))) };
    },
  },
  moving_away: {
    title: 'Moving away from a boundary',
    setup: 'A boat sailing from 2 km to 13 km from the published line.',
    expected: 'The warning says the boat is moving away, eases, and ends past 12 km.',
    run: async () => {
      await addPublishedLine();
      return { frames: await sail(steps(await acrossTheLine([2, 3.5, 5, 6.5, 8, 9.5, 11, 13]))) };
    },
  },
  possible_crossing: {
    title: 'Possible crossing',
    setup: 'A boat that sails across the published line and goes on.',
    expected:
      'One position past the line says nothing. After two clear ones: "you may have crossed the mapped boundary", never that it did.',
    run: async () => {
      await addPublishedLine();
      return { frames: await sail(steps(await acrossTheLine([2.4, 1.6, 0.8, -0.4, -1.2, -2]))) };
    },
  },
  gps_uncertain: {
    title: 'GPS not good enough to tell',
    setup: 'A boat 400 m from the published line whose GPS is accurate to 600 m.',
    expected:
      'The app says, once, that it cannot tell which side the boat is on. No crossing is claimed.',
    run: async () => {
      await addPublishedLine();
      const points = await acrossTheLine([1.5, 0.4, 0.3, -0.2, 0.4]);
      return {
        frames: await sail(
          points.map((point, index) => ({ point, accuracyM: index === 0 ? 20 : 600 })),
        ),
      };
    },
  },
  inside_restricted: {
    title: 'Inside an area closed to fishing',
    setup: 'A boat in a made-up area where boats may pass but not fish.',
    expected: 'The app says fishing is not allowed there. It does not say boats may not enter.',
    run: async () => {
      await addArea({ ...TEST_AREA, transit: 'permitted' });
      return { frames: await sail(steps(westOfArea([-1, -2, -3]))) };
    },
  },
  pfz_restricted: {
    title: 'A fishing zone that runs into a closed area',
    setup: 'Two made-up fishing lines. One starts outside the closed area and ends inside it.',
    expected:
      'That one is left out with the reason, though its first point is clear. The other stays.',
    run: async () => {
      await addArea(TEST_AREA);
      const lines: Array<[string, Position[]]> = [
        [
          'Fishing line A',
          [
            [75.6, 9.62],
            [75.7, 9.66],
            [75.8, 9.7],
          ],
        ],
        [
          'Fishing line B',
          [
            [75.6, 9.85],
            [75.75, 9.88],
          ],
        ],
      ];
      const advisories = lines.map(([name, line]) => ({
        id: name,
        lines: [line],
        nearestPoint: { longitude: line[0]?.[0], latitude: line[0]?.[1] },
      })) as unknown as PfzAdvisory[];
      const found = await pfzRestrictions(advisories, { latitude: 9.95, longitude: 76.1 });
      return {
        zones: lines.map(([name, line]) => ({
          name,
          line,
          restriction: found.get(name) ?? null,
        })),
      };
    },
  },
  route_around: {
    title: 'A route that would cross a closed area',
    setup: 'A trip whose straight line runs through an area closed to boats.',
    expected:
      'The planned way goes around it, and the straight one is never offered. A way that comes closer than the chosen margin is not offered either: another one is found.',
    run: async (clearanceM, gpsAccuracyM) => {
      await addArea(TEST_AREA);
      return {
        route: await routeTo(
          { latitude: AREA_AT.latitude, longitude: AREA_AT.longitude + 0.15 },
          clearanceM,
          gpsAccuracyM,
        ),
      };
    },
  },
  no_route: {
    title: 'No way around',
    setup: 'A destination with a closed area all around it.',
    expected: 'No line is drawn and the reason is said. Nothing is suggested in its place.',
    run: async (clearanceM, gpsAccuracyM) => {
      await addArea({
        ...TEST_AREA,
        west: AREA_AT.longitude - 0.08,
        east: AREA_AT.longitude + 0.08,
        south: AREA_AT.latitude - 0.08,
        north: AREA_AT.latitude + 0.08,
        hole: 0.04,
      });
      return { route: await routeTo(AREA_AT, clearanceM, gpsAccuracyM) };
    },
  },
  expired_restriction: {
    title: 'A closure that has ended',
    setup: 'A boat in a made-up area whose closure ended yesterday.',
    expected: 'No warning: an ended closure is not a current one.',
    run: async () => {
      await addArea({ ...TEST_AREA, validTo: isoDay(-1) });
      return { frames: await sail(steps(westOfArea([1, -1, -2]))) };
    },
  },
  connection_lost: {
    title: 'The connection drops',
    setup: 'A boat near a closed area loses its connection for eight minutes.',
    expected:
      'The warning stays, marked as not checked again, and the app says boundaries could not be checked.',
    run: async () => {
      await addArea(TEST_AREA);
      const points = westOfArea([4, 2.5, 2, 1.8, 1.5]);
      return {
        frames: await sail(
          points.map((point, index) => ({ point, offline: index === 2 || index === 3 })),
        ),
      };
    },
  },
  dataset_missing: {
    title: 'No boundary data for this water',
    setup: 'The same water as the boundary scenarios, with no boundary data loaded.',
    expected: 'No distance and no "none near you": the app says the line is not in its data.',
    run: async () => {
      // Found with the line there, then taken away.
      await addPublishedLine();
      const points = await acrossTheLine([6, 4, 2]);
      await query('DELETE FROM maritime_lines');
      return { frames: await sail(steps(points)) };
    },
  },
  datasets_conflict: {
    title: 'Two sources that do not agree',
    setup: 'The published line, and a made-up second source that puts it about 3 km nearer.',
    expected: 'The nearer one is used for the distance, and the app says that its sources differ.',
    run: async () => {
      await addDisagreeingLine(await addPublishedLine());
      return { frames: await sail(steps(await acrossTheLine([9, 7.5, 6]))) };
    },
  },
};

/** What is drawn on the demonstration's map: only what lies around the boat. */
async function shapesAround(result: Result, clearanceM: number): Promise<SimulationShape[]> {
  const seen: Position[] = [
    ...(result.frames ?? []).map(({ position }): Position => [
      position.longitude,
      position.latitude,
    ]),
    ...(result.zones ?? []).flatMap(({ line }) => line),
    ...(result.route
      ? [result.route.origin, result.route.destination].map(({ longitude, latitude }): Position => [
          longitude,
          latitude,
        ])
      : []),
  ];
  const [xs, ys] = [seen.map(([x]) => x), seen.map(([, y]) => y)];
  const shapes = await listZoneGeometries(undefined, 0, [
    Math.min(...xs) - 0.5,
    Math.min(...ys) - 0.5,
    Math.max(...xs) + 0.5,
    Math.max(...ys) + 0.5,
  ]);
  // The margin is drawn only where a route was asked for, so that it is not
  // taken for a part of the area itself.
  const margins = new Map<string, Position[][]>();
  if (result.route) {
    const { zones } = await boundaryTables();
    const { rows } = await query<{ name: string; margin: string }>(
      `SELECT z.name, ST_AsGeoJSON(ST_Buffer(z.geom, $1::double precision)::geometry, 6) AS margin
         FROM ${zones} z WHERE z.kind = 'restricted_area' AND z.no_route`,
      [clearanceM],
    );
    for (const { name, margin } of rows) {
      const shape = JSON.parse(margin) as { type: string; coordinates: unknown };
      const polygons = (
        shape.type === 'MultiPolygon' ? shape.coordinates : [shape.coordinates]
      ) as Position[][][];
      margins.set(name, polygons.flat());
    }
  }
  return shapes.map(({ name, kind, rings, paths, fishing, transit }) => ({
    name,
    simulated: kind === 'restricted_area',
    rings: rings as Position[][],
    paths: paths as Position[][],
    fishing,
    transit,
    margin: margins.get(name) ?? [],
  }));
}

export async function simulateGeofence(
  id: SimulationScenarioId,
  clearanceM: SimulationClearance = DEFAULT_SIMULATION_CLEARANCE,
  gpsAccuracyM: SimulationGpsAccuracy = DEFAULT_SIMULATION_GPS_ACCURACY,
): Promise<GeofenceSimulation> {
  // Not reachable in production by any route; this is for whoever adds one.
  if (env.isProduction) throw HttpError.notFound('Not found');
  const { run, ...about } = SCENARIOS[id];
  try {
    return await inSandbox(
      () => pool.connect(),
      async () => {
        const result = await run(clearanceM, gpsAccuracyM);
        return {
          label: SIMULATION_LABEL,
          id,
          ...about,
          shapes: await shapesAround(result, clearanceM),
          frames: result.frames ?? [],
          zones: result.zones ?? [],
          route: result.route ?? null,
        };
      },
    );
  } catch (error) {
    // Refused before connecting: this API is not on the demonstration's own database.
    if (error instanceof UnsafeDatabaseError) {
      throw new HttpError(
        409,
        'NOT_CONFIGURED',
        'The demonstration runs only on its own local test database: start it with "npm run demo:geofencing".',
      );
    }
    if ((error as { code?: string }).code === '42P01') {
      throw HttpError.badRequest('Run "npm run db:migrate" first: the boundary tables are missing');
    }
    throw error;
  }
}
