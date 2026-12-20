import type { CycloneReport, CycloneTrack, GeoPoint } from '@saagardrishti/shared';

import { haversineKm, roundTo } from '../utils/geo';

/**
 * Joins the reports of one storm from several feeds into one track. Pure.
 *
 * Feeds are given in order of authority: IMD's own track, IMD's storm bulletin,
 * JTWC, GDACS, NASA EONET. The first report of a storm decides what is drawn
 * and said; the others are kept as `reportedBy`, with how far apart they put it.
 *
 * Two reports are one storm when they carry the same JTWC identifier; or the
 * same real name, close together at about the same time; or, when one is
 * unnamed, within about 250 km and 12 hours. Never by name alone: names are
 * reused across years and seas. GDACS and NASA take North Indian Ocean storms
 * from JTWC, so a match among them is not an independent confirmation; nothing
 * here counts confirmations, and `issuedBy` says where each report came from.
 */

const HOUR = 3_600_000;
/** An unnamed report is the same storm only this close in place and time. */
export const SAME_STORM_KM = 250;
export const SAME_STORM_HOURS = 12;
/** Two reports with the same name, further apart than this, are two storms. */
const NAMED_STORM_KM = 600;

/** The order of authority. A feed not listed comes last. */
export const CYCLONE_ORDER = [
  'imd-cyclone',
  'imd-storm-bulletin',
  'jtwc-warning',
  'gdacs-cyclone',
  'nasa-eonet',
] as const;

const rank = (track: CycloneTrack): number => {
  const index = CYCLONE_ORDER.indexOf((track.sourceId ?? '') as (typeof CYCLONE_ORDER)[number]);
  return index < 0 ? CYCLONE_ORDER.length : index;
};

/** The latest position a report gives, and when. */
function latest(track: CycloneTrack): { position: GeoPoint; at: number } | null {
  const fix = track.observed.at(-1) ?? track.forecast[0];
  if (!fix) return null;
  return { position: fix.position, at: Date.parse(fix.observedAt ?? '') };
}

/** "Unnamed system", an identifier such as "06B" or "BOB 04": not a name to match by. */
const realName = (name: string): string | null => {
  const plain = name.trim().toLowerCase();
  if (
    !plain ||
    /unnamed|^\d{2}[a-z]$|^(bob|arb|io)\s*\d+$|depression|^cyclonic storm$/.test(plain)
  ) {
    return null;
  }
  return plain;
};

/** Whether two reports are of one storm. Exported for tests. */
export function sameStorm(a: CycloneTrack, b: CycloneTrack): boolean {
  if (a.stormId && b.stormId) return a.stormId === b.stormId;
  const here = latest(a);
  const there = latest(b);
  if (!here || !there) return false;
  const km = haversineKm(here.position, there.position);
  const hours =
    Number.isNaN(here.at) || Number.isNaN(there.at)
      ? Infinity
      : Math.abs(here.at - there.at) / HOUR;
  const nameA = realName(a.name);
  const nameB = realName(b.name);
  if (nameA && nameB) {
    // Two different names are two storms; the same name still has to be near.
    return nameA === nameB && km <= NAMED_STORM_KM && hours <= 24;
  }
  return km <= SAME_STORM_KM && hours <= SAME_STORM_HOURS;
}

const reportOf = (track: CycloneTrack): CycloneReport => ({
  sourceId: track.sourceId ?? 'unknown',
  issuedBy: track.issuedBy ?? track.sourceId ?? 'unknown',
  issuedAt: track.issuedAt ?? track.observed.at(-1)?.observedAt ?? null,
  position: latest(track)?.position ?? null,
});

/**
 * One track per storm. The nearest report decides the distance, so a
 * disagreement never makes a storm look further away than one feed puts it.
 */
export function mergeCyclones(reports: readonly CycloneTrack[]): CycloneTrack[] {
  const ordered = [...reports].sort((a, b) => rank(a) - rank(b));
  const groups: CycloneTrack[][] = [];
  for (const track of ordered) {
    const group = groups.find((members) => members.some((member) => sameStorm(member, track)));
    if (group) group.push(track);
    else groups.push([track]);
  }
  return groups.map((members) => {
    const [first, ...others] = members as [CycloneTrack, ...CycloneTrack[]];
    const positions = members.flatMap((member) => latest(member)?.position ?? []);
    let spread = 0;
    for (const a of positions) {
      for (const b of positions) spread = Math.max(spread, haversineKm(a, b));
    }
    const distances = members.flatMap((member) =>
      member.nearestDistanceKm === null ? [] : [member.nearestDistanceKm],
    );
    // A name from a later report is better than none.
    const named = members.find((member) => realName(member.name));
    return {
      ...first,
      name: realName(first.name) ? first.name : (named?.name ?? first.name),
      stormId: first.stormId ?? others.find((member) => member.stormId)?.stormId ?? null,
      nearestDistanceKm: distances.length > 0 ? Math.min(...distances) : null,
      reportedBy: members.map(reportOf),
      spreadKm: positions.length > 1 ? roundTo(spread, 0) : null,
    };
  });
}
