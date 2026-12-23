import {
  rankPfz,
  SIMULATION_LABEL,
  withRoute,
  type AgentFindings,
  type GeoPoint,
  type PfzAdvisory,
  type RankedPfz,
  type ZoneActivity,
  type ZoneScenarioId,
  type ZoneSimulation,
  type ZoneSimulationFrame,
} from '@saagardrishti/shared';

import { findActivityNear, snapToGrid } from './communityService';
import type { ShownZone } from './conversationContext';
import { tracePath } from './routeNetwork';
import { tripFrom } from './tripAssessment';
import { attachZoneActivity, numberZones } from './zoneComparison';
import { buildTalk, sayIt } from '../agents/conversation';
import { windowFor, type AgentContext } from '../agents/types';
import { env } from '../config/env';
import { UnsafeDatabaseError } from '../db/databaseTarget';
import { pool, query } from '../db/pool';
import { inSandbox } from '../db/sandbox';
import { applyFollowUp, planWithRules } from '../llm/planner';
import { bearingDeg, destinationPoint, haversineKm, roundTo } from '../utils/geo';
import { HttpError } from '../utils/httpError';

/**
 * The demonstration of choosing between fishing zones by other boats, for which this
 * app does not yet have enough real fishermen.
 *
 * The zones, their sea and the boats are made up. What judges them is what judges
 * real ones: the privacy rules of the community queries, `rankPfz`, the trip
 * assessment and the sentences of the chat. Boats are written only into the sandbox's
 * own temporary tables, which are rolled back (`db/sandbox.ts`): nobody else can ever
 * see one, and no account, chat or report is involved.
 */

const OFF_MALPE: GeoPoint = { latitude: 13.35, longitude: 74.66 };
const OFF_CHENNAI: GeoPoint = { latitude: 13.1, longitude: 80.36 };
const KM_PER_DEG = 111.32;

interface Invented {
  id: string;
  from: GeoPoint;
  bearing: number;
  km: number;
  waves?: number;
  wind?: number;
  /** An invented official warning over the zone. */
  warning?: string;
}

function inventZone(zone: Invented): PfzAdvisory {
  const point = destinationPoint(zone.from, zone.bearing, zone.km);
  const { waves = 0.6, wind = 12, warning = null } = zone;
  return {
    id: `simulated-${zone.id}`,
    advisoryDate: new Date().toISOString().slice(0, 10),
    // Some kilometres along the coast, as INCOIS draws them.
    lines: [
      [-0.03, 0, 0.03].map((lat) => [point.longitude - lat / 3, point.latitude + lat]) as never,
    ],
    nearestPoint: point,
    distanceKm: roundTo(haversineKm(zone.from, point), 1),
    bearingDeg: Math.round(bearingDeg(zone.from, point)),
    description: null,
    geofenceWarning: null,
    conditions: {
      windowLabel: 'today',
      maxWaveHeightM: waves,
      maxWindKmh: wind,
      level: waves >= 2.5 ? 'high' : waves >= 1.25 ? 'moderate' : 'low',
      officialWarning: warning,
      warningsChecked: true,
    },
  };
}

/** Invented boats in one published square around a point. */
async function putBoats(
  at: GeoPoint,
  count: number,
  { minutesAgo = 5, expired = false }: { minutesAgo?: number; expired?: boolean } = {},
): Promise<void> {
  const middle = snapToGrid(at, 0.05);
  await query(
    `INSERT INTO community_location_shares
       (user_id, position, accuracy_m, consented_at, updated_at, expires_at)
     SELECT gen_random_uuid(),
            ST_SetSRID(ST_MakePoint($1 + (n % 7 - 3) * 0.004, $2 + (n % 5 - 2) * 0.004), 4326)::geography,
            20, now() - interval '3 hours', now() - make_interval(mins => $4),
            CASE WHEN $5 THEN now() - interval '10 minutes' ELSE now() + interval '1 hour' END
       FROM generate_series(1, $3) AS n`,
    [middle.longitude, middle.latitude, count, minutesAgo, expired],
  );
}

const clearBoats = (): Promise<unknown> => query('DELETE FROM community_location_shares');

interface Asked {
  note: string;
  question: string;
  zones: PfzAdvisory[];
  origin?: GeoPoint;
  /** The question before, when this one follows it. */
  after?: ZoneSimulationFrame;
  bulletin?: boolean;
  selectedId?: string | null;
  route?: ZoneSimulationFrame['route'];
}

/** One question answered as the app would, from the invented zones. */
async function ask(locale: string, asked: Asked): Promise<ZoneSimulationFrame> {
  const { question, zones, after, origin = OFF_MALPE, bulletin = true } = asked;
  const shown: ShownZone[] = (after?.zones ?? []).flatMap((zone) =>
    zone.nearestPoint && zone.shownAs
      ? [{ id: zone.id, point: zone.nearestPoint, rank: zone.shownAs, advisoryDate: null }]
      : [],
  );
  const { plan } = applyFollowUp(
    planWithRules(question),
    question,
    after
      ? {
          capabilities: ['FIND_PFZ'],
          timeframe: 'today',
          window: null,
          zonesShown: shown.length,
          answered: 'zones',
        }
      : null,
  );
  const active = await attachZoneActivity(zones, windowFor(plan), null);
  const keeps = !plan.capabilities.includes('FIND_PFZ') || plan.zoneReference !== null;
  const numbered = numberZones(active, origin, plan.prefer, keeps ? shown : []);
  const findings: AgentFindings = {
    pfz: numbered.zones,
    zoneRanking: numbered.facts,
    pfzAvailability: { state: 'current', newestDate: null } as never,
    alerts: [],
    alertFeed: { status: 'checked', checkedAt: new Date().toISOString() } as never,
    bulletinsRead: bulletin,
    risk: { level: 'low', incomplete: false, factors: [] } as never,
    marine: { hours: [], summary: { maxWaveHeightM: 0.6 } } as never,
    weather: { hours: [], summary: { maxWindSpeedKmh: 12 } } as never,
  };
  const less = plan.capabilities.includes('FIND_LESS_CROWDED_PFZ')
    ? numbered.facts.find((zone) => zone.fewerBoats)?.id
    : undefined;
  const reference = plan.zoneReference;
  const pointedAt =
    reference?.kind === 'rank'
      ? shown.find((zone) => zone.rank === reference.rank)
      : reference
        ? shown.find((zone) => zone.id === after?.selectedId)
        : undefined;
  const context = {
    question,
    location: origin,
    locale,
    plan,
    history: [],
    findings,
    assumedPlace: null,
    shownZone: pointedAt ?? null,
  } as AgentContext;
  const judged = tripFrom({ ...plan, agents: ['pfz_agent'] }, findings, {
    shownZoneId: asked.route?.zoneId ?? null,
  });
  // The line on the map was traced around land and closed areas. No forecast was read along it.
  const trip = judged && asked.route ? withRoute(judged, 'line_only') : judged;
  if (trip && asked.route) findings.trip = trip;
  const { lead, answer, keep, notes } = buildTalk(context, findings);
  return {
    note: asked.note,
    origin,
    question,
    answer: sayIt([lead, answer, keep, notes]),
    zones: numbered.zones,
    cells: await findActivityNear(origin, 60),
    trip,
    selectedId:
      asked.selectedId !== undefined
        ? asked.selectedId
        : (pointedAt?.id ?? less ?? numbered.facts.find((zone) => zone.recommended)?.id ?? null),
    route: asked.route ?? null,
  };
}

async function wayTo(origin: GeoPoint, zone: PfzAdvisory): Promise<ZoneSimulationFrame['route']> {
  if (!zone.nearestPoint) return null;
  const traced = await tracePath({ origin, destination: zone.nearestPoint, insideZones: [] });
  return traced.ok
    ? {
        zoneId: zone.id,
        path: traced.path.points.map(({ latitude, longitude }) => [longitude, latitude]),
        km: roundTo(traced.path.distanceKm, 1),
      }
    : null;
}

// --- The scenarios ---------------------------------------------------------------------

/** North-west and south-west of the harbour: about as far, and well apart. */
const ZONE_A: Invented = { id: 'a', from: OFF_MALPE, bearing: 315, km: 18 };
const ZONE_B: Invented = { id: 'b', from: OFF_MALPE, bearing: 225, km: 21, waves: 0.5 };
const A = `simulated-${ZONE_A.id}`;
const B = `simulated-${ZONE_B.id}`;
const at = (zone: PfzAdvisory): GeoPoint => zone.nearestPoint as GeoPoint;

const rankOf = (frame: ZoneSimulationFrame, id: string): number | undefined =>
  frame.zones.find((zone) => zone.id === id)?.shownAs;
/** The list as the phone numbers it again from what it was sent. */
const onPhone = (frame: ZoneSimulationFrame): RankedPfz[] => rankPfz(frame.zones, frame.origin);
const activityOf = (frame: ZoneSimulationFrame, id: string): ZoneActivity | undefined =>
  frame.zones.find((zone) => zone.id === id)?.activity;
const check = (text: string, ok: boolean): { text: string; ok: boolean } => ({ text, ok });

interface Scenario {
  title: string;
  setup: string;
  run: (locale: string) => Promise<Pick<ZoneSimulation, 'frames' | 'checks'>>;
}

const WHERE = 'Where should I go fishing today?';
const FEWER = 'Which one has fewer boats?';

const SCENARIOS: Readonly<Record<ZoneScenarioId, Scenario>> = {
  comparable: {
    title: 'Two alike zones, one with fewer boats',
    setup:
      'Zone A is 18 km away with 12 boats sharing near it. Zone B is 21 km away with 4. The sea is about the same.',
    async run(locale) {
      const zones = [inventZone(ZONE_A), inventZone(ZONE_B)];
      await putBoats(at(zones[0]!), 12);
      await putBoats(at(zones[1]!), 4);
      const first = await ask(locale, { note: 'A first question.', question: WHERE, zones });
      const why = await ask(locale, {
        note: 'Then why, about the zone chosen.',
        question: 'Why is that better?',
        zones,
        after: first,
      });
      return {
        frames: [first, why],
        checks: [
          check('Zone B comes first, 3 km farther than the nearest', rankOf(first, B) === 1),
          check(
            'Zone A is still the one called nearest, and the phone comes to the same order',
            onPhone(first).find(({ nearest }) => nearest)?.advisory.id === A &&
              onPhone(first)[0]?.advisory.id === B,
          ),
          check('The numbers stay the same in the second answer', rankOf(why, B) === 1),
        ],
      };
    },
  },
  no_reports: {
    title: 'Nobody shares a position',
    setup: 'The same two zones, and no boats known near either.',
    async run(locale) {
      const zones = [inventZone(ZONE_A), inventZone(ZONE_B)];
      const first = await ask(locale, { note: 'A first question.', question: WHERE, zones });
      const boats = await ask(locale, {
        note: 'Then about the boats.',
        question: FEWER,
        zones,
        after: first,
      });
      return {
        frames: [first, boats],
        checks: [
          check('The usual order stands: the nearest first', rankOf(first, A) === 1),
          check(
            'Boats are unknown at both, not few',
            [A, B].every((id) => activityOf(boats, id)?.level === 'insufficient'),
          ),
        ],
      };
    },
  },
  less_busy_dangerous: {
    title: 'Fewer boats, but dangerous',
    setup:
      'Zone B has fewer boats again, and an invented official warning with 3 m waves. Zone A is calm and busy.',
    async run(locale) {
      const zones = [
        inventZone(ZONE_A),
        inventZone({
          ...ZONE_B,
          waves: 3,
          wind: 45,
          warning: 'SIMULATED: fishermen are advised not to venture into this area',
        }),
      ];
      await putBoats(at(zones[0]!), 12);
      await putBoats(at(zones[1]!), 4);
      const first = await ask(locale, { note: 'A first question.', question: WHERE, zones });
      const boats = await ask(locale, {
        note: 'Even when fewer boats are asked for.',
        question: 'I want a less crowded fishing spot.',
        zones,
      });
      return {
        frames: [first, boats],
        checks: [
          check(
            'Zone A stays first in both',
            [first, boats].every((f) => rankOf(f, A) === 1),
          ),
          check(
            'Zone B is never the chosen zone',
            [first, boats].every((frame) => frame.selectedId !== B),
          ),
          check(
            'It has no label for having fewer boats',
            onPhone(boats).every(({ fewerBoats }) => !fewerBoats),
          ),
        ],
      };
    },
  },
  expired_reports: {
    title: 'Positions that have run out',
    setup:
      'The boats of the first scenario, but their sharing has ended near zone A, and near zone B nobody has updated for 50 minutes.',
    async run(locale) {
      const zones = [inventZone(ZONE_A), inventZone(ZONE_B)];
      await putBoats(at(zones[0]!), 12, { expired: true });
      await putBoats(at(zones[1]!), 4, { minutesAgo: 50 });
      const first = await ask(locale, { note: 'A first question.', question: WHERE, zones });
      const boats = await ask(locale, {
        note: 'Then about the boats.',
        question: FEWER,
        zones,
        after: first,
      });
      return {
        frames: [first, boats],
        checks: [
          check('None of the old positions is on the map', first.cells.length === 0),
          check('The usual order stands', rankOf(first, A) === 1),
          check(
            'No count is given',
            [A, B].every((id) => activityOf(boats, id)?.boats === null),
          ),
        ],
      };
    },
  },
  privacy: {
    title: 'A group too small to publish',
    setup:
      'Zone A has 12 boats. Near zone B there are 2, which is too few to publish; in the second step there are none.',
    async run(locale) {
      const zones = [inventZone(ZONE_A), inventZone(ZONE_B)];
      await putBoats(at(zones[0]!), 12);
      await putBoats(at(zones[1]!), 2);
      const two = await ask(locale, { note: '2 boats near zone B.', question: FEWER, zones });
      await clearBoats();
      await putBoats(at(zones[0]!), 12);
      const none = await ask(locale, { note: 'No boats near zone B.', question: FEWER, zones });
      const seen = (frame: ZoneSimulationFrame): string =>
        JSON.stringify([
          frame.answer,
          frame.zones.map((zone) => [zone.id, zone.shownAs, zone.activity]),
          frame.cells.map(({ position, participatingVessels }) => [position, participatingVessels]),
        ]);
      return {
        frames: [two, none],
        checks: [
          check('Two boats and none give exactly the same answer', seen(two) === seen(none)),
          check('Zone A is not called busier', activityOf(two, A)?.level === 'insufficient'),
          check('The usual order stands', rankOf(two, A) === 1),
        ],
      };
    },
  },
  new_activity: {
    title: 'Boats move while a trip is chosen',
    setup:
      'As in the first scenario, with the way to zone B open on the map. Then 16 more boats arrive near zone B. The line is checked for land and closed areas. The sea along it is not, so the trip stays "not recommended yet" and says why.',
    async run(locale) {
      const zones = [inventZone(ZONE_A), inventZone(ZONE_B)];
      await putBoats(at(zones[0]!), 12);
      await putBoats(at(zones[1]!), 4);
      const route = await wayTo(OFF_MALPE, zones[1]!);
      const first = await ask(locale, {
        note: 'Zone B is chosen and its way is open.',
        question: WHERE,
        zones,
        route,
      });
      await putBoats(at(zones[1]!), 16);
      const later = await ask(locale, {
        note: '16 more boats near zone B, asked about the same list.',
        question: FEWER,
        zones,
        after: first,
        selectedId: first.selectedId,
        route,
      });
      const again = await ask(locale, {
        note: 'A new list, because zones were asked for again.',
        question: WHERE,
        zones,
        after: later,
        selectedId: first.selectedId,
        route,
      });
      return {
        frames: [first, later, again],
        checks: [
          check('Zone B is first to begin with', rankOf(first, B) === 1),
          check(
            'The same zones keep their numbers while they are talked about',
            rankOf(later, B) === 1 && rankOf(later, A) === 2,
          ),
          check('The answer now names the other zone', activityOf(later, A)?.level === 'lower'),
          check(
            'The open way still leads to zone B',
            later.route?.zoneId === B && later.selectedId === B,
          ),
          check('Only a new list puts zone A first', rankOf(again, A) === 1),
        ],
      };
    },
  },
  no_bulletin: {
    title: 'The official sea bulletin is missing',
    setup: 'As in the first scenario, but the coastal bulletin could not be read.',
    async run(locale) {
      const zones = [inventZone(ZONE_A), inventZone(ZONE_B)];
      await putBoats(at(zones[0]!), 12);
      await putBoats(at(zones[1]!), 4);
      const first = await ask(locale, {
        note: 'A first question.',
        question: FEWER,
        zones,
        bulletin: false,
      });
      return {
        frames: [first],
        checks: [
          check('The boats are still compared', activityOf(first, B)?.level === 'lower'),
          check('The trip is not recommended', first.trip?.verdict === 'not_verified'),
          check('The missing bulletin is named', first.trip?.gaps.includes('bulletin') === true),
        ],
      };
    },
  },
  overlapping: {
    title: 'Two zones side by side',
    setup:
      'The zones are 6 km apart. One group of 12 boats lies between them, and one of 4 near both.',
    async run(locale) {
      const near = inventZone({ ...ZONE_A, bearing: 270 });
      const beside = inventZone({ ...ZONE_B, bearing: 285, km: 19 });
      await putBoats(
        {
          latitude: (at(near).latitude + at(beside).latitude) / 2,
          longitude: (at(near).longitude + at(beside).longitude) / 2,
        },
        12,
      );
      await putBoats({ ...at(near), longitude: at(near).longitude + 5 / KM_PER_DEG }, 4);
      const first = await ask(locale, {
        note: 'A first question.',
        question: FEWER,
        zones: [near, beside],
      });
      return {
        frames: [first],
        checks: [
          check(
            'Neither is called less busy',
            [A, B].every((id) => activityOf(first, id)?.level === 'similar'),
          ),
          check('The nearest stays first', rankOf(first, A) === 1),
        ],
      };
    },
  },
  preferences: {
    title: 'The same zones, three wishes',
    setup:
      'Zone A is nearest. Zone B, 30 km away, has the fewest boats. Zone C, 34 km away, has the lowest waves.',
    async run(locale) {
      const zones = [
        inventZone({ ...ZONE_A, waves: 0.9 }),
        inventZone({ ...ZONE_B, km: 30, waves: 0.9 }),
        inventZone({ id: 'c', from: OFF_MALPE, bearing: 270, km: 34, waves: 0.4 }),
      ];
      await putBoats(at(zones[0]!), 12);
      await putBoats(at(zones[1]!), 4);
      await putBoats(at(zones[2]!), 11);
      const frames = [
        await ask(locale, {
          note: 'The nearest.',
          question: 'Show the closest fishing zone.',
          zones,
        }),
        await ask(locale, {
          note: 'Fewer boats.',
          question: 'I want a less crowded fishing spot.',
          zones,
        }),
        await ask(locale, {
          note: 'Lower waves.',
          question: 'Find a fishing zone with lower waves.',
          zones,
        }),
      ];
      return {
        frames,
        checks: [
          check('Nearest: zone A first', rankOf(frames[0]!, A) === 1),
          check('Fewer boats: zone B first', rankOf(frames[1]!, B) === 1),
          check('Lower waves: zone C first', rankOf(frames[2]!, 'simulated-c') === 1),
        ],
      };
    },
  },
  coast_change: {
    title: 'Another coast',
    setup: 'First off Malpe with boats, then off Chennai, where nobody shares a position.',
    async run(locale) {
      const west = [inventZone(ZONE_A), inventZone(ZONE_B)];
      await putBoats(at(west[0]!), 12);
      await putBoats(at(west[1]!), 4);
      const first = await ask(locale, { note: 'Off Malpe.', question: WHERE, zones: west });
      const east = [
        inventZone({ id: 'd', from: OFF_CHENNAI, bearing: 60, km: 19 }),
        inventZone({ id: 'e', from: OFF_CHENNAI, bearing: 130, km: 22 }),
      ];
      const then = await ask(locale, {
        note: 'Off Chennai.',
        question: FEWER,
        zones: east,
        origin: OFF_CHENNAI,
      });
      return {
        frames: [first, then],
        checks: [
          check('Boats are compared off Malpe', activityOf(first, B)?.level === 'lower'),
          check(
            'None of them is carried to Chennai',
            then.cells.length === 0 &&
              then.zones.every(({ activity }) => activity?.level === 'insufficient'),
          ),
          check(
            'No zone of Malpe is in the new list',
            then.zones.every(({ id }) => id !== A && id !== B),
          ),
        ],
      };
    },
  },
};

export async function simulateZones(id: ZoneScenarioId, locale: string): Promise<ZoneSimulation> {
  // Not reachable in production by any route; this is for whoever adds one.
  if (env.isProduction) throw HttpError.notFound('Not found');
  const { run, title, setup } = SCENARIOS[id];
  try {
    return await inSandbox(
      () => pool.connect(),
      async () => ({ label: SIMULATION_LABEL, id, title, setup, ...(await run(locale)) }),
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
    throw error;
  }
}
