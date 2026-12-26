import {
  SAFETY_RULES,
  type AlertFeedReport,
  type CycloneTrack,
  type GeoPoint,
  type HighSeasReading,
  type MarineBulletin,
  type MonitoringEvidence,
  type SafetyAlert,
  type SafetyAssessment,
  type SafetyCheckRequest,
  type SafetyCheckResult,
  type SafetyLimitationCode,
  type SafetySourceStatus,
  type SourceRef,
} from '@saagardrishti/shared';

import {
  acknowledgeAlert,
  publicAlert,
  publicAlerts,
  reconcileAlerts,
  type StoredAlert,
} from './alertLifecycle';
import { alertFeedStatus, findAlertsNear } from './alertService';
import { coastalBulletinCovers, highSeasAt } from './bulletinStanding';
import { findReportsNear } from './communityService';
import { findNearestFeature } from './geoService';
import {
  evaluateEvidence,
  summariseForecast,
  type GatheredEvidence,
  type PlaceForecast,
} from './safetyEvaluation';
import { readTrack, type Track, type TrackLeg } from './track';
import { measureTrack, restrictedAreasCrossed, surveyZones, type ZoneSurvey } from './zoneService';
import { evaluateZones, type ZoneEvaluation, type ZoneMemory } from './zoneProximity';
import { env } from '../config/env';
import {
  fetchCoastalBulletins,
  fetchCyclonesWithFallback,
  fetchHighSeasForecast,
  fetchMarineForecast,
  fetchPortWarnings,
  fetchSeaAreaBulletins,
  fetchWeatherForecast,
  SOURCE_DEFINITIONS,
  withDistances,
  type FetchOutcome,
  type SourceId,
} from '../datasources';
import { boundaryVersion } from '../db/boundaryTables';
import { query, withTransaction } from '../db/pool';
import { roundTo } from '../utils/geo';
import { HttpError } from '../utils/httpError';
import { logger } from '../utils/logger';

/**
 * The safety watch: one position in, the alerts that matter there out.
 *
 * It owns no data source. Warnings, forecasts, boundaries, reports and routes
 * all come from the services the agents already use; `safetyEvaluation` and
 * `zoneProximity` judge them, `alertLifecycle` decides what is news, and this
 * file gathers, remembers and reports. No language model is involved.
 */

/** An abandoned watch is forgotten after this. */
const MONITOR_TTL_MS = 6 * 3_600_000;
/** A slow source must not hold up a warning from a quick one. */
const SOURCE_TIMEOUT_MS = 10_000;
/** A forecast served from an old snapshot for longer than this is no evidence. */
export const FORECAST_MAX_AGE_S = 6 * 3600;
/** Warnings within this distance concern the boat, as in the rest of the app. */
const ALERT_RADIUS_KM = 250;
const REPORT_WINDOW_HOURS = 12;

// --- Remembering a watch --------------------------------------------------------

interface MonitorState {
  alerts: StoredAlert[];
  zones: Record<string, ZoneMemory>;
  last: {
    assessment: SafetyAssessment;
    limitations: SafetyLimitationCode[];
    sources: SafetySourceStatus[];
    boundary?: MonitoringEvidence['boundary'];
  } | null;
}

interface MonitorRow {
  id: string;
  user_id: string | null;
  state: unknown;
  checked_at: Date | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Stored by us, but read back as untrusted: anything unexpected is empty. */
function readState(raw: unknown): MonitorState {
  const value = isRecord(raw) ? raw : {};
  const last = value.last as MonitorState['last'];
  return {
    alerts: (Array.isArray(value.alerts) ? value.alerts : []).filter(
      (alert): alert is StoredAlert =>
        isRecord(alert) && typeof alert.id === 'string' && typeof alert.severity === 'string',
    ),
    zones: isRecord(value.zones) ? (value.zones as MonitorState['zones']) : {},
    last: isRecord(last) && isRecord(last.assessment) ? last : null,
  };
}

/**
 * Removes the one kind of point that would say where the boat was: a
 * forecast is read at the boat's own position, or at the zone it is heading
 * for. Boundaries, storms and public reports are places of their own.
 */
function withoutPositions(alerts: readonly StoredAlert[]): StoredAlert[] {
  return alerts.map((alert) =>
    alert.hazardClass === 'forecast'
      ? { ...alert, location: { ...alert.location, point: null } }
      : alert,
  );
}

const MONITOR_SQL = `SELECT id, user_id, state, checked_at
                       FROM safety_monitors
                      WHERE id = $1 AND expires_at > now()`;

/** 404 whether it is missing, expired or someone else's: do not say which. */
function assertOwned(row: MonitorRow | undefined, viewerId: string | null): MonitorRow {
  if (!row || (row.user_id !== null && row.user_id !== viewerId)) {
    throw HttpError.notFound('No safety watch with that id is running');
  }
  return row;
}

async function loadMonitor(id: string, viewerId: string | null): Promise<MonitorRow> {
  const { rows } = await query<MonitorRow>(MONITOR_SQL, [id]);
  return assertOwned(rows[0], viewerId);
}

export async function purgeExpiredMonitors(): Promise<void> {
  await query('DELETE FROM safety_monitors WHERE expires_at <= now()');
}

// --- Gathering --------------------------------------------------------------------

/**
 * Feeds that are the same for every boat are read once for all of them. A
 * failure is remembered too, or every phone would knock on a dead door every
 * 45 seconds.
 */
const SHARED_TTL_MS = 5 * 60_000;
const shared = new Map<string, { at: number; value: Promise<unknown> }>();

function sharedRead<T>(key: string, load: () => Promise<T>): Promise<T> {
  const held = shared.get(key);
  if (held && Date.now() - held.at < SHARED_TTL_MS) {
    return held.value as Promise<T>;
  }
  const value = load();
  shared.set(key, { at: Date.now(), value });
  value.catch(() => shared.delete(key));
  return value;
}

/** Test seam. */
export function clearSharedReads(): void {
  shared.clear();
}

/** The value, or null when the source failed or took too long. */
export async function attempt<T>(what: string, work: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), SOURCE_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    logger.warn({ err: error, what }, 'A safety check source could not be read');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const valueOf = <T>(outcome: FetchOutcome<T> | null): T | null =>
  outcome?.ok ? outcome.value : null;

export function sourceStatus(
  id: SourceId,
  role: SafetySourceStatus['role'],
  read: { status: SafetySourceStatus['status']; retrievedAt: string | null },
): SafetySourceStatus {
  const at = read.retrievedAt === null ? NaN : Date.parse(read.retrievedAt);
  return {
    id,
    name: SOURCE_DEFINITIONS[id].name,
    url: SOURCE_DEFINITIONS[id].url,
    role,
    status: read.status,
    retrievedAt: read.retrievedAt,
    ageSeconds: Number.isNaN(at) ? null : Math.max(0, Math.round((Date.now() - at) / 1000)),
  };
}

/** The alert feed's own report, as the status of a source. */
export function feedSource(feed: AlertFeedReport | null): SafetySourceStatus {
  return sourceStatus('ndma-sachet', 'official_warnings', {
    status: !feed ? 'unavailable' : feed.status === 'stale' ? 'cached' : feed.status,
    retrievedAt: feed?.checkedAt ?? null,
  });
}

export function fromRef(
  role: SafetySourceStatus['role'],
  id: SourceId,
  ref: SourceRef | undefined,
): SafetySourceStatus {
  return sourceStatus(id, role, {
    status:
      ref?.status === 'live' ? 'checked' : ref?.status === 'cached' ? 'cached' : 'unavailable',
    retrievedAt: ref?.retrievedAt ?? null,
  });
}

const usable = <T>(outcome: FetchOutcome<T> | null): FetchOutcome<T> | null =>
  outcome?.ok && (outcome.source.ageSeconds ?? 0) > FORECAST_MAX_AGE_S ? null : outcome;

async function readForecast(
  place: GeoPoint,
  now: Date,
  hours: number,
): Promise<{ place: PlaceForecast | null; sources: SafetySourceStatus[] }> {
  // Two days reach past midnight for a 24-hour window.
  const [marine, weather] = await Promise.all([
    attempt('wave forecast', fetchMarineForecast(place, 3)).then(usable),
    attempt('wind forecast', fetchWeatherForecast(place, 3)).then(usable),
  ]);
  const sources = [
    fromRef('forecast', 'open-meteo-marine', marine?.source),
    fromRef(
      'forecast',
      weather?.source.id === 'met-norway' ? 'met-norway' : 'open-meteo-forecast',
      weather?.source,
    ),
  ];
  const sea = valueOf(marine);
  const air = valueOf(weather);
  if (!sea && !air) return { place: null, sources };
  // The older of the two reads is as fresh as the pair can claim to be.
  const retrievedAt =
    [sea && marine?.source.retrievedAt, air && weather?.source.retrievedAt]
      .filter((at): at is string => Boolean(at))
      .sort()[0] ?? null;
  return {
    place: {
      forecast: summariseForecast(sea, air, now, hours, retrievedAt),
      point: (sea ?? air)?.location ?? null,
    },
    sources,
  };
}

export interface BulletinsRead {
  /** Null when no feed answered. */
  bulletins: MarineBulletin[] | null;
  /** All three feeds were read just now: a warning missing from them has ended. */
  current: boolean;
  source: SafetySourceStatus;
}

export async function readBulletins(): Promise<BulletinsRead> {
  const outcomes = await Promise.all([
    attempt('IMD sea bulletin', sharedRead('sea', fetchSeaAreaBulletins)),
    attempt('IMD coastal bulletin', sharedRead('coastal', fetchCoastalBulletins)),
    attempt('IMD port warnings', sharedRead('port', fetchPortWarnings)),
  ]);
  const read = outcomes.flatMap((outcome) => (outcome?.ok ? [outcome] : []));
  return {
    bulletins: read.length > 0 ? read.flatMap((outcome) => outcome.value) : null,
    current:
      read.length === outcomes.length && read.every(({ source }) => source.status === 'live'),
    source: fromRef('official_warnings', 'imd-marine-bulletin', read[0]?.source),
  };
}

/** The bulletins as a source, for one coast: read, but not for here, is only part. */
export const bulletinSource = (
  { bulletins, source }: BulletinsRead,
  coast: string | null,
  at: Date,
): SafetySourceStatus =>
  source.status === 'checked' && !coastalBulletinCovers(bulletins ?? [], coast, at)
    ? { ...source, status: 'partial' }
    : source;

/** IMD's open-sea forecast for a point. Never counted as an official check. */
export async function readHighSeas(
  position: GeoPoint,
  now: Date,
): Promise<{ read: boolean; here: HighSeasReading | null }> {
  const bulletin = valueOf(
    await attempt(
      'high-seas forecast',
      sharedRead('high seas', () => fetchHighSeasForecast()),
    ),
  );
  return { read: bulletin !== null, here: bulletin && highSeasAt(bulletin, position, now) };
}

export async function readCyclones(position: GeoPoint): Promise<{
  tracks: CycloneTrack[] | null;
  source: SafetySourceStatus;
}> {
  const outcome = await attempt(
    'cyclone feed',
    sharedRead('cyclones', () => fetchCyclonesWithFallback(null)),
  );
  const tracks = valueOf(outcome?.used ?? null);
  const isImd = outcome?.primary.ok === true;
  return {
    // Distances are added per boat; the shared read must not carry one.
    tracks: tracks && withDistances(tracks, position),
    source: fromRef('cyclones', isImd ? 'imd-cyclone' : 'gdacs-cyclone', outcome?.used.source),
  };
}

// --- One check ------------------------------------------------------------------------

type LocationStatus = SafetyCheckResult['location']['status'];

function locationStatus(request: SafetyCheckRequest, now: Date): LocationStatus {
  if (request.source === 'manual') return 'manual';
  const age = now.getTime() - Date.parse(request.locatedAt ?? '');
  if (Number.isNaN(age) || age > SAFETY_RULES.positionMaxAgeMs) return 'stale';
  // A fix that does not state its error cannot be trusted near a boundary.
  const accuracy = request.accuracyM ?? Infinity;
  if (accuracy > SAFETY_RULES.unusableAccuracyM) return 'unusable';
  return accuracy > SAFETY_RULES.poorAccuracyM ? 'inaccurate' : 'ok';
}

const NO_ZONES: ZoneEvaluation = { hazards: [], findings: [], memory: {}, approximate: false };

type Gathered = Omit<GatheredEvidence, 'zones'> & {
  survey: ZoneSurvey | null;
  track: Track;
  legs: TrackLeg[];
  boundaryVersion: string | null;
  feedChecked: boolean;
  sources: SafetySourceStatus[];
};

async function gather(
  request: SafetyCheckRequest,
  viewerId: string | null,
  status: LocationStatus,
  now: Date,
): Promise<Gathered> {
  const { position } = request;
  // Without a usable fix there is nothing for the earlier ones to lead up to.
  const track = readTrack(
    request.track ?? [],
    status === 'ok' && request.locatedAt
      ? {
          point: position,
          accuracyKm: (request.accuracyM ?? 0) / 1000,
          atMs: Date.parse(request.locatedAt),
        }
      : null,
  );
  const hours = request.forecastHours ?? (request.mode === 'sea' ? 12 : 24);

  const [
    alerts,
    feed,
    bulletins,
    cyclones,
    here,
    destination,
    nearest,
    survey,
    reports,
    crossings,
    highSeas,
    legs,
    version,
  ] = await Promise.all([
    attempt('official alerts', findAlertsNear(position, ALERT_RADIUS_KM, { limit: 20 })),
    attempt('alert feed status', alertFeedStatus()),
    readBulletins(),
    readCyclones(position),
    readForecast(position, now, hours),
    request.destination ? readForecast(request.destination, now, hours) : null,
    attempt('nearest harbour', findNearestFeature(position)),
    status === 'unusable' ? null : attempt('boundaries', surveyZones(position)),
    attempt(
      'community reports',
      findReportsNear(position, SAFETY_RULES.communityRadiusKm, {
        limit: 50,
        viewerId,
        sinceHours: REPORT_WINDOW_HOURS,
      }),
    ),
    request.route ? attempt('route check', restrictedAreasCrossed(request.route)) : [],
    readHighSeas(position, now),
    attempt('boundaries along the track', measureTrack(track.fixes)),
    attempt('boundary data version', boundaryVersion()),
  ]);

  const coast = nearest?.properties.state ?? null;
  const feedChecked = alerts !== null && feed?.status === 'checked';
  return {
    alerts,
    alertsCurrent: feedChecked,
    bulletins: bulletins.bulletins,
    bulletinsCurrent: bulletins.current && highSeas.read,
    highSeas: highSeas.here,
    coast,
    cyclones: cyclones.tracks,
    here: here.place,
    destination: request.destination ? (destination?.place ?? null) : 'not_asked',
    // Nobody needs an alarm about what they reported themselves.
    community: reports && reports.filter((report) => !report.mine),
    routeCrossings: crossings,
    survey,
    track,
    legs: legs ?? [],
    boundaryVersion: version,
    feedChecked,
    sources: [
      // Warnings that could not be looked up were not checked, whatever the feed says.
      feedSource(alerts === null ? null : feed),
      bulletinSource(bulletins, coast, now),
      cyclones.source,
      ...here.sources,
      sourceStatus('saagardrishti-db', 'boundaries', {
        status: survey ? 'checked' : 'unavailable',
        retrievedAt: survey ? now.toISOString() : null,
      }),
      sourceStatus('saagardrishti-community', 'community', {
        status: reports ? 'checked' : 'unavailable',
        retrievedAt: reports ? now.toISOString() : null,
      }),
    ],
  };
}

/** What the boundary data could not say about a position. */
export function boundaryGaps(
  survey: ZoneSurvey | null,
  track: Track,
  zones: ZoneEvaluation,
): SafetyLimitationCode[] {
  const gaps: SafetyLimitationCode[] = [];
  if (survey && !survey.onLand) {
    if (survey.gap?.reason === 'unresolved') gaps.push('boundary_unresolved');
    else if (!survey.internationalBoundaryLoaded || survey.gap) gaps.push('boundary_not_loaded');
  }
  if (survey?.zones.some((zone) => zone.outOfDate)) gaps.push('boundary_out_of_date');
  if (track.jumped) gaps.push('position_jump');
  if (zones.approximate) gaps.push('zones_approximate');
  return gaps;
}

/** What was not known, and how much of it the user cannot do without. */
function judgeGaps(
  status: LocationStatus,
  gathered: Gathered | null,
  zones: ZoneEvaluation | null,
): { limitations: SafetyLimitationCode[]; missing: SafetyLimitationCode[] } {
  const limitations: SafetyLimitationCode[] = [];
  const missing: SafetyLimitationCode[] = [];
  const gap = (code: SafetyLimitationCode, critical: boolean): void => {
    limitations.push(code);
    if (critical) missing.push(code);
  };

  if (!gathered) {
    gap('position_stale', true);
    return { limitations, missing };
  }
  const statusOf = (id: SourceId) => gathered.sources.find((source) => source.id === id)?.status;
  // Read, in force and for this coast. A bulletin about another one checks nothing here.
  const bulletins = statusOf('imd-marine-bulletin') === 'checked';
  const feedPartial = statusOf('ndma-sachet') === 'partial';
  if (feedPartial) {
    // Something in the feed is a warning nobody here could read.
    gap('warnings_partial', true);
  } else if (!gathered.feedChecked && !bulletins) gap('warnings_unverified', true);
  else if (!gathered.feedChecked || !bulletins) gap('warnings_partial', false);
  const forecast = gathered.here?.forecast;
  if (!forecast || forecast.waves.maxM === null || forecast.wind.maxKmh === null) {
    gap('forecast_missing', true);
  }
  if (!gathered.cyclones) gap('cyclone_unverified', false);

  if (status === 'manual') gap('position_manual', false);
  else if (status === 'unusable') gap('position_inaccurate', true);
  else {
    if (status === 'inaccurate') gap('position_inaccurate', false);
    if (!zones) gap('zones_unavailable', true);
    else {
      for (const code of boundaryGaps(gathered.survey, gathered.track, zones)) gap(code, false);
    }
  }
  if (!gathered.community) gap('community_unavailable', false);
  gap('no_lightning_feed', false);
  return { limitations, missing };
}

/**
 * Checks one position and updates the watch it belongs to.
 *
 * Everything slow happens before the row is locked; what follows is pure, so
 * two checks arriving together cannot announce the same hazard twice.
 */
export async function runSafetyCheck(
  request: SafetyCheckRequest,
  viewerId: string | null,
  now = new Date(),
): Promise<SafetyCheckResult> {
  if (request.monitorId) {
    await loadMonitor(request.monitorId, viewerId);
  }
  const status = locationStatus(request, now);
  // An old position is not where the boat is, so nothing is judged from it.
  const gathered = status === 'stale' ? null : await gather(request, viewerId, status, now);

  return withTransaction(async (client) => {
    let monitor: MonitorRow | undefined;
    if (request.monitorId) {
      const { rows } = await client.query<MonitorRow>(`${MONITOR_SQL} FOR UPDATE`, [
        request.monitorId,
      ]);
      monitor = assertOwned(rows[0], viewerId);
    } else {
      await client.query('DELETE FROM safety_monitors WHERE expires_at <= now()');
    }
    const state = readState(monitor?.state);

    let zones: ZoneEvaluation | null = null;
    if (gathered && status === 'manual') {
      // A harbour picked from a list is not a boat near a line.
      zones = NO_ZONES;
    } else if (gathered?.survey) {
      zones = evaluateZones({
        survey: gathered.survey,
        position: request.position,
        accuracyKm: (request.accuracyM ?? 0) / 1000,
        // After a jump the course and speed come from the same bad fix.
        ...(gathered.track.jumped
          ? { headingDeg: null, speedKmh: null }
          : {
              headingDeg: request.headingDeg ?? null,
              speedKmh: request.speedKmh ?? null,
            }),
        track: { fixes: gathered.track.fixes, legs: gathered.legs },
        memory: state.zones,
        distances: env.safety,
        now,
      });
    }

    const evaluation = gathered
      ? evaluateEvidence({ ...gathered, zones }, now)
      : { hazards: [], evaluated: new Set<never>(), mapFeatures: [] };
    const { stored, ended } = reconcileAlerts(
      state.alerts,
      evaluation.hazards,
      evaluation.evaluated,
      now,
    );
    const alerts = publicAlerts(stored);
    const { limitations, missing } = judgeGaps(status, gathered, zones);
    const assessment: SafetyAssessment = {
      status: alerts.length > 0 ? 'hazards' : missing.length > 0 ? 'insufficient' : 'none_found',
      worst: alerts[0]?.severity ?? null,
      missing,
    };
    const sources = gathered?.sources ?? [];

    const nextState: MonitorState = {
      alerts: withoutPositions(stored),
      zones: zones?.memory ?? state.zones,
      last: { assessment, limitations, sources, boundary: nearestBoundary(zones) },
    };
    const values = [JSON.stringify(nextState), now, new Date(now.getTime() + MONITOR_TTL_MS)];
    const { rows } = monitor
      ? await client.query<{ id: string }>(
          `UPDATE safety_monitors SET state = $1::jsonb, checked_at = $2, expires_at = $3
            WHERE id = $4 RETURNING id`,
          [...values, monitor.id],
        )
      : await client.query<{ id: string }>(
          `INSERT INTO safety_monitors (state, checked_at, expires_at, user_id)
           VALUES ($1::jsonb, $2, $3, $4) RETURNING id`,
          [...values, viewerId],
        );
    const id = rows[0]?.id;
    if (!id) {
      throw HttpError.internal('The safety watch could not be saved');
    }

    const survey = gathered?.survey ?? null;
    return {
      monitorId: id,
      checkedAt: now.toISOString(),
      nextCheckSeconds: env.safety.checkIntervalSeconds,
      assessment,
      location: {
        status,
        setting: !survey
          ? 'unknown'
          : survey.onLand
            ? 'land'
            : survey.zones.some((zone) => zone.inside)
              ? 'sea'
              : 'unknown',
        accuracyM: request.accuracyM ?? null,
        ageSeconds: request.locatedAt
          ? Math.max(0, Math.round((now.getTime() - Date.parse(request.locatedAt)) / 1000))
          : null,
      },
      alerts,
      ended,
      geofence: zones?.findings ?? [],
      forecast: gathered?.here?.forecast ?? null,
      sources,
      mapFeatures: evaluation.mapFeatures,
      limitations,
      boundaryVersion: gathered?.boundaryVersion ?? null,
    };
  });
}

/** What a question may be told about the boundary later: a distance, never a place. */
function nearestBoundary(zones: ZoneEvaluation | null): MonitoringEvidence['boundary'] {
  const line = zones?.findings.find(
    (finding) =>
      finding.kind === 'international_boundary' && finding.possibleCrossing !== undefined,
  );
  return line
    ? {
        neighbour: line.neighbour ?? null,
        distanceKm: roundTo(line.distanceKm, 1),
        movement: line.movement ?? 'unknown',
        uncertain: line.uncertain,
        possibleCrossing: line.possibleCrossing === true,
      }
    : null;
}

// --- Reading, acknowledging, stopping ---------------------------------------------------

export interface MonitorStatus {
  monitorId: string;
  checkedAt: string | null;
  nextCheckSeconds: number;
  activeAlerts: number;
  unacknowledged: number;
  assessment: SafetyAssessment | null;
  limitations: SafetyLimitationCode[];
  sources: SafetySourceStatus[];
}

export async function getMonitorStatus(
  id: string,
  viewerId: string | null,
): Promise<MonitorStatus> {
  const row = await loadMonitor(id, viewerId);
  const state = readState(row.state);
  const alerts = publicAlerts(state.alerts);
  return {
    monitorId: row.id,
    checkedAt: row.checked_at?.toISOString() ?? null,
    nextCheckSeconds: env.safety.checkIntervalSeconds,
    activeAlerts: alerts.length,
    unacknowledged: alerts.filter((alert) => alert.acknowledgedAt === null).length,
    assessment: state.last?.assessment ?? null,
    limitations: state.last?.limitations ?? [],
    sources: state.last?.sources ?? [],
  };
}

export async function listMonitorAlerts(
  id: string,
  viewerId: string | null,
): Promise<{ checkedAt: string | null; alerts: SafetyAlert[] }> {
  const row = await loadMonitor(id, viewerId);
  return {
    checkedAt: row.checked_at?.toISOString() ?? null,
    alerts: publicAlerts(readState(row.state).alerts),
  };
}

export async function acknowledgeMonitorAlert(
  id: string,
  alertId: string,
  viewerId: string | null,
  now = new Date(),
): Promise<SafetyAlert> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<MonitorRow>(`${MONITOR_SQL} FOR UPDATE`, [id]);
    const state = readState(assertOwned(rows[0], viewerId).state);
    const result = acknowledgeAlert(state.alerts, alertId, now);
    if (!result) {
      throw HttpError.notFound('That alert is no longer active');
    }
    await client.query('UPDATE safety_monitors SET state = $1::jsonb WHERE id = $2', [
      JSON.stringify({ ...state, alerts: result.alerts }),
      id,
    ]);
    return publicAlert(result.alert);
  });
}

/** Stopping forgets everything the watch remembered. */
export async function stopMonitor(id: string, viewerId: string | null): Promise<void> {
  await loadMonitor(id, viewerId);
  await query('DELETE FROM safety_monitors WHERE id = $1', [id]);
}

/**
 * The last check, for a question asked in the chat. Null when no watch is
 * running or it belongs to someone else: the chat must work either way.
 */
export async function monitoringEvidence(
  id: string | undefined,
  viewerId: string | null,
): Promise<MonitoringEvidence | null> {
  if (!id) return null;
  try {
    const row = await loadMonitor(id, viewerId);
    const state = readState(row.state);
    if (!row.checked_at || !state.last) return null;
    return {
      checkedAt: row.checked_at.toISOString(),
      assessment: state.last.assessment,
      alerts: publicAlerts(state.alerts),
      limitations: state.last.limitations,
      boundary: state.last.boundary ?? null,
    };
  } catch (error) {
    if (!(error instanceof HttpError)) {
      logger.warn({ err: error }, 'The safety watch could not be read for a question');
    }
    return null;
  }
}
