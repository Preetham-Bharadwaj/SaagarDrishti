/**
 * Loads the geospatial reference layers:
 *
 *   land_areas     real coastlines from Natural Earth (via the `world-atlas`
 *                  package), used by the Route Agent to avoid running a boat
 *                  into the shore.
 *   maritime_zones territorial waters, contiguous zone, EEZ and marine
 *                  protected areas.
 *
 * ON ACCURACY — read before trusting a boundary drawn by this script.
 *
 * Territorial waters (12 nm) and the contiguous zone (24 nm) are genuinely
 * defined as distances from the baseline, so a buffer of the coastline is a
 * close approximation of the real thing.
 *
 * The EEZ is NOT simply a 200 nm buffer: where India and a neighbour are less
 * than 400 nm apart the boundary is negotiated, usually near the median line.
 * This script therefore keeps only the part of the 200 nm band that is closer
 * to India than to any neighbouring country — a median-line approximation.
 * It is much closer to reality than a plain buffer, and it is still NOT the
 * legal boundary. Every row it writes is stored with official = false and is
 * labelled as derived wherever it reaches the user.
 *
 * To use authoritative data instead, drop GeoJSON files into
 * backend/data/zones/ (see docs/DATA_SOURCES.md). Anything found there is
 * loaded with official = true and replaces the derived equivalent.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import * as topojson from 'topojson-client';

import type { PoolClient } from 'pg';

import { closePool, pool, query } from './pool';
import { logger } from '../utils/logger';

const ZONES_DIR = resolve(__dirname, '../../data/zones');

/** ISO 3166-1 numeric codes. */
const INDIA = '356';
const NEIGHBOURS = new Set([
  '144', // Sri Lanka
  '586', // Pakistan
  '050', // Bangladesh
  '104', // Myanmar
  '462', // Maldives
  '004', // Afghanistan
  '156', // China
  '524', // Nepal
  '064', // Bhutan
  '360', // Indonesia
  '458', // Malaysia
  '096', // Brunei
  '784', // United Arab Emirates
  '512', // Oman
]);

/** Maritime area of interest: the Indian EEZ plus a working margin. */
const MARITIME_BBOX = { minLon: 60, minLat: 2, maxLon: 100, maxLat: 26 };

const NAUTICAL_MILE_M = 1852;

interface TopoGeometry {
  id?: string;
  properties?: { name?: string };
}

function loadCountries(): {
  india: GeoJSON.MultiPolygon | GeoJSON.Polygon | null;
  neighbours: Array<{ name: string; geometry: GeoJSON.MultiPolygon | GeoJSON.Polygon }>;
  allLand: GeoJSON.FeatureCollection;
} {
  // Resolved through Node so the dependency, not a relative path, locates it.
  const topoPath = require.resolve('world-atlas/countries-50m.json');
  const topology = JSON.parse(readFileSync(topoPath, 'utf8')) as Parameters<
    typeof topojson.feature
  >[0];
  const collection = topojson.feature(
    topology,
    (topology as unknown as { objects: { countries: unknown } }).objects.countries as never,
  ) as unknown as GeoJSON.FeatureCollection;

  let india: GeoJSON.MultiPolygon | GeoJSON.Polygon | null = null;
  const neighbours: Array<{ name: string; geometry: GeoJSON.MultiPolygon | GeoJSON.Polygon }> = [];

  for (const feature of collection.features) {
    const id = String((feature as unknown as TopoGeometry).id ?? '');
    const geometry = feature.geometry;
    if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
      continue;
    }
    if (id === INDIA) {
      india = geometry;
    } else if (NEIGHBOURS.has(id)) {
      neighbours.push({
        name: (feature.properties as { name?: string } | null)?.name ?? id,
        geometry,
      });
    }
  }

  return { india, neighbours, allLand: collection };
}

/** Keeps only the land that could matter for routing in Indian waters. */
function clipToRegion(collection: GeoJSON.FeatureCollection): GeoJSON.Feature[] {
  const inRegion = (position: GeoJSON.Position): boolean => {
    const [lon, lat] = position;
    return (
      lon !== undefined &&
      lat !== undefined &&
      lon >= MARITIME_BBOX.minLon - 2 &&
      lon <= MARITIME_BBOX.maxLon + 2 &&
      lat >= MARITIME_BBOX.minLat - 2 &&
      lat <= MARITIME_BBOX.maxLat + 2
    );
  };

  return collection.features.filter((feature) => {
    const geometry = feature.geometry;
    if (geometry.type === 'Polygon') {
      return geometry.coordinates.some((ring) => ring.some(inRegion));
    }
    if (geometry.type === 'MultiPolygon') {
      return geometry.coordinates.some((polygon) => polygon.some((ring) => ring.some(inRegion)));
    }
    return false;
  });
}

async function insertLand(features: GeoJSON.Feature[]): Promise<number> {
  await query('DELETE FROM land_areas');

  // One row holding every landmass in the region: the routing mask only ever
  // asks "is this point near land", so a single geometry is the fastest shape.
  const geometries = features
    .map((feature) => JSON.stringify(feature.geometry))
    .filter((json) => json.length > 0);

  if (geometries.length === 0) {
    return 0;
  }

  await query(
    `INSERT INTO land_areas (name, source, geom)
     SELECT 'Coastline (Indian Ocean region)',
            'Natural Earth 1:50m via world-atlas',
            ST_Multi(
              ST_CollectionExtract(
                ST_MakeValid(
                  ST_Union(
                    ST_SimplifyPreserveTopology(ST_SetSRID(ST_GeomFromGeoJSON(g), 4326), 0.01)
                  )
                ),
                3
              )
            )::geography
       FROM unnest($1::text[]) AS g`,
    [geometries],
  );

  const { rows } = await query<{ count: string }>('SELECT count(*)::text AS count FROM land_areas');
  return Number(rows[0]?.count ?? 0);
}

/**
 * Runs on ONE pooled client throughout: `_seed_geo` is a temporary table, and
 * temporary tables live in a single session. Issuing these statements through
 * the pool would scatter them across connections and the table would vanish.
 */
async function insertDerivedZones(
  client: PoolClient,
  india: GeoJSON.MultiPolygon | GeoJSON.Polygon,
  neighbours: Array<{ name: string; geometry: GeoJSON.MultiPolygon | GeoJSON.Polygon }>,
): Promise<void> {
  const indiaJson = JSON.stringify(india);
  const neighbourJson = neighbours.map((entry) => JSON.stringify(entry.geometry));

  // Temporary working geometries, simplified so the heavy operations finish.
  await client.query(`
    DROP TABLE IF EXISTS _seed_geo;
    CREATE TEMP TABLE _seed_geo (name text PRIMARY KEY, geom geometry);
  `);

  await client.query(
    `INSERT INTO _seed_geo (name, geom)
     VALUES ('india', ST_MakeValid(ST_SimplifyPreserveTopology(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326), 0.02)))`,
    [indiaJson],
  );

  await client.query(
    `INSERT INTO _seed_geo (name, geom)
     SELECT 'neighbours',
            ST_MakeValid(ST_Union(ST_SimplifyPreserveTopology(ST_SetSRID(ST_GeomFromGeoJSON(g), 4326), 0.02)))
       FROM unnest($1::text[]) AS g`,
    [neighbourJson.length > 0 ? neighbourJson : ['{"type":"Polygon","coordinates":[]}']],
  );

  await client.query('CREATE INDEX ON _seed_geo USING GIST (geom)');
  await client.query('ANALYZE _seed_geo');

  await client.query(`DELETE FROM maritime_zones WHERE official = false`);

  // --- Territorial waters and contiguous zone -----------------------------
  const bands: Array<{ name: string; kind: string; nm: number; description: string }> = [
    {
      name: 'Indian territorial waters (approx. 12 nm)',
      kind: 'territorial_waters',
      nm: 12,
      description:
        'Approximate 12 nautical mile belt measured from the Natural Earth coastline. ' +
        'Indicative only — not measured from the official baseline.',
    },
    {
      name: 'Indian contiguous zone (approx. 24 nm)',
      kind: 'contiguous_zone',
      nm: 24,
      description:
        'Approximate 24 nautical mile belt measured from the Natural Earth coastline. ' +
        'Indicative only — not measured from the official baseline.',
    },
  ];

  for (const band of bands) {
    await client.query(
      `INSERT INTO maritime_zones (name, kind, authority, description, official, geom)
       SELECT $1, $2, NULL, $3, false,
              ST_Multi(
                ST_CollectionExtract(
                  ST_MakeValid(
                    ST_Difference(
                      ST_Buffer(i.geom::geography, $4::double precision)::geometry,
                      i.geom
                    )
                  ),
                  3
                )
              )::geography
         FROM _seed_geo i
        WHERE i.name = 'india'`,
      [band.name, band.kind, band.description, band.nm * NAUTICAL_MILE_M],
    );
    logger.info({ zone: band.name }, 'Derived maritime band');
  }

  // --- EEZ: 200 nm band, trimmed to the median line ------------------------
  //
  // Built from a coarse grid: a cell joins the EEZ when it is sea, lies within
  // 200 nm of India, and is closer to India than to any neighbouring country.
  // That last condition is what keeps the Palk Bay side honest instead of
  // claiming water that plainly belongs to Sri Lanka.
  const started = Date.now();
  await client.query(
    `INSERT INTO maritime_zones (name, kind, authority, description, official, geom)
     WITH cells AS (
       SELECT ST_SetSRID(ST_MakePoint(lon, lat), 4326) AS pt
         FROM generate_series($1::numeric, $2::numeric, 0.15) AS lon,
              generate_series($3::numeric, $4::numeric, 0.15) AS lat
     ),
     india AS (SELECT geom FROM _seed_geo WHERE name = 'india'),
     other AS (SELECT geom FROM _seed_geo WHERE name = 'neighbours'),
     sea AS (
       SELECT c.pt
         FROM cells c
         CROSS JOIN india i
        WHERE NOT ST_Intersects(c.pt, i.geom)
          AND NOT EXISTS (SELECT 1 FROM other o WHERE ST_Intersects(c.pt, o.geom))
          AND ST_DWithin(i.geom::geography, c.pt::geography, $5::double precision)
     ),
     mine AS (
       SELECT s.pt
         FROM sea s
         CROSS JOIN india i
         LEFT JOIN other o ON true
        WHERE o.geom IS NULL
           OR ST_Distance(i.geom::geography, s.pt::geography)
              < ST_Distance(o.geom::geography, s.pt::geography)
     )
     SELECT 'Indian EEZ (approx. 200 nm, median-line trimmed)',
            'eez',
            NULL,
            'Approximate exclusive economic zone: the 200 nautical mile band around India, ' ||
            'kept only where it is closer to India than to any neighbouring country. ' ||
            'Derived from coastline geometry — it is NOT the negotiated legal boundary.',
            false,
            ST_Multi(
              ST_CollectionExtract(
                ST_MakeValid(ST_Buffer(ST_SetSRID(ST_Union(pt), 4326), 0.12)),
                3
              )
            )::geography
       FROM mine
      HAVING count(*) > 0`,
    [
      MARITIME_BBOX.minLon,
      MARITIME_BBOX.maxLon,
      MARITIME_BBOX.minLat,
      MARITIME_BBOX.maxLat,
      200 * NAUTICAL_MILE_M,
    ],
  );
  logger.info({ seconds: Math.round((Date.now() - started) / 1000) }, 'Derived approximate EEZ');

  // --- Marine protected areas ---------------------------------------------
  //
  // Real, named protected areas. The extents are circles around published
  // centres, so they show roughly where each area is, not its legal outline.
  const protectedAreas = [
    { name: 'Gulf of Mannar Marine National Park', lon: 79.1, lat: 9.1, km: 40 },
    { name: 'Gulf of Kachchh Marine National Park', lon: 69.5, lat: 22.5, km: 35 },
    { name: 'Malvan Marine Sanctuary', lon: 73.45, lat: 16.05, km: 6 },
    { name: 'Mahatma Gandhi Marine National Park', lon: 92.6, lat: 11.55, km: 15 },
  ];

  for (const area of protectedAreas) {
    await client.query(
      `INSERT INTO maritime_zones (name, kind, authority, description, official, geom)
       VALUES ($1, 'marine_protected_area', NULL,
               'Approximate extent of a real protected area, drawn as a circle around its published centre. Confirm the legal boundary with the state forest or fisheries department.',
               false,
               ST_Multi(
                 ST_Buffer(
                   ST_SetSRID(ST_MakePoint($2::double precision, $3::double precision), 4326)::geography,
                   $4::double precision
                 )::geometry
               )::geography)`,
      [area.name, area.lon, area.lat, area.km * 1000],
    );
  }

  await client.query('DROP TABLE IF EXISTS _seed_geo');
}

/** Loads any authoritative GeoJSON the team has dropped in. */
async function loadOfficialZones(): Promise<number> {
  let files: string[] = [];
  try {
    files = readdirSync(ZONES_DIR).filter((file) => file.endsWith('.geojson'));
  } catch {
    return 0;
  }

  if (files.length === 0) {
    return 0;
  }

  await query('DELETE FROM maritime_zones WHERE official = true');
  let loaded = 0;

  for (const file of files) {
    try {
      const raw = JSON.parse(readFileSync(resolve(ZONES_DIR, file), 'utf8')) as {
        type: string;
        features?: Array<{
          geometry: unknown;
          properties?: Partial<
            Record<
              | 'name'
              | 'kind'
              | 'authority'
              | 'description'
              | 'source'
              | 'version'
              | 'updated'
              | 'restrictions'
              | 'usage',
              string
            >
          >;
        }>;
      };

      for (const feature of raw.features ?? []) {
        const properties = feature.properties ?? {};
        if (!properties.name || !properties.kind) {
          logger.warn({ file }, 'Skipped a zone feature missing name or kind');
          continue;
        }
        await query(
          `INSERT INTO maritime_zones (name, kind, authority, description, official, geom,
                                       source, source_version, source_updated_at, restrictions, usage_note)
           VALUES ($1, $2, $3, $4, true,
                   ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)), 3))::geography,
                   $6, $7, $8::date, $9, $10)
           ON CONFLICT (name) DO UPDATE
             SET kind = EXCLUDED.kind,
                 authority = EXCLUDED.authority,
                 description = EXCLUDED.description,
                 official = true,
                 geom = EXCLUDED.geom,
                 source = EXCLUDED.source,
                 source_version = EXCLUDED.source_version,
                 source_updated_at = EXCLUDED.source_updated_at,
                 restrictions = EXCLUDED.restrictions,
                 usage_note = EXCLUDED.usage_note`,
          [
            properties.name,
            properties.kind,
            properties.authority ?? 'Official dataset',
            properties.description ?? null,
            JSON.stringify(feature.geometry),
            properties.source ?? null,
            properties.version ?? null,
            properties.updated ?? null,
            properties.restrictions ?? null,
            properties.usage ?? null,
          ],
        );
        loaded += 1;
      }
    } catch (error) {
      logger.error({ err: error, file }, 'Could not load an official zone file');
    }
  }

  return loaded;
}

async function main(): Promise<void> {
  try {
    logger.info('Loading Natural Earth coastline');
    const { india, neighbours, allLand } = loadCountries();

    if (!india) {
      throw new Error('India was not found in the Natural Earth dataset');
    }

    const regional = clipToRegion(allLand);
    logger.info({ features: regional.length }, 'Clipped land features to the Indian Ocean region');

    const landRows = await insertLand(regional);
    logger.info({ rows: landRows }, 'Stored land mask');

    const client = await pool.connect();
    try {
      await insertDerivedZones(client, india, neighbours);
    } finally {
      await client.query('DROP TABLE IF EXISTS _seed_geo').catch(() => undefined);
      client.release();
    }

    const official = await loadOfficialZones();
    if (official > 0) {
      logger.info({ zones: official }, 'Loaded official zone geometry from data/zones');
    } else {
      logger.warn(
        'No official zone files found in backend/data/zones — all boundaries are derived ' +
          'approximations and are labelled as such wherever they reach the user.',
      );
    }

    const { rows } = await query<{ kind: string; count: string }>(
      'SELECT kind, count(*)::text AS count FROM maritime_zones GROUP BY kind ORDER BY kind',
    );
    for (const row of rows) {
      logger.info({ kind: row.kind, count: row.count }, 'Maritime zones ready');
    }
  } finally {
    await closePool();
  }
}

main().catch((error: unknown) => {
  logger.error({ err: error }, 'Geo seed failed');
  process.exitCode = 1;
});
