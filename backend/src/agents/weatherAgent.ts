import {
  bulletinLinkFor,
  WAVE_THRESHOLDS_M,
  WIND_THRESHOLDS_KMH,
  type GeoPoint,
} from '@saagardrishti/shared';

import {
  emptyOutput,
  forecastDaysFor,
  formatIst,
  makeEvidence,
  windowFor,
  type Agent,
  type AgentContext,
  type AgentOutput,
} from './types';
import {
  fetchCoastalBulletins,
  fetchCyclonesWithFallback,
  fetchHighSeasForecast,
  fetchMarineForecast,
  fetchMoreStorms,
  fetchPortWarnings,
  fetchSeaAreaBulletins,
  fetchWeatherForecast,
  jtwcCurrent,
  outlookCoversUntil,
  outlookInUse,
  outlookWarningFor,
  sliceHours,
  stormBulletinInForce,
  withDistances,
  type MoreStorms,
} from '../datasources';
import { mergeCyclones } from '../services/cycloneIntelligence';
import { datedFreshness, jtwcFreshness, listFreshness } from '../services/sourceFreshness';
import { bulletinsFor, coastalBulletinCovers, highSeasAt } from '../services/bulletinStanding';
import { findNearestFeature } from '../services/geoService';
import { compassLabel, roundTo } from '../utils/geo';

/** The state whose coast this is, or null when that cannot be looked up. */
/** Storms, the outlook or a trip: the questions the extra cyclone reports are read for. */
const asksAboutStorms = (plan: AgentContext['plan']): boolean =>
  Boolean(plan.seaBasin) ||
  plan.fishingTrip !== undefined ||
  ['CHECK_CYCLONE', 'CHECK_FISHING_CONDITIONS', 'CHECK_OFFICIAL_WARNINGS'].some((capability) =>
    plan.capabilities.includes(capability as (typeof plan.capabilities)[number]),
  );

const coastAt = (location: GeoPoint): Promise<string | null> =>
  findNearestFeature(location).then(
    (feature) => feature?.properties.state ?? null,
    () => null,
  );

/** WMO weather codes 95-99 are thunderstorms. */
export const THUNDERSTORM_CODE = 95;

/**
 * Weather Agent.
 *
 * Combines modelled marine and atmospheric forecasts (Open-Meteo) with the
 * official IMD bulletins and cyclone track. The modelled figures give numbers
 * to reason with; the IMD bulletins are the authority a fisherman is actually
 * required to follow, so both are reported and the bulletin is never
 * paraphrased away.
 */
export const weatherAgent: Agent = {
  name: 'weather_agent',

  async run(context): Promise<AgentOutput> {
    if (!context.location) {
      // "Any low pressure in the Arabian Sea?" is about a sea, not a point.
      if (context.plan.seaBasin) return readSeaWide();
      return emptyOutput(
        'No position supplied, so no point forecast could be retrieved.',
        'skipped',
      );
    }

    const window = windowFor(context.plan);
    const forecastDays = forecastDaysFor(window);

    const moreStormsFor = asksAboutStorms(context.plan)
      ? fetchMoreStorms(context.location)
      : Promise.resolve(null);
    const [
      marineOutcome,
      weatherOutcome,
      cycloneOutcome,
      seaOutcome,
      coastalOutcome,
      portOutcome,
      openSea,
      coast,
    ] = await Promise.all([
      fetchMarineForecast(context.location, forecastDays),
      fetchWeatherForecast(context.location, forecastDays),
      fetchCyclonesWithFallback(context.location),
      fetchSeaAreaBulletins(),
      fetchCoastalBulletins(),
      fetchPortWarnings(),
      fetchHighSeasForecast(),
      coastAt(context.location),
    ]);
    // Read beside the forecasts, not after them; skipped for a question that
    // is not about storms or a trip, so that waves and zones are never held up.
    const more = await moreStormsFor;

    const output: AgentOutput = {
      findings: {},
      evidence: [],
      sources: [],
      status: 'ok',
      summary: '',
    };

    const degraded: string[] = [];

    // --- Marine conditions ---------------------------------------------------
    if (marineOutcome.ok) {
      const hours = sliceHours(marineOutcome.value.hours, window.fromIso, window.toIso);
      const scoped = { ...marineOutcome.value, hours };
      const waves = hours
        .map((hour) => hour.waveHeightM)
        .filter((value): value is number => value !== null);
      const maxWave = waves.length > 0 ? roundTo(Math.max(...waves), 2) : null;
      scoped.summary = {
        ...marineOutcome.value.summary,
        maxWaveHeightM: maxWave,
      };
      const swells = hours
        .map((hour) => hour.swellWaveHeightM)
        .filter((value): value is number => value !== null);
      scoped.summary.maxSwellHeightM = swells.length > 0 ? roundTo(Math.max(...swells), 2) : null;
      if (hours.length > 0) {
        output.findings.marine = scoped;
      } else {
        degraded.push(`the marine forecast does not cover ${window.label}`);
      }

      if (maxWave !== null) {
        const peak = hours.find((hour) => hour.waveHeightM === maxWave);
        const descriptor =
          maxWave >= WAVE_THRESHOLDS_M.rough
            ? 'rough to very rough'
            : maxWave >= WAVE_THRESHOLDS_M.moderate
              ? 'moderate to rough'
              : maxWave >= WAVE_THRESHOLDS_M.slight
                ? 'slight to moderate'
                : 'calm to slight';
        output.evidence.push(
          makeEvidence(
            'Peak significant wave height',
            `${maxWave.toFixed(1)} m (${descriptor})${peak ? ` around ${formatIst(peak.time)}` : ''}`,
            marineOutcome.source.id,
          ),
        );
      }
      output.sources.push(marineOutcome.source);
      if (marineOutcome.source.status === 'cached') {
        degraded.push('marine forecast is cached');
      }
    } else {
      output.sources.push(marineOutcome.source);
      degraded.push('marine forecast unavailable');
    }

    // --- Wind, rain, visibility ---------------------------------------------
    if (weatherOutcome.ok) {
      const hours = sliceHours(weatherOutcome.value.hours, window.fromIso, window.toIso);
      const gusts = hours
        .map((hour) => hour.windGustKmh)
        .filter((value): value is number => value !== null);
      const speeds = hours
        .map((hour) => hour.windSpeedKmh)
        .filter((value): value is number => value !== null);
      const rain = hours
        .map((hour) => hour.precipitationMm)
        .filter((value): value is number => value !== null);
      const visibility = hours
        .map((hour) => hour.visibilityM)
        .filter((value): value is number => value !== null);

      const maxGust = gusts.length > 0 ? roundTo(Math.max(...gusts), 1) : null;
      const maxSpeed = speeds.length > 0 ? roundTo(Math.max(...speeds), 1) : null;

      const scoped = {
        ...weatherOutcome.value,
        hours,
        summary: {
          maxWindSpeedKmh: maxSpeed,
          maxWindGustKmh: maxGust,
          totalPrecipitationMm:
            rain.length > 0
              ? roundTo(
                  rain.reduce((a, b) => a + b, 0),
                  1,
                )
              : null,
          minVisibilityM: visibility.length > 0 ? Math.min(...visibility) : null,
        },
      };
      if (hours.length > 0) {
        output.findings.weather = scoped;
      } else {
        degraded.push(`the wind forecast does not cover ${window.label}`);
      }

      const storm = hours.find((hour) => (hour.weatherCode ?? 0) >= THUNDERSTORM_CODE);
      if (storm) {
        output.evidence.push(
          makeEvidence(
            'Thunderstorm in the forecast',
            `from about ${formatIst(storm.time)} (forecast model, not observed lightning)`,
            weatherOutcome.source.id,
          ),
        );
      }

      if (maxSpeed !== null) {
        const peak = hours.find((hour) => hour.windSpeedKmh === maxSpeed);
        const direction =
          peak?.windDirectionDeg !== null && peak?.windDirectionDeg !== undefined
            ? ` from the ${compassLabel(peak.windDirectionDeg)}`
            : '';
        const strength =
          maxSpeed >= WIND_THRESHOLDS_KMH.gale
            ? ' — gale force'
            : maxSpeed >= WIND_THRESHOLDS_KMH.strong
              ? ' — strong'
              : '';
        output.evidence.push(
          makeEvidence(
            'Peak wind speed',
            `${maxSpeed.toFixed(0)} km/h${direction}${maxGust !== null ? `, gusting ${maxGust.toFixed(0)} km/h` : ''}${strength}`,
            weatherOutcome.source.id,
          ),
        );
      }
      output.sources.push(weatherOutcome.source);
      if (weatherOutcome.source.status === 'cached') {
        degraded.push('wind forecast is cached');
      }
    } else {
      output.sources.push(weatherOutcome.source);
      degraded.push('wind forecast unavailable');
    }

    // --- Cyclones ------------------------------------------------------------
    // IMD first; GDACS only when IMD is unavailable, and the answer says which.
    // JTWC and NASA can add a storm; their silence never means there is none.
    addCyclones(output, cycloneOutcome, more, context.location, degraded);
    addOutlook(output, more, coast, context.location);

    // --- Official bulletins --------------------------------------------------
    const listed = [seaOutcome, coastalOutcome, portOutcome].flatMap((outcome) =>
      outcome.ok ? outcome.value : [],
    );
    const leaves = new Date(Math.max(Date.now(), Date.parse(window.fromIso)));
    const bulletins = bulletinsFor(listed, coast, new Date());

    output.findings.bulletinsRead = coastalBulletinCovers(listed, coast, leaves);
    // An old copy says nothing about the warnings in force now.
    output.findings.portWarningsRead = portOutcome.ok && portOutcome.source.status === 'live';
    if (!output.findings.bulletinsRead) {
      output.findings.officialBulletin = bulletinLinkFor(coast);
    }
    if (coastalOutcome.ok && !output.findings.bulletinsRead) {
      degraded.push('no IMD coastal bulletin covers this coast and time');
    }
    if (bulletins.length > 0) {
      output.findings.bulletins = bulletins.slice(0, 8);
      for (const bulletin of bulletins.slice(0, 3)) {
        const text = bulletin.warning ?? bulletin.wind ?? bulletin.seaCondition;
        if (text) {
          output.evidence.push(
            makeEvidence(
              `IMD ${bulletin.kind.replace('_', ' ')} bulletin${bulletin.area ? ` (${bulletin.area})` : ''}`,
              text,
              'imd-marine-bulletin',
            ),
          );
        }
      }
    }

    // --- The open sea, which is not the coast --------------------------------
    // It can add a storm warning. `bulletinsRead` above never looks at it.
    output.sources.push(
      datedFreshness(
        openSea,
        ({ issuedAt, validFrom, validTo }) => ({
          ...(issuedAt ? { publishedAt: issuedAt } : {}),
          validFrom,
          validUntil: validTo,
        }),
        ({ validTo }) => Date.parse(validTo) > Date.now(),
        'expired',
      ),
    );
    const openSeaAt = (at: Date) =>
      openSea.ok && context.location ? highSeasAt(openSea.value, context.location, at) : null;
    const ahead = openSeaAt(leaves);
    const now = ahead ? null : openSeaAt(new Date());
    // It may not reach the day of the trip. A storm warning in it still matters.
    const reading = ahead ?? (now?.stormWarning ? { ...now, area: null } : null);
    if (reading) {
      output.findings.highSeas = reading;
      const { area, stormWarning, issuedAt, validTo } = reading;
      const times = `${issuedAt ? `issued ${formatIst(issuedAt)}` : 'time of issue not given'}, until ${formatIst(validTo)}`;
      output.evidence.push(
        makeEvidence(
          'Storm warning in the open-sea forecast',
          stormWarning ??
            `Nothing listed in this one (${times}). It is not for the coast and not an all-clear`,
          'imd-high-seas',
        ),
      );
      if (area) {
        output.evidence.push(
          makeEvidence(
            'Open sea, not the coast',
            `Wind ${area.wind} Waves ${area.waveHeight} Visibility ${area.visibility} (${times})`,
            'imd-high-seas',
          ),
        );
      }
    }

    for (const outcome of [seaOutcome, coastalOutcome, portOutcome]) {
      output.sources.push(outcome.source);
      if (!outcome.ok) {
        degraded.push('an IMD bulletin feed was unavailable');
      }
    }

    const haveCore = marineOutcome.ok || weatherOutcome.ok;
    output.status = !haveCore ? 'failed' : degraded.length > 0 ? 'degraded' : 'ok';
    output.summary = !haveCore
      ? 'No forecast source could be reached.'
      : degraded.length > 0
        ? `Retrieved conditions for ${window.label}; ${[...new Set(degraded)].join(', ')}.`
        : `Retrieved marine and atmospheric conditions for ${window.label}, plus official IMD bulletins.`;

    return output;
  },
};

type CycloneOutcome = Awaited<ReturnType<typeof fetchCyclonesWithFallback>>;

/**
 * Every storm report that was read, merged into one track per storm. `[]` is
 * set only when IMD or GDACS was read: JTWC, NASA or IMD's storm bulletin having
 * none says nothing (the bulletin exists only while a storm does).
 */
function addCyclones(
  output: AgentOutput,
  outcome: CycloneOutcome,
  more: MoreStorms | null,
  near: GeoPoint | null,
  degraded: string[],
): void {
  const now = new Date();
  const imdRead = outcome.primary.ok;
  const gdacsRead = !imdRead && outcome.used.ok;
  if (!imdRead) output.sources.push(listFreshness(outcome.primary));
  if (outcome.used.ok || !imdRead) output.sources.push(listFreshness(outcome.used));
  const bulletin =
    more?.bulletin.ok && stormBulletinInForce(more.bulletin.value, now)
      ? withDistances(more.bulletin.value.tracks, near)
      : [];
  const jtwc = more?.jtwc.tracks ?? [];
  const eonet = more?.eonet.ok ? more.eonet.value : [];
  if (more) {
    // Each with its own dates: a file still on a server is not a current one.
    const jtwcSource = jtwcFreshness(more.jtwc.outcomes, (track) => jtwcCurrent(track, now));
    output.sources.push(
      datedFreshness(
        more.bulletin,
        ({ issuedAt, validFrom, validTo }) => ({
          ...(issuedAt ? { publishedAt: issuedAt } : {}),
          validFrom,
          validUntil: validTo,
        }),
        (value) => stormBulletinInForce(value, now),
        'expired',
      ),
      ...(jtwcSource ? [jtwcSource] : []),
      listFreshness(more.eonet),
    );
  }
  const merged = mergeCyclones([
    ...(imdRead && outcome.primary.ok ? outcome.primary.value : []),
    ...bulletin,
    ...jtwc,
    ...(gdacsRead && outcome.used.ok ? outcome.used.value : []),
    ...eonet,
  ]);
  if (imdRead || gdacsRead || merged.length > 0) {
    output.findings.cyclones = merged;
    output.findings.cycloneSource = imdRead
      ? 'imd-cyclone'
      : bulletin.length > 0
        ? 'imd-storm-bulletin'
        : gdacsRead
          ? 'gdacs-cyclone'
          : 'supplementary';
  }
  if (!imdRead) {
    degraded.push(
      gdacsRead
        ? 'IMD cyclone feed unavailable, GDACS used instead'
        : 'IMD and GDACS cyclone feeds unavailable',
    );
  }
  for (const track of merged) {
    const latest = track.observed.at(-1) ?? track.forecast[0];
    const others = (track.reportedBy ?? []).slice(1).map((report) => report.issuedBy);
    output.evidence.push(
      makeEvidence(
        `Active system: ${track.name}`,
        `${latest?.category ?? 'system'}${
          track.nearestDistanceKm !== null
            ? `, nearest track point ~${track.nearestDistanceKm.toFixed(0)} km away`
            : ''
        }${others.length > 0 ? `; also reported by ${[...new Set(others)].join(', ')}` : ''}${
          track.spreadKm && track.spreadKm >= 50
            ? `; the reports place it up to ${track.spreadKm} km apart`
            : ''
        }`,
        track.sourceId ?? 'imd-cyclone',
      ),
    );
  }
}

/** IMD's outlook, while in use; and its warning, when it names this coast. */
function addOutlook(
  output: AgentOutput,
  more: MoreStorms | null,
  coast: string | null,
  at: GeoPoint | null = null,
): void {
  if (!more) return;
  output.sources.push(
    datedFreshness(
      more.outlook,
      (value) => ({ publishedAt: value.issuedAt, validUntil: outlookCoversUntil(value) }),
      (value) => outlookInUse(value) !== null,
    ),
  );
  const outlook = more.outlook.ok ? outlookInUse(more.outlook.value) : null;
  if (!outlook) {
    // Still on the server after its time: named as old, never read as current.
    if (more.outlook.ok) output.findings.outlookStale = { issuedAt: more.outlook.value.issuedAt };
    return;
  }
  output.findings.outlook = outlook;
  const warning = outlookWarningFor(outlook, coast, at);
  if (warning) {
    output.findings.outlookWarning = warning;
    output.evidence.push(
      makeEvidence(
        'IMD tropical outlook warning for this coast',
        `${warning} (issued ${formatIst(outlook.issuedAt)}; an outlook, not the coastal bulletin)`,
        'imd-outlook',
      ),
    );
  }
}

/** For a question about a whole sea: only the storm reports and IMD's outlook. */
async function readSeaWide(): Promise<AgentOutput> {
  const [cycloneOutcome, more] = await Promise.all([
    fetchCyclonesWithFallback(null),
    fetchMoreStorms(null),
  ]);
  const output: AgentOutput = {
    findings: {},
    evidence: [],
    sources: [],
    status: 'ok',
    summary: '',
  };
  const degraded: string[] = [];
  addCyclones(output, cycloneOutcome, more, null, degraded);
  addOutlook(output, more, null);
  if (!output.findings.outlook) degraded.push('IMD tropical outlook not read');
  output.status = degraded.length > 0 ? 'degraded' : 'ok';
  output.summary = `Read the storm reports and IMD's outlook for the sea as a whole${
    degraded.length > 0 ? `; ${degraded.join(', ')}` : ''
  }.`;
  return output;
}
