/** How the sea was, beside what the forecast had said. */
export const SEA_ANSWERS = ['calmer', 'same', 'rougher'] as const;
export type SeaAnswer = (typeof SEA_ANSWERS)[number];

/** What the forecast said for a trip, when it was shared. */
export interface ForecastSaid {
  waveM: number;
  windKmh: number;
}

/** What fishermen answered at one harbour. Their word, not a measurement. */
export interface ForecastRecord {
  harbour: string;
  days: number;
  answers: number;
  /** Null while there are too few answers to say anything by. */
  counts: Record<SeaAnswer, number> | null;
}

export const RECORD_RULES = {
  days: 90,
  /** One or two answers are no record. */
  fewest: 5,
  /** Somebody who was gone for less has not seen the sea the forecast was for. */
  shortestTripMs: 3_600_000,
} as const;

const HOUR = 3_600_000;

/**
 * The highest value forecast between two times. Null when any hour of it is missing: the
 * highest of the hours that were read could be too low.
 */
export function forecastPeak<H extends { time: string }>(
  hours: readonly H[],
  value: (hour: H) => number | null,
  fromMs: number,
  toMs: number,
): number | null {
  const from = Math.floor(fromMs / HOUR) * HOUR;
  const inside = hours
    .map((hour) => ({ at: Date.parse(hour.time), value: value(hour) }))
    .filter(({ at }) => at >= from && at <= toMs)
    .sort((a, b) => a.at - b.at);
  const [first] = inside;
  const last = inside.at(-1);
  if (!first || !last || first.at - from > HOUR || toMs - last.at > HOUR) return null;
  let peak = 0;
  for (const [index, hour] of inside.entries()) {
    const before = inside[index - 1];
    if (hour.value === null || (before && hour.at - before.at > HOUR)) return null;
    peak = Math.max(peak, hour.value);
  }
  return peak;
}
