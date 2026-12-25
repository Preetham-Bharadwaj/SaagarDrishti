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
    .replace(/\\U201[34]|[\u2013\u2014]/g, '-')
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
  MODERATE: 'moderate',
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

const HERE = 'LAY|LIES|LAYS|PERSISTS?|PERSISTED';
/** Said of a system that is there no more. */
const GONE = /LESS[- ]MARKED|UNIMPORTANT|DISSIPATED/;

/**
 * The strongest system said to be there now. A system "likely to intensify into
 * a depression" is not one now, so only what lies, lay, formed or persists counts:
 * "lay as a depression", or "the low-pressure area lay over the same region".
 */
function strongestNow(body: string): string | null {
  const still = body.split(/(?<=\.) /).filter((sentence) => !GONE.test(sentence));
  for (const name of SYSTEMS) {
    const now = new RegExp(
      String.raw`\b(?:${HERE}|FORMED|CONCENTRATED|INTENSIFIED|WEAKENED|MOVED)\b[^.]{0,80}?\b(?:AS|INTO) (?:AN? )?${name}\b`,
    );
    // A circulation is nearly always named beside a system, and is none by itself.
    const named = new RegExp(String.raw`\b(?:THE|A|AN) ${name}\b[^.]*?\b(?:${HERE})\b`);
    const there =
      now.test(body) ||
      (name !== 'CYCLONIC CIRCULATION' && still.some((sentence) => named.test(sentence)));
    if (there) return name.replace(/\[- \]/g, ' ').toLowerCase();
  }
  return null;
}

const PERIODS = ['24', '24-48', '48-72', '72-96', '96-120', '120-144', '144-168'] as const;

const SEA_HEADING = String.raw`BAY OF BENGAL ?:|ARABIAN SEA ?:`;

const TABLE = new RegExp(
  String.raw`PROBABILITY OF CYCLOGENESIS \(FORMATION OF DEPRESSION\) DURING (?:THE )?NEXT 168 (?:HRS|HOURS) ?:` +
    String.raw`(.*?)(?=\*? ?NOTE ?:|\(I\)|${SEA_HEADING}|REMARKS|PROBABILITY OF CYCLOGENESIS|$)`,
  'g',
);

/**
 * The seven figures of one table, or null when it is not plainly seven periods
 * with seven figures. IMD sends it row by row on one day and column by column on
 * another, so the order of the cells is not relied on: the periods have to be all
 * there and in their order, and so the figures. A cell too few, or a word not known,
 * and none of it is used: a blank must never move Tuesday's chance to Monday.
 */
function readTable(table: string): Array<GenesisChance | null> | null {
  const cells = table.split(' ').filter((cell) => cell !== '' && !/^(HOURS?|HRS?)$/.test(cell));
  const periods = cells.filter((cell) => /^\d/.test(cell));
  const figures = cells
    .filter((cell) => !/^\d/.test(cell))
    .map((cell) => cell.replace(/^-+$/, '-'));
  const whole =
    periods.join() === PERIODS.join() &&
    figures.length === PERIODS.length &&
    figures.every((figure) => figure in BANDS);
  return whole ? figures.map((figure) => BANDS[figure] ?? null) : null;
}

function parseBasins(text: string, basedOn: number): OutlookBasin[] {
  const basins: OutlookBasin[] = [];
  let previousEnd = 0;
  for (const match of text.matchAll(TABLE)) {
    const before = text.slice(previousEnd, match.index);
    const heading = [...before.matchAll(new RegExp(SEA_HEADING, 'g'))].at(-1);
    previousEnd = (match.index ?? 0) + match[0].length;
    const figures = readTable(match[1] ?? '');
    // Left out, the sea is one that could not be read, and the answer says so.
    if (!heading || !figures) continue;
    const basin = heading[0].startsWith('BAY') ? 'bay_of_bengal' : 'arabian_sea';
    if (basins.some((entry) => entry.basin === basin)) {
      throw new Error('The tropical outlook gives one sea twice');
    }
    const body = before.slice(heading.index + heading[0].length).trim();
    const genesis: GenesisPeriod[] = figures.map((chance, day) => ({
      from: new Date(basedOn + day * 24 * HOUR).toISOString(),
      to: new Date(basedOn + (day + 1) * 24 * HOUR).toISOString(),
      chance,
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

/** Between two seas' wind warnings. The text itself has no line breaks left. */
const NEXT_WARNING = '\n';

/** The wind and sea warnings of both seas. IMD leaves the part out when it has none. */
function parseWarnings(text: string): Pick<TropicalOutlook, 'windWarning' | 'seaWarning'> {
  const parts = text
    .split(/\(I\) WIND WARNINGS? ?:/)
    .slice(1)
    .map(
      (part) =>
        part.split(
          / (?:BAY OF BENGAL|(?<!(?:EAST|WEST|NORTH|SOUTH|CENTRAL) )ARABIAN SEA) ?:|REMARKS/,
        )[0]!,
    )
    .map((part) => part.split(/\(II\) SEA CONDITIONS? ?:/));
  const joined = (index: 0 | 1): string | null => {
    const said = parts
      .map((part) => (part[index] ?? '').replace(/=$/, '').trim().slice(0, 600))
      .filter((words) => words !== '' && !/^NIL\.?$/.test(words));
    return said.length > 0 ? said.join(NEXT_WARNING) : null;
  };
  return { windWarning: joined(0), seaWarning: joined(1) };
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
  return {
    id: heading,
    issuedBy: 'India Meteorological Department (RSMC New Delhi)',
    issuedAt: new Date(issuedAt).toISOString(),
    basedOn: new Date(basedOn).toISOString(),
    usableUntil: new Date(issuedAt + OUTLOOK_USABLE_HOURS * HOUR).toISOString(),
    basins,
    ...parseWarnings(text),
  };
}

/**
 * The outlook, if still in use at `now`. An old copy says nothing about today, and
 * one dated days ahead has its date wrong: it is not known what day it is about.
 */
export const outlookInUse = (outlook: TropicalOutlook, now = new Date()): TropicalOutlook | null =>
  Date.parse(outlook.usableUntil) > now.getTime() &&
  Date.parse(outlook.issuedAt) - 12 * HOUR <= now.getTime()
    ? outlook
    : null;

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
  if (!coast || !outlook.windWarning) return null;
  const state = COASTS.find(({ name }) => coast.toLowerCase().startsWith(name.toLowerCase()));
  if (!state) return null;
  const name = state.name.toUpperCase();
  const applies = (text: string): boolean =>
    [...text.matchAll(new RegExp(String.raw`(\b(?:NORTH|SOUTH)\s+)?\b${name}\b`, 'g'))].some(
      (match) => {
        const part = match[1]?.trim();
        if (!part) return true;
        // Without a position, a part of the state is not assumed to be this one.
        if (!at) return false;
        return part === 'SOUTH' ? at.latitude <= state.middle : at.latitude >= state.middle;
      },
    );
  // One sea's warning is not quoted for a coast that only the other's names.
  return outlook.windWarning.split(NEXT_WARNING).filter(applies).join(' ') || null;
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
