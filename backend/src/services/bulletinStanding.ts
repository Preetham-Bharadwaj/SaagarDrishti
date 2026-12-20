import {
  COASTAL_BULLETIN_LINKS,
  type GeoPoint,
  type HighSeasBulletin,
  type HighSeasReading,
  type MarineBulletin,
} from '@saagardrishti/shared';

import { highSeasAreaAt, parseImdDateTime } from '../datasources';

/**
 * Whether an official bulletin speaks for this coast, at this time.
 *
 * Two questions with two different leanings, and both lean to caution:
 * - a warning is dropped only when it has certainly ended or is certainly about
 *   another coast;
 * - a bulletin counts as "read for this trip" only when it is certainly for this
 *   coast and certainly still in force.
 *
 * Pure: no source is asked here and no model is involved.
 */

const HOUR = 3_600_000;
const IST = 5.5 * HOUR;

interface Span {
  earliest: number;
  latest: number;
}

/**
 * IMD's API writes "2023-03-28 22:00:00" and nowhere says whether that is Indian
 * time or UTC. It is therefore both, until IMD says which: the earlier reading
 * decides when a bulletin stops counting, the later one when a warning may go.
 */
function instants(value: string | null): Span | null {
  if (!value) return null;
  const naive = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2})?)?$/.exec(value.trim());
  if (naive) {
    const utc = Date.parse(`${naive[1]}T${naive[2] ?? '00:00'}:00Z`);
    return Number.isNaN(utc) ? null : { earliest: utc - IST, latest: utc };
  }
  // "12" alone would be read as a month of 2001: only whole dates get this far.
  if (!/\d{4}|\d{2}\.\d{2}\.\d{2}\//.test(value)) return null;
  const exact = parseImdDateTime(value);
  return exact ? { earliest: Date.parse(exact), latest: Date.parse(exact) } : null;
}

export interface BulletinSpan {
  from: Span | null;
  /** Null when the bulletin does not say, or cannot be understood. */
  to: Span | null;
}

/** IMD gives the validity as a bare number of hours ("12"), "24 hours", or a date. */
export function bulletinSpan(
  bulletin: Pick<MarineBulletin, 'validFrom' | 'validity'>,
): BulletinSpan {
  const from = instants(bulletin.validFrom);
  const validity = bulletin.validity?.trim() ?? '';
  const hours = /^(\d{1,3})$/.exec(validity) ?? /\b(\d{1,3})\s*(?:h|hrs?|hours?)\b/i.exec(validity);
  if (hours) {
    const length = Number(hours[1]) * HOUR;
    return {
      from,
      to: from && { earliest: from.earliest + length, latest: from.latest + length },
    };
  }
  return { from, to: instants(bulletin.validity) };
}

/** True only when it has certainly ended, whichever clock its times are on. */
export const bulletinEnded = (bulletin: MarineBulletin, at: Date): boolean => {
  const { to } = bulletinSpan(bulletin);
  return to !== null && to.latest <= at.getTime();
};

/** True only when it states its validity and that certainly includes `at`. */
export function bulletinInForce(bulletin: MarineBulletin, at: Date): boolean {
  const { from, to } = bulletinSpan(bulletin);
  return (
    from !== null && to !== null && from.earliest <= at.getTime() && at.getTime() < to.earliest
  );
}

// --- Which coast -----------------------------------------------------------------

const COASTS: ReadonlyArray<readonly [string, RegExp]> = [
  ['West Bengal', /west ?bengal/],
  ['Odisha', /odisha|orissa/],
  ['Andhra Pradesh', /andhra/],
  ['Tamil Nadu', /tamil ?nadu/],
  ['Puducherry', /puducherry|pondicherry/],
  ['Kerala', /kerala/],
  ['Karnataka', /karnataka/],
  ['Goa', /\bgoa\b/],
  ['Maharashtra', /maharashtra/],
  ['Gujarat', /gujarat/],
  ['Dadra and Nagar Haveli and Daman and Diu', /\bdaman\b|\bdiu\b/],
  ['Lakshadweep', /lakshadweep/],
  ['Andaman and Nicobar', /andaman|nicobar/],
];

/** A territory that lies inside other coasts: their warnings are its own too. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  Puducherry: ['Tamil Nadu', 'Andhra Pradesh', 'Kerala'],
  'Dadra and Nagar Haveli and Daman and Diu': ['Gujarat', 'Maharashtra'],
};

const EAST = new Set([
  'West Bengal',
  'Odisha',
  'Andhra Pradesh',
  'Tamil Nadu',
  'Puducherry',
  'Andaman and Nicobar',
]);
/** The southern tip looks on both seas. */
const BOTH = new Set(['Kerala', 'Tamil Nadu', 'Lakshadweep', 'Puducherry']);

const plain = (text: string | null): string =>
  (text ?? '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();

const coastsIn = (text: string): string[] =>
  COASTS.filter(([, words]) => words.test(text)).map(([name]) => name);

/** False only when the text names one sea and the coast is on the other. */
function onThisSea(text: string, coast: string): boolean {
  if (BOTH.has(coast)) return true;
  const west = /\barabian\b|\bcomorin\b|lakshadweep|maldive/.test(text);
  const east = /\bbay\b|andaman|bengal|mannar/.test(text);
  return west === east || (EAST.has(coast) ? east : west);
}

/** Whether its warning may concern this coast. Kept whenever that is not clear. */
export function bulletinConcerns(bulletin: MarineBulletin, coast: string | null): boolean {
  if (!coast) return true;
  const area = plain(bulletin.area);
  if (bulletin.kind === 'sea_area') return onThisSea(area, coast);
  const office = plain(bulletin.issuedBy);
  const named = coastsIn(area);
  // A port is named without its state, but signed by the office for that coast.
  const about =
    named.length > 0
      ? named
      : COASTAL_BULLETIN_LINKS.filter((link) => office.includes(plain(link.office))).flatMap(
          ({ coasts }) => coasts,
        );
  return about.length === 0 || [coast, ...(ALSO[coast] ?? [])].some((one) => about.includes(one));
}

/**
 * Whether IMD's coastal bulletin was read for this coast and is in force then.
 * A sea-area or port bulletin does not do: neither describes the coast.
 */
export const coastalBulletinCovers = (
  bulletins: readonly MarineBulletin[],
  coast: string | null,
  at: Date,
): boolean =>
  coast !== null &&
  bulletins.some(
    (bulletin) =>
      bulletin.kind === 'coastal' &&
      coastsIn(plain(bulletin.area)).includes(coast) &&
      bulletinInForce(bulletin, at),
  );

/** A bulletin that was read: does it hold for this place and time? */
export type Standing = 'valid' | 'outside_coverage' | 'expired';

/** Without a coast, only whether any coastal bulletin is in force at all. */
export function coastalStanding(
  bulletins: readonly MarineBulletin[],
  coast: string | null,
  at: Date,
  now = new Date(),
): Standing {
  const here = bulletins.filter(
    ({ kind, area }) =>
      kind === 'coastal' && (coast === null || coastsIn(plain(area)).includes(coast)),
  );
  if (here.some((bulletin) => bulletinInForce(bulletin, at))) return 'valid';
  return here.length > 0 && here.every((bulletin) => bulletinEnded(bulletin, now))
    ? 'expired'
    : 'outside_coverage';
}

export function highSeasStanding(
  bulletin: HighSeasBulletin,
  point: GeoPoint | null,
  at: Date,
  now = new Date(),
): Standing {
  if (Date.parse(bulletin.validTo) <= now.getTime()) return 'expired';
  const holds =
    point === null
      ? Date.parse(bulletin.validFrom) <= at.getTime() &&
        at.getTime() < Date.parse(bulletin.validTo)
      : highSeasAt(bulletin, point, at) !== null;
  return holds ? 'valid' : 'outside_coverage';
}

/** What is left to show for a coast: warnings first, ended and foreign ones gone. */
export const bulletinsFor = (
  bulletins: readonly MarineBulletin[],
  coast: string | null,
  at: Date,
): MarineBulletin[] =>
  bulletins
    .filter((bulletin) => !bulletinEnded(bulletin, at) && bulletinConcerns(bulletin, coast))
    .sort((a, b) => Number(b.warning !== null) - Number(a.warning !== null));

// --- The open sea ----------------------------------------------------------------

/**
 * The high-seas forecast for one place and time, or null when the bulletin does
 * not cover either. A storm warning is kept unless it plainly names only the
 * other sea.
 */
export function highSeasAt(
  bulletin: HighSeasBulletin,
  point: GeoPoint,
  at: Date,
): HighSeasReading | null {
  const code = highSeasAreaAt(point);
  const now = at.getTime();
  const covers = (item: { validFrom: string; validTo: string }): boolean =>
    Date.parse(item.validFrom) <= now && now < Date.parse(item.validTo);
  if (!code || !covers(bulletin)) return null;
  const area = bulletin.areas.find((item) => item.code === code && covers(item)) ?? null;
  const text = bulletin.stormWarning ?? '';
  const arabian = /ARABIAN|\bARB\b/.test(text);
  const bay = /BAY OF BENGAL|ANDAMAN|\bBOB\b/.test(text);
  const elsewhere = arabian !== bay && (code.startsWith('ARB') ? bay : arabian);
  return {
    bulletinId: bulletin.id,
    issuedAt: bulletin.issuedAt,
    validTo: bulletin.validTo,
    area,
    stormWarning: elsewhere ? null : bulletin.stormWarning,
  };
}
