/**
 * Rebuilds `seeds/data/coastal_places.json` from GeoNames. Needed only to
 * refresh the list; the application reads the file through `db:seed`.
 *
 *   tsx src/db/buildPlaces.ts <IN.txt> <alternatenames/IN.txt>
 *
 * Both files come from https://download.geonames.org/export/dump/ (IN.zip and
 * alternatenames/IN.zip), licensed CC BY 4.0. Needs a database with the
 * coastline loaded (`db:seed:geo`), which decides what counts as coastal.
 *
 * Nothing is typed in by hand: every name and position is GeoNames's own, and
 * its id is kept so any row can be checked at geonames.org/<id>.
 */
import { createReadStream, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

import { closePool, pool } from './pool';

const OUT = resolve(__dirname, '../../seeds/data/coastal_places.json');

/** Further from the sea than this, a forecast for the sea there makes no sense. */
const COAST_KM = 15;
const MIN_POPULATION = 3_000;
/** English, the ten app languages, and names without a stated language. */
const LANGUAGES = new Set(['', 'en', 'hi', 'mr', 'bn', 'ta', 'te', 'ml', 'kn', 'gu', 'or']);
/**
 * Island groups. Small settlements matter there, and the coastline in use is
 * too coarse to show most of the islands, so distance to it means nothing.
 */
const ISLAND_STATES = /Lakshadweep|Andaman/;
/** A coarse coastline has slivers along land borders; these have a real one. */
const COASTAL_STATES =
  /^(Gujarat|Maharashtra|Goa|Karnataka|Kerala|Tamil Nadu|Andhra Pradesh|Odisha|West Bengal|Puducherry|Lakshadweep|Andaman and Nicobar|Dadra and Nagar Haveli and Daman and Diu)$/;

interface Row {
  id: number;
  name: string;
  lat: number;
  lon: number;
  code: string;
  admin1: string;
  admin2: string;
  population: number;
}

/** "State of Tamil Nādu" is how GeoNames files it, not how anyone says it. */
const plain = (name: string): string =>
  name
    .replace(/^(Union Territory of|State of) /, '')
    .replace(/ Islands$/, '')
    .normalize('NFD')
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, '')
    .normalize('NFC');

async function* lines(path: string): AsyncGenerator<string[]> {
  for await (const line of createInterface({ input: createReadStream(path, 'utf8') })) {
    yield line.split('\t');
  }
}

async function main(): Promise<void> {
  const [placesFile, namesFile] = process.argv.slice(2);
  if (!placesFile || !namesFile) throw new Error('Usage: buildPlaces <IN.txt> <alternate IN.txt>');

  const states = new Map<string, Row>();
  const districts = new Map<string, Row>();
  const towns: Row[] = [];
  for await (const f of lines(placesFile)) {
    const row: Row = {
      id: Number(f[0]),
      name: f[1] ?? '',
      lat: Number(f[4]),
      lon: Number(f[5]),
      code: f[7] ?? '',
      admin1: f[10] ?? '',
      admin2: f[11] ?? '',
      population: Number(f[14]) || 0,
    };
    if (row.code === 'ADM1') states.set(row.admin1, row);
    else if (row.code === 'ADM2') districts.set(`${row.admin1}.${row.admin2}`, row);
    else if (f[6] === 'P' && /^PPL([ACGS]\d?|A[2-5])?$/.test(row.code)) towns.push(row);
  }

  const stateOf = (row: Row): string => plain(states.get(row.admin1)?.name ?? '');
  const wanted = towns.filter(
    (row) =>
      COASTAL_STATES.test(stateOf(row)) &&
      (row.population >= MIN_POPULATION ||
        /^PPL[AC]/.test(row.code) ||
        (ISLAND_STATES.test(stateOf(row)) && row.population > 0)),
  );
  const { rows: coastal } = await pool.query<{ id: number; km: number }>(
    `SELECT p.id, ST_Distance(c.edge, ST_MakePoint(p.lon, p.lat)::geography) / 1000.0 AS km
       FROM unnest($1::int[], $2::float8[], $3::float8[]) AS p(id, lon, lat)
       CROSS JOIN (SELECT ST_Boundary(geom::geometry)::geography AS edge FROM land_areas LIMIT 1) c
      WHERE ST_DWithin(c.edge, ST_MakePoint(p.lon, p.lat)::geography, $4)`,
    [wanted.map((r) => r.id), wanted.map((r) => r.lon), wanted.map((r) => r.lat), COAST_KM * 1000],
  );
  const distance = new Map(coastal.map((row) => [row.id, row.km]));
  const kept = wanted.filter((row) => distance.has(row.id) || ISLAND_STATES.test(stateOf(row)));

  const regionIds = new Map<number, 'state' | 'district'>();
  for (const row of kept) {
    const state = states.get(row.admin1);
    const district = districts.get(`${row.admin1}.${row.admin2}`);
    if (state) regionIds.set(state.id, 'state');
    if (district) regionIds.set(district.id, 'district');
  }

  const ids = new Set([...kept.map((row) => row.id), ...regionIds.keys()]);
  const names = new Map<number, Set<string>>();
  for await (const f of lines(namesFile)) {
    const id = Number(f[1]);
    const name = (f[3] ?? '').normalize('NFC').trim();
    if (ids.has(id) && LANGUAGES.has(f[2] ?? '') && name.length >= 2 && !/https?:/.test(name)) {
      names.set(id, (names.get(id) ?? new Set()).add(name));
    }
  }
  const namesOf = (row: Row): string[] => [
    ...new Set([plain(row.name), ...(names.get(row.id) ?? [])]),
  ];

  const places = kept
    .map((row) => ({
      id: row.id,
      name: plain(row.name),
      state: stateOf(row),
      district: plain(districts.get(`${row.admin1}.${row.admin2}`)?.name ?? ''),
      lat: Math.round(row.lat * 1e4) / 1e4,
      lon: Math.round(row.lon * 1e4) / 1e4,
      population: row.population,
      coastKm: Math.round((distance.get(row.id) ?? 0) * 10) / 10,
      names: namesOf(row),
    }))
    .sort((a, b) => a.state.localeCompare(b.state) || b.population - a.population);
  const regions = [...states.values(), ...districts.values()]
    .filter((row) => regionIds.has(row.id))
    .map((row) => ({
      id: row.id,
      name: plain(row.name),
      kind: regionIds.get(row.id),
      state: stateOf(row),
      names: namesOf(row),
    }));

  const body = [...places, ...regions].map((row) => JSON.stringify(row));
  writeFileSync(
    OUT,
    `{"source":"GeoNames (geonames.org), CC BY 4.0","retrieved":"${new Date().toISOString().slice(0, 10)}",` +
      `"coastKm":${COAST_KM},"places":[\n${body.slice(0, places.length).join(',\n')}\n],"regions":[\n${body.slice(places.length).join(',\n')}\n]}\n`,
  );
  console.log(`${places.length} places, ${regions.length} regions`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closePool());
