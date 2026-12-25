import type {
  CycloneFix,
  CycloneTrack,
  GeoPoint,
  HighSeasArea,
  HighSeasBulletin,
} from '@saagardrishti/shared';

import { fetchJson, type FetchOutcome } from './httpClient';
import { env } from '../config/env';

/**
 * IMD's high-seas forecast for METAREA VIII (North): the one official IMD marine
 * text that can be read without an account.
 *
 * IMD issues it for ships under the WMO's GMDSS arrangements. The WMO's own
 * viewer documents no machine access and leaves reuse to the issuer, so it is
 * linked, not read. The same message, as IMD sent it, is on the US National
 * Weather Service's file server, which is meant for programs and free to use;
 * India is not in the list of countries that restrict their bulletins under WMO
 * Resolution 40. See docs/DATA_SOURCES.md for what was checked and when.
 *
 * It is for the open sea. It may add a storm warning to an answer. It never
 * counts as the coastal bulletin or the port warning, which is why it has a type
 * of its own.
 */

const HOUR = 3_600_000;

const MONTHS = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ');

/** "18 UTC OF 19 TH DECEMBER 2026" */
const WHEN = String.raw`(\d{1,2}) ?UTC OF (\d{1,2}) ?(?:ST|ND|RD|TH)? ([A-Z]{3,9}) (\d{4})`;

function instant(match: RegExpExecArray, from: number): number {
  const [hour, day, month, year] = match.slice(from, from + 4);
  const index = MONTHS.indexOf((month ?? '').slice(0, 3));
  const date = Date.UTC(Number(year), index, Number(day));
  // A 31st of February rolls over silently; the bulletin is then not to be trusted.
  if (index < 0 || Number(hour) > 24 || new Date(date).getUTCMonth() !== index) {
    throw new Error('The high-seas bulletin has a date that cannot be read');
  }
  return date + Number(hour) * HOUR;
}

/** The bulletin's own validity, never that of one sea's forecast further down in it. */
const VALIDITY = new RegExp(String.raw`(?<!FORECAST )\bVALID FROM ${WHEN} TO ${WHEN}`);

const ISSUED = /DATE\/TIME OF ISSUE ?: ?(\d{2})-(\d{2})-(\d{4}) ?\/ ?(\d{2})(\d{2}) ?UTC/;

/**
 * When a bulletin was issued, or null when it does not say. IMD now sends it without
 * that line some days. The validity still dates it, and the message's own heading
 * ("FQIN01 DEMS 241800": the 24th, 18 UTC) has to agree with it, so that an old
 * validity under a new heading is refused. The heading is never given out as the time
 * of issue: on a day with both, the two were five hours apart.
 */
function issueTime(text: string, heading: string, from: number, to: number): number | null {
  const said = ISSUED.exec(text);
  if (said) {
    const [, day, month, year, hour, minute] = said;
    const at = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:00Z`);
    if (Number.isNaN(at) || to <= at) throw new Error('its issue time does not fit');
    return at;
  }
  if (text.includes('TIME OF ISSUE')) throw new Error('its issue time cannot be read');
  const [day, hour, minute] = [0, 2, 4].map((at) => Number(heading.slice(-6).substr(at, 2)));
  const start = new Date(from);
  const near = [-1, 0, 1].some((months) => {
    const at = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, day, hour, minute);
    return new Date(at).getUTCDate() === day && Math.abs(at - from) <= 24 * HOUR;
  });
  if (!near) throw new Error('its heading and its validity are not of the same day');
  return null;
}

/** Lines are cut in the middle of sentences, and some signs arrive escaped. */
const unwrap = (raw: string): string =>
  raw
    .toUpperCase()
    .replace(/&AMP;/g, '&')
    .replace(/\\U2019/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

const isArea = (code: string): code is HighSeasArea['code'] =>
  ['ARB A1', 'ARB A2', 'BOB A3', 'BOB A4'].includes(code);

function parseAreas(text: string): HighSeasArea[] {
  const forecasts = new RegExp(
    String.raw`(ARB|BOB) (A\d) ?- ?FORECAST VALID FROM ${WHEN} TO ${WHEN}\.? (.*?)` +
      String.raw`(?=(?:ARB|BOB):? A\d|ADVISORY:|NEXT FORECAST|$)`,
    'g',
  );
  return [...text.matchAll(forecasts)].flatMap((match) => {
    const body = match[11] ?? '';
    const said = (heading: string, next: string): string | null =>
      new RegExp(String.raw`\b${heading} ?: ?(.+?) ?(?=${next}|$)`).exec(body)?.[1] ?? null;
    const wind = said(String.raw`I\) ?WIND DIRECTION AND SPEED`, String.raw`\bII\)`);
    const waveHeight = said(String.raw`II\) ?WAVE HEIGHT`, String.raw`\bIII\)`);
    const weather = said(String.raw`III\) ?WEATHER`, String.raw`\bIV\)`);
    const visibility = said(String.raw`IV\) ?VISIBILITY`, '$');
    const code = `${match[1]} ${match[2]}`;
    // A forecast with a part missing is left out, not shown with a hole in it.
    if (!wind || !waveHeight || !weather || !visibility || !isArea(code)) return [];
    return [
      {
        code,
        validFrom: new Date(instant(match, 3)).toISOString(),
        validTo: new Date(instant(match, 7)).toISOString(),
        wind,
        waveHeight,
        weather,
        visibility,
      },
    ];
  });
}

/** Throws on anything that is not plainly this bulletin. Exported for tests. */
export function parseHighSeas(raw: unknown): HighSeasBulletin {
  const text = typeof raw === 'string' ? unwrap(raw) : '';
  const heading = /\bFQIN\d{2} DEMS \d{6}\b/.exec(text)?.[0];
  if (
    !heading ||
    !text.includes('INDIA METEOROLOGICAL DEPARTMENT') ||
    !/MET\. ?AREA VIII ?\(N\)/.test(text)
  ) {
    throw new Error('Not the IMD high-seas bulletin');
  }
  const valid = VALIDITY.exec(text);
  const storm = /PART-? ?I STORM WARNING ?:? ?(.*?) ?PART-? ?II\b/.exec(text)?.[1];
  if (!valid || !storm) {
    throw new Error('The high-seas bulletin lacks its validity or storm warning');
  }
  const from = instant(valid, 1);
  const to = instant(valid, 5);
  // IMD issues it for about two days. Anything far from that was misread.
  if (to <= from || to - from > 96 * HOUR) {
    throw new Error('The times in the high-seas bulletin do not fit together');
  }
  const issuedAt = issueTime(text, heading, from, to);
  const areas = parseAreas(text);
  const stormWarning = /^(NIL|NONE|NO (STORM )?WARNINGS?) ?\.?$/.test(storm)
    ? null
    : storm.slice(0, 600);
  // Cut short or laid out anew. A "NIL" from it is not to be trusted; a warning is.
  if (areas.length === 0 && stormWarning === null) {
    throw new Error('The high-seas bulletin has no area forecast that can be read');
  }
  return {
    id: heading,
    number: /GMDSS BULLETIN NO ([A-Z0-9 ]+?) ISSUED BY/.exec(text)?.[1] ?? null,
    issuedBy: 'India Meteorological Department',
    issuedAt: issuedAt === null ? null : new Date(issuedAt).toISOString(),
    validFrom: new Date(from).toISOString(),
    validTo: new Date(to).toISOString(),
    stormWarning,
    areas,
  };
}

/**
 * The bulletin's own sea area for a point, or null outside it. Its areas leave
 * gaps near India, such as the strait between Tamil Nadu and Sri Lanka, and its
 * western corners are misprinted: a point in either belongs to none.
 */
export function highSeasAreaAt({ latitude, longitude }: GeoPoint): HighSeasArea['code'] | null {
  if (latitude < 0 || latitude > 23.75 || longitude < 63 || longitude > 98.5) return null;
  if (latitude < 10) return longitude < 80 ? 'ARB A1' : longitude < 95 ? 'BOB A3' : null;
  if (longitude >= 80) return 'BOB A4';
  return longitude < 77.5 ? 'ARB A2' : null;
}

export async function fetchHighSeasForecast({
  background = false,
}: { background?: boolean } = {}): Promise<FetchOutcome<HighSeasBulletin>> {
  return fetchJson<HighSeasBulletin>({
    sourceId: 'imd-high-seas',
    url: env.sources.highSeasUrl,
    cacheKey: 'imd:high-seas',
    // Issued about twice a day.
    ttlSeconds: 3 * 3600,
    as: 'text',
    timeoutMs: 10_000,
    retries: 1,
    parse: parseHighSeas,
    // Kept by the poller. An answer hardly waits for it: it can only add a
    // warning, and what is missing here is never read as "none".
    ...(background ? { insist: true } : { patienceMs: 1_500 }),
  });
}

// --- The special storm bulletin (WTIN01) -------------------------------------

/**
 * IMD's special GMDSS bulletin, sent while a storm is out at sea: the same
 * layout as the high-seas bulletin, with the storm's position and forecast in a
 * table, in IST. The server keeps the last one long after it has ended, so only
 * one still in force is ever used. Its wind is IMD's own sustained wind.
 */
export interface StormBulletin {
  id: string;
  /** Null when the bulletin does not say; its validity always does. */
  issuedAt: string | null;
  validFrom: string;
  validTo: string;
  /** IMD's own subject line. */
  subject: string;
  tracks: CycloneTrack[];
}

const IST_MS = 330 * 60_000;

const CATEGORIES =
  'SUPER CYCLONIC STORM|EXTREMELY SEVERE CYCLONIC STORM|VERY SEVERE CYCLONIC STORM|SEVERE CYCLONIC STORM|CYCLONIC STORM|DEEP DEPRESSION|DEPRESSION';

const sentence = (text: string): string => text.charAt(0) + text.slice(1).toLowerCase();

/** Throws on anything that is not plainly this bulletin. Exported for tests. */
export function parseStormBulletin(raw: unknown): StormBulletin {
  const text = typeof raw === 'string' ? unwrap(raw) : '';
  const heading = /\bWTIN\d{2} DEMS \d{6}\b/.exec(text)?.[0];
  if (
    !heading ||
    !text.includes('INDIA METEOROLOGICAL DEPARTMENT') ||
    !/MET\. ?AREA VIII ?\(N\)/.test(text) ||
    !text.includes('STORM WARNING')
  ) {
    throw new Error('Not the IMD storm bulletin');
  }
  const valid = VALIDITY.exec(text);
  const subject = new RegExp(
    String.raw`SUBJECT: ?(?:THE )?(${CATEGORIES})(?: ([A-Z]+) \(PRONOUNCED[^)]*\))?(.*?)(?= THE (?:${CATEGORIES})|$)`,
  ).exec(text);
  if (!valid || !subject) {
    throw new Error('The storm bulletin lacks its validity or subject');
  }
  const from = instant(valid, 1);
  const to = instant(valid, 5);
  if (to <= from || to - from > 96 * HOUR) {
    throw new Error('The times in the storm bulletin do not fit together');
  }
  const issued = issueTime(text, heading, from, to);
  const issuedAt = issued === null ? null : new Date(issued).toISOString();
  const name = subject[2] ? sentence(subject[2]) : sentence(subject[1]!);
  const rows = [
    ...text.matchAll(
      new RegExp(
        String.raw`(\d{2})\.(\d{2})\.(\d{2})\/(\d{2})(\d{2}) (\d{1,2}\.\d)\/(\d{1,3}\.\d) (\d{2,3})-(\d{2,3}) GUSTING TO (\d{2,3}) ([A-Z ]+?) ?(?=\d{2}\.\d{2}\.\d{2}\/|WIND INFORMATION|PART-|$)`,
        'g',
      ),
    ),
  ].map((row) => {
    const at =
      Date.UTC(
        2000 + Number(row[3]),
        Number(row[2]) - 1,
        Number(row[1]),
        Number(row[4]),
        Number(row[5]),
      ) - IST_MS;
    if (Number.isNaN(at) || Math.abs(at - (issued ?? from)) > 5 * 24 * HOUR) {
      throw new Error('A time in the storm bulletin cannot be read');
    }
    const fix: CycloneFix = {
      name,
      observedAt: new Date(at).toISOString(),
      position: { latitude: Number(row[6]), longitude: Number(row[7]) },
      category: sentence(row[11]!.trim()),
      // A range, not one figure: it is kept as IMD gave it, in `wind`.
      meanWindKmh: null,
      wind: {
        value: Number(row[8]),
        upTo: Number(row[9]),
        gust: Number(row[10]),
        unit: 'km/h',
        // IMD's maximum sustained wind is a 3-minute average.
        averagingMinutes: 3,
      },
    };
    return fix;
  });
  if (rows.length === 0) {
    throw new Error('The storm bulletin has no position table that can be read');
  }
  // The first row is where the storm was at the time of the bulletin; the rest are forecast.
  const [now, ...ahead] = rows;
  return {
    id: heading,
    issuedAt,
    validFrom: new Date(from).toISOString(),
    validTo: new Date(to).toISOString(),
    subject: `${subject[1]}${subject[2] ? ` ${subject[2]}` : ''}${subject[3] ?? ''}`.slice(0, 300),
    tracks: [
      {
        name,
        observed: now ? [now] : [],
        forecast: ahead,
        nearestDistanceKm: null,
        sourceId: 'imd-storm-bulletin',
        stormId: null,
        issuedAt,
        issuedBy: 'India Meteorological Department',
      },
    ],
  };
}

/** Only while the bulletin is in force. The server keeps old ones. */
export const stormBulletinInForce = (bulletin: StormBulletin, now = new Date()): boolean =>
  Date.parse(bulletin.validFrom) - 6 * HOUR <= now.getTime() &&
  now.getTime() < Date.parse(bulletin.validTo);

export async function fetchStormBulletin({
  background = false,
}: { background?: boolean } = {}): Promise<FetchOutcome<StormBulletin>> {
  return fetchJson<StormBulletin>({
    sourceId: 'imd-storm-bulletin',
    url: env.sources.stormBulletinUrl,
    cacheKey: 'imd:storm-bulletin',
    ttlSeconds: 1800,
    as: 'text',
    timeoutMs: 10_000,
    retries: 1,
    parse: parseStormBulletin,
    ...(background ? { insist: true } : { patienceMs: 1_200 }),
  });
}
