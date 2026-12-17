'use client';

import { useEffect, useRef, useState } from 'react';

import { optionName, RouteCards } from './RouteCards';
import type { RoutePlanner } from '@/hooks/useRoutePlanner';
import { uiText, type Translate, type UiKey } from '@/lib/i18n';
import type { PressureLevel, RankedPfz } from '@/lib/pfzRanking';

interface RoutePanelProps {
  rankedPfz: RankedPfz[];
  /** INCOIS could not be read: an empty list then says nothing about the sea. */
  pfzUnread: boolean;
  selectedPfzId: string | null;
  onSelectPfz: (advisoryId: string, point: { latitude: number; longitude: number }) => void;
  planner: RoutePlanner;
  onNextBest: () => void;
  watching: boolean;
  onOpenWatch: () => void;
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

/** The crowd-pressure bucket's own label — a model estimate, so marked as one. */
const PRESSURE_TEXT: Record<PressureLevel, UiKey> = {
  high: 'pressureBusy',
  medium: 'pressureModerate',
  low: 'pressureQuiet',
};

const WHY_TEXT: Record<RankedPfz['whyKind'], UiKey> = {
  old: 'pfzWhyOld',
  far: 'pfzWhyFar',
  unchecked: 'pfzWhyUnchecked',
  avoid: 'pfzWhyAvoid',
  rough: 'pfzWhyRough',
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
    pfzUnread,
    selectedPfzId,
    onSelectPfz,
    planner,
    onNextBest,
    watching,
    onOpenWatch,
    locale = 'en',
  } = props;

  const t = uiText(locale);

  const { assessment, chosen, preferCalm } = planner;

  // Starts collapsed: a full zone list is clutter before the user has any
  // route context. Opens itself when there is something to read or answer.
  const [collapsed, setCollapsed] = useState(true);
  const newest = planner.departures ?? planner.update ?? planner.problem ?? assessment;
  const seen = useRef<unknown>(null);
  useEffect(() => {
    // A route read back from the phone waits folded, marked as saved.
    if (newest && newest !== seen.current && !(planner.saved && newest === assessment)) {
      setCollapsed(false);
    }
    seen.current = newest;
  }, [assessment, newest, planner.saved]);

  const hasZones = rankedPfz.length > 0;
  const title =
    assessment === null || planner.departures !== null
      ? t('layerPfz')
      : assessment.mode === 'return'
        ? t('routeReturnTitle')
        : t('routeTo', { name: chosen ? optionName(chosen, t) : t('routeZoneWord') });
  const active = assessment !== null || planner.departures !== null || planner.problem !== null;

  return (
    <div className="pointer-events-auto absolute top-3 left-3 z-[1000] flex max-h-[calc(100%-1.5rem)] w-[20rem] max-w-[calc(100%-1.5rem)]">
      <div className="flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-abyss-700 bg-abyss-900/92 shadow-xl backdrop-blur-sm">
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="flex w-full items-center justify-between gap-2 min-h-11 px-3 py-2 text-left"
        >
          <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foam-100">
            <span className="h-2 w-2 shrink-0 rounded-full bg-signal-lime" aria-hidden />
            <span className="truncate">{title}</span>
            {collapsed && chosen?.plan ? (
              <span className="shrink-0 text-foam-300">
                · {chosen.plan.totalDistanceKm.toFixed(0)} km
                {planner.trigger || planner.saved ? ' ⟳' : ''}
              </span>
            ) : active ? null : collapsed && hasZones ? (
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
          <div className="min-h-0 space-y-2 overflow-y-auto px-3 pb-3">
            {/* Shortest vs calmest */}
            <div className="flex items-center gap-1 rounded-lg bg-abyss-800/60 p-0.5 text-sm">
              <button
                type="button"
                onClick={() => planner.setPreferCalm(false)}
                className={`flex-1 min-h-11 rounded-md px-2 transition ${
                  !preferCalm
                    ? 'bg-abyss-700 text-foam-100'
                    : 'text-foam-300/60 hover:text-foam-100'
                }`}
              >
                {t('routeShortest')}
              </button>
              <button
                type="button"
                onClick={() => planner.setPreferCalm(true)}
                className={`flex-1 min-h-11 rounded-md px-2 transition ${
                  preferCalm ? 'bg-abyss-700 text-foam-100' : 'text-foam-300/60 hover:text-foam-100'
                }`}
              >
                {t('routeCalmest')}
              </button>
            </div>

            {active || planner.loading ? (
              <RouteCards
                planner={planner}
                watching={watching}
                onOpenWatch={onOpenWatch}
                onShowOnMap={() => {
                  // On a phone the card covers the line it is about.
                  if (window.innerWidth < 640) setCollapsed(true);
                }}
                locale={locale}
              />
            ) : null}
            {assessment?.mode === 'outbound' && rankedPfz.length > 1 ? (
              <button
                type="button"
                onClick={onNextBest}
                className="min-h-11 w-full rounded-lg border border-abyss-600 bg-abyss-800 px-2 text-sm text-foam-100 transition hover:border-signal-lime/50"
              >
                {t('routeNextZone')}
              </button>
            ) : null}

            {!planner.canPlan ? (
              <p className="rounded-lg bg-abyss-800/40 px-2.5 py-2 text-[11px] text-foam-300/70">
                {t('routeShareLocation')}
              </p>
            ) : null}

            {assessment?.mode === 'return' ? null : !hasZones ? (
              <p className="rounded-lg bg-abyss-800/40 px-2.5 py-2 text-[11px] text-foam-300/70">
                {t(pfzUnread ? 'pfzUnread' : 'routeNoZones')}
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
                        disabled={!zone.usable}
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
                            {zone.usable ? null : (
                              <span className="rounded-full bg-signal-amber/15 px-1.5 py-0.5 text-[9px] font-medium text-signal-amber">
                                {t('pfzOldBadge')}
                              </span>
                            )}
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

            {rankedPfz.length > SHOWN_ZONES && assessment?.mode !== 'return' ? (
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
