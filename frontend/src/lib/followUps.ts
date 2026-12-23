import { pfzUsable, type AssistantMetadata, type Capability } from '@saagardrishti/shared';

/**
 * What to offer after an answer: the next thing somebody asks once they have it, never
 * the same three for every question. Only questions the app can answer are offered.
 */
export type ActionId =
  | 'findZones'
  | 'goToday'
  | 'returnShore'
  | 'nearbyFishers'
  | 'warnings'
  | 'restricted'
  | 'tomorrow'
  | 'bestTime'
  | 'why'
  | 'waves'
  | 'wind'
  | 'howLong'
  | 'whenBack'
  | 'compare';

const TRIP: ActionId[] = ['why', 'bestTime', 'tomorrow'];
const TIMES: ActionId[] = ['why', 'whenBack', 'goToday'];
const ZONES: ActionId[] = ['compare', 'howLong', 'goToday'];
const ROUTE: ActionId[] = ['howLong', 'waves', 'whenBack'];
const SEA: ActionId[] = ['tomorrow', 'bestTime', 'goToday'];
const NEWS: ActionId[] = ['goToday', 'waves', 'wind'];
const OTHERS: ActionId[] = ['findZones', 'goToday', 'waves'];

const AFTER: Readonly<Partial<Record<Capability, ActionId[]>>> = {
  CHECK_FISHING_CONDITIONS: TRIP,
  EXPLAIN_DECISION: ['bestTime', 'tomorrow', 'warnings'],
  COMPARE_TIMES: TIMES,
  PLAN_RETURN_TIME: ['waves', 'wind', 'goToday'],
  FIND_PFZ: ZONES,
  COMPARE_PFZ: ['howLong', 'nearbyFishers', 'goToday'],
  FIND_LESS_CROWDED_PFZ: ZONES,
  FIND_ZONES_TO_AVOID: ZONES,
  EXPLAIN_PREVIOUS_RESULT: ['howLong', 'compare', 'goToday'],
  PLAN_FISHING_ROUTE: ROUTE,
  COMPARE_ROUTES: ROUTE,
  RETURN_TO_SHORE: ROUTE,
  EXPLAIN_ROUTE: ROUTE,
  TRAVEL_TIME: ['whenBack', 'waves', 'goToday'],
  CHECK_WAVES: ['wind', 'bestTime', 'tomorrow'],
  CHECK_WEATHER: ['waves', 'bestTime', 'tomorrow'],
  CHECK_TIDES: SEA,
  ANALYZE_SST: OTHERS,
  ANALYZE_CHLOROPHYLL: OTHERS,
  ANALYZE_FISH_PRODUCTIVITY: OTHERS,
  CHECK_CYCLONE: NEWS,
  CHECK_LIGHTNING: NEWS,
  CHECK_OFFICIAL_WARNINGS: NEWS,
  EXPLAIN_ALERT: NEWS,
  CHECK_BOUNDARY: ['findZones', 'goToday', 'warnings'],
  FIND_NEARBY_FISHERMEN: OTHERS,
  GET_COMMUNITY_REPORTS: OTHERS,
};

/** Questions about a zone, for an answer that showed none: there is nothing to compare. */
const NEEDS_ZONES: ReadonlySet<ActionId> = new Set(['compare', 'howLong']);

export function nextActions(
  metadata: Partial<AssistantMetadata> | undefined,
  atSea: boolean,
  fallback: readonly ActionId[],
): ActionId[] {
  // Someone in danger is offered help and nothing else.
  if (metadata?.emergency) return [];
  // A question back is waiting for its own answer.
  if (metadata?.clarification && metadata.clarification.missing !== 'zone') return [];
  const primary = metadata?.understanding?.primary;
  // An old advisory is shown, but it is nothing to compare or sail to.
  const day = new Date(metadata?.understanding?.timeWindow?.fromIso ?? Date.now());
  const ranked = (metadata?.layers?.pfz ?? []).some((zone) => pfzUsable(zone, { from: day }));
  const routed = Boolean(metadata?.layers?.route);
  const list = [...((primary && AFTER[primary]) ?? []), ...fallback].filter(
    (id) => !NEEDS_ZONES.has(id) || ranked || (id === 'howLong' && routed),
  );
  // At sea the way back is always one tap away.
  const first: ActionId[] = atSea && primary !== 'RETURN_TO_SHORE' ? ['returnShore'] : [];
  return [...new Set([...first, ...list])];
}
