/**
 * The picture under everything. Three views, none needing a key or a payment.
 *
 * `marine` is EOX "Terrain Light": white land, no roads to
 * speak of until close in, and the real shape of the sea bed, which a filter
 * turns from slate to blue (`.tiles-marine`). EOX asks only for attribution.
 * Its label layer is not used: it draws an unnamed line through the sea that
 * a fisherman could take for a limit. Our own harbours carry the names.
 *
 * `standard` (the default) is OpenStreetMap, for streets and villages. Its volunteer server
 * suits light use; a deployed app with real traffic must point
 * NEXT_PUBLIC_MAP_TILE_URL at a provider with a usage agreement:
 *
 *   NEXT_PUBLIC_MAP_TILE_URL=https://{s}.example.com/{z}/{x}/{y}.png?key=YOUR_KEY
 *   NEXT_PUBLIC_MAP_TILE_ATTRIBUTION=&copy; OpenStreetMap contributors
 *   NEXT_PUBLIC_MAP_TILE_SUBDOMAINS=a,b,c,d
 *   NEXT_PUBLIC_MAP_TILE_PREWASHED=true   (tiles that are already quiet)
 *
 * `satellite` is the 2016 edition of EOxCloudless, the one under CC BY 4.0.
 * Later editions forbid commercial use.
 *
 * None of them is a nautical chart, and the layers panel says so.
 */
export const BASEMAPS = ['standard', 'marine', 'satellite'] as const;
export type BasemapId = (typeof BASEMAPS)[number];

const EOX = 'https://tiles.maps.eox.at/wmts/1.0.0';
const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
export const SUBDOMAINS = process.env.NEXT_PUBLIC_MAP_TILE_SUBDOMAINS?.split(',')
  .map((entry) => entry.trim())
  .filter((entry) => entry.length > 0);

export const TILES: Readonly<
  Record<BasemapId, { url: string; attribution: string; className: string; maxNativeZoom: number }>
> = {
  marine: {
    url: `${EOX}/terrain-light_3857/default/g/{z}/{y}/{x}.jpg`,
    attribution: `<a href="https://maps.eox.at">Terrain Light</a>: data ${OSM} and <a href="https://maps.eox.at/#data">others</a>, rendering &copy; <a href="https://eox.at">EOX</a>`,
    className: 'tiles-marine',
    maxNativeZoom: 14,
  },
  standard: {
    url: process.env.NEXT_PUBLIC_MAP_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: process.env.NEXT_PUBLIC_MAP_TILE_ATTRIBUTION ?? `${OSM} contributors`,
    className: process.env.NEXT_PUBLIC_MAP_TILE_PREWASHED === 'true' ? '' : 'tiles-standard',
    maxNativeZoom: 18,
  },
  satellite: {
    url: `${EOX}/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg`,
    attribution:
      '<a href="https://cloudless.eox.at">EOxCloudless</a> by EOX (contains modified Copernicus Sentinel data 2016), <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>',
    className: 'tiles-satellite',
    maxNativeZoom: 14,
  },
};
