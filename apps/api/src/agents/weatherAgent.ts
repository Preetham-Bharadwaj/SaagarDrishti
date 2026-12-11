import { WAVE_THRESHOLDS_M, WIND_THRESHOLDS_KMH } from '@saagardrishti/shared';

import {
  emptyOutput,
  formatIst,
  makeEvidence,
  resolveWindow,
  type Agent,
  type AgentOutput,
} from './types';
import {
  fetchCoastalBulletins,
  fetchCycloneTracks,
  fetchMarineForecast,
  fetchPortWarnings,
  fetchSeaAreaBulletins,
  fetchWeatherForecast,
  sliceHours,
} from '../datasources';
import { compassLabel, roundTo } from '../utils/geo';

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
      return emptyOutput(
        'No position supplied, so no point forecast could be retrieved.',
        'skipped',
      );
    }

    const window = resolveWindow(context.plan.timeframe);
    const forecastDays = context.plan.timeframe === 'coming_days' ? 4 : 3;

    const [marineOutcome, weatherOutcome, cycloneOutcome, seaOutcome, coastalOutcome, portOutcome] =
      await Promise.all([
        fetchMarineForecast(context.location, forecastDays),
        fetchWeatherForecast(context.location, forecastDays),
        fetchCycloneTracks(context.location),
        fetchSeaAreaBulletins(),
        fetchCoastalBulletins(),
        fetchPortWarnings(),
      ]);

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
        maxWaveHeightM: maxWave ?? marineOutcome.value.summary.maxWaveHeightM,
      };
      output.findings.marine = scoped;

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

      output.findings.weather = {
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
    if (cycloneOutcome.ok) {
      output.findings.cyclones = cycloneOutcome.value;
      output.sources.push(cycloneOutcome.source);
      for (const track of cycloneOutcome.value) {
        const latest = track.observed.at(-1) ?? track.forecast[0];
        output.evidence.push(
          makeEvidence(
            `Active system: ${track.name}`,
            `${latest?.category ?? 'system'}${
              track.nearestDistanceKm !== null
                ? `, nearest track point ~${track.nearestDistanceKm.toFixed(0)} km away`
                : ''
            }`,
            cycloneOutcome.source.id,
          ),
        );
      }
    } else {
      output.sources.push(cycloneOutcome.source);
      degraded.push('IMD cyclone feed unavailable');
    }

    // --- Official bulletins --------------------------------------------------
    const bulletins = [
      ...(seaOutcome.ok ? seaOutcome.value : []),
      ...(coastalOutcome.ok ? coastalOutcome.value : []),
      ...(portOutcome.ok ? portOutcome.value : []),
    ];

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
