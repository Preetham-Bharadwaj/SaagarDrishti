import type { UiKey } from '@/lib/i18n';

/**
 * The layer registry. `label` is the English name; `textKey` is the same
 * name in the interface's language — both live here so a new layer cannot be
 * added without deciding how it reads to a fisherman.
 */
export const MAP_LAYERS = [
  { id: 'features', label: 'Harbours', textKey: 'layerFeatures', color: '#38bdf8' },
  { id: 'pfz', label: 'Fishing zones', textKey: 'layerPfz', color: '#a3e635' },
  { id: 'alerts', label: 'Alerts', textKey: 'layerAlerts', color: '#fb7185' },
  { id: 'zones', label: 'Boundaries', textKey: 'layerZones', color: '#c084fc' },
  { id: 'cyclones', label: 'Cyclone track', textKey: 'layerCyclones', color: '#f97316' },
  { id: 'route', label: 'Route', textKey: 'layerRoute', color: '#22d3ee' },
  { id: 'sst', label: 'Sea temp', textKey: 'layerSst', color: '#fb923c' },
  { id: 'currents', label: 'Currents', textKey: 'layerCurrents', color: '#5eead4' },
  { id: 'waves', label: 'Waves', textKey: 'layerWaves', color: '#60a5fa' },
  { id: 'chlorophyll', label: 'Chlorophyll', textKey: 'layerChlorophyll', color: '#34d399' },
  // User-reported and unverified; drawn in its own violet so it never reads as
  // an official layer. Off by default; answers about other boats switch it on.
  { id: 'community', label: 'Fishermen reports', textKey: 'layerCommunity', color: '#e879f9' },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  textKey: UiKey;
  color: string;
}>;

export type MapLayerId = (typeof MAP_LAYERS)[number]['id'];

export const DEFAULT_VISIBLE_LAYERS: MapLayerId[] = [
  'features',
  'pfz',
  'alerts',
  'cyclones',
  'route',
];

export const ZONE_COLORS: Record<string, string> = {
  eez: '#c084fc',
  territorial_waters: '#60a5fa',
  contiguous_zone: '#818cf8',
  international_boundary: '#fb7185',
  restricted_area: '#f97316',
  marine_protected_area: '#34d399',
};

export const ALERT_COLORS: Record<string, string> = {
  extreme: '#f43f5e',
  severe: '#fb7185',
  moderate: '#fbbf24',
  minor: '#a3e635',
  unknown: '#94a3b8',
};
