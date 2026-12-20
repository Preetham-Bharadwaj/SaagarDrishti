import type {
  CycloneTrack,
  SourceFreshness,
  SourceRef,
  SourceStanding,
} from '@saagardrishti/shared';

import { isLockedError, isUnreadableError, type FetchOutcome } from '../datasources/httpClient';

/**
 * What a source's own copy says about its time, apart from when we read it.
 * "Checked 4 minutes ago" is about us; a file JTWC wrote in 2018 is still from
 * 2018, and a source refreshed in vain still holds what it held before. Pure:
 * every decision here is made from the outcome and the clock it is given.
 */

/** Why a source gave nothing: its account, its text, or the line to it. */
export function failedStanding(error: string): SourceStanding {
  if (isLockedError(error)) return 'credentials';
  if (isUnreadableError(error)) return 'malformed';
  return 'unavailable';
}

/**
 * A copy in use. One served from before because this read failed is `kept`:
 * still used, until its own time is over, and said to be an earlier read.
 */
const inUse = (source: SourceRef): SourceStanding =>
  source.status === 'cached' && source.reason !== undefined ? 'kept' : 'current';

export function withFreshness(source: SourceRef, freshness: SourceFreshness): SourceRef {
  return { ...source, freshness };
}

/** The newest time of several, or nothing. */
function newest(times: ReadonlyArray<string | null | undefined>): string | undefined {
  const known = times.flatMap((time) => {
    const at = Date.parse(time ?? '');
    return Number.isFinite(at) ? [at] : [];
  });
  return known.length > 0 ? new Date(Math.max(...known)).toISOString() : undefined;
}

const latestFix = (track: CycloneTrack): string | null | undefined =>
  (track.observed.at(-1) ?? track.forecast[0])?.observedAt;

/**
 * A copy that was read, judged by its own dates: in use, or past its time.
 * `usable` is the source's own rule (an outlook's 36 hours, a bulletin's validity).
 */
export function datedFreshness<T>(
  outcome: FetchOutcome<T>,
  dates: (value: T) => { publishedAt?: string; validFrom?: string; validUntil?: string },
  usable: (value: T) => boolean,
  pastTime: Extract<SourceStanding, 'expired' | 'not_current'> = 'not_current',
): SourceRef {
  if (!outcome.ok)
    return withFreshness(outcome.source, { standing: failedStanding(outcome.error) });
  const at = dates(outcome.value);
  return withFreshness(outcome.source, {
    standing: usable(outcome.value) ? inUse(outcome.source) : pastTime,
    ...at,
  });
}

/**
 * A feed that lists storms (IMD, GDACS, NASA): a storm listed, or none listed.
 * "None listed" is the feed's own word, never ours that the sea is clear.
 */
export function listFreshness(outcome: FetchOutcome<CycloneTrack[]>): SourceRef {
  if (!outcome.ok)
    return withFreshness(outcome.source, { standing: failedStanding(outcome.error) });
  const tracks = outcome.value;
  if (tracks.length === 0) return withFreshness(outcome.source, { standing: 'no_event' });
  const observedAt = newest(tracks.map(latestFix));
  const publishedAt = newest(tracks.map((track) => track.issuedAt));
  return withFreshness(outcome.source, {
    standing: inUse(outcome.source),
    ...(publishedAt ? { publishedAt } : {}),
    ...(observedAt ? { observedAt } : {}),
  });
}

/**
 * JTWC's three files as one source. A file holding an old storm makes the
 * source `not_current`, dated by that file; a file not read while another gave
 * a current warning makes it `partial`; none read is the reason the first gave.
 */
export function jtwcFreshness(
  outcomes: ReadonlyArray<FetchOutcome<CycloneTrack | null>>,
  current: (track: CycloneTrack) => boolean,
): SourceRef | null {
  const [first] = outcomes;
  if (!first) return null;
  const read = outcomes.filter((outcome) => outcome.ok);
  const failed = outcomes.flatMap((outcome) => (outcome.ok ? [] : [outcome]));
  const tracks = read.flatMap((outcome) => (outcome.ok && outcome.value ? [outcome.value] : []));
  const now = tracks.filter(current);
  // The read that says most: one served live before one kept from before.
  const best =
    read.find((outcome) => outcome.source.status === 'live')?.source ??
    read[0]?.source ??
    first.source;
  if (read.length === 0) {
    return withFreshness(first.source, { standing: failedStanding(failed[0]!.error) });
  }
  const publishedAt = newest((now.length > 0 ? now : tracks).map((track) => track.issuedAt));
  const observedAt = newest((now.length > 0 ? now : tracks).map(latestFix));
  const dates = {
    ...(publishedAt ? { publishedAt } : {}),
    ...(observedAt ? { observedAt } : {}),
  };
  if (failed.length > 0) return withFreshness(best, { standing: 'partial', ...dates });
  if (now.length > 0) {
    const kept = read.some(
      (outcome) =>
        outcome.ok && outcome.value && current(outcome.value) && inUse(outcome.source) === 'kept',
    );
    return withFreshness(best, { standing: kept ? 'kept' : 'current', ...dates });
  }
  return withFreshness(
    best,
    tracks.length > 0 ? { standing: 'not_current', ...dates } : { standing: 'no_event' },
  );
}
