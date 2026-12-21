/**
 * Times the PostGIS geofence check and a sea route on the local test database:
 *
 *   TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/saagar_demo_test \
 *   EXPECT_DATABASE=saagar_demo_test npm run bench:geofence
 *
 * Reads only; refuses to start on anything but an approved local test database.
 */
import './requireTestDatabase';
import { pool } from './pool';
import { tracePath } from '../services/routeNetwork';
import { checkGeofence } from '../services/zoneService';

const RUNS = 30;
const ROUTES = 8;

/** Off the Gulf of Mannar line, off Kochi and off Chennai. */
const POINTS = [
  { label: 'Gulf of Mannar', latitude: 9.3, longitude: 79.3 },
  { label: 'off Kochi', latitude: 9.95, longitude: 75.9 },
  { label: 'off Chennai', latitude: 13.1, longitude: 80.6 },
];

function summary(times: number[]): string {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (share: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!;
  return `median ${Math.round(at(0.5))} ms, p95 ${Math.round(at(0.95))} ms (${times.length} runs)`;
}

async function timed(work: () => Promise<unknown>): Promise<number> {
  const started = performance.now();
  await work();
  return performance.now() - started;
}

async function main(): Promise<void> {
  for (const { label, ...point } of POINTS) {
    const times: number[] = [];
    for (let run = 0; run < RUNS; run += 1) times.push(await timed(() => checkGeofence(point)));
    console.log(`point check, ${label}: ${summary(times)}`);
  }
  // Each trip on a grid not read before, so none is answered from memory.
  const fresh: number[] = [];
  const again: number[] = [];
  for (let run = 0; run < ROUTES; run += 1) {
    const origin = { latitude: 8.6 + run * 0.3, longitude: 76.6 - run * 0.06 };
    const trip = {
      origin,
      destination: { latitude: origin.latitude + 0.2, longitude: origin.longitude - 0.35 },
      insideZones: [],
    };
    fresh.push(await timed(() => tracePath(trip)));
    again.push(await timed(() => tracePath(trip)));
  }
  console.log(`route, new grid: ${summary(fresh)}`);
  console.log(`route, same grid again: ${summary(again)}`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'The benchmark failed');
    process.exitCode = 1;
  })
  .finally(() => pool.end());
