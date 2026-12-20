import {
  distanceToPath,
  greatCircleKm,
  type GeoPoint,
  type TurnFinding,
} from '@saagardrishti/shared';

import type { GeolocationStatus } from '@/hooks/useGeolocation';

export interface TripPlace {
  point: GeoPoint;
  status: GeolocationStatus;
}

/** Two harbours this near each other are the same stretch of quay. */
const SAME_HARBOUR_KM = 3;
/** No boat covers this between two fixes: the phone was somewhere else. */
const JUMP_KM = 50;

/**
 * Whether the trip now starts somewhere else, so that a route, a chosen zone
 * or an answer for the old place must go. Picking a harbour is a statement and
 * counts at once; a boat under way moves in small steps and keeps its trip.
 */
export function tripMoved(before: TripPlace | null, now: TripPlace): boolean {
  if (!before) return false;
  const stated = before.status === 'manual' || now.status === 'manual';
  return greatCircleKm(before.point, now.point) > (stated ? SAME_HARBOUR_KM : JUMP_KM);
}

/** A trip kept on the phone that is nowhere near where the user now is. */
export function isFarFromTrip(position: GeoPoint, path: [number, number][]): boolean {
  const off = distanceToPath(position, path);
  return off !== null && off.km > JUMP_KM;
}

/** A harbour a fix is answered from may be this far off (see "Asking from inland"). */
const SAME_TRIP_KM = 25;
const dayOf = (iso: string): string =>
  new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 10);

/**
 * Whether a question is about the trip already on screen: the same stretch of
 * coast, the same day in India and the same way round. Only then may the old
 * one stay, dimmed, while it is worked out again.
 */
export function sameTrip(
  shown: { origin: GeoPoint; at: string; mode: 'outbound' | 'return' },
  asked: Extract<TurnFinding, { kind: 'place' }>,
): boolean {
  return (
    asked.point !== null &&
    asked.trip === shown.mode &&
    dayOf(asked.from) === dayOf(shown.at) &&
    greatCircleKm(asked.point, shown.origin) <= SAME_TRIP_KM
  );
}
