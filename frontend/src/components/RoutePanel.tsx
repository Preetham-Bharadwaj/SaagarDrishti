'use client';

import { PFZ_REACH_KM, zoneStanding, type TripAssessment } from '@saagardrishti/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

import { optionName, RouteCards } from './RouteCards';
import type { OfflineKit } from './SavedTripCard';
import { SpotLabels } from './SpotLabels';
import type { RoutePlanner } from '@/hooks/useRoutePlanner';
import { uiText } from '@/lib/i18n';
import type { RankedPfz } from '@/lib/pfzRanking';
import { spotLabel, whyText } from '@/lib/spotText';

/** What the panel shows unfolded: the way there, or the fishing zones. */
export type RouteView = 'route' | 'zones';

interface RoutePanelProps {
  rankedPfz: RankedPfz[];
  /** INCOIS could not be read: an empty list then says nothing about the sea. */
  pfzUnread: boolean;
  /** Whether there is a place to measure from. */
  hasPlace?: boolean;
  trip?: TripAssessment | null;
  selectedPfzId: string | null;
  onSelectPfz: (advisoryId: string, point: { latitude: number; longitude: number }) => void;
  planner: RoutePlanner;
  onNextBest: () => void;
  watching: boolean;
  onOpenWatch: () => void;
  locale?: string;
  /** What is unfolded, when whoever shows the panel decides that. */
  view?: RouteView | null;
  /** `byItself`: nobody tapped, the panel has something new to say. */
  onViewChange?: (view: RouteView | null, byItself?: boolean) => void;
  offline?: OfflineKit | null;
  /** Someone called for help. */
  emergency?: boolean;
}

/** Enough to choose from. Every other zone is one tap away. */
const FIRST_ZONES = 3;

export function RoutePanel(props: RoutePanelProps) {
  const {
    rankedPfz,
    pfzUnread,
    hasPlace = true,
    trip = null,
    selectedPfzId,
    onSelectPfz,
    planner,
    onNextBest,
    watching,
    onOpenWatch,
    locale = 'en',
    view,
    onViewChange,
    offline = null,
    emergency = false,
  } = props;

  const t = uiText(locale);
  const { assessment, chosen } = planner;

  // Starts folded: a list of zones is clutter until there is something to read
  // or to answer. It opens itself for a question, a problem, an update or a way
  // back to shore. The way out to a zone is told by that zone's own card first.
  const [ownView, setOwnView] = useState<RouteView | null>(null);
  const shown = view === undefined ? ownView : view;
  const setShown = useCallback(
    (next: RouteView | null, byItself = false) => {
      setOwnView(next);
      onViewChange?.(next, byItself);
    },
    [onViewChange],
  );
  const toZone = chosen?.destination.type === 'fishing_zone';
  const newest =
    planner.departures ?? planner.update ?? planner.problem ?? (toZone ? null : assessment);
  const seen = useRef<unknown>(null);
  useEffect(() => {
    // A route read back from the phone waits folded, marked as saved.
    if (newest && newest !== seen.current && !(planner.saved && newest === assessment)) {
      setShown('route', true);
    }
    seen.current = newest;
  }, [assessment, newest, planner.saved, setShown]);

  const [all, setAll] = useState(false);
  const current = rankedPfz.filter((zone) => zone.usable).length;
  // Every zone in India is in the list; only these are near anybody.
  const near = rankedPfz.filter(
    (zone) => zone.usable && zone.wayKm !== null && zone.wayKm <= PFZ_REACH_KM,
  );
  const listed = all ? rankedPfz : near.slice(0, FIRST_ZONES);
  const active =
    assessment !== null ||
    planner.departures !== null ||
    planner.problem !== null ||
    planner.loading;
  const routed = assessment !== null && planner.departures === null;
  const title =
    !routed || shown === 'zones'
      ? t('layerPfz')
      : planner.saved
        ? // Not "Zone 1": the numbers have been given out again since.
          planner.savedFrom
          ? t('routeSavedFrom', { name: planner.savedFrom })
          : t('routeSavedTrip')
        : assessment.mode === 'return'
          ? t('routeReturnTitle')
          : t('routeTo', { name: chosen ? optionName(chosen, t) : t('routeZoneWord') });

  // Beside a call for help a way that is being followed stays; a list of zones does not.
  if (emergency && !active) return null;

  return (
    <div
      {...(shown ? { 'data-map-cover': '' } : {})}
      // Folded it stays clear of the map's buttons. On a phone it opens from
      // below, so that the way itself stays in view.
      className={`absolute left-3 z-[1001] flex ${
        shown === null
          ? 'top-3 max-w-[calc(100%-5.5rem)] max-lg:top-2 max-lg:left-2 max-lg:max-w-[calc(100%-4.25rem)]'
          : 'top-3 max-h-[min(70%,34rem)] w-[21rem] max-w-[calc(100%-5.5rem)] max-lg:top-auto max-lg:right-3 max-lg:bottom-8 max-lg:max-h-[52%] max-lg:w-auto max-lg:max-w-none'
      }`}
    >
      <div
        className={`flex min-h-0 w-full flex-col overflow-hidden bg-surface shadow-float ${
          shown === null ? 'rounded-full' : 'rounded-2xl'
        }`}
      >
        <button
          type="button"
          onClick={() => setShown(shown ? null : active ? 'route' : 'zones')}
          aria-expanded={shown !== null}
          className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2 text-left max-lg:px-3 max-lg:py-1"
        >
          <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foam-100">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-ocean" aria-hidden />
            <span className="truncate">{title}</span>
            {shown === null && chosen?.plan ? (
              <span className="shrink-0 text-foam-300">
                · {chosen.plan.totalDistanceKm.toFixed(0)} km
                {planner.loading || (planner.trigger && !planner.saved) ? ' ⟳' : ''}
              </span>
            ) : active || current === 0 ? null : (
              // A count for the whole country is never put as if it were near.
              <span className="truncate font-normal text-muted">
                ·{' '}
                {near.length > 0
                  ? t('spotsNear', { n: near.length })
                  : t('spotsIndia', { n: current })}
              </span>
            )}
          </span>
          <span className="shrink-0 text-foam-300/60">{shown === null ? '▸' : '▾'}</span>
        </button>

        {shown === null ? null : (
          <div className="min-h-0 space-y-2 overflow-y-auto px-3 pb-3">
            {shown === 'route' ? (
              <>
                {active ? (
                  <RouteCards
                    planner={planner}
                    trip={toZone && trip?.zone?.id === chosen?.destination.id ? trip : null}
                    watching={watching}
                    onOpenWatch={onOpenWatch}
                    onShowOnMap={() => {
                      // On a phone the card covers the line it is about.
                      if (window.innerWidth < 640) setShown(null);
                    }}
                    locale={locale}
                    offline={offline}
                  />
                ) : null}
                {assessment?.mode === 'outbound' && near.length > 1 ? (
                  <button
                    type="button"
                    onClick={onNextBest}
                    className="min-h-11 w-full rounded-lg border border-abyss-600 bg-abyss-800 px-2 text-sm text-foam-100 transition hover:border-signal-lime/50"
                  >
                    {t('routeNextZone')}
                  </button>
                ) : null}
              </>
            ) : null}

            {offline?.pack && !offline.open ? (
              <button
                type="button"
                onClick={offline.onOpen}
                className="min-h-11 w-full rounded-lg border border-ocean/40 bg-ocean-soft px-3 text-sm font-semibold text-ocean-dark hover:border-ocean"
              >
                {t('offOpen')}
              </button>
            ) : null}

            {!planner.canPlan && !offline?.open ? (
              <p className="rounded-lg bg-abyss-800/40 px-2.5 py-2 text-xs text-foam-300">
                {t('routeShareLocation')}
              </p>
            ) : null}

            {shown !== 'zones' ? null : rankedPfz.length === 0 ? (
              <p className="rounded-lg bg-abyss-800/40 px-2.5 py-2 text-xs text-foam-300">
                {t(pfzUnread ? 'pfzUnread' : 'routeNoZones')}
              </p>
            ) : near.length === 0 && hasPlace ? (
              <p className="rounded-lg bg-abyss-800/40 px-2.5 py-2 text-xs text-foam-300">
                {t('spotsNoneNear')}
              </p>
            ) : null}

            {shown === 'zones' && listed.length > 0 ? (
              <ul className="space-y-1.5">
                {listed.map((zone) => {
                  const { id, geofenceWarning } = zone.advisory;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        disabled={!zone.usable}
                        onClick={() => onSelectPfz(id, zone.point)}
                        className={`w-full rounded-lg border px-2.5 py-2 text-left transition ${
                          geofenceWarning !== null
                            ? 'border-signal-coral/50 bg-signal-coral/5 hover:border-signal-coral/70'
                            : id === selectedPfzId
                              ? 'border-signal-teal/60 bg-signal-teal/10'
                              : 'border-abyss-700 bg-abyss-800/40 hover:border-abyss-600'
                        }`}
                      >
                        <span className="block text-sm font-semibold text-foam-100">
                          {spotLabel(zone, t)}
                        </span>
                        <span className="mt-1 block">
                          <SpotLabels zone={zone} standing={zoneStanding(trip, id)} t={t} />
                        </span>
                        {/* The reason, unless it would only say the tags and the distance again. */}
                        {geofenceWarning !== null || !zone.usable ? (
                          <span className="mt-1 block text-xs text-foam-300">
                            {whyText(zone, t, locale)}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {(shown === 'route' || !all) &&
            rankedPfz.length > (shown === 'route' ? 0 : listed.length) &&
            assessment?.mode !== 'return' ? (
              <button
                type="button"
                onClick={() => {
                  setAll(shown === 'zones');
                  setShown('zones');
                }}
                className="min-h-11 w-full rounded-lg border border-abyss-600 bg-abyss-800 px-2 text-sm text-foam-100 transition hover:border-signal-teal/60"
              >
                {t('viewAllSpots', { n: rankedPfz.length })}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
