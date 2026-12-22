import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { GeoPoint, LocationCategory, LocationVerification } from '@saagardrishti/shared';

import { foldName } from './placeNames';
import { haversineKm } from '../utils/geo';

/**
 * Every coastal place the app knows by name, put together from three files:
 *
 *   coastal_places.json      towns of 3,000 people and more within 15 km (GeoNames)
 *   coastal_locations.json   smaller places on the shore, islands, creeks,
 *                            beaches and ports (GeoNames, Wikidata)
 *   coastal_osm.json         OpenStreetMap: what it adds, and which of the
 *                            others it confirms. A file of its own for its licence.
 *
 * Read once and kept in memory: a name is looked up in every question, and a
 * trip to a hosted database for it would cost more than the search. The same
 * records go into PostGIS through `db/importLocations.ts`.
 */

export interface RegistryPlace {
  /** The source's own id: "geonames:1265154", "wikidata:Q7425788", "osm:n123". */
  id: string;
  name: string;
  state: string;
  district: string;
  category: LocationCategory;
  lat: number;
  lon: number;
  population: number;
  coastKm: number | null;
  names: string[];
  updated: string | null;
  verification: LocationVerification;
}

export interface Region {
  id: number;
  name: string;
  kind: 'state' | 'district';
  state: string;
  names: string[];
}

export interface CoastalDistrict {
  id: string;
  name: string;
  state: string;
  lat: number;
  lon: number;
  updated: string | null;
}

export interface LocationSource {
  name: string;
  licence: string;
  url: (id: string) => string;
  /** How far a point may be from the place it stands for. */
  precisionM: number;
}

export const LOCATION_SOURCES: Readonly<Record<string, LocationSource>> = {
  /** The harbours the app has had from the start (`seeds/001_coastal_features.sql`). */
  app: {
    name: 'SaagarDrishti harbour list',
    licence: 'Part of this project; positions approximate',
    url: () => 'backend/seeds/001_coastal_features.sql',
    precisionM: 1_000,
  },
  geonames: {
    name: 'GeoNames',
    licence: 'CC BY 4.0',
    url: (id) => `https://www.geonames.org/${id}`,
    precisionM: 2_000,
  },
  wikidata: {
    name: 'Wikidata',
    licence: 'CC0 1.0',
    url: (id) => `https://www.wikidata.org/wiki/${id}`,
    precisionM: 2_000,
  },
  osm: {
    name: 'OpenStreetMap contributors',
    licence: 'ODbL 1.0',
    url: (id) =>
      `https://www.openstreetmap.org/${{ n: 'node', w: 'way', r: 'relation' }[id[0] ?? 'n']}/${id.slice(1)}`,
    precisionM: 500,
  },
};

export function sourceOf(id: string): LocationSource & { id: string; page: string } {
  const [source = '', own = ''] = id.split(':');
  const known = LOCATION_SOURCES[source];
  if (!known) throw new Error(`Unknown location source: ${source}`);
  return { ...known, id: source, page: known.url(own) };
}

const DATA = resolve(__dirname, '../../seeds/data');
const read = <T>(file: string): T => JSON.parse(readFileSync(resolve(DATA, file), 'utf8')) as T;

const TOWN_POPULATION = 20_000;
/** The same port in two lists. */
const SAME_PORT_KM = 5;

export const pointOf = (place: { lat: number; lon: number }): GeoPoint => ({
  latitude: place.lat,
  longitude: place.lon,
});

type Stored = Omit<RegistryPlace, 'verification'>;
interface OldPlace {
  id: number;
  name: string;
  state: string;
  district: string;
  lat: number;
  lon: number;
  population: number;
  coastKm: number;
  names: string[];
}

export interface Registry {
  places: RegistryPlace[];
  regions: Region[];
  districts: CoastalDistrict[];
}

/**
 * GeoNames files these two under the state around them. Both are regions of the
 * Union Territory of Puducherry, far from the town of that name.
 */
const FILED_WRONG: Readonly<Record<string, { state: string; district: string }>> = {
  'geonames:1264403': { state: 'Puducherry', district: 'Mahe' },
  'geonames:1252795': { state: 'Puducherry', district: 'Yanam' },
};

/** GeoNames still has the older name of one, and writes others two ways. */
const districtName = (name: string): string =>
  name
    .replace(/\s+district$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^Tirunelveli Kattabo$/, 'Tirunelveli');

/** Wikidata has V.O. Chidambaranar Port 32 km down the coast from Thoothukudi, where it is. */
const MISPLACED: ReadonlySet<string> = new Set(['wikidata:Q12988613']);

let loaded: Registry | null = null;

export function locationRegistry(): Registry {
  if (loaded) return loaded;
  const towns = read<{ places: OldPlace[]; regions: Region[] }>('coastal_places.json');
  const open = read<{ places: Stored[]; districts: CoastalDistrict[] }>('coastal_locations.json');
  const osm = read<{
    confirms: Record<string, { osm: string; names: string[] }>;
    places: Stored[];
  }>('coastal_osm.json');

  const byId = new Map<string, Stored>();
  for (const town of towns.places) {
    byId.set(`geonames:${town.id}`, {
      ...town,
      id: `geonames:${town.id}`,
      district: town.district,
      category: town.population >= TOWN_POPULATION ? 'coastal_town' : 'coastal_village',
      updated: null,
    });
  }
  for (const place of open.places) {
    const before = byId.get(place.id);
    byId.set(
      place.id,
      before
        ? { ...place, name: before.name, names: [...new Set([...before.names, ...place.names])] }
        : place,
    );
  }
  for (const place of osm.places) byId.set(place.id, place);
  for (const id of MISPLACED) byId.delete(id);

  // One port, two lists: the first one keeps its place and gains the names.
  const kept: Stored[] = [];
  const ports: Stored[] = [];
  const twice = new Set<string>();
  for (const place of byId.values()) {
    if (/port|harbour|landing/.test(place.category)) {
      const same = ports.find(
        (other) =>
          portKey(other.name) === portKey(place.name) &&
          haversineKm(pointOf(other), pointOf(place)) <= SAME_PORT_KM,
      );
      if (same) {
        same.names = [...new Set([...same.names, ...place.names])];
        // Wikidata's records of small ports were often copied from GeoNames,
        // so only OpenStreetMap counts as a second look.
        if (place.id.startsWith('osm:') || same.id.startsWith('osm:')) twice.add(same.id);
        continue;
      }
      ports.push(place);
    }
    kept.push(place);
  }

  loaded = {
    places: kept.map((place) => ({
      ...place,
      district: districtName(place.district),
      ...FILED_WRONG[place.id],
      names: [...new Set([...place.names, ...(osm.confirms[place.id]?.names ?? [])])],
      verification:
        place.id in osm.confirms || twice.has(place.id) ? 'cross_checked' : 'single_source',
    })),
    regions: towns.regions,
    districts: open.districts.map((d) => ({ ...d, name: districtName(d.name) })),
  };
  return loaded;
}

/** "Port of Kandla", "Kandla Port" and "Kandla" are one port. */
export const portKey = (name: string): string =>
  foldName(name.replace(/\(.*?\)/g, ' '))
    .split(' ')
    .filter(
      (word) =>
        !/^(port|of|the|harbour|harbor|fishing|fisin|docks?|doks?|new|authority|autority|landing|centre|kentre)$/.test(
          word,
        ),
    )
    .sort()
    .join(' ');

let ashore: Set<string> | null = null;
const spot = ({ latitude, longitude }: GeoPoint): string =>
  `${latitude.toFixed(4)}|${longitude.toFixed(4)}`;

/**
 * Whether a point is exactly where the registry has a town or village: people
 * live there, so it is land, whatever a coastline kilometres coarse says. A
 * boat's own fix is never one of these points.
 */
export function isSettlement(point: GeoPoint): boolean {
  ashore ??= new Set(
    locationRegistry()
      .places.filter(({ category }) => /^coastal_(town|village|fishing_village)$/.test(category))
      .map((place) => spot(pointOf(place))),
  );
  return ashore.has(spot(point));
}
