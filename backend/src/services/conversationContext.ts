import {
  ASPECTS,
  CAPABILITIES,
  LIMIT_TOPICS,
  PFZ_REACH_KM,
  SUPPORTED_LOCALES,
  type ChatClientContext,
  type GeoPoint,
  type PfzAdvisory,
  type ZoneReference,
} from '@saagardrishti/shared';
import { z } from 'zod';

import { istDay, windowFor } from '../agents/types';
import { query } from '../db/pool';
import { ANSWER_KINDS, type QueryPlan } from '../llm/planner';
import { logger } from '../utils/logger';
import { haversineKm, nearestPointOnLines } from '../utils/geo';

/**
 * What a conversation remembers between turns.
 *
 * Facts about the conversation, never marine data: which zones were shown, not
 * what the waves were. Anything safety-relevant is fetched again each turn, so
 * a follow-up can never quote yesterday's sea.
 */

/** A GPS fix older than this is where the boat was, not where it is. */
export const POSITION_FRESH_MINUTES = 30;

const Point = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
const Window = z.object({ fromIso: z.string(), toIso: z.string(), label: z.string().max(80) });

const ShownZone = z.object({
  id: z.string().max(200),
  point: Point,
  /** The number it carried on the card and the map. */
  rank: z.number().int().min(1),
  advisoryDate: z.string().nullable(),
});
export type ShownZone = z.infer<typeof ShownZone>;

/** `moving` is a measured position: a boat that may have gone on since. */
const TripPlace = z.object({ point: Point, moving: z.boolean() });
export type TripPlace = z.infer<typeof TripPlace>;

const ContextSchema = z.object({
  location: z
    .object({
      point: Point,
      source: z.enum(['gps', 'manual', 'named']),
      label: z.string().max(120).nullable(),
      at: z.string(),
      accuracyM: z.number().nullable(),
      /**
       * Where the user themself was, or the harbour they had picked, when a
       * place was named. Once that changes, the named place is let go.
       */
      device: z
        .object({ point: Point, source: z.enum(['gps', 'manual']) })
        .nullable()
        .default(null),
    })
    .nullable()
    .default(null),
  mode: z.enum(['shore', 'sea']).nullable().default(null),
  /** Set only when the user asked for it ("answer in Hindi"). */
  language: z
    .enum(SUPPORTED_LOCALES.map((entry) => entry.code) as [string, ...string[]])
    .nullable()
    .default(null),
  capabilities: z.array(z.enum(CAPABILITIES)).max(8).default([]),
  /** They asked whether they can go fishing, or whether it is safe to. */
  trip: z.enum(['go', 'safe']).nullable().default(null),
  /** What the last answer was, so that a bare "why?" goes back to the right thing. */
  answered: z.enum(ANSWER_KINDS).nullable().default(null),
  aspect: z.enum(ASPECTS).nullable().default(null),
  /** The times last compared. */
  options: z
    .array(Window.extend({ passed: z.boolean().default(false) }))
    .max(4)
    .default([]),
  atHour: z.boolean().default(false),
  limit: z.enum(LIMIT_TOPICS).nullable().default(null),
  hoursOut: z.number().positive().max(72).nullable().default(null),
  /**
   * What was asked back and the question it stopped. The reply answers that, and the
   * question itself is then answered: nobody has to ask twice.
   */
  pending: z
    .object({
      missing: z.enum(['location', 'position', 'danger']),
      question: z.string().max(2_000),
      asked: z.string().max(1_000),
      options: z.array(z.string().max(120)).max(6).default([]),
    })
    .nullable()
    .default(null),
  timeframe: z.enum(['now', 'today', 'tomorrow', 'coming_days']).default('now'),
  window: Window.nullable().default(null),
  zones: z.array(ShownZone).max(6).default([]),
  selectedZoneId: z.string().max(200).nullable().default(null),
  /** Where the boat was to leave from when those zones were shown. */
  zonesFrom: TripPlace.nullable().default(null),
  /** "Not more than 30 km", which holds for every question about that same list. */
  zonesWithinKm: z.number().positive().nullable().default(null),
  /** Where the last planned route went, by name or zone id. */
  route: z
    .object({
      destinationName: z.string().max(200).nullable(),
      zoneId: z.string().nullable(),
      from: TripPlace.nullable().default(null),
    })
    .nullable()
    .default(null),
  /**
   * The sea last talked about, for "what about the other sea?". Kept apart from
   * `location`: asking about a sea never moves the harbour they leave from.
   */
  sea: z.enum(['bay_of_bengal', 'arabian_sea', 'both']).nullable().default(null),
  /** The last answer was for a whole sea, so "and tomorrow?" stays with it. */
  seaWide: z.boolean().default(false),
  /** Official alert ids in force at the last answer. */
  warningIds: z.array(z.string()).max(10).default([]),
  evidenceIds: z.array(z.string()).max(60).default([]),
});

export type ConversationContext = z.infer<typeof ContextSchema>;

export function emptyContext(): ConversationContext {
  return ContextSchema.parse({});
}

/** Anything that is not a valid context is an empty one, never an error. */
export function parseContext(raw: unknown): ConversationContext {
  const parsed = ContextSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : emptyContext();
}

/**
 * Reads the memory of one session. The caller must already have checked that
 * this requester may open that session (`getSession`).
 */
export async function loadContext(sessionId: string): Promise<ConversationContext> {
  try {
    const { rows } = await query<{ context: unknown }>(
      'SELECT context FROM chat_sessions WHERE id = $1',
      [sessionId],
    );
    return parseContext(rows[0]?.context);
  } catch (error) {
    // Forgetting is a smaller failure than refusing to answer.
    logger.warn({ err: error }, 'Conversation memory could not be read; continuing without it');
    return emptyContext();
  }
}

export function minutesSince(iso: string, now = new Date()): number {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? Number.POSITIVE_INFINITY : Math.max(0, (now.getTime() - at) / 60_000);
}

/**
 * A remembered position fit to reuse: a place the user named or picked stays
 * where it is, but a GPS fix expires.
 */
export function reusableLocation(
  context: ConversationContext,
  now = new Date(),
): NonNullable<ConversationContext['location']> | null {
  const { location } = context;
  if (!location) {
    return null;
  }
  return location.source !== 'gps' || minutesSince(location.at, now) <= POSITION_FRESH_MINUTES
    ? location
    : null;
}

/** Two harbours are further apart than this; two readings of one are not. */
export const SAME_HARBOUR_KM = 1;
/** A boat under way is still off the same coast. */
const SAME_COAST_KM = 50;

/**
 * Whether the user has gone somewhere else, or picked another harbour, since a
 * place was named. "And tomorrow?" is then about where they are now.
 */
export function hasMoved(
  location: NonNullable<ConversationContext['location']>,
  device: GeoPoint,
  client: Pick<ChatClientContext, 'locationSource' | 'ownPlace'>,
): boolean {
  if (client.ownPlace) return true;
  const source = client.locationSource === 'manual' ? 'manual' : 'gps';
  // A first fix says where they are, not that they went anywhere. A harbour
  // picked after the place was named is a choice.
  if (!location.device) return source === 'manual';
  return (
    location.device.source !== source ||
    haversineKm(location.device.point, device) >
      (source === 'manual' ? SAME_HARBOUR_KM : SAME_COAST_KM)
  );
}

/** Two names this close together leave from the same water. */
export const SAME_PLACE_KM = 30;

/**
 * Whether what was worked out for one place still holds for a trip from
 * another. A boat under way stays with the zones it set out for while they are
 * in reach; another harbour, or another coast, is another trip.
 */
export function sameDeparture(
  from: TripPlace | null,
  now: TripPlace,
  to: readonly GeoPoint[],
): boolean {
  const km = from ? haversineKm(from.point, now.point) : null;
  if (km !== null && km <= SAME_PLACE_KM) return true;
  if (km !== null && !(from?.moving && now.moving)) return false;
  if (to.length === 0) return km !== null && km <= PFZ_REACH_KM;
  return to.some((point) => haversineKm(point, now.point) <= PFZ_REACH_KM);
}

/** What a conversation remembers, without the zones and the route of another place. */
export function forDeparture(context: ConversationContext, now: TripPlace): ConversationContext {
  const { location, zones, route } = context;
  // Conversations from before the place was kept: the one last answered for.
  const last = location && { point: location.point, moving: location.source === 'gps' };
  const points = zones.map(({ point }) => point);
  const keepZones = zones.length === 0 || sameDeparture(context.zonesFrom ?? last, now, points);
  const keepRoute =
    !route || (route.zoneId !== null ? keepZones : sameDeparture(route.from ?? last, now, []));
  return keepZones && keepRoute
    ? context
    : {
        ...context,
        ...(keepZones
          ? {}
          : { zones: [], selectedZoneId: null, zonesFrom: null, zonesWithinKm: null }),
        ...(keepRoute ? {} : { route: null }),
      };
}

/**
 * Whether the question is still about the list shown before, which then keeps its
 * numbers: "which one has fewer boats?", "why the second?", "how long to it?". Asking
 * for zones again, or for another day, makes a new list.
 */
export function keepsZoneNumbers(plan: QueryPlan, conversation: ConversationContext): boolean {
  if (conversation.zones.length === 0) return false;
  // "Tomorrow" is stored as that word, with no hours: read as today, the list shown for
  // tomorrow lost its numbers and its "within 30 km" at the next question.
  const day = (of: Pick<QueryPlan, 'timeframe' | 'window'>): string =>
    istDay(windowFor(of).fromIso);
  if (day(plan) !== day(conversation)) return false;
  return !plan.capabilities.includes('FIND_PFZ') || plan.zoneReference !== null;
}

/** Which previously shown zone the user means, or null when none fits. */
export function resolveZoneReference(
  reference: ZoneReference | null,
  context: ConversationContext,
  openZoneId: string | null = null,
): ShownZone | null {
  if (!reference || context.zones.length === 0) {
    return null;
  }
  const byRank = [...context.zones].sort((a, b) => a.rank - b.rank);
  // The zone open on the map counts only if this conversation showed it.
  const current =
    byRank.find((zone) => zone.id === openZoneId) ??
    byRank.find((zone) => zone.id === context.selectedZoneId) ??
    byRank[0] ??
    null;

  switch (reference.kind) {
    case 'rank':
      return byRank.find((zone) => zone.rank === reference.rank) ?? null;
    case 'selected':
      return current;
    case 'another': {
      const index = byRank.findIndex((zone) => zone.id === current?.id);
      return byRank.length < 2 ? null : (byRank[(index + 1) % byRank.length] ?? null);
    }
  }
}

/** Advisory lines move between bulletins, so a match must still be nearby. */
const SAME_ZONE_KM = 2;

/**
 * Finds today's version of a zone shown earlier.
 *
 * INCOIS ids can be reused or are positional, so the id alone proves nothing:
 * the line has to pass where the earlier one did. Null means the advisory has
 * been replaced, which the answer then says.
 */
export function matchShownZone(zone: ShownZone, advisories: PfzAdvisory[]): PfzAdvisory | null {
  const distance = (advisory: PfzAdvisory): number => {
    const onLine = nearestPointOnLines(zone.point, advisory.lines);
    return onLine?.distanceKm ?? Number.POSITIVE_INFINITY;
  };
  const near = advisories
    .map((advisory) => ({ advisory, km: distance(advisory) }))
    .filter(({ km }) => km <= SAME_ZONE_KM)
    .sort(
      (a, b) =>
        Number(b.advisory.id === zone.id) - Number(a.advisory.id === zone.id) || a.km - b.km,
    );
  return near[0]?.advisory ?? null;
}

/** One line for the planner model. No coordinates and no marine values. */
export function summariseContext(context: ConversationContext): string | undefined {
  const parts: string[] = [];
  if (context.capabilities.length > 0) {
    parts.push(`last question was about ${context.capabilities.slice(0, 3).join(', ')}`);
  }
  if (context.location?.label) {
    parts.push(`for ${context.location.label}`);
  }
  if (context.window) {
    parts.push(`covering ${context.window.label}`);
  }
  if (context.zones.length > 0) {
    parts.push(`${context.zones.length} numbered fishing zones were shown`);
  }
  return parts.length > 0 ? `${parts.join('; ')}.` : undefined;
}
