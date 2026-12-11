'use client';

import type { RoutePlan } from '@saagardrishti/shared';
// The mandatory disclaimer reaches the UI as a plain string on the route, so
// matching it by identity is how the panel knows which caveat to translate.
// The rest are generated per route (grid size, what was avoided) and are
// shown as the API worded them rather than guessed at.
import { SAFETY_DISCLAIMER } from '@saagardrishti/shared';
import { useEffect, useRef, useState } from 'react';

import { uiText, type Translate, type UiKey } from '@/lib/i18n';
import type { PressureLevel, RankedPfz } from '@/lib/pfzRanking';

interface RoutePanelProps {
  rankedPfz: RankedPfz[];
  selectedPfzId: string | null;
  onSelectPfz: (advisoryId: string, point: { latitude: number; longitude: number }) => void;
  route: RoutePlan | null;
  routeLoading: boolean;
  routeError: string | null;
  onNextBest: () => void;
  onClearRoute: () => void;
  preferCalm: boolean;
  onToggleCalm: (next: boolean) => void;
  canRoute: boolean;
  locale?: string;
}

const PRESSURE_COLOR: Record<PressureLevel, string> = {
  low: '#a3e635',
  medium: '#fbbf24',
  high: '#fb7185',
};
const PRESSURE_FILL: Record<PressureLevel, number> = { low: 1, medium: 2, high: 3 };

/** How many ranked zones to list — the nearest/most reachable, not every advisory. */
const SHOWN_ZONES = 8;

const RISK_STYLE: Record<string, { color: string; textKey: UiKey }> = {
  low: { color: '#a3e635', textKey: 'seasCalm' },
  moderate: { color: '#fbbf24', textKey: 'seasModerate' },
  high: { color: '#f97316', textKey: 'seasRough' },
  severe: { color: '#fb7185', textKey: 'seasSevere' },
  unknown: { color: '#94a3b8', textKey: 'seasUnknown' },
};

/** The crowd-pressure bucket's own label — a model estimate, so marked as one. */
const PRESSURE_TEXT: Record<PressureLevel, UiKey> = {
  high: 'pressureBusy',
  medium: 'pressureModerate',
  low: 'pressureQuiet',
};

const WHY_TEXT: Record<RankedPfz['whyKind'], UiKey> = {
  avoid: 'pfzWhyAvoid',
  closestQuiet: 'pfzWhyClosestQuiet',
  bestBalance: 'pfzWhyBestBalance',
  quieterAlt: 'pfzWhyQuieterAlt',
  alternative: 'pfzWhyAlternative',
};

/**
 * The zone's one-line reason, in the user's language.
 *
 * `zone.why` is the same sentence in English; it is kept for the exported
 * report, which is a document rather than a screen.
 */
function whyText(zone: RankedPfz, t: Translate): string {
  if (zone.whyKind === 'avoid') {
    // The warning text itself comes from the API's geofence check and is not
    // ours to translate — quoting it unchanged is the honest option.
    return t('pfzWhyAvoid', { w: zone.advisory.geofenceWarning ?? '' });
  }
  const distance =
    zone.distanceKm === null
      ? t('distanceUnknown')
      : t('distanceAway', { d: zone.distanceKm.toFixed(0) });
  return t(WHY_TEXT[zone.whyKind], { d: distance });
}

/** Three-segment "crowd pressure" meter — a labelled estimate, not a boat count. */
function PressureMeter({ level, label }: { level: PressureLevel; label: string }) {
  const fill = PRESSURE_FILL[level];
  return (
    <span className="inline-flex items-center gap-0.5" title={label}>
      {[1, 2, 3].map((segment) => (
        <span
          key={segment}
          className="h-2.5 w-1.5 rounded-sm"
          style={{
            backgroundColor: segment <= fill ? PRESSURE_COLOR[level] : 'rgb(255 255 255 / 0.12)',
          }}
        />
      ))}
    </span>
  );
}

export function RoutePanel(props: RoutePanelProps) {
  const {
    rankedPfz,
    selectedPfzId,
    onSelectPfz,
    route,
    routeLoading,
    routeError,
    onNextBest,
    onClearRoute,
    preferCalm,
    onToggleCalm,
    canRoute,
    locale = 'en',
  } = props;

  const t = uiText(locale);

  // Starts collapsed — a full zone list is clutter before the user has any
  // location or route context. Opens itself the moment a route is actually
  // planned (manually or auto-routed from a chat answer), since that is the
  // one moment the panel has something worth interrupting the map for.
  const [collapsed, setCollapsed] = useState(true);
  const previousRoute = useRef<RoutePlan | null>(null);
  useEffect(() => {
    if (route && route !== previousRoute.current) {
      setCollapsed(false);
    }
    previousRoute.current = route;
  }, [route]);

  const hasZones = rankedPfz.length > 0;
  const risk = route ? (RISK_STYLE[route.risk] ?? RISK_STYLE.unknown) : null;

  return (
    <div className="pointer-events-auto absolute top-3 left-3 z-[1000] w-[18rem] max-w-[calc(100%-1.5rem)]">
      <div className="overflow-hidden rounded-xl border border-abyss-700 bg-abyss-900/92 shadow-xl backdrop-blur-sm">
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
        >
          <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foam-100">
            <span className="h-2 w-2 shrink-0 rounded-full bg-signal-lime" aria-hidden />
            <span className="shrink-0">{t('layerPfz')}</span>
            {collapsed && route && risk ? (
              <span className="truncate text-foam-300/60">
                · {t('routeRouted')}, {route.totalDistanceKm.toFixed(0)} km, {t(risk.textKey)}
              </span>
            ) : collapsed && hasZones ? (
              <span className="truncate text-foam-300/60">
                · {t('routeNearbyTap', { n: rankedPfz.length })}
              </span>
            ) : hasZones ? (
              <span className="text-foam-300/50">· {rankedPfz.length}</span>
            ) : null}
          </span>
          <span className="shrink-0 text-foam-300/60">{collapsed ? '▸' : '▾'}</span>
        </button>

        {collapsed ? null : (
          <div className="max-h-[min(60vh,28rem)] space-y-2 overflow-y-auto px-3 pb-3">
            {/* Shortest vs calmest */}
            <div className="flex items-center gap-1 rounded-lg bg-abyss-800/60 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onToggleCalm(false)}
                className={`flex-1 rounded-md px-2 py-1 transition ${
                  !preferCalm
                    ? 'bg-abyss-700 text-foam-100'
                    : 'text-foam-300/60 hover:text-foam-100'
                }`}
              >
                {t('routeShortest')}
              </button>
              <button
                type="button"
                onClick={() => onToggleCalm(true)}
                className={`flex-1 rounded-md px-2 py-1 transition ${
                  preferCalm ? 'bg-abyss-700 text-foam-100' : 'text-foam-300/60 hover:text-foam-100'
                }`}
              >
                {t('routeCalmest')}
              </button>
            </div>

            {routeLoading ? (
              <p className="text-[11px] text-signal-teal">{t('routePlanning')}</p>
            ) : null}
            {routeError ? (
              <p className="rounded-lg border border-signal-coral/30 bg-signal-coral/10 px-2.5 py-2 text-[11px] text-signal-coral">
                {routeError}
              </p>
            ) : null}

            {/* Planned-route summary — kept at the top so it is not buried under the zone list. */}
            {route && risk ? (
              <div className="space-y-2 rounded-lg border border-signal-teal/30 bg-abyss-800/50 px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foam-100">
                    {t('routeTo', { name: route.destinationName ?? t('routeZoneWord') })}
                  </span>
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[9px] font-medium"
                    style={{ backgroundColor: `${risk.color}22`, color: risk.color }}
                  >
                    {t(risk.textKey)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 text-center">
                  <Metric
                    label={t('metricDistance')}
                    value={`${route.totalDistanceKm.toFixed(0)} km`}
                  />
                  <Metric
                    label={t('metricEta')}
                    value={
                      route.estimatedHours !== null ? `${route.estimatedHours.toFixed(1)} h` : '—'
                    }
                  />
                  <Metric label={t('metricMaxWave')} value={maxWave(route)} />
                </div>
                {route.avoided.length > 0 ? (
                  <p className="text-[10px] text-foam-300/55">
                    {t('routeAvoids')}: {route.avoided.join('; ')}
                  </p>
                ) : null}
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={onNextBest}
                    className="flex-1 rounded-md border border-abyss-600 bg-abyss-800 px-2 py-1 text-[11px] text-foam-100 transition hover:border-signal-lime/50"
                  >
                    {t('routeNextZone')}
                  </button>
                  <button
                    type="button"
                    onClick={onClearRoute}
                    className="rounded-md border border-abyss-700 px-2 py-1 text-[11px] text-foam-300/70 transition hover:text-foam-100"
                  >
                    {t('clear')}
                  </button>
                </div>
                {route.caveats.slice(0, 2).map((caveat) => (
                  <p key={caveat} className="text-[10px] leading-snug text-signal-amber/80">
                    ⚠ {caveat === SAFETY_DISCLAIMER ? t('safetyDisclaimer') : caveat}
                  </p>
                ))}
              </div>
            ) : null}

            {!canRoute ? (
              <p className="rounded-lg bg-abyss-800/40 px-2.5 py-2 text-[11px] text-foam-300/70">
                {t('routeShareLocation')}
              </p>
            ) : null}

            {!hasZones ? (
              <p className="rounded-lg bg-abyss-800/40 px-2.5 py-2 text-[11px] text-foam-300/70">
                {t('routeNoZones')}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {rankedPfz.slice(0, SHOWN_ZONES).map((zone) => {
                  const selected = zone.advisory.id === selectedPfzId;
                  const avoid = zone.advisory.geofenceWarning !== null;
                  return (
                    <li key={zone.advisory.id}>
                      <button
                        type="button"
                        onClick={() => onSelectPfz(zone.advisory.id, zone.point)}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left transition ${
                          avoid
                            ? 'border-signal-coral/50 bg-signal-coral/5 hover:border-signal-coral/70'
                            : selected
                              ? 'border-signal-teal/60 bg-signal-teal/10'
                              : zone.recommended
                                ? 'border-signal-lime/40 bg-signal-lime/5 hover:border-signal-lime/60'
                                : 'border-abyss-700 bg-abyss-800/40 hover:border-abyss-600'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-foam-100">
                            {avoid ? (
                              <span className="text-signal-coral">⚠</span>
                            ) : zone.recommended ? (
                              <span className="text-signal-lime">★</span>
                            ) : (
                              <span className="text-foam-300/50">{zone.rank}</span>
                            )}
                            {t('layerPfz')} {zone.rank}
                            {avoid ? (
                              <span className="rounded-full bg-signal-coral/15 px-1.5 py-0.5 text-[9px] font-medium text-signal-coral">
                                {t('pfzAvoidBadge')}
                              </span>
                            ) : zone.recommended ? (
                              <span className="rounded-full bg-signal-lime/15 px-1.5 py-0.5 text-[9px] font-medium text-signal-lime">
                                {t('pfzRecommended')}
                              </span>
                            ) : null}
                          </span>
                          <PressureMeter
                            level={zone.pressure.level}
                            label={t(PRESSURE_TEXT[zone.pressure.level])}
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-foam-300/70">{whyText(zone, t)}</p>
                        <p className="mt-0.5 text-[10px] text-foam-300/45">
                          {t(PRESSURE_TEXT[zone.pressure.level])}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {rankedPfz.length > SHOWN_ZONES ? (
              <p className="px-0.5 text-[10px] text-foam-300/45">
                {t('routeShowing', { k: SHOWN_ZONES, n: rankedPfz.length })}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-abyss-900/60 py-1">
      <p className="text-[9px] tracking-wide text-foam-300/50 uppercase">{label}</p>
      <p className="text-[11px] font-semibold text-foam-100">{value}</p>
    </div>
  );
}

function maxWave(route: RoutePlan): string {
  const waves = route.legs
    .map((leg) => leg.maxWaveHeightM)
    .filter((value): value is number => value !== null);
  return waves.length > 0 ? `${Math.max(...waves).toFixed(1)} m` : '—';
}
