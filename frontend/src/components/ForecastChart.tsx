'use client';

import type { GeoPoint } from '@saagardrishti/shared';
import { useEffect, useState } from 'react';

import * as api from '@/lib/api';
import { TRIP_TIMEZONE } from '@/lib/tripContext';

const CHART_WIDTH = 280;
const CHART_HEIGHT = 90;
const PADDING = { top: 6, right: 4, bottom: 16, left: 4 };

interface Series {
  label: string;
  color: string;
  unit: string;
  values: Array<number | null>;
}

/** Builds an SVG path string for one series, scaled into the plot area. */
function linePath(values: Array<number | null>, max: number, plotW: number, plotH: number): string {
  const present = values
    .map((value, index) => ({ value, index }))
    .filter((entry): entry is { value: number; index: number } => entry.value !== null);
  if (present.length < 2) {
    return '';
  }
  const step = plotW / Math.max(1, values.length - 1);
  return present
    .map(({ value, index }, order) => {
      const x = PADDING.left + index * step;
      const y = PADDING.top + plotH * (1 - (max === 0 ? 0 : value / max));
      return `${order === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function formatHour(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('en-IN', {
        timeZone: TRIP_TIMEZONE,
        weekday: 'short',
        hour: 'numeric',
        hour12: true,
      });
}

/**
 * A small inline time-series chart for one chat answer's forecast window —
 * wave height and wind speed, the two figures most people actually scan for.
 * Fetches `/marine/forecast` for the resolved point directly (the same real
 * endpoint the map and agents use); draws nothing invented — a gap in the
 * data is simply a gap in the line, never interpolated across as if measured.
 */
export function ForecastChart({
  point,
  window: asked = null,
}: {
  point: GeoPoint;
  /** The time the answer is for. Without it, the next two days. */
  window?: { fromIso: string; toIso: string } | null;
}) {
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'ok'; times: string[]; wave: Series; wind: Series }
  >({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });

    void (async () => {
      try {
        const from = Date.parse(asked?.fromIso ?? '');
        const to = Date.parse(asked?.toIso ?? '');
        const within = ({ time }: { time: string }): boolean =>
          Number.isNaN(from) || (Date.parse(time) >= from && Date.parse(time) <= to);
        const days = Number.isNaN(to) ? 2 : Math.ceil((to - Date.now()) / 86_400_000) + 1;
        const result = await api.getForecast(point, Math.min(7, Math.max(2, days)));
        if (cancelled) {
          return;
        }
        const marineHours = (result.marine?.hours ?? []).filter(within);
        const weatherHours = (result.weather?.hours ?? []).filter(within);
        if (marineHours.length === 0 && weatherHours.length === 0) {
          setState({
            status: 'error',
            message: 'No forecast could be read for the time that was asked about.',
          });
          return;
        }
        const times = (marineHours.length > 0 ? marineHours : weatherHours).map(
          (hour) => hour.time,
        );
        setState({
          status: 'ok',
          times,
          wave: {
            label: 'Wave height',
            color: '#22d3ee',
            unit: 'm',
            values: times.map(
              (time) => marineHours.find((hour) => hour.time === time)?.waveHeightM ?? null,
            ),
          },
          wind: {
            label: 'Wind speed',
            color: '#fbbf24',
            unit: 'km/h',
            values: times.map(
              (time) => weatherHours.find((hour) => hour.time === time)?.windSpeedKmh ?? null,
            ),
          },
        });
      } catch (error) {
        if (!cancelled) {
          setState({
            status: 'error',
            message: error instanceof Error ? error.message : 'Could not load the forecast chart.',
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // By value: callers pass a new object for the same place on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [point.latitude, point.longitude, asked?.fromIso, asked?.toIso]);

  if (state.status === 'loading') {
    return <p className="text-[11px] text-foam-300/50">Loading forecast chart…</p>;
  }
  if (state.status === 'error') {
    return <p className="text-[11px] text-foam-300/50">{state.message}</p>;
  }

  const plotW = CHART_WIDTH - PADDING.left - PADDING.right;
  const plotH = CHART_HEIGHT - PADDING.top - PADDING.bottom;
  const waveMax = Math.max(1, ...state.wave.values.filter((v): v is number => v !== null));
  const windMax = Math.max(1, ...state.wind.values.filter((v): v is number => v !== null));

  const first = state.times[0];
  const mid = state.times[Math.floor(state.times.length / 2)];
  const last = state.times[state.times.length - 1];

  return (
    <div className="space-y-1.5">
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="w-full"
        role="img"
        aria-label="Wave height and wind speed over the forecast window"
      >
        <line
          x1={PADDING.left}
          y1={PADDING.top + plotH}
          x2={CHART_WIDTH - PADDING.right}
          y2={PADDING.top + plotH}
          stroke="currentColor"
          className="text-abyss-700"
          strokeWidth="1"
        />
        <path
          d={linePath(state.wave.values, waveMax, plotW, plotH)}
          fill="none"
          stroke={state.wave.color}
          strokeWidth="1.5"
        />
        <path
          d={linePath(state.wind.values, windMax, plotW, plotH)}
          fill="none"
          stroke={state.wind.color}
          strokeWidth="1.5"
          strokeDasharray="3 2"
        />
        {first ? (
          <text x={PADDING.left} y={CHART_HEIGHT - 3} className="fill-foam-300/50" fontSize="7">
            {formatHour(first)}
          </text>
        ) : null}
        {mid ? (
          <text
            x={CHART_WIDTH / 2}
            y={CHART_HEIGHT - 3}
            textAnchor="middle"
            className="fill-foam-300/50"
            fontSize="7"
          >
            {formatHour(mid)}
          </text>
        ) : null}
        {last ? (
          <text
            x={CHART_WIDTH - PADDING.right}
            y={CHART_HEIGHT - 3}
            textAnchor="end"
            className="fill-foam-300/50"
            fontSize="7"
          >
            {formatHour(last)}
          </text>
        ) : null}
      </svg>
      <div className="flex flex-wrap gap-3 text-[10px] text-foam-300/60">
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-3 rounded-full" style={{ backgroundColor: state.wave.color }} />
          Wave height (max {waveMax.toFixed(1)} m)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-3 rounded-full" style={{ backgroundColor: state.wind.color }} />
          Wind speed (max {windMax.toFixed(0)} km/h)
        </span>
      </div>
    </div>
  );
}
