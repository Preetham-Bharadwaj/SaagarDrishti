import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * What one visitor may take from the free forecast services in a day.
 *
 * Open-Meteo answers this server for about 10,000 places a day and then refuses
 * everybody. One picture of the sea reads up to 25 places and one of the wind 49, so a
 * single person asking for new places without a pause could leave every boat without a
 * forecast in seconds. Past the allowance forecasts count as unread ("busy") for that
 * visitor alone. Official warnings and boundaries take none of it.
 */
export const PLACES_PER_VISITOR = 3_000;
const DAY_MS = 86_400_000;

/** Somebody's name for the count, and how many places that name may ask for. */
export interface Allowance {
  key: string;
  places: number;
}

const asking = new AsyncLocalStorage<readonly Allowance[]>();
let day = 0;
const taken = new Map<string, number>();

/** Runs a request's work so that what it asks the forecast services for is counted. */
export function onAllowance<T>(allowances: readonly Allowance[], work: () => T): T {
  return asking.run(allowances, work);
}

/** False when the visitor has none left. The server's own background reads always may. */
export function takeForecasts(places: number): boolean {
  const today = Math.floor(Date.now() / DAY_MS);
  if (today !== day) {
    day = today;
    taken.clear();
  }
  const allowances = asking.getStore() ?? [];
  if (allowances.some(({ key, places: most }) => (taken.get(key) ?? 0) + places > most)) {
    return false;
  }
  for (const { key } of allowances) taken.set(key, (taken.get(key) ?? 0) + places);
  return true;
}
