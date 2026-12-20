import type {
  GenesisChance,
  GeoPoint,
  GenesisPeriod,
  OutlookBasin,
  TropicalOutlook,
} from '@saagardrishti/shared';

import { fetchJson, type FetchOutcome } from './httpClient';
import { env } from '../config/env';

/**
 * IMD's Tropical Weather Outlook for the North Indian Ocean (WTIN20 DEMS), from
 * RSMC Tropical Cyclones New Delhi. Read from the US National Weather Service's
 * file server, as the high-seas bulletin is (see `highSeas.ts` and
 * docs/DATA_SOURCES.md for the terms that were checked).
 *
 * It is an outlook for a whole sea: which lows there are and how likely a
 * depression is, day by day. It may add a warning to an answer. It never counts
 * as the coastal bulletin or a port warning, and its "NIL" is never an
 * all-clear for a coast.
 */

const HOUR = 3_600_000;

/** Our own limit: IMD issues it daily, so a copy over 36 hours old is not used. */
export const OUTLOOK_USABLE_HOURS = 36;

/** Lines are cut in the middle of sentences, and some signs arrive escaped. */
const unwrap = (raw: string): string =>
  raw
    .toUpperCase()
    .replace(/&AMP;/g, '&')
    .replace(/\\U2019/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** "0600 UTC OF 19.12.2026". Throws on a date that rolls over (31.02). */
function utc(hhmm: string, day: string, month: string, year: string): number {
  const at = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hhmm.slice(0, 2)),
    Number(hhmm.slice(2)),
  );
  const date = new Date(at);
  if (
    Number.isNaN(at) ||
    date.getUTCDate() !== Number(day) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    Number(hhmm.slice(0, 2)) > 23 ||
    Number(hhmm.slice(2)) > 59
  ) {
    throw new Error('The tropical outlook has a date that cannot be read');
  }
  return at;
}

const BANDS: Readonly<Record<string, GenesisChance | null>> = {
  NIL: 'nil',
  LOW: 'low',
  MOD: 'moderate',
  HIGH: 'high',
  // IMD's sign that a depression has already formed.
  '-': null,
};

/** IMD's own names, the strongest first. */
const SYSTEMS = [
  'SUPER CYCLONIC STORM',
  'EXTREMELY SEVERE CYCLONIC STORM',
  'VERY SEVERE CYCLONIC STORM',
  'SEVERE CYCLONIC STORM',
  'CYCLONIC STORM',
  'DEEP DEPRESSION',
  'DEPRESSION',
  'WELL[- ]MARKED LOW[- ]PRESSURE AREA',
  'LOW[- ]PRESSURE AREA',
  'CYCLONIC CIRCULATION',
] as const;

/**
 * The strongest system said to be there now. A system "likely to intensify into
 * a depression" is not one now, so only what lies, lay, formed or persists counts.
 */
function strongestNow(body: string): string | null {
  for (const name of SYSTEMS) {
    const now = new RegExp(
      String.raw`\b(?:LAY|LIES|LAYS|PERSISTS?|PERSISTED|FORMED|CONCENTRATED|INTENSIFIED|WEAKENED|MOVED)\b[^.]{0,80}?\b(?:AS|INTO) (?:AN? )?${name}\b`,
    );
    if (now.test(body)) return name.replace(/\[- \]/g, ' ').toLowerCase();
  }
  return null;
}

const TABLE = new RegExp(
  String.raw`PROBABILITY OF CYCLOGENESIS \(FORMATION OF DEPRESSION\) DURING NEXT 168 HRS: ?` +
    String.raw`24 24-48 48-72 72-96 96-120 120-144 144-168 (?:HOURS ?){7}((?:(?:NIL|LOW|MOD|HIGH|-) ?){7})`,
  'g',
);

function parseBasins(text: string, basedOn: number): OutlookBasin[] {
  const basins: OutlookBasin[] = [];
  let previousEnd = 0;
  for (const match of text.matchAll(TABLE)) {
    const before = text.slice(previousEnd, match.index);
    const bay = before.lastIndexOf('BAY OF BENGAL:');
    const arabian = before.lastIndexOf('ARABIAN SEA:');
    previousEnd = (match.index ?? 0) + match[0].length;
    if (bay < 0 && arabian < 0) continue;
    const basin = bay > arabian ? 'bay_of_bengal' : 'arabian_sea';
    if (basins.some((entry) => entry.basin === basin)) {
      throw new Error('The tropical outlook gives one sea twice');
    }
    const body = before.slice(Math.max(bay, arabian)).replace(/^[A-Z ]+: ?/, '');
    const words = (match[1] ?? '').trim().split(' ');
    if (words.length !== 7) throw new Error('The outlook table does not have seven days');
    const genesis: GenesisPeriod[] = words.map((word, day) => ({
      from: new Date(basedOn + day * 24 * HOUR).toISOString(),
      to: new Date(basedOn + (day + 1) * 24 * HOUR).toISOString(),
      chance: BANDS[word] ?? null,
    }));
    const strongest = strongestNow(body);
    const mentions = /LOW[- ]PRESSURE|DEPRESSION|CYCLONIC (STORM|CIRCULATION)/.test(body);
    basins.push({
      basin,
      // IMD's own words, cut at a sentence: the clouds and convection after it are for experts.
      systems: mentions ? (body.split(/(?<=\.) /)[0] ?? body).slice(0, 320) : null,
      strongest,
      genesis,
    });
  }
  return basins;
}

/** Throws on anything that is not plainly this outlook. Exported for tests. */
export function parseTropicalOutlook(raw: unknown): TropicalOutlook {
  const text = typeof raw === 'string' ? unwrap(raw) : '';
  const heading = /\bWTIN20 DEMS \d{6}\b/.exec(text)?.[0];
  if (
    !heading ||
    !text.includes('TROPICAL WEATHER OUTLOOK') ||
    !text.includes('RSMC TROPICAL CYCLONES NEW DELHI')
  ) {
    throw new Error('Not the IMD tropical weather outlook');
  }
  const issued = /ISSUED AT (\d{4}) UTC OF (\d{2})\.(\d{2})\.(\d{4})/.exec(text);
  const based = /BASED ON (\d{4}) UTC OF (\d{2})\.(\d{2})\.(\d{4})/.exec(text);
  if (!issued || !based) {
    throw new Error('The tropical outlook lacks its issue or observation time');
  }
  const issuedAt = utc(issued[1]!, issued[2]!, issued[3]!, issued[4]!);
  const basedOn = utc(based[1]!, based[2]!, based[3]!, based[4]!);
  // It is issued a few hours after the charts it is based on, never before.
  if (basedOn > issuedAt || issuedAt - basedOn > 12 * HOUR) {
    throw new Error('The times in the tropical outlook do not fit together');
  }
  const basins = parseBasins(text, basedOn);
  if (basins.length === 0) {
    throw new Error('The tropical outlook has no table that can be read');
  }
  const warning =
    /\(I\) WIND WARNING: ?(.*?) ?\(II\) SEA CONDITIONS: ?(.*?) ?(?=ARABIAN SEA:|$)/.exec(text);
  return {
    id: heading,
    issuedBy: 'India Meteorological Department (RSMC New Delhi)',
    issuedAt: new Date(issuedAt).toISOString(),
    basedOn: new Date(basedOn).toISOString(),
    usableUntil: new Date(issuedAt + OUTLOOK_USABLE_HOURS * HOUR).toISOString(),
    basins,
    windWarning: warning?.[1] ? warning[1].slice(0, 600) : null,
    seaWarning: warning?.[2] ? warning[2].replace(/=$/, '').slice(0, 600) : null,
  };
}

/** The outlook, if still in use at `now`. An old copy says nothing about today. */
export const outlookInUse = (outlook: TropicalOutlook, now = new Date()): TropicalOutlook | null =>
  Date.parse(outlook.usableUntil) > now.getTime() ? outlook : null;

/**
 * The end of the last period the outlook gives, whether or not with a figure:
 * what "covers to" means. Never later than that, and never our 36 hours.
 */
export function outlookCoversUntil(outlook: TropicalOutlook): string {
  const ends = outlook.basins.flatMap(({ genesis }) =>
    genesis.flatMap(({ to }) => (Number.isFinite(Date.parse(to)) ? [Date.parse(to)] : [])),
  );
  return ends.length > 0 ? new Date(Math.max(...ends)).toISOString() : outlook.usableUntil;
}

/** The days still ahead of `from`: a day that has passed is not an outlook. */
export const genesisAhead = (basin: OutlookBasin, from = new Date()): GenesisPeriod[] =>
  basin.genesis.filter((period) => Date.parse(period.to) > from.getTime());

/**
 * Coastal states the outlook's warnings name, with the latitude that divides a
 * "north" part from a "south" one. Roughly the middle of each state's coast:
 * only used to tell "south Tamil Nadu" from Chennai.
 */
const COASTS: ReadonlyArray<{ name: string; middle: number }> = [
  { name: 'Gujarat', middle: 22 },
  { name: 'Maharashtra', middle: 17.8 },
  { name: 'Goa', middle: 15.4 },
  { name: 'Karnataka', middle: 13.8 },
  { name: 'Kerala', middle: 10.5 },
  { name: 'Lakshadweep', middle: 10.5 },
  { name: 'Tamil Nadu', middle: 10.8 },
  { name: 'Puducherry', middle: 11.9 },
  { name: 'Andhra Pradesh', middle: 16.4 },
  { name: 'Odisha', middle: 20.8 },
  { name: 'West Bengal', middle: 21.9 },
  { name: 'Andaman', middle: 11.5 },
];

/**
 * The outlook's wind warning when it names this coast, as issued. "South Tamil
 * Nadu" is not Chennai: a part named by north or south counts only on that side
 * of the state. It is quoted with its own dates and may only add a warning: it
 * is never the coastal bulletin, and its silence about a coast says nothing.
 */
export function outlookWarningFor(
  outlook: TropicalOutlook,
  coast: string | null,
  at: GeoPoint | null = null,
): string | null {
  const text = outlook.windWarning;
  if (!coast || !text) return null;
  const state = COASTS.find(({ name }) => coast.toLowerCase().startsWith(name.toLowerCase()));
  if (!state) return null;
  const name = state.name.toUpperCase();
  const mentions = [
    ...text.matchAll(new RegExp(String.raw`(\b(?:NORTH|SOUTH)\s+)?\b${name}\b`, 'g')),
  ];
  const applies = mentions.some((match) => {
    const part = match[1]?.trim();
    if (!part) return true;
    // Without a position, a part of the state is not assumed to be this one.
    if (!at) return false;
    return part === 'SOUTH' ? at.latitude <= state.middle : at.latitude >= state.middle;
  });
  return applies ? text : null;
}

export async function fetchTropicalOutlook({
  background = false,
}: { background?: boolean } = {}): Promise<FetchOutcome<TropicalOutlook>> {
  return fetchJson<TropicalOutlook>({
    sourceId: 'imd-outlook',
    url: env.sources.outlookUrl,
    cacheKey: 'imd:outlook',
    // Issued once or twice a day.
    ttlSeconds: 3 * 3600,
    as: 'text',
    timeoutMs: 10_000,
    retries: 1,
    parse: parseTropicalOutlook,
    // Kept by the poller; an answer waits only a moment, it can only add.
    ...(background ? { insist: true } : { patienceMs: 1_500 }),
  });
}
