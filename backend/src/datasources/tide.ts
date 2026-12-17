import type { GeoPoint, TideReading } from '@saagardrishti/shared';

import { env } from '../config/env';

/**
 * Tide predictions.
 *
 * Deliberately unconfigured by default — see `config/env.ts` and
 * `docs/DATA_SOURCES.md`. No free, India-wide tide-prediction API with a
 * confirmed stable public contract was found while this was built: NOAA's
 * Tides & Currents API only covers US stations, and the commercial options
 * (Stormglass, WorldTides) are key-gated services this project has not
 * verified against a real key. A silently-dropped "tide" is worse than an
 * honest "not available" — this platform never fabricates a tide time or
 * height, the same rule as every other source.
 *
 * `TIDE_API_BASE`/`TIDE_API_KEY` are reserved for whoever verifies a real
 * source: wire the actual request here, behind the same unset-by-default
 * gate the INCOIS ERDDAP adapter uses, and this function's `unavailable`
 * path should need no other caller change.
 */
export async function fetchTide(location: GeoPoint): Promise<TideReading> {
  if (env.sources.tideApiBase === null) {
    return {
      location,
      status: 'unavailable',
      nextHigh: null,
      nextLow: null,
      note:
        'No verified tide data source is configured (TIDE_API_BASE/TIDE_API_KEY unset). ' +
        'See docs/DATA_SOURCES.md for candidate providers to verify yourself.',
    };
  }

  // No provider has been wired yet even when a base URL is set, since none
  // has been verified — say so plainly rather than guessing a request shape.
  return {
    location,
    status: 'unavailable',
    nextHigh: null,
    nextLow: null,
    note: 'TIDE_API_BASE is set, but no verified request format has been implemented for it yet.',
  };
}
