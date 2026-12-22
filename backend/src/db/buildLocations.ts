/**
 * Rebuilds the two files behind the coastal location registry, from downloads:
 *
 *   seeds/data/coastal_locations.json   GeoNames (CC BY 4.0) and Wikidata (CC0)
 *   seeds/data/coastal_osm.json         OpenStreetMap (ODbL 1.0), kept apart
 *                                       because its licence asks for the same
 *                                       licence on anything made from it
 *
 *   tsx src/db/buildLocations.ts <folder>
 *
 * The folder holds, as downloaded (docs/COASTAL_LOCATION_REGISTRY.md says how):
 *
 *   IN.txt, alternate.txt      GeoNames, country dump and alternate names
 *   wikidata-ports.json        SPARQL result: ports and harbours in India
 *   wikidata-names.json        SPARQL result: names by GeoNames id (optional)
 *   osm-*.json                 Overpass `out center tags` results (optional)
 *
 * Only needed to refresh the lists. Runs on a test database with the coastline
 * loaded, which decides what is coastal. No name and no position is typed in:
 * each has the id of its source, where it can be looked up.
 */
import './requireTestDatabase';

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { LocationCategory } from '@saagardrishti/shared';

import { closePool, withTransaction } from './pool';
import { foldName, normaliseName } from '../services/placeNames';
import { haversineKm } from '../utils/geo';

const DATA = resolve(__dirname, '../../seeds/data');
/**
 * How far from the sea a settlement may be. The coastline in use is coarse
 * (some 6,700 points for the whole region), so a village on the shore may
 * measure a few kilometres from it.
 */
const COAST_KM = 5;
/** Up to here when a port or harbour of the same name is beside it (Jakhau). */
const WITH_PORT_KM = 8;
const TOWN_POPULATION = 20_000;
/** Two lists mean the same village when the name agrees this close by. */
const SAME_PLACE_KM = 3;
/** A town's middle is not where everybody puts it. */
const SAME_TOWN_KM = 10;

const STATE: Readonly<Record<string, string>> = {
  '01': 'Andaman and Nicobar',
  '02': 'Andhra Pradesh',
  '09': 'Gujarat',
  '13': 'Kerala',
  '14': 'Lakshadweep',
  '16': 'Maharashtra',
  '19': 'Karnataka',
  '21': 'Odisha',
  '22': 'Puducherry',
  '25': 'Tamil Nadu',
  '28': 'West Bengal',
  '33': 'Goa',
  '52': 'Dadra and Nagar Haveli and Daman and Diu',
};
/** The coarse coastline does not show most of these islands at all. */
const ISLANDS = new Set(['01', '14']);
const LANGUAGES = new Set(['', 'en', 'hi', 'mr', 'bn', 'ta', 'te', 'ml', 'kn', 'gu', 'or']);

/** GeoNames feature codes, by what they are and never by what they might serve as. */
const FEATURES: Readonly<Record<string, LocationCategory>> = {
  PRT: 'commercial_port',
  ISL: 'island',
  ISLS: 'island',
  ISLT: 'island',
  BCH: 'beach',
  BCHS: 'beach',
  ESTY: 'estuary',
  STMM: 'estuary',
  CRKT: 'creek',
  INLT: 'creek',
  CHNM: 'creek',
  // A bay with "harbour" in its name is sheltered water, not a place to land.
  HBR: 'maritime_region',
  ANCH: 'maritime_region',
  BAY: 'maritime_region',
  GULF: 'maritime_region',
  STRT: 'maritime_region',
  LGN: 'maritime_region',
};
/** Gone, or a farm or a street: not where anybody says they live or sail from. */
const NOT_A_SETTLEMENT = /^PPL(H|Q|W|CH)$/;

export interface BuiltPlace {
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
}
interface Point {
  lat: number;
  lon: number;
}
interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: Point;
  tags?: Record<string, string>;
}

const plain = (name: string): string =>
  name
    .replace(/^(Union Territory of|State of) /, '')
    .normalize('NFD')
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, '')
    .normalize('NFC')
    .trim();
const round = (value: number): number => Math.round(value * 1e4) / 1e4;
const kmBetween = (a: Point, b: Point): number =>
  haversineKm({ latitude: a.lat, longitude: a.lon }, { latitude: b.lat, longitude: b.lon });

/**
 * Kilometres to the coastline, for those within reach of it. The shore is taken
 * first and cut to the region after: the other way round, the cut itself looks
 * like a shore, and villages of north Bengal were once "coastal" by it.
 */
async function coastDistances(points: readonly Point[]): Promise<Map<number, number>> {
  return withTransaction(async (client) => {
    await client.query(`CREATE TEMP TABLE coast_edge ON COMMIT DROP AS
      SELECT (ST_Dump(ST_Subdivide(ST_Segmentize(ST_Intersection(
               ST_Boundary(geom::geometry), ST_MakeEnvelope(66, 4, 96, 26, 4326)), 0.05), 16))).geom AS g
        FROM land_areas`);
    await client.query('CREATE INDEX ON coast_edge USING gist (g)');
    await client.query('ANALYZE coast_edge');
    const { rows } = await client.query<{ i: number; km: number }>(
      `SELECT p.i, min(ST_Distance(e.g::geography, p.g::geography)) / 1000 AS km
         FROM (SELECT i, ST_SetSRID(ST_MakePoint(lon, lat), 4326) AS g
                 FROM unnest($1::int[], $2::float8[], $3::float8[]) AS p(i, lon, lat)) p
         JOIN coast_edge e ON ST_DWithin(e.g, p.g, 0.08)
        GROUP BY p.i`,
      [points.map((_, i) => i), points.map((p) => p.lon), points.map((p) => p.lat)],
    );
    return new Map(rows.map((row) => [row.i, row.km]));
  });
}

interface Geo extends Point {
  id: number;
  name: string;
  class: string;
  code: string;
  admin1: string;
  admin2: string;
  population: number;
  updated: string;
}

const readTable = (path: string): string[][] =>
  readFileSync(path, 'utf8')
    .split('\n')
    .map((line) => line.replace(/\r$/, '').split('\t'));

async function buildOpen(folder: string): Promise<{ places: BuiltPlace[]; districts: object[] }> {
  const rows: Geo[] = readTable(resolve(folder, 'IN.txt'))
    .filter((f) => f.length > 18)
    .map((f) => ({
      id: Number(f[0]),
      name: plain(f[1] ?? ''),
      lat: Number(f[4]),
      lon: Number(f[5]),
      class: f[6] ?? '',
      code: f[7] ?? '',
      admin1: f[10] ?? '',
      admin2: f[11] ?? '',
      population: Number(f[14]) || 0,
      updated: f[18] ?? '',
    }));
  const districtRows = new Map(
    rows.filter((r) => r.code === 'ADM2').map((r) => [`${r.admin1}.${r.admin2}`, r]),
  );
  const wanted = rows.filter(
    (r) =>
      (r.class === 'P' && STATE[r.admin1] && !NOT_A_SETTLEMENT.test(r.code)) ||
      // Features at sea are often filed under no state.
      (r.code in FEATURES && (STATE[r.admin1] || r.admin1 === '00' || r.admin1 === '')),
  );
  const coast = await coastDistances(wanted);
  const near = wanted
    .map((row, i) => ({ row, km: coast.get(i) ?? null }))
    .filter(({ row, km }) => km !== null || ISLANDS.has(row.admin1));
  const ports = near.filter(({ row }) => /^(PRT|HBR|ANCH)$/.test(row.code));
  const kept = near.filter(
    ({ row, km }) =>
      ISLANDS.has(row.admin1) ||
      (km !== null &&
        (km <= COAST_KM ||
          (km <= WITH_PORT_KM &&
            (row.class !== 'P' ||
              ports.some(
                (port) =>
                  foldName(port.row.name).startsWith(foldName(row.name)) &&
                  kmBetween(port.row, row) <= 20,
              ))))),
  );

  const towns = kept.filter(({ row }) => row.class === 'P');
  const home = (point: Point): Geo | undefined =>
    towns
      .map(({ row }) => ({ row, km: kmBetween(row, point) }))
      .sort((a, b) => a.km - b.km)
      .find(({ km }) => km <= 60)?.row;

  const names = new Map<number, Set<string>>();
  const ids = new Set(kept.map(({ row }) => row.id));
  for (const f of readTable(resolve(folder, 'alternate.txt'))) {
    const id = Number(f[1]);
    const name = (f[3] ?? '').normalize('NFC').trim();
    if (ids.has(id) && LANGUAGES.has(f[2] ?? '') && name.length >= 2 && !/https?:/.test(name)) {
      names.set(id, (names.get(id) ?? new Set()).add(name));
    }
  }
  const labels = resolve(folder, 'wikidata-names.json');
  if (existsSync(labels)) {
    const found = JSON.parse(readFileSync(labels, 'utf8')) as Record<string, string[]>;
    for (const [id, list] of Object.entries(found)) {
      if (!ids.has(Number(id))) continue;
      for (const name of list) {
        names.set(Number(id), (names.get(Number(id)) ?? new Set()).add(name.normalize('NFC')));
      }
    }
  }

  let refiled = 0;
  const places: BuiltPlace[] = kept.flatMap(({ row, km }) => {
    let owner = STATE[row.admin1] ? row : home(row);
    if (!owner) return [];
    // "Baga Beach" is filed under Maharashtra, in the middle of Goa.
    if (row.class !== 'P' && !ISLANDS.has(owner.admin1)) {
      const beside = home(row);
      if (beside && beside.admin1 !== owner.admin1 && kmBetween(beside, row) <= 5) {
        owner = beside;
        refiled += 1;
      }
    }
    const category =
      row.class === 'P'
        ? row.population >= TOWN_POPULATION || /^PPL[AC]/.test(row.code)
          ? 'coastal_town'
          : 'coastal_village'
        : FEATURES[row.code];
    if (!category) return [];
    return [
      {
        id: `geonames:${row.id}`,
        name: row.name,
        state: STATE[owner.admin1] ?? '',
        district: plain(districtRows.get(`${owner.admin1}.${owner.admin2}`)?.name ?? '').replace(
          /\s+district$/i,
          '',
        ),
        category,
        lat: round(row.lat),
        lon: round(row.lon),
        population: row.population,
        coastKm: km === null ? null : Math.round(km * 10) / 10,
        names: [...new Set([row.name, ...(names.get(row.id) ?? [])])],
        updated: row.updated || null,
      },
    ];
  });

  console.log(`${refiled} features moved to the state around them`);
  places.push(...(await fromWikidata(folder, places)));
  const used = new Set(places.map((place) => `${place.state}|${place.district}`));
  const districts = [...districtRows.values()].flatMap((row) => {
    const state = STATE[row.admin1];
    const name = row.name.replace(/\s+district$/i, '');
    return state && used.has(`${state}|${name}`)
      ? [
          {
            id: `geonames:${row.id}`,
            name,
            state,
            lat: round(row.lat),
            lon: round(row.lon),
            updated: row.updated || null,
          },
        ]
      : [];
  });
  // GeoNames leaves some districts out: the village beside it says which.
  for (const place of places) {
    if (place.district) continue;
    const beside = places
      .filter((other) => other.district && other.state === place.state)
      .map((other) => ({ other, km: kmBetween(other, place) }))
      .sort((a, b) => a.km - b.km)[0];
    if (beside && beside.km <= 10) place.district = beside.other.district;
  }
  // A record filed in the wrong half of India is no use to anybody.
  const lost = places.filter(
    (place) =>
      !places.some(
        (other) => other !== place && other.state === place.state && kmBetween(other, place) <= 300,
      ),
  );
  for (const place of lost) console.log(`left out, far from its state: ${place.name} ${place.id}`);
  const good = places.filter((place) => !lost.includes(place));
  good.sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name));
  return { places: good, districts };
}

/** Navy bases, dry ports, gas terminals and yards are ports to nobody who fishes. */
const NOT_FOR_BOATS =
  /^(INS|INHS|PNS)\b|\b(LNG|terminal|dry port|inland port|shipyard|naval|base|marina|ICD)\b/i;

async function fromWikidata(folder: string, known: readonly BuiltPlace[]): Promise<BuiltPlace[]> {
  const path = resolve(folder, 'wikidata-ports.json');
  if (!existsSync(path)) return [];
  interface Binding {
    i: { value: string };
    iLabel: { value: string };
    coord: { value: string };
    kind?: { value: string };
    modified?: { value: string };
    names?: { value: string };
  }
  const { results } = JSON.parse(readFileSync(path, 'utf8')) as {
    results: { bindings: Binding[] };
  };
  const rows = [
    ...new Map(
      results.bindings.flatMap((b) => {
        const at = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value);
        const label = b.iLabel.value;
        const qid = b.i.value.split('/').pop() as string;
        if (!at || /^Q\d+$/.test(label) || NOT_FOR_BOATS.test(label) || NOT_BUILT.has(qid)) {
          return [];
        }
        return [[qid, { qid, label, b, lon: Number(at[1]), lat: Number(at[2]) }] as const];
      }),
    ).values(),
  ];
  const coast = await coastDistances(rows);
  return rows.flatMap((row, i) => {
    const km = coast.get(i) ?? null;
    const around = known
      .filter((place) => /^coastal_/.test(place.category))
      .map((place) => ({ place, km: kmBetween(place, row) }))
      .sort((a, b) => a.km - b.km);
    // "Karaikal port" is Karaikal's, though a village of Tamil Nadu is nearer.
    const first = foldName(row.label).split(' ')[0] ?? '';
    const near =
      around.find(({ place, km: away }) => away <= 15 && foldName(place.name) === first) ??
      around[0];
    // The label of a town filed as a port says nothing the town list does not.
    const isPort = /\b(port|harbou?r|docks?|creek)\b/i.test(row.label);
    // The creeks of Kutch have no village for a long way around.
    const creek = /\bcreek$/i.test(row.label);
    if (!near || near.km > (creek ? 150 : 60)) return [];
    if (km === null && near.km > 5 && !creek) return [];
    if (!isPort && !VILLAGES.has(row.qid)) return [];
    const category: LocationCategory = VILLAGES.has(row.qid)
      ? 'coastal_village'
      : /\bcreek\b/i.test(row.label)
        ? 'creek'
        : /fish|^sassoon docks?$/i.test(row.label)
          ? 'fishing_harbour'
          : 'commercial_port';
    return [
      {
        id: `wikidata:${row.qid}`,
        name: row.label,
        state: near.place.state,
        district: near.place.district,
        category,
        lat: round(row.lat),
        lon: round(row.lon),
        population: 0,
        coastKm: km === null ? null : Math.round(km * 10) / 10,
        names: [...new Set([row.label, ...(row.b.names?.value.split('|').filter(Boolean) ?? [])])],
        updated: row.b.modified?.value.slice(0, 10) || null,
      },
    ];
  });
}

const OSM_NAMES =
  /^(name|alt_name|old_name|loc_name|official_name)(:(en|hi|mr|bn|ta|te|ml|kn|gu|or))?$/;
const FISHING_PLACE =
  /fish\w*[ -]*(harbou?r|landing|jetty|port\b|dock|wharf)|landing cent(re|er)|mini harbou?r/i;

function osmCategory(tags: Record<string, string>, name: string): LocationCategory | null {
  if (tags.amenity === 'ferry_terminal' || tags.leisure === 'marina' || tags.highway) return null;
  if (/landing cent(re|er)|fish\w* landing/i.test(name)) return 'fish_landing_centre';
  if (FISHING_PLACE.test(name) || /fishing/.test(tags['seamark:harbour:category'] ?? '')) {
    return 'fishing_harbour';
  }
  if (tags.landuse === 'harbour' || tags.landuse === 'port' || tags.industrial === 'port') {
    return NOT_FOR_BOATS.test(name) ? null : 'commercial_port';
  }
  if (tags.place === 'island' || tags.place === 'islet') return 'island';
  if (tags.place === 'city' || tags.place === 'town' || tags.place === 'suburb') {
    return 'coastal_town';
  }
  // A city ward is no village; a fishermen's quarter or a quay is worth knowing.
  if (tags.place === 'neighbourhood') {
    return /koliwada|kuppam|harbou?r|betim|jetty/i.test(name) ? 'coastal_village' : null;
  }
  if (tags.place === 'village' || tags.place === 'hamlet') return 'coastal_village';
  if (tags.natural === 'beach') return 'beach';
  return null;
}

/**
 * What OpenStreetMap adds: which of the places above it has too, under the
 * same name in the same spot, and harbours and shore villages they lack.
 */
async function buildOsm(folder: string, known: readonly BuiltPlace[]) {
  const seen = new Map<string, OsmElement & Point & { name: string; category: LocationCategory }>();
  for (const file of readdirSync(folder).filter((name) => /^osm-.*\.json$/.test(name))) {
    const { elements } = JSON.parse(readFileSync(resolve(folder, file), 'utf8')) as {
      elements: OsmElement[];
    };
    for (const element of elements) {
      const tags = element.tags ?? {};
      const name = plain((tags['name:en'] ?? tags.name ?? '').replace(/\s*\(.*\)\s*$/, ''));
      const lat = element.lat ?? element.center?.lat;
      const lon = element.lon ?? element.center?.lon;
      const category = name.length >= 3 ? osmCategory(tags, name) : null;
      if (lat === undefined || lon === undefined || !category) continue;
      seen.set(`${element.type[0]}${element.id}`, { ...element, lat, lon, name, category });
    }
  }
  const elements = [...seen.entries()];
  const coast = await coastDistances(elements.map(([, element]) => element));
  const grid = new Map<string, BuiltPlace[]>();
  const cell = (point: Point): string =>
    `${Math.floor(point.lat * 10)}|${Math.floor(point.lon * 10)}`;
  for (const place of known) grid.set(cell(place), [...(grid.get(cell(place)) ?? []), place]);
  const around = (point: Point): BuiltPlace[] =>
    [-0.1, 0, 0.1].flatMap((a) =>
      [-0.1, 0, 0.1].flatMap(
        (b) => grid.get(cell({ lat: point.lat + a, lon: point.lon + b })) ?? [],
      ),
    );

  const confirms: Record<string, { osm: string; names: string[] }> = {};
  const places: BuiltPlace[] = [];
  const kindOf = (category: LocationCategory): string =>
    /^coastal_/.test(category)
      ? 'settlement'
      : /harbour|landing|port/.test(category)
        ? 'port'
        : category;
  elements.forEach(([id, element], i) => {
    const km = coast.get(i);
    const near = around(element);
    const tags = element.tags ?? {};
    const names = [
      ...new Set(
        Object.entries(tags)
          .filter(([key]) => OSM_NAMES.test(key))
          .flatMap(([, value]) => value.split(';'))
          .map((value) => value.normalize('NFC').trim())
          .filter((value) => value.length >= 2 && value.length <= 80),
      ),
    ];
    const folded = new Set(names.map(foldName));
    const same = near.filter(
      (place) =>
        kindOf(place.category) === kindOf(element.category) &&
        kmBetween(place, element) <=
          (place.population >= TOWN_POPULATION ? SAME_TOWN_KM : SAME_PLACE_KM) &&
        place.names.some((name) => folded.has(foldName(name))),
    );
    for (const place of same) confirms[place.id] ??= { osm: id, names };
    const wantedHere = /harbour|landing/.test(element.category) || (km !== undefined && km <= 3);
    const owner = near
      .filter((place) => kindOf(place.category) === 'settlement')
      .sort((a, b) => kmBetween(a, element) - kmBetween(b, element))[0];
    if (same.length > 0 || km === undefined || !wantedHere || !owner) return;
    // Numbered wards and the like are nobody's village.
    if (/\d/.test(element.name) || normaliseName(element.name).length < 4) return;
    if (/^(the |harbour$|harbor$|port$)/i.test(element.name)) return;
    places.push({
      id: `osm:${id}`,
      name: element.name,
      state: owner.state,
      district: owner.district,
      category: element.category,
      lat: round(element.lat),
      lon: round(element.lon),
      population: 0,
      coastKm: Math.round(km * 10) / 10,
      names: [...new Set([element.name, ...names])],
      updated: null,
    });
  });
  places.sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name));
  return { confirms, places };
}

/** Fishing places GeoNames does not have, filed as settlements. */
const VILLAGES = new Set(['Q114658194']); // Cutbona, Goa

/** Said to be ports, and not built when this list was made. */
const NOT_BUILT = new Set([
  'Q140077181', // Dadanpatrabar
  'Q30124422', // Tajpur
  'Q17380352', // Dugarajapatnam
  'Q62116002', // Kulpi
  'Q96689512', // Vadhavan
  'Q6416203', // Kirtania
  'Q7319042', // Rewas
  'Q127061124', // Ramayapatnam
]);

const block = (rows: readonly object[]): string =>
  `[\n${rows.map((row) => JSON.stringify(row)).join(',\n')}\n]`;

async function main(): Promise<void> {
  const folder = process.argv[2];
  if (!folder) throw new Error('Usage: buildLocations <folder with the downloads>');
  const today = new Date().toISOString().slice(0, 10);
  const { places, districts } = await buildOpen(folder);
  writeFileSync(
    resolve(DATA, 'coastal_locations.json'),
    `{"source":"GeoNames (geonames.org), CC BY 4.0; Wikidata (wikidata.org), CC0 1.0","retrieved":"${today}",` +
      `"coastKm":${COAST_KM},"places":${block(places)},"districts":${block(districts)}}\n`,
  );
  // The towns kept in the older file, some further from the sea, count too.
  const { places: towns } = JSON.parse(
    readFileSync(resolve(DATA, 'coastal_places.json'), 'utf8'),
  ) as { places: Array<Omit<BuiltPlace, 'id' | 'category'> & { id: number }> };
  const have = new Set(places.map((place) => place.id));
  const older = towns
    .map((town): BuiltPlace => ({ ...town, id: `geonames:${town.id}`, category: 'coastal_town' }))
    .filter((town) => !have.has(town.id));
  const osm = await buildOsm(folder, [...places, ...older]);
  writeFileSync(
    resolve(DATA, 'coastal_osm.json'),
    `{"source":"© OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright)","retrieved":"${today}",` +
      `"confirms":${JSON.stringify(osm.confirms).replace(/},/g, '},\n')},"places":${block(osm.places)}}\n`,
  );
  console.log(
    `${places.length} open places, ${districts.length} districts; OSM confirms ${Object.keys(osm.confirms).length}, adds ${osm.places.length}`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closePool());
