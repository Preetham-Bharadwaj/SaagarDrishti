/**
 * Puts the coastal location registry into PostGIS.
 *
 *   npm run db:locations -- --dry-run    checks everything, changes nothing
 *   npm run db:locations                 the same, and keeps it
 *
 * Reads the files kept with the code, never the network. The same files give
 * the same rows with the same ids, however often it runs. Nothing is imported
 * when a check fails, and a harbour already in `coastal_features` keeps its id,
 * its name and its position.
 */
import type { PoolClient } from 'pg';

import { closePool, withTransaction } from './pool';
import {
  locationRegistry,
  portKey,
  sourceOf,
  type CoastalDistrict,
  type RegistryPlace,
} from '../services/locationRegistry';
import { foldName, normaliseName } from '../services/placeNames';
import { haversineKm } from '../utils/geo';

export interface LocationIssue {
  id: string;
  name: string;
  problem: string;
}

export interface LocationReport {
  total: number;
  added: number;
  changed: number;
  removed: number;
  linkedHarbours: number;
  /** Any of these stops the import. */
  errors: LocationIssue[];
  /** Kept, and worth knowing. */
  notes: Record<string, number>;
  byState: Record<string, Record<string, number>>;
  dryRun: boolean;
}

/** Thrown to undo everything on purpose. */
class DryRun extends Error {}
export class LocationsRefused extends Error {
  constructor(readonly report: LocationReport) {
    super(
      `Not imported: ${report.errors.length} problem(s), first: ${report.errors[0]?.name} (${report.errors[0]?.id}) ${report.errors[0]?.problem}`,
    );
  }
}

const STATES = new Set([
  'Gujarat',
  'Maharashtra',
  'Goa',
  'Karnataka',
  'Kerala',
  'Tamil Nadu',
  'Andhra Pradesh',
  'Odisha',
  'West Bengal',
  'Puducherry',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Lakshadweep',
  'Andaman and Nicobar',
]);
/** Further than this from every other place of its state, one is in the wrong state. */
const ALONE_KM = 300;
const BESIDE_KM = 5;

/** Everything that can be told from the records alone. */
export function checkLocations(places: readonly RegistryPlace[]): {
  errors: LocationIssue[];
  notes: Record<string, number>;
} {
  const errors: LocationIssue[] = [];
  const refuse = ({ id, name }: RegistryPlace, problem: string): void => {
    errors.push({ id, name, problem });
  };
  const notes: Record<string, number> = {};
  const note = (what: string): void => {
    notes[what] = (notes[what] ?? 0) + 1;
  };

  const ids = new Set<string>();
  const cells = new Map<string, RegistryPlace[]>();
  // A tenth of a degree, about 11 km: a place's neighbours are in its cell or the next.
  const cellOf = (lat: number, lon: number): string =>
    `${Math.floor(lat * 10)}|${Math.floor(lon * 10)}`;
  for (const place of places) {
    if (ids.has(place.id)) refuse(place, 'is listed twice');
    ids.add(place.id);
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) {
      refuse(place, 'has no position');
      continue;
    }
    // India's longitudes are all above 65 and its latitudes all below 38, so
    // a pair that fits only the other way round has been swapped.
    if (place.lat > 38 && place.lon < 38) refuse(place, 'has latitude and longitude swapped');
    else if (Math.abs(place.lat) > 90 || Math.abs(place.lon) > 180) {
      refuse(place, 'has an impossible position');
    }
    if (!STATES.has(place.state)) refuse(place, `is in no coastal state ("${place.state}")`);
    if (!place.district) note('no district known');
    if (place.coastKm === null) note('distance to the coast not measured');
    const cell = cellOf(place.lat, place.lon);
    cells.set(cell, [...(cells.get(cell) ?? []), place]);
  }

  const byState = new Map<string, RegistryPlace[]>();
  for (const place of places)
    byState.set(place.state, [...(byState.get(place.state) ?? []), place]);
  for (const place of places) {
    const around = [-1, 0, 1].flatMap((a) =>
      [-1, 0, 1].flatMap((b) => cells.get(cellOf(place.lat + a / 10, place.lon + b / 10)) ?? []),
    );
    const km = (other: RegistryPlace): number =>
      haversineKm(
        { latitude: place.lat, longitude: place.lon },
        { latitude: other.lat, longitude: other.lon },
      );
    const others = around.filter((other) => other !== place);
    if (!SCATTERED.has(place.state) && !others.some((other) => other.state === place.state)) {
      const nearest = Math.min(
        ...(byState.get(place.state) ?? []).filter((other) => other !== place).map(km),
      );
      // The only one of its state has nothing to be far from.
      if (Number.isFinite(nearest) && nearest > ALONE_KM)
        refuse(place, `is ${nearest.toFixed(0)} km from the rest of its state`);
    }
    // A town in another state right beside it is a border, or a wrong state.
    const beside = others.filter((other) => km(other) <= BESIDE_KM);
    if (beside.length >= 3 && beside.every((other) => other.state !== place.state)) {
      note('among places of another state');
    }
    if (
      beside.some(
        (other) =>
          other.category === place.category && foldName(other.name) === foldName(place.name),
      )
    ) {
      note('same name and kind within 5 km');
    }
  }

  const names = new Map<string, Set<string>>();
  for (const place of places) {
    const key = foldName(place.name);
    names.set(key, (names.get(key) ?? new Set()).add(`${place.state}|${place.district}`));
  }
  notes['names shared by several districts'] = [...names.values()].filter((s) => s.size > 1).length;
  return { errors, notes };
}

/** Territories in pieces: Yanam is 600 km from Puducherry, and Diu 200 from Daman. */
const SCATTERED = new Set(['Puducherry', 'Dadra and Nagar Haveli and Daman and Diu']);

const LIMITS: Readonly<Record<string, string>> = {
  commercial_port: 'A commercial port. Whether fishing boats may use it is not known.',
  beach: 'A beach. Whether a boat can land here is not known.',
  island: 'The middle of an island, not a landing place.',
  creek: 'A stretch of water, not a place to land.',
  estuary: 'A stretch of water, not a place to land.',
  maritime_region: 'A stretch of water, not a place to land.',
  coastal_district: 'The middle of a district, for searching only.',
};
const limitsOf = (place: { id: string; category: string }): string =>
  place.id === 'wikidata:Q973945'
    ? 'Disputed between India and Pakistan; no agreed boundary runs here. The point is not a landing place.'
    : (LIMITS[place.category] ??
      (/harbour|landing/.test(place.category)
        ? 'Depth, opening hours and who may use it are not recorded.'
        : 'A settlement. Whether boats leave from here is not recorded.'));

const asPlace = (district: CoastalDistrict): RegistryPlace => ({
  ...district,
  district: district.name,
  category: 'coastal_district',
  population: 0,
  coastKm: null,
  names: [district.name],
  verification: 'single_source',
});

const HARBOUR_KM = 5;

interface ListedHarbour {
  id: string;
  name: string;
  state: string;
  kind: 'fishing_harbour' | 'major_port' | 'landing_centre';
  lon: number;
  lat: number;
}
const KIND: Readonly<Record<ListedHarbour['kind'], RegistryPlace['category']>> = {
  fishing_harbour: 'fishing_harbour',
  landing_centre: 'fish_landing_centre',
  major_port: 'commercial_port',
};

/** "Deendayal Port (Kandla)" goes by either name. */
const keysOf = (names: readonly string[]): Set<string> =>
  new Set(
    names
      .flatMap((name) => [name, ...[...name.matchAll(/\((.+?)\)/g)].map((match) => match[1] ?? '')])
      .map(portKey)
      .filter(Boolean),
  );

/**
 * The harbours of the app's own list, as records of the registry. One that
 * another source has too, under the same name, of the same kind and in the
 * same place, is that record, and has been checked twice. The rest stand on the
 * list alone. Only a fishing harbour or landing centre checked twice is marked
 * as fit to leave from; for the others that stays unknown.
 */
async function withHarbours(
  client: PoolClient,
  places: readonly RegistryPlace[],
): Promise<{ places: RegistryPlace[]; links: Map<string, string>; matched: number }> {
  const { rows } = await client.query<ListedHarbour>(
    `SELECT id, name, state, kind, ST_X(geom::geometry) AS lon, ST_Y(geom::geometry) AS lat
       FROM coastal_features ORDER BY name`,
  );
  const links = new Map<string, string>();
  const checked = new Set<string>();
  const own: RegistryPlace[] = [];
  for (const harbour of rows) {
    const at = { latitude: harbour.lat, longitude: harbour.lon };
    const keys = keysOf([harbour.name]);
    const near = places
      .map((place) => ({
        place,
        km: haversineKm(at, { latitude: place.lat, longitude: place.lon }),
      }))
      .sort((a, b) => a.km - b.km);
    const same = near.find(
      ({ place, km }) =>
        km <= HARBOUR_KM &&
        place.category === KIND[harbour.kind] &&
        !links.has(place.id) &&
        [...keysOf([place.name, ...place.names])].some((key) => keys.has(key)),
    );
    if (same) {
      links.set(same.place.id, harbour.id);
      checked.add(same.place.id);
      continue;
    }
    const id = `app:${normaliseName(harbour.name).replace(/ /g, '-')}`;
    links.set(id, harbour.id);
    own.push({
      id,
      name: harbour.name,
      state: harbour.state,
      district:
        near.find(({ place, km }) => km <= 15 && place.district && place.state === harbour.state)
          ?.place.district ?? '',
      category: KIND[harbour.kind],
      lat: harbour.lat,
      lon: harbour.lon,
      population: 0,
      coastKm: null,
      names: [harbour.name],
      updated: null,
      verification: 'single_source',
    });
  }
  return {
    places: [
      ...places.map((place) =>
        checked.has(place.id) ? { ...place, verification: 'cross_checked' as const } : place,
      ),
      ...own,
    ],
    links,
    matched: checked.size,
  };
}

/**
 * Settlements and harbours on land with no shore within some 20 km, measured
 * here again and not taken from the file: "how far from the sea" was once
 * measured to the edge of the map, and 97 inland villages came in by it.
 * Says nothing of a small island the coarse coastline does not show.
 */
async function farInland(client: PoolClient): Promise<LocationIssue[]> {
  await client.query(`CREATE TEMP TABLE near_land ON COMMIT DROP AS
    SELECT ST_Subdivide(ST_Intersection(geom::geometry, ST_MakeEnvelope(66, 4, 98, 30, 4326)), 64) AS g
      FROM land_areas`);
  await client.query(`CREATE TEMP TABLE near_shore ON COMMIT DROP AS
    SELECT ST_Subdivide(ST_Intersection(ST_Boundary(geom::geometry), ST_MakeEnvelope(66, 4, 98, 30, 4326)), 16) AS g
      FROM land_areas`);
  await client.query('CREATE INDEX ON near_land USING gist (g)');
  await client.query('CREATE INDEX ON near_shore USING gist (g)');
  const { rows } = await client.query<{ id: string; name: string }>(
    `SELECT id, name FROM incoming i
      WHERE category IN ('coastal_town', 'coastal_village', 'coastal_fishing_village',
                         'fishing_harbour', 'fish_landing_centre')
        AND EXISTS (SELECT 1 FROM near_land l WHERE ST_Intersects(l.g, i.geom::geometry))
        AND NOT EXISTS (SELECT 1 FROM near_shore s WHERE ST_DWithin(s.g, i.geom::geometry, 0.2))
      ORDER BY id`,
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    problem: 'is on land far from any shore',
  }));
}

export async function importLocations(
  options: { dryRun?: boolean; places?: readonly RegistryPlace[] } = {},
): Promise<LocationReport> {
  const registry = locationRegistry();
  const places = options.places ?? [...registry.places, ...registry.districts.map(asPlace)];
  const { errors, notes } = checkLocations(places);
  const byState: LocationReport['byState'] = {};
  for (const place of places) {
    const state = (byState[place.state] ??= {});
    state[place.category] = (state[place.category] ?? 0) + 1;
  }
  const report: LocationReport = {
    total: places.length,
    added: 0,
    changed: 0,
    removed: 0,
    linkedHarbours: 0,
    errors,
    notes,
    byState,
    dryRun: options.dryRun === true,
  };
  if (errors.length > 0) throw new LocationsRefused(report);

  const rows = (all: readonly RegistryPlace[], links: ReadonlyMap<string, string>): object[] =>
    all.map((place) => {
      const source = sourceOf(place.id);
      const harbour = links.get(place.id) ?? null;
      const eligible =
        harbour !== null &&
        place.verification === 'cross_checked' &&
        /^(fishing_harbour|fish_landing_centre)$/.test(place.category);
      return {
        id: place.id,
        feature_id: harbour,
        name: place.name,
        names: place.names.filter((name) => name !== place.name),
        state: place.state,
        district: place.district || null,
        category: place.category,
        lon: place.lon,
        lat: place.lat,
        precision_m: place.category === 'coastal_district' ? 50_000 : source.precisionM,
        coast_km: place.coastKm,
        verification: place.verification,
        departure_eligible: eligible ? true : null,
        landing_eligible: eligible ? true : null,
        limitations: limitsOf(place),
        source_id: source.id,
        source_url: source.page,
        licence: source.licence,
        source_updated: place.updated,
      };
    });

  try {
    await withTransaction(async (client) => {
      const all = await withHarbours(client, places);
      report.linkedHarbours = all.matched;
      report.total = all.places.length;
      await client.query(
        `CREATE TEMP TABLE incoming ON COMMIT DROP AS
         SELECT r.*, ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326)::geography AS geom
           FROM jsonb_to_recordset($1::jsonb) AS r(
             id text, feature_id uuid, name text, names text[], state text, district text,
             category text, lon float8, lat float8, precision_m int, coast_km float8,
             verification text, departure_eligible boolean, landing_eligible boolean,
             limitations text, source_id text, source_url text, licence text, source_updated date)`,
        [JSON.stringify(rows(all.places, all.links))],
      );
      const inland = await farInland(client);
      if (inland.length > 0) {
        report.errors.push(...inland);
        throw new LocationsRefused(report);
      }
      // One harbour may move from one record to another between two imports.
      await client.query(
        `UPDATE coastal_locations l SET feature_id = NULL
          WHERE feature_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM incoming i WHERE i.id = l.id AND i.feature_id = l.feature_id)`,
      );
      const removed = await client.query(
        'DELETE FROM coastal_locations l WHERE NOT EXISTS (SELECT 1 FROM incoming i WHERE i.id = l.id)',
      );
      report.removed = removed.rowCount ?? 0;
      const { rows: written } = await client.query<{ added: boolean }>(
        `INSERT INTO coastal_locations AS l (id, feature_id, name, names, state, district, category, geom,
                precision_m, coast_km, verification, departure_eligible, landing_eligible, limitations,
                source_id, source_url, licence, source_updated)
         SELECT id, feature_id, name, names, state, district, category, geom, precision_m, coast_km,
                verification, departure_eligible, landing_eligible, limitations, source_id, source_url,
                licence, source_updated
           FROM incoming
         ON CONFLICT (id) DO UPDATE SET
                feature_id = EXCLUDED.feature_id, name = EXCLUDED.name, names = EXCLUDED.names,
                state = EXCLUDED.state, district = EXCLUDED.district, category = EXCLUDED.category,
                geom = EXCLUDED.geom, precision_m = EXCLUDED.precision_m, coast_km = EXCLUDED.coast_km,
                verification = EXCLUDED.verification, departure_eligible = EXCLUDED.departure_eligible,
                landing_eligible = EXCLUDED.landing_eligible, limitations = EXCLUDED.limitations,
                source_id = EXCLUDED.source_id, source_url = EXCLUDED.source_url,
                licence = EXCLUDED.licence, source_updated = EXCLUDED.source_updated,
                imported_at = now()
          WHERE (l.feature_id, l.name, l.names, l.state, l.district, l.category, l.geom::text, l.coast_km,
                 l.verification, l.departure_eligible, l.limitations, l.source_updated)
                IS DISTINCT FROM
                (EXCLUDED.feature_id, EXCLUDED.name, EXCLUDED.names, EXCLUDED.state, EXCLUDED.district,
                 EXCLUDED.category, EXCLUDED.geom::text, EXCLUDED.coast_km, EXCLUDED.verification,
                 EXCLUDED.departure_eligible, EXCLUDED.limitations, EXCLUDED.source_updated)
         RETURNING (xmax = 0) AS added`,
      );
      report.added = written.filter((row) => row.added).length;
      report.changed = written.length - report.added;
      if (options.dryRun) throw new DryRun();
    });
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
  }
  return report;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const report = await importLocations({ dryRun });
  console.table(report.byState);
  console.log(report.notes);
  console.log(
    `${report.total} places checked: ${report.added} new, ${report.changed} changed, ${report.removed} gone, ` +
      `${report.linkedHarbours} harbours of the app's list confirmed by another source.${dryRun ? ' Dry run: nothing was kept.' : ''}`,
  );
}

if (require.main === module) {
  main()
    .catch((error: unknown) => {
      if (error instanceof LocationsRefused) console.error(error.report.errors.slice(0, 40));
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
