import type { UiKey } from '@/lib/i18n';

/**
 * The layer registry. `label` is the English name; `textKey` is the same
 * name in the interface's language — both live here so a new layer cannot be
 * added without deciding how it reads to a fisherman.
 */
export const MAP_LAYERS = [
  { id: 'features', label: 'Harbours', textKey: 'layerFeatures', color: '#123e50' },
  { id: 'pfz', label: 'Fishing zones', textKey: 'layerPfz', color: '#0b7f74' },
  { id: 'alerts', label: 'Alerts', textKey: 'layerAlerts', color: '#c93636' },
  { id: 'zones', label: 'Boundaries', textKey: 'layerZones', color: '#7c3aed' },
  { id: 'cyclones', label: 'Cyclone track', textKey: 'layerCyclones', color: '#c2410c' },
  { id: 'route', label: 'Route', textKey: 'layerRoute', color: '#1d4ed8' },
  { id: 'wind', label: 'Wind', textKey: 'cmpWind', color: '#0e7490' },
  { id: 'sst', label: 'Sea temp', textKey: 'layerSst', color: '#c2410c' },
  { id: 'currents', label: 'Currents', textKey: 'layerCurrents', color: '#0f766e' },
  { id: 'waves', label: 'Waves', textKey: 'layerWaves', color: '#2563eb' },
  { id: 'chlorophyll', label: 'Chlorophyll', textKey: 'layerChlorophyll', color: '#047857' },
  // User-reported and unverified; drawn in its own violet so it never reads as
  // an official layer. Off by default; answers about other boats switch it on.
  { id: 'community', label: 'Fishermen reports', textKey: 'layerCommunity', color: '#a21caf' },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  textKey: UiKey;
  color: string;
}>;

export type MapLayerId = (typeof MAP_LAYERS)[number]['id'];

/**
 * Pictures of the sea or the air. They colour the same water, so only one is
 * drawn at a time: switching one on switches the others off.
 */
export const SEA_LAYERS: readonly MapLayerId[] = [
  'wind',
  'waves',
  'sst',
  'currents',
  'chlorophyll',
];

/** `visible` with more layers on, keeping to one picture of the sea: the last asked for. */
export function withLayers(visible: readonly MapLayerId[], more: readonly MapLayerId[]) {
  const sea = [...more].reverse().find((layer) => SEA_LAYERS.includes(layer));
  const keep = (layer: MapLayerId): boolean => !sea || layer === sea || !SEA_LAYERS.includes(layer);
  return [...new Set([...visible, ...more])].filter(keep);
}

/** Never hidden by an answer: dangers, and the harbours to get back to. */
const ALWAYS: readonly MapLayerId[] = ['features', 'alerts', 'cyclones'];

/**
 * The layers an answer puts on the map: what it is about, the dangers, what
 * the fisherman switched on by hand and the trip already drawn. The rest goes,
 * so that a question about waves is not read through eighty fishing zones.
 * An answer that names no layer leaves the map as it is.
 */
export function layersForAnswer(
  visible: readonly MapLayerId[],
  wanted: readonly MapLayerId[],
  kept: readonly MapLayerId[],
): MapLayerId[] {
  if (wanted.length === 0) return [...visible];
  return withLayers([...ALWAYS, ...kept], wanted);
}

export const DEFAULT_VISIBLE_LAYERS: MapLayerId[] = [
  'features',
  'pfz',
  'alerts',
  'cyclones',
  'route',
];

export const ALERT_COLORS: Record<string, string> = {
  extreme: '#f43f5e',
  severe: '#fb7185',
  moderate: '#fbbf24',
  minor: '#a3e635',
  unknown: '#94a3b8',
};
