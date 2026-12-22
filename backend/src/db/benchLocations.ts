import './requireTestDatabase';

import { performance } from 'node:perf_hooks';

import { closePool, query } from './pool';
import { planWithRules } from '../llm/planner';
import { listFeatures, findFeaturesNearby } from '../services/geoService';
import { readPlace, searchPlaces, warmPlaces } from '../services/placeService';

/**
 * How long finding a place takes, without any forecast, warning or model: those
 * are other people's servers. Run with a local test database:
 *
 *   npx tsx src/db/benchLocations.ts
 */
const RUNS = 200;

async function measure(name: string, work: (run: number) => unknown): Promise<void> {
  const times: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const start = performance.now();
    await work(run);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const at = (share: number): string => (times[Math.floor(share * (RUNS - 1))] ?? 0).toFixed(1);
  console.log(`${name.padEnd(44)} median ${at(0.5)} ms   p95 ${at(0.95)} ms`);
}

async function main(): Promise<void> {
  const start = performance.now();
  warmPlaces();
  console.log(`Reading the registry in, once: ${(performance.now() - start).toFixed(0)} ms`);
  const harbours = await listFeatures({ limit: 500 });
  const pick = (list: readonly string[], run: number): string => list[run % list.length] as string;
  const read =
    (...list: string[]) =>
    (run: number) =>
      readPlace(pick(list, run), harbours);

  await measure('Exact name', read('waves near Malpe', 'waves near Veraval', 'waves near Digha'));
  await measure('Other name', read('waves near Calicut', 'waves near Vizag', 'waves near Madras'));
  await measure('Misspelt', read('waves near Danushkodi', 'waves near Manglore'));
  await measure('Other script', read('ಮಲ್ಪೆ ಹತ್ತಿರ ಅಲೆ ಹೇಗಿದೆ?', 'சென்னையில் அலை எப்படி?'));
  await measure('Two places with the name', read('Can I fish near Kovalam?'));
  await measure('Unknown name', read('waves near Xyzabad'));
  await measure('Follow-up: plan and place', (run) => {
    const text = pick(['What about the wind there?', 'What about Mangaluru?'], run);
    planWithRules(text);
    return readPlace(text, harbours);
  });
  await measure('Search box', (run) =>
    searchPlaces(pick(['mal', 'gango', 'Ratnagari', 'ಮಲ್ಪೆ', 'kochi'], run), harbours),
  );
  // A new point each time, so that nothing is answered from memory.
  await measure('Nearest harbours (PostGIS)', (run) =>
    findFeaturesNearby({
      origin: { latitude: 8 + run * 0.06, longitude: 74 },
      radiusKm: 500,
      limit: 10,
    }),
  );
  await measure('Registry within 25 km (PostGIS)', (run) =>
    query(
      `SELECT id, name, ST_Distance(geom, p.g) AS m
         FROM coastal_locations,
              (SELECT ST_SetSRID(ST_MakePoint($1::float8, $2::float8), 4326)::geography AS g) p
        WHERE ST_DWithin(geom, p.g, 25000) ORDER BY m LIMIT 10`,
      [74.7, 12.8 + run * 0.01],
    ),
  );
  await closePool();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
