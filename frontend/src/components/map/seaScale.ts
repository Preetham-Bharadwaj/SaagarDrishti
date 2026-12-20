/**
 * Chlorophyll-a: a NASA satellite picture, not figures.
 *
 * Ocean colour only exists as gappy satellite swaths, so it is drawn as the
 * picture it is. Source: NASA EOSDIS GIBS, VIIRS/NOAA-20 (configurable). It has
 * its own pane so that nothing done to the basemap changes its colours.
 */
const CHL_DEFAULT = 'VIIRS_NOAA20_Chlorophyll_a';
export const CHL_LAYER = process.env.NEXT_PUBLIC_GIBS_CHLOROPHYLL_LAYER ?? CHL_DEFAULT;
/** NASA's own colour scale for that picture; another layer may use another one. */
export const CHL_LEGEND =
  CHL_LAYER === CHL_DEFAULT
    ? 'https://gibs.earthdata.nasa.gov/legends/VIIRS_Chlorophyll_H.svg'
    : null;

/** Most recent day satellite ocean colour is reliably published (UTC, with lag). */
export function chlorophyllDate(): string {
  return new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
}

/** Colour steps of the sampled layers, used by the map and by its key alike. */
export const SEA_SCALE = {
  // Yellow to red: warm water is not a danger, and not a promise of fish.
  sst: {
    unit: '°C',
    stops: [22, 25, 28, 31],
    colors: ['#2563eb', '#0891b2', '#d97706', '#c2410c'],
  },
  waves: { unit: 'm', stops: [0, 1.25, 2.5], colors: ['#2563eb', '#b45309', '#be123c'] },
  currents: { unit: 'km/h', stops: [0, 2, 4], colors: ['#0f766e', '#6d28d9', '#be123c'] },
  wind: {
    unit: 'km/h',
    stops: [0, 20, 40, 62],
    colors: ['#0e7490', '#2563eb', '#b45309', '#be123c'],
  },
} as const;
export type SampledLayer = keyof typeof SEA_SCALE;

export function seaColor(layer: SampledLayer, value: number): string {
  const { stops, colors } = SEA_SCALE[layer];
  let step = 0;
  stops.forEach((stop, index) => {
    if (value >= stop) step = index;
  });
  return colors[step] as string;
}
