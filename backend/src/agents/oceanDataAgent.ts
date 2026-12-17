import {
  DEFAULT_SEARCH_RADIUS_KM,
  type OceanField,
  type OceanSnapshot,
} from '@saagardrishti/shared';

import { emptyOutput, makeEvidence, type Agent, type AgentOutput } from './types';
import { fetchChlorophyll, fetchMarineForecast, fetchTide } from '../datasources';
import { sampleOceanField } from '../services/oceanFieldService';
import { bearingDeg, compassLabel, haversineKm, roundTo } from '../utils/geo';

/**
 * A fisherman's rough idea of "productive" water for the Indian coast: warm
 * but not at the very top of the range, which tends to track chlorophyll
 * fronts reasonably well without needing chlorophyll data to say so. Used
 * only to ORDER real sampled points for a regional survey — never to invent
 * a reading at a point that wasn't actually sampled.
 */
const FAVOURABLE_SST_RANGE_C = { min: 26, max: 30 } as const;
const SURVEY_TOP_N = 3;

function favourabilityScore(sstC: number | null, waveHeightM: number | null): number {
  const sstPenalty =
    sstC === null
      ? 2 // unknown counts against a point, but not as badly as a confirmed bad reading
      : sstC < FAVOURABLE_SST_RANGE_C.min
        ? FAVOURABLE_SST_RANGE_C.min - sstC
        : sstC > FAVOURABLE_SST_RANGE_C.max
          ? sstC - FAVOURABLE_SST_RANGE_C.max
          : 0;
  const wavePenalty = waveHeightM === null ? 0.5 : waveHeightM * 1.5;
  return -(sstPenalty + wavePenalty);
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
 * two. Chlorophyll comes from a configured ocean-colour dataset; where none is
 * configured the field stays null and the answer says so.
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

    const chlorophyll = await fetchChlorophyll(context.location);
    output.sources.push(chlorophyll.source);

    // Honest even when it has nothing to report: say tide is unavailable
    // rather than silently never mentioning it (see datasources/tide.ts).
    const tide = await fetchTide(context.location);
    output.findings.tide = tide;
    output.evidence.push(makeEvidence('Tide', tide.note, 'tide'));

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
    if (chlorophyll.value !== null) {
      const band = describeChlorophyll(chlorophyll.value);
      parts.push(`chlorophyll-a is ${chlorophyll.value.toFixed(2)} mg/m³ (${band})`);
      output.evidence.push(
        makeEvidence(
          'Chlorophyll-a',
          `${chlorophyll.value.toFixed(2)} mg/m³ — ${band}`,
          chlorophyll.source.id,
        ),
      );
    }

    const snapshot: OceanSnapshot = {
      location: context.location,
      seaSurfaceTemperatureC: sst,
      chlorophyllMgM3: chlorophyll.value,
      sstGradientCPerDeg: sstGradient,
      interpretation:
        parts.length === 0
          ? 'No ocean readings were available for this position.'
          : `${parts.join('; ')}.`,
    };

    output.findings.ocean = snapshot;

    // --- "Which regions/areas..." — survey a spread of real sampled points --
    if (context.plan.surveyRegion) {
      try {
        const field: OceanField = await sampleOceanField(
          context.location,
          DEFAULT_SEARCH_RADIUS_KM,
        );
        output.findings.oceanSurvey = field;
        output.sources.push({
          id: 'open-meteo-marine',
          name: 'Open-Meteo Marine Forecast',
          url: 'https://open-meteo.com/en/docs/marine-weather-api',
          status: 'live',
          retrievedAt: new Date().toISOString(),
          ageSeconds: 0,
        });

        const ranked = [...field.points].sort(
          (a, b) =>
            favourabilityScore(b.sstC, b.waveHeightM) - favourabilityScore(a.sstC, a.waveHeightM),
        );

        for (const sample of ranked.slice(0, SURVEY_TOP_N)) {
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
              `${distance} km to the ${bearing} — ${sstText}, ${waveText}`,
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

        // Chlorophyll has no verified regional (multi-point) source — only a
        // point reading, and only when INCOIS ERDDAP is configured. Say so
        // rather than silently surveying SST/waves and leaving chlorophyll
        // out with no explanation.
        output.evidence.push(
          makeEvidence(
            'Regional chlorophyll',
            'Not available — no verified source supports a regional chlorophyll scan; only a single-point reading is possible, and that needs INCOIS_ERDDAP_BASE configured.',
            'incois-erddap',
          ),
        );
      } catch (error) {
        output.evidence.push(
          makeEvidence(
            'Regional survey',
            'Could not sample nearby points for this question.',
            'open-meteo-marine',
          ),
        );
        void error;
      }
    }

    const missing: string[] = [];
    if (sst === null) {
      missing.push('sea surface temperature');
    }
    if (chlorophyll.value === null) {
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
