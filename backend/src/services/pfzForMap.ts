import type { PfzAdvisory, Position } from '@saagardrishti/shared';

import { roundTo, thinLine } from '../utils/geo';

/**
 * INCOIS gives a point about every 80 m, with eight decimals: 49,000 points and
 * 1.2 MB for one day, sent to every phone that opened the app. None of the points
 * left out lies further than this from the line that is sent, which is finer than a
 * phone's GPS and than a line on the map is wide.
 */
const WITHIN_M = 5;

/** By the published lines themselves: a day's list is read again and again. */
const thinned = new Map<string, Position[][]>();
const KEPT = 600;

function linesForMap({ id, advisoryDate, lines }: PfzAdvisory): Position[][] {
  const points = lines.reduce((sum, line) => sum + line.length, 0);
  const key = [id, advisoryDate, points, lines[0]?.[0], lines.at(-1)?.at(-1)].join('|');
  const held = thinned.get(key);
  if (held) return held;
  const light = lines.map((line) =>
    thinLine(line, WITHIN_M).map(([lon, lat]): Position => [roundTo(lon, 5), roundTo(lat, 5)]),
  );
  thinned.set(key, light);
  const oldest = thinned.keys().next().value;
  if (thinned.size > KEPT && oldest !== undefined) thinned.delete(oldest);
  return light;
}

/**
 * The same advisories with lines light enough for a phone. Every zone stays, and its
 * distance, nearest point and direction were worked out on the line as published.
 */
export const pfzForMap = (advisories: readonly PfzAdvisory[]): PfzAdvisory[] =>
  advisories.map((advisory) => ({ ...advisory, lines: linesForMap(advisory) }));
