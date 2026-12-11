'use client';

import type {
  CoastalFeature,
  CycloneTrack,
  GeoPoint,
  MarineAlert,
  OceanField,
  PfzAdvisory,
  RoutePlan,
} from '@saagardrishti/shared';
import dynamic from 'next/dynamic';

import { LayerToggles } from './LayerToggles';
import type { MapLayerId } from './mapLayers';
import { RoutePanel } from './RoutePanel';
import type { ZoneGeometry } from '@/lib/api';
import type { RankedPfz } from '@/lib/pfzRanking';

interface MapPanelProps {
  features: CoastalFeature[];
  userLocation: GeoPoint | null;
  locationIsAssumed: boolean;
  assumedLocationLabel: string | null;
  searchRadiusKm: number;
  pfz: PfzAdvisory[];
  rankedPfz: RankedPfz[];
  selectedPfzId: string | null;
  onSelectPfz: (advisoryId: string, point: GeoPoint) => void;
  alerts: MarineAlert[];
  zones: ZoneGeometry[];
  cyclones: CycloneTrack[];
  oceanField: OceanField | null;
  route: RoutePlan | null;
  interactiveRoute: RoutePlan | null;
  routeLoading: boolean;
  routeError: string | null;
  onNextBest: () => void;
  onClearRoute: () => void;
  preferCalm: boolean;
  onToggleCalm: (next: boolean) => void;
  visibleLayers: MapLayerId[];
  onToggleLayer: (layer: MapLayerId) => void;
  isLoading: boolean;
  error: string | null;
  /** Interface language, for the chart's own labels. */
  locale?: string;
}

/** Leaflet touches `window` on import, so the map loads only in the browser. */
const MarineMap = dynamic(() => import('./MarineMap'), {
  ssr: false,
  loading: () => <MapPlaceholder message="Loading chart…" />,
});

function MapPlaceholder({ message }: { message: string }) {
  return (
    <div className="flex h-full w-full items-center justify-center bg-abyss-900">
      <p className="text-sm text-foam-300/70">{message}</p>
    </div>
  );
}

export function MapPanel(props: MapPanelProps) {
  const {
    features,
    userLocation,
    locationIsAssumed,
    assumedLocationLabel,
    searchRadiusKm,
    pfz,
    rankedPfz,
    selectedPfzId,
    onSelectPfz,
    alerts,
    zones,
    cyclones,
    oceanField,
    route,
    interactiveRoute,
    routeLoading,
    routeError,
    onNextBest,
    onClearRoute,
    preferCalm,
    onToggleCalm,
    visibleLayers,
    onToggleLayer,
    isLoading,
    error,
    locale = 'en',
  } = props;

  const counts: Partial<Record<MapLayerId, number>> = {
    features: features.length,
    pfz: pfz.length,
    alerts: alerts.length,
    zones: zones.length,
    cyclones: cyclones.length,
    route: interactiveRoute || route ? 1 : 0,
  };

  return (
    <section className="relative flex h-full min-h-0 flex-col border-abyss-800 lg:border-l">
      {/*
        No title above the chart. "Coastal chart" named the obvious — the map
        fills the panel — and the count beside it repeated the Harbours chip.
        The layer bar is the only chrome the map needs, and it says what each
        layer is and how much of it there is.
      */}
      <div className="relative shrink-0 border-b border-abyss-800 bg-abyss-900/40 px-3 py-2">
        <LayerToggles
          visible={visibleLayers}
          counts={counts}
          onToggle={onToggleLayer}
          locale={locale}
        />
        {/* Loading says itself with a moving line rather than a word, so it
            needs no translation and takes no room from the map. */}
        {isLoading ? (
          <span className="absolute inset-x-0 bottom-0 block h-px overflow-hidden" aria-hidden>
            <span className="block h-full w-1/3 animate-map-loading bg-signal-teal/70" />
          </span>
        ) : null}
      </div>

      {error ? (
        <div className="border-b border-signal-coral/30 bg-signal-coral/10 px-4 py-2 text-xs text-signal-coral">
          {error}
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1">
        <MarineMap
          features={features}
          userLocation={userLocation}
          locationIsAssumed={locationIsAssumed}
          assumedLocationLabel={assumedLocationLabel}
          searchRadiusKm={searchRadiusKm}
          pfz={pfz}
          rankedPfz={rankedPfz}
          selectedPfzId={selectedPfzId}
          onSelectPfz={onSelectPfz}
          alerts={alerts}
          zones={zones}
          cyclones={cyclones}
          oceanField={oceanField}
          route={route}
          interactiveRoute={interactiveRoute}
          visibleLayers={visibleLayers}
        />
        <RoutePanel
          locale={locale}
          rankedPfz={rankedPfz}
          selectedPfzId={selectedPfzId}
          onSelectPfz={onSelectPfz}
          route={interactiveRoute}
          routeLoading={routeLoading}
          routeError={routeError}
          onNextBest={onNextBest}
          onClearRoute={onClearRoute}
          preferCalm={preferCalm}
          onToggleCalm={onToggleCalm}
          canRoute={userLocation !== null}
        />
      </div>

      {route && !interactiveRoute && route.caveats.length > 0 ? (
        <div className="shrink-0 space-y-1 border-t border-signal-amber/30 bg-signal-amber/5 px-4 py-2">
          {route.caveats.map((caveat) => (
            <p key={caveat} className="text-[11px] text-signal-amber/90">
              ⚠ {caveat}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}
