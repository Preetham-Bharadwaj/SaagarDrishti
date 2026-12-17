'use client';

import type {
  CoastalFeature,
  CommunityLayer,
  CycloneTrack,
  GeoPoint,
  MarineAlert,
  OceanField,
  PfzAdvisory,
  RouteOption,
  SafetyAlert,
  SafetyMapFeature,
} from '@saagardrishti/shared';
import dynamic from 'next/dynamic';
import { useState } from 'react';

import { LayerToggles } from './LayerToggles';
import type { MapLayerId } from './mapLayers';
import { RoutePanel } from './RoutePanel';
import type { RoutePlanner } from '@/hooks/useRoutePlanner';
import type { ZoneGeometry } from '@/lib/api';
import { uiText } from '@/lib/i18n';
import type { RankedPfz } from '@/lib/pfzRanking';

interface MapPanelProps {
  features: CoastalFeature[];
  userLocation: GeoPoint | null;
  /** GPS error of `userLocation`; null when it is not a measurement. */
  accuracyM?: number | null;
  safetyAlerts?: SafetyAlert[];
  safetyFeatures?: SafetyMapFeature[];
  /** Where to centre when the answer is about somewhere the user is not. */
  viewPoint?: GeoPoint | null;
  locationIsAssumed: boolean;
  assumedLocationLabel: string | null;
  searchRadiusKm: number;
  pfz: PfzAdvisory[];
  rankedPfz: RankedPfz[];
  pfzUnread: boolean;
  selectedPfzId: string | null;
  onSelectPfz: (advisoryId: string, point: GeoPoint) => void;
  alerts: MarineAlert[];
  zones: ZoneGeometry[];
  cyclones: CycloneTrack[];
  oceanField: OceanField | null;
  planner: RoutePlanner;
  onNextBest: () => void;
  /** The safety watch runs, so changes on the route are noticed. */
  watching: boolean;
  onOpenWatch: () => void;
  visibleLayers: MapLayerId[];
  onToggleLayer: (layer: MapLayerId) => void;
  isLoading: boolean;
  error: string | null;
  /** Interface language, for the chart's own labels. */
  locale?: string;
  onRequestLocation?: () => void;
  community?: CommunityLayer | null;
  communityFailed?: boolean;
  onWithdrawReport?: (reportId: string) => void;
}

const NO_OPTIONS: RouteOption[] = [];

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
    accuracyM = null,
    safetyAlerts = [],
    safetyFeatures = [],
    viewPoint = null,
    locationIsAssumed,
    assumedLocationLabel,
    searchRadiusKm,
    pfz,
    rankedPfz,
    pfzUnread,
    selectedPfzId,
    onSelectPfz,
    alerts,
    zones,
    cyclones,
    oceanField,
    planner,
    onNextBest,
    watching,
    onOpenWatch,
    visibleLayers,
    onToggleLayer,
    isLoading,
    error,
    locale = 'en',
    onRequestLocation,
    community,
    communityFailed,
    onWithdrawReport,
  } = props;
  const t = uiText(locale);
  // Layers switch on by themselves when an answer needs them (see page.tsx),
  // so the toggles stay folded away until someone wants them.
  const [layersOpen, setLayersOpen] = useState(false);

  const counts: Partial<Record<MapLayerId, number>> = {
    features: features.length,
    pfz: pfz.length,
    alerts: alerts.length,
    zones: zones.length,
    cyclones: cyclones.length,
    route: planner.assessment?.options.filter((option) => option.plan).length ?? 0,
    // Only once read: before then the count is unknown, not zero.
    ...(community
      ? {
          community:
            community.reports.length +
            community.activity.reduce((sum, cell) => sum + cell.participatingVessels, 0),
        }
      : {}),
  };

  return (
    <section className="relative flex h-full min-h-0 flex-col border-abyss-800 lg:border-l">
      {/* Loading says itself with a moving line, needing no translation. */}
      {isLoading ? (
        <span className="absolute inset-x-0 top-0 z-[1001] block h-0.5 overflow-hidden" aria-hidden>
          <span className="block h-full w-1/3 animate-map-loading bg-signal-teal/80" />
        </span>
      ) : null}

      {error ? (
        <div className="border-b border-signal-coral/30 bg-signal-coral/10 px-4 py-2 text-xs text-signal-coral">
          {error}
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <MarineMap
          features={features}
          userLocation={userLocation}
          accuracyM={accuracyM}
          safetyAlerts={safetyAlerts}
          safetyFeatures={safetyFeatures}
          viewPoint={viewPoint}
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
          routeOptions={planner.assessment?.options ?? NO_OPTIONS}
          chosenRoute={planner.chosen}
          routeDoubtful={planner.saved || planner.trigger !== null}
          onChooseRoute={planner.choose}
          visibleLayers={visibleLayers}
          locale={locale}
          {...(onRequestLocation ? { onRequestLocation } : {})}
          community={community ?? null}
          communityFailed={communityFailed ?? false}
          {...(onWithdrawReport ? { onWithdrawReport } : {})}
        />
        <button
          type="button"
          onClick={() => setLayersOpen((open) => !open)}
          aria-expanded={layersOpen}
          aria-label={t('mapLayers')}
          title={t('mapLayers')}
          className="map-control-button absolute top-[172px] right-[10px] z-[1000]"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-6 w-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <path d="m12 3 9 5-9 5-9-5 9-5Z" strokeLinejoin="round" />
            <path d="m3 13 9 5 9-5" strokeLinejoin="round" />
          </svg>
        </button>
        {layersOpen ? (
          <div className="absolute inset-x-0 bottom-0 z-[1001] border-t border-abyss-700 bg-abyss-900/95 px-3 py-2 backdrop-blur">
            <LayerToggles
              visible={visibleLayers}
              counts={counts}
              onToggle={onToggleLayer}
              locale={locale}
            />
          </div>
        ) : null}
        <RoutePanel
          locale={locale}
          rankedPfz={rankedPfz}
          pfzUnread={pfzUnread}
          selectedPfzId={selectedPfzId}
          onSelectPfz={onSelectPfz}
          planner={planner}
          onNextBest={onNextBest}
          watching={watching}
          onOpenWatch={onOpenWatch}
        />
      </div>
    </section>
  );
}
