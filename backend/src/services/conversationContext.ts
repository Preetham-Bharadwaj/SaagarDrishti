import {
  CAPABILITIES,
  SUPPORTED_LOCALES,
  type PfzAdvisory,
  type ZoneReference,
} from '@saagardrishti/shared';
import { z } from 'zod';

import { query } from '../db/pool';
import { logger } from '../utils/logger';
import { nearestPointOnLines } from '../utils/geo';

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

const ContextSchema = z.object({
  location: z
    .object({
      point: Point,
      source: z.enum(['gps', 'manual', 'named']),
      label: z.string().max(120).nullable(),
      at: z.string(),
      accuracyM: z.number().nullable(),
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
  timeframe: z.enum(['now', 'today', 'tomorrow', 'coming_days']).default('now'),
  window: Window.nullable().default(null),
  zones: z.array(ShownZone).max(6).default([]),
  selectedZoneId: z.string().max(200).nullable().default(null),
  /** Where the last planned route went, by name or zone id. */
  route: z
    .object({ destinationName: z.string().max(200).nullable(), zoneId: z.string().nullable() })
    .nullable()
    .default(null),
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

export async function saveContext(sessionId: string, context: ConversationContext): Promise<void> {
  try {
    await query('UPDATE chat_sessions SET context = $2::jsonb WHERE id = $1', [
      sessionId,
      JSON.stringify(ContextSchema.parse(context)),
    ]);
  } catch (error) {
    logger.warn({ err: error }, 'Conversation memory could not be saved');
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
