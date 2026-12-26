import {
  DEFAULT_SEARCH_RADIUS_KM,
  tripHour,
  type GeoPoint,
  type OceanComparison,
  type OceanField,
  type OceanFieldPoint,
  type OceanSnapshot,
  type SatellitePeriod,
  type TideReading,
} from '@saagardrishti/shared';

import {
  emptyOutput,
  forecastDaysFor,
  formatIst,
  makeEvidence,
  windowFor,
  type Agent,
  type AgentOutput,
  type TimeWindow,
} from './types';
import {
  buildSourceRef,
  CHLOROPHYLL_NEAR_KM,
  compareWithEarlierYears,
  fetchChlorophyll,
  fetchChlorophyllField,
  fetchMarineForecast,
  fetchTide,
  readingWithin,
  valueNear,
} from '../datasources';
import { sampleOceanField } from '../services/oceanFieldService';
import { bearingDeg, compassLabel, haversineKm, roundTo } from '../utils/geo';

/**
 * A fisherman's rough idea of "productive" water for the Indian coast: warm
 * but not at the very top of the range, with plankton in it. Used only to
 * ORDER real sampled points for a regional survey — never to invent a reading
 * at a point that wasn't actually sampled.
 */
const FAVOURABLE_SST_RANGE_C = { min: 26, max: 30 } as const;
const SURVEY_TOP_N = 3;

/** Above this, more chlorophyll is as likely to be river mud as more plankton. */
const CHLOROPHYLL_ENOUGH = 1;
/** Samples are tens of kilometres apart; a satellite cell nearer than this is "there". */
const SURVEY_MATCH_KM = 15;
/** From here on a reading near the coast is more likely mud than plankton. */
export const MUDDY_MG_M3 = 5;
/** Earlier years are worth waiting this long for, and no longer. */
const HISTORY_WAIT_MS = 24_000;

/** 0 for open-ocean blue water (0.1 mg/m³ or less), 1 from 1 mg/m³ up. */
function plankton(value: number): number {
  if (value >= MUDDY_MG_M3) return 0.4;
  return Math.max(0, Math.min(1, Math.log10(Math.min(value, CHLOROPHYLL_ENOUGH) / 0.1)));
}

function favourabilityScore({ sstC, waveHeightM, chlorophyllMgM3 }: OceanFieldPoint): number {
  const sstPenalty =
    sstC === null
      ? 2 // unknown counts against a point, but not as badly as a confirmed bad reading
      : sstC < FAVOURABLE_SST_RANGE_C.min
        ? FAVOURABLE_SST_RANGE_C.min - sstC
        : sstC > FAVOURABLE_SST_RANGE_C.max
          ? sstC - FAVOURABLE_SST_RANGE_C.max
          : 0;
  const wavePenalty = waveHeightM === null ? 0.5 : waveHeightM * 1.5;
  return 2 * plankton(chlorophyllMgM3 ?? 0.1) - sstPenalty - wavePenalty;
}

/** The survey's points, most favourable first. Ours, not an INCOIS order. */
export function rankSurvey(field: OceanField): OceanFieldPoint[] {
  return field.points
    .filter((point) => point.sstC !== null || point.waveHeightM !== null)
    .sort((a, b) => favourabilityScore(b) - favourabilityScore(a))
    .slice(0, SURVEY_TOP_N);
}

const shortDate = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T12:00:00Z`));

/** "satellite images, 4 Dec 2026 to 16 Dec 2026" */
export function satelliteDates({ from, to }: SatellitePeriod): string {
  return from === to
    ? `satellite image of ${shortDate(to)}`
    : `satellite images, ${shortDate(from)} to ${shortDate(to)}`;
}

/** The turns of the tide inside the time asked about, or else the next ones. */
export function tideLines(tide: TideReading, window: TimeWindow, now = new Date()): string[] {
  const ahead = tide.events.filter((event) => Date.parse(event.time) >= now.getTime());
  const inside = ahead.filter(
    (event) =>
      Date.parse(event.time) >= Date.parse(window.fromIso) &&
      Date.parse(event.time) <= Date.parse(window.toIso),
  );
  return (inside.length > 0 ? inside : ahead.slice(0, 2)).slice(0, 5).map((event) => {
    const height = `${Math.abs(event.heightM).toFixed(1)} m ${event.heightM < 0 ? 'below' : 'above'} mean sea level`;
    return `${event.kind === 'high' ? 'High' : 'Low'} tide about ${formatIst(event.time)} (${height}).`;
  });
}

type History = Awaited<ReturnType<typeof compareWithEarlierYears>>;

/** Both comparisons, or neither if the server is slow; it is asked again next time. */
async function earlierYears(location: GeoPoint): Promise<History[]> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<History[]>((resolve) => {
    timer = setTimeout(() => resolve([]), HISTORY_WAIT_MS);
  });
  return Promise.race([
    Promise.all([
      compareWithEarlierYears('chlorophyll', location),
      compareWithEarlierYears('sst', location),
    ]),
    late,
  ]).finally(() => clearTimeout(timer));
}

const digits = (measure: OceanComparison['measure']): number => (measure === 'sst' ? 1 : 2);

/** One measurement against earlier years, in words. States, never explains. */
export function describeComparison({ measure, unit, current, past }: OceanComparison): string {
  const what = measure === 'sst' ? 'Sea surface temperature' : 'Chlorophyll (plankton)';
  const show = (value: number): string => `${value.toFixed(digits(measure))} ${unit}`;
  const now = `${what} is ${show(current.value)} (${satelliteDates(current)}).`;
  if (past.length === 0) {
    return `${now} Earlier years could not be read to compare with.`;
  }
  const years = past.map((entry) => `${entry.year}: ${show(entry.value)}`).join(', ');
  if (past.length === 1) {
    return `${now} Only one earlier year could be read (${years}), too little to compare with.`;
  }
  const values = past.map((entry) => Number(entry.value.toFixed(digits(measure))));
  const value = Number(current.value.toFixed(digits(measure)));
  const verdict =
    value > Math.max(...values)
      ? 'higher than in'
      : value < Math.min(...values)
        ? 'lower than in'
        : 'within the range of';
  return `${now} That is ${verdict} the same weeks of earlier years (${years}).`;
}

/**
 * Chlorophyll bands used to describe productivity.
 *
 * INCOIS derives PFZ advisories from sea-surface-temperature and chlorophyll
 * fronts, so these bands are a readable summary of the same signal — but they
 * are a description of the measurement, never a fishing recommendation. Only
 * the PFZ Agent reports advisories, and only from INCOIS.
 */
const CHLOROPHYLL_BANDS = [
  { max: 0.1, label: 'very low — open-ocean water with little plankton' },
  { max: 0.3, label: 'low' },
  { max: 1.0, label: 'moderate — typical productive shelf water' },
  { max: 3.0, label: 'high — a productive bloom' },
  { max: Number.POSITIVE_INFINITY, label: 'very high — dense bloom, often near river outflow' },
] as const;

function describeChlorophyll(value: number): string {
  return CHLOROPHYLL_BANDS.find((band) => value < band.max)?.label ?? 'unclassified';
}

/**
 * Ocean Data Agent.
 *
 * Sea surface temperature comes from the marine model the Weather Agent
 * already fetched, so a combined question costs one upstream call rather than
 * two. Chlorophyll comes from NOAA's satellite images, with their dates; where
 * cloud hid the sea the field stays null and the answer says so.
 */
export const oceanDataAgent: Agent = {
  name: 'ocean_data_agent',

  async run(context): Promise<AgentOutput> {
    if (!context.location) {
      return emptyOutput('No position supplied, so no ocean readings could be taken.', 'skipped');
    }

    const output: AgentOutput = {
      findings: {},
      evidence: [],
      sources: [],
      status: 'ok',
      summary: '',
    };

    // Reuse the Weather Agent's marine fetch when the graph already ran it.
    let marine = context.findings.marine ?? null;
    if (!marine) {
      const outcome = await fetchMarineForecast(context.location, 2);
      if (outcome.ok) {
        marine = outcome.value;
        output.sources.push(outcome.source);
      } else {
        output.sources.push(outcome.source);
      }
    } else {
      output.sources.push({
        id: 'open-meteo-marine',
        name: 'Open-Meteo Marine Forecast',
        url: 'https://open-meteo.com/en/docs/marine-weather-api',
        status: 'live',
        retrievedAt: new Date().toISOString(),
        ageSeconds: 0,
      });
    }

    const temperatures =
      marine?.hours
        .map((hour) => hour.seaSurfaceTemperatureC)
        .filter((value): value is number => value !== null) ?? [];

    const sst =
      temperatures.length > 0
        ? roundTo(temperatures.reduce((a, b) => a + b, 0) / temperatures.length, 2)
        : null;

    // A crude front indicator: how much SST moves across the forecast window.
    const sstGradient =
      temperatures.length >= 2
        ? roundTo(Math.max(...temperatures) - Math.min(...temperatures), 2)
        : null;

    const window = windowFor(context.plan);
    const explaining = context.plan.capabilities.includes('ANALYZE_FISH_PRODUCTIVITY');
    // The satellite server can take twenty seconds. A question about the tide
    // does not wait for plankton it never asked about.
    const asked = context.plan.capabilities;
    const wantsPlankton =
      !asked.includes('CHECK_TIDES') ||
      context.plan.surveyRegion ||
      asked.some((name) => name.startsWith('ANALYZE_'));
    // Asked for beside the nearby reading, not after it: one after the other, a
    // slow satellite server used up the agent's time and the temperature was lost.
    const { location } = context;
    const surveying = context.plan.surveyRegion
      ? Promise.all([
          sampleOceanField(
            location,
            DEFAULT_SEARCH_RADIUS_KM,
            new Date(tripHour(window) ?? Date.now()),
          ),
          fetchChlorophyllField(location, DEFAULT_SEARCH_RADIUS_KM),
        ]).catch(() => null)
      : null;
    const [nearby, tide, history, surveyed] = await Promise.all([
      wantsPlankton ? fetchChlorophyll(context.location) : null,
      fetchTide(context.location, forecastDaysFor(window)),
      explaining ? earlierYears(context.location) : [],
      surveying,
    ]);
    const images = surveyed?.[1].ok ? surveyed[1].value : null;
    // One place has one figure: the close reading, or the wide one where only that came.
    const chlorophyll =
      nearby && images && nearby.source.status === 'unavailable'
        ? {
            ...readingWithin(images, location, haversineKm),
            source: surveyed?.[1].source ?? nearby.source,
          }
        : nearby;
    if (nearby) output.sources.push(nearby.source);
    output.sources.push(...history.map((entry) => entry.source));

    const comparisons = history.flatMap(({ comparison }) => (comparison ? [comparison] : []));
    if (explaining) output.findings.oceanHistory = comparisons;
    for (const comparison of comparisons) {
      output.evidence.push(
        makeEvidence(
          'Compared with earlier years',
          describeComparison(comparison),
          comparison.measure === 'sst' ? 'noaa-sst' : 'noaa-chlorophyll',
        ),
      );
    }

    // Honest even when it has nothing to report: say tide is unavailable
    // rather than silently never mentioning it.
    output.findings.tide = tide;
    output.sources.push(
      buildSourceRef({
        id: 'tide',
        status: tide.status,
        retrievedAt: tide.status === 'live' ? new Date() : null,
        note: tide.note,
      }),
    );
    for (const line of tideLines(tide, window)) {
      output.evidence.push(makeEvidence('Tide estimate', line, 'tide'));
    }
    if (tide.status === 'unavailable') {
      output.evidence.push(makeEvidence('Tide', tide.note, 'tide'));
    }

    const parts: string[] = [];
    if (sst !== null) {
      parts.push(`Sea surface temperature averages ${sst.toFixed(1)} °C over the window`);
      output.evidence.push(
        makeEvidence(
          'Sea surface temperature',
          `${sst.toFixed(1)} °C (window mean)`,
          'open-meteo-marine',
        ),
      );
    }
    if (sstGradient !== null && sstGradient >= 1) {
      parts.push(
        `temperature varies by ${sstGradient.toFixed(1)} °C across the window, which can indicate a thermal front`,
      );
      output.evidence.push(
        makeEvidence(
          'SST variation',
          `${sstGradient.toFixed(1)} °C across the window`,
          'open-meteo-marine',
        ),
      );
    }
    if (chlorophyll && chlorophyll.value !== null) {
      const band = describeChlorophyll(chlorophyll.value);
      const when = chlorophyll.from ? `; ${satelliteDates(chlorophyll.from)}` : '';
      parts.push(
        `chlorophyll-a within about ${CHLOROPHYLL_NEAR_KM} km is ${chlorophyll.value.toFixed(2)} mg/m³ (${band}${when})`,
      );
      output.evidence.push(
        makeEvidence(
          'Chlorophyll-a',
          `${chlorophyll.value.toFixed(2)} mg/m³ — ${band}${when}`,
          chlorophyll.source.id,
        ),
      );
    }

    const snapshot: OceanSnapshot = {
      location: context.location,
      seaSurfaceTemperatureC: sst,
      chlorophyllMgM3: chlorophyll?.value ?? null,
      chlorophyllFrom: chlorophyll?.from ?? null,
      ...(chlorophyll?.value === null && chlorophyll.source.status === 'unavailable'
        ? { chlorophyllUnread: true }
        : {}),
      sstGradientCPerDeg: sstGradient,
      interpretation:
        parts.length === 0
          ? 'No ocean readings were available for this position.'
          : `${parts.join('; ')}.`,
    };

    output.findings.ocean = snapshot;

    // --- "Which regions/areas..." — survey a spread of real sampled points --
    if (surveying) {
      if (surveyed) {
        const [sampled, satellite] = surveyed;
        output.sources.push(satellite.source);
        const field: OceanField = {
          ...sampled,
          ...(images && images.cells.length > 0
            ? { chlorophyllFrom: { from: images.from, to: images.to, images: images.images } }
            : {}),
          ...(satellite.ok ? {} : { chlorophyllUnread: true }),
          points: sampled.points.map((entry) => ({
            ...entry,
            chlorophyllMgM3:
              haversineKm(location, entry.point) < 1
                ? (chlorophyll?.value ?? null)
                : images
                  ? valueNear(images, entry.point, SURVEY_MATCH_KM, haversineKm)
                  : null,
          })),
        };
        output.findings.oceanSurvey = field;
        output.sources.push({
          id: 'open-meteo-marine',
          name: 'Open-Meteo Marine Forecast',
          url: 'https://open-meteo.com/en/docs/marine-weather-api',
          status: 'live',
          retrievedAt: new Date().toISOString(),
          ageSeconds: 0,
        });

        for (const sample of rankSurvey(field)) {
          const distance = roundTo(haversineKm(context.location, sample.point), 1);
          const bearing = compassLabel(bearingDeg(context.location, sample.point));
          const sstText = sample.sstC === null ? 'SST unknown' : `SST ${sample.sstC.toFixed(1)} °C`;
          const waveText =
            sample.waveHeightM === null
              ? 'wave unknown'
              : `waves ${sample.waveHeightM.toFixed(1)} m`;
          output.evidence.push(
            makeEvidence(
              'Favourable sampled point',
              `${distance} km to the ${bearing} — ${sstText}, ${waveText}, chlorophyll ${
                sample.chlorophyllMgM3 == null
                  ? 'not seen'
                  : `${sample.chlorophyllMgM3.toFixed(2)} mg/m³`
              }`,
              'open-meteo-marine',
            ),
          );
        }

        if (field.points.length === 0) {
          output.evidence.push(
            makeEvidence(
              'Regional survey',
              'No sea points could be sampled around this position (land mask or upstream unavailable).',
              'open-meteo-marine',
            ),
          );
        }

        output.evidence.push(
          makeEvidence(
            'Regional chlorophyll',
            field.chlorophyllFrom
              ? `Read from ${satelliteDates(field.chlorophyllFrom)}.`
              : field.chlorophyllUnread
                ? 'The satellite images could not be reached.'
                : 'Cloud covered this area in the latest satellite images.',
            'noaa-chlorophyll',
          ),
        );
      } else {
        output.evidence.push(
          makeEvidence(
            'Regional survey',
            'Could not sample nearby points for this question.',
            'open-meteo-marine',
          ),
        );
      }
    }

    const missing: string[] = [];
    if (sst === null) {
      missing.push('sea surface temperature');
    }
    if (chlorophyll?.value === null) {
      missing.push('chlorophyll');
    }

    if (missing.length === 2) {
      output.status = 'failed';
      output.summary = 'Neither sea surface temperature nor chlorophyll could be retrieved.';
    } else if (missing.length === 1) {
      output.status = 'degraded';
      output.summary = `Retrieved ocean readings; ${missing[0]} was not available.`;
    } else {
      output.summary = 'Retrieved sea surface temperature and chlorophyll readings.';
    }

    return output;
  },
};

export { describeChlorophyll };
