import type { CycloneFix, CycloneTrack, GeoPoint } from '@saagardrishti/shared';

import { fetchJson, type FetchOutcome } from './httpClient';
import { withDistances } from './imd';
import { env } from '../config/env';
import { roundTo } from '../utils/geo';

/**
 * Joint Typhoon Warning Center warnings for the North Indian Ocean (WTIO31 to
 * WTIO33 PGTW), from the US National Weather Service's file server.
 *
 * Supplementary only. JTWC is a US military centre, not an Indian authority: its
 * warning is never an official cyclone or port warning here. Its wind is a
 * 1-minute average; IMD's is a 3-minute one. The two are never converted into
 * each other: JTWC's is kept in knots, as JTWC gave it.
 *
 * Each file holds one storm's latest warning, and stays on the server long after
 * the storm (one from 2018 still answers). So a file is current only when its
 * warning is under 12 hours old (our own limit: warnings come every 6 hours).
 * The heading gives only the day and hour; the month and year are read from the
 * remarks ("10DEC26."), and a warning without them is not used.
 */

const HOUR = 3_600_000;
const NM_KM = 1.852;
/** Our own limit for a warning issued every six hours. */
export const JTWC_CURRENT_HOURS = 12;
/** The files JTWC uses for the North Indian Ocean. */
export const JTWC_FILES = ['31', '32', '33'] as const;

const MONTHS = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');

const point = (lat: string, ns: string, lon: string, ew: string): GeoPoint => {
  const latitude = Number(lat) * (ns === 'S' ? -1 : 1);
  const longitude = Number(lon) * (ew === 'W' ? -1 : 1);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 60) {
    throw new Error('A JTWC position cannot be read');
  }
  return { latitude, longitude };
};

/**
 * "DDHHMMZ" read against the month of the remarks. A day far after the
 * reference belongs to the month before, far before it to the month after.
 */
function dayTime(ddhhmm: string, reference: number): number {
  const day = Number(ddhhmm.slice(0, 2));
  const hour = Number(ddhhmm.slice(2, 4));
  const minute = Number(ddhhmm.slice(4, 6));
  if (day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new Error('A JTWC time cannot be read');
  }
  const ref = new Date(reference);
  for (const shift of [0, -1, 1]) {
    const at = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + shift, day, hour, minute);
    if (new Date(at).getUTCDate() === day && Math.abs(at - reference) <= 16 * 24 * HOUR) return at;
  }
  throw new Error('A JTWC time does not fit its month');
}

const TYPES: Readonly<Record<string, string>> = {
  'TROPICAL DEPRESSION': 'Tropical depression',
  'TROPICAL STORM': 'Tropical storm',
  'TROPICAL CYCLONE': 'Tropical cyclone',
  TYPHOON: 'Typhoon',
  'SUPER TYPHOON': 'Super typhoon',
};

/** JTWC's names for its other areas of responsibility. */
const OTHER_OCEAN = /\b(NORTHWESTPAC|NORTHEASTPAC|CENTPAC|SOUTHPAC|SOUTHIO|SOUTHSHWP)\b/;

/** Throws on anything that is not plainly one JTWC warning. Exported for tests. */
export function parseJtwcWarning(raw: unknown): CycloneTrack {
  const text = typeof raw === 'string' ? raw.toUpperCase().replace(/\s+/g, ' ').trim() : '';
  const heading = /\bWTIO(3\d) PGTW (\d{6})\b/.exec(text);
  const subject =
    /SUBJ\/(TROPICAL DEPRESSION|TROPICAL STORM|TROPICAL CYCLONE|SUPER TYPHOON|TYPHOON) (\d{2}[A-Z])(?: \(([A-Z-]+)\))? WARNING NR (\d{3})/.exec(
      text,
    );
  if (!heading || !subject || !text.includes('JOINT TYPHOON WRNCEN')) {
    throw new Error('Not a JTWC North Indian Ocean warning');
  }
  // The month and year are only in the remarks.
  const remark =
    /REMARKS: ?(\d{6})Z POSITION NEAR [\d.]+[NS] [\d.]+[EW]\. ?(\d{2})([A-Z]{3})(\d{2})\./.exec(
      text,
    );
  const month = MONTHS.indexOf(remark?.[3] ?? '');
  if (!remark || month < 0) {
    throw new Error('The JTWC warning does not say its month and year');
  }
  const reference = Date.UTC(2000 + Number(remark[4]), month, Number(remark[2]));
  if (new Date(reference).getUTCDate() !== Number(remark[2])) {
    throw new Error('The JTWC warning has a date that cannot be read');
  }
  const issuedAt = dayTime(heading[2]!, reference);

  const here = /WARNING POSITION: ?(\d{6})Z --- NEAR ([\d.]+)([NS]) ([\d.]+)([EW])/.exec(text);
  const wind =
    /PRESENT WIND DISTRIBUTION: ?MAX SUSTAINED WINDS - (\d{3}) KT, GUSTS (\d{3}) KT/.exec(text);
  if (!here || !wind) {
    throw new Error('The JTWC warning lacks its position or wind');
  }
  const observedAt = dayTime(here[1]!, reference);
  // The warning is sent a few hours after the position it gives, never before.
  if (observedAt > issuedAt + HOUR || issuedAt - observedAt > 12 * HOUR) {
    throw new Error('The times in the JTWC warning do not fit together');
  }
  const oneMinute = text.includes('MAX SUSTAINED WINDS BASED ON ONE-MINUTE AVERAGE');
  const averagingMinutes = oneMinute ? 1 : null;
  const stormId = subject[2]!;
  const name = subject[3] ? subject[3][0] + subject[3].slice(1).toLowerCase() : stormId;
  const category = `${TYPES[subject[1]!] ?? 'Tropical cyclone'} (JTWC)`;
  const fix = (at: number, position: GeoPoint, kt: string, gust: string): CycloneFix => ({
    name,
    observedAt: new Date(at).toISOString(),
    position,
    category,
    // JTWC's 1-minute wind is not IMD's sustained wind, so this stays empty.
    meanWindKmh: null,
    wind: { value: Number(kt), gust: Number(gust), unit: 'kt', averagingMinutes },
  });

  const forecasts = [
    ...text.matchAll(
      /\b\d{2,3} HRS, VALID AT: ?(\d{6})Z --- ([\d.]+)([NS]) ([\d.]+)([EW]) MAX SUSTAINED WINDS - (\d{3}) KT, GUSTS (\d{3}) KT/g,
    ),
  ].map((match) =>
    fix(
      dayTime(match[1]!, reference),
      point(match[2]!, match[3]!, match[4]!, match[5]!),
      match[6]!,
      match[7]!,
    ),
  );
  const moving = /MOVEMENT PAST SIX HOURS - (\d{3}) DEGREES AT (\d{2,3}) KTS/.exec(text);
  const accuracy = /POSITION ACCURATE TO WITHIN (\d{2,3}) NM/.exec(text);

  return {
    name,
    observed: [fix(observedAt, point(here[2]!, here[3]!, here[4]!, here[5]!), wind[1]!, wind[2]!)],
    forecast: forecasts.filter((entry) => Date.parse(entry.observedAt ?? '') > observedAt),
    nearestDistanceKm: null,
    sourceId: 'jtwc-warning',
    stormId,
    issuedAt: new Date(issuedAt).toISOString(),
    issuedBy: 'Joint Typhoon Warning Center',
    movement: moving
      ? { towardDeg: Number(moving[1]) % 360, speed: Number(moving[2]), unit: 'kt' }
      : null,
    positionAccuracyKm: accuracy ? roundTo(Number(accuracy[1]) * NM_KM, 0) : null,
  };
}

/** Only a warning issued in the last 12 hours is current. */
export const jtwcCurrent = (track: CycloneTrack, now = new Date()): boolean => {
  const issued = Date.parse(track.issuedAt ?? '');
  return (
    Number.isFinite(issued) &&
    issued <= now.getTime() + HOUR &&
    now.getTime() - issued < JTWC_CURRENT_HOURS * HOUR
  );
};

export interface JtwcReading {
  /** Current warnings, with distances. */
  tracks: CycloneTrack[];
  /** True only when every file was read. A missing one may hold a storm. */
  complete: boolean;
  outcomes: FetchOutcome<CycloneTrack | null>[];
}

/**
 * Every North Indian Ocean file, side by side. A file JTWC is not using answers
 * 404 or holds an old storm; neither is an error, and neither means "none".
 */
export async function fetchJtwcWarnings(
  near: GeoPoint | null,
  { background = false }: { background?: boolean } = {},
): Promise<JtwcReading> {
  // Not asked at all: no file, no source listed, and never "no storm".
  if (!env.sources.jtwcEnabled) return { tracks: [], complete: false, outcomes: [] };
  const outcomes = await Promise.all(
    JTWC_FILES.map((file) =>
      fetchJson<CycloneTrack | null>({
        sourceId: 'jtwc-warning',
        url: env.sources.jtwcWarningUrl.replace('{n}', file),
        cacheKey: `jtwc:wtio${file}`,
        ttlSeconds: 1800,
        as: 'text',
        timeoutMs: 8_000,
        retries: 1,
        // An empty or retired file is not a broken read: it holds no warning.
        // Nor is one of another ocean left in this slot (WTIO33 held a 2018
        // West Pacific storm): it is not ours to read, and not a broken file.
        parse: (raw) =>
          typeof raw === 'string' &&
          (!/SUBJ\//.test(raw) || (OTHER_OCEAN.test(raw) && !/NORTHIO/.test(raw)))
            ? null
            : parseJtwcWarning(raw),
        ...(background ? { insist: true } : { patienceMs: 1_200 }),
      }),
    ),
  );
  const now = new Date();
  const current = outcomes.flatMap((outcome) =>
    outcome.ok && outcome.value && jtwcCurrent(outcome.value, now) ? [outcome.value] : [],
  );
  return {
    tracks: withDistances(current, near),
    complete: outcomes.every((outcome) => outcome.ok),
    outcomes,
  };
}
