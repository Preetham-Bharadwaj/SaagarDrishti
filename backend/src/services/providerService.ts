import {
  MARINE_CAPABILITIES,
  OFFICIAL_PAGES,
  type CapabilityReport,
  type GeoPoint,
  type MarineCapability,
  type ProviderAvailability,
  type ProviderDeclaration,
  type ProviderReport,
  type ProviderStatus,
  type ProvidersResponse,
} from '@saagardrishti/shared';

import {
  fetchCoastalBulletins,
  fetchHighSeasForecast,
  highSeasAreaAt,
  pageFor,
  providersFor,
  provides,
  PROVIDERS,
  whyUnread,
} from '../datasources';
import { env } from '../config/env';
import { query } from '../db/pool';
import { coastalStanding, highSeasStanding, type Standing } from './bulletinStanding';
import { findNearestFeature } from './geoService';

/** How a provider last did, from the health figures every read leaves behind. */
export interface ProviderHealth {
  lastSuccessAt: Date | null;
  lastErrorAt: Date | null;
  lastError: string | null;
}

/**
 * - `available`: its last read worked, recently enough.
 * - `old_copy`: it worked once, and has failed or not been read since.
 * - `not_read_yet`: nothing is known either way. That is not "available".
 */
function availabilityOf(
  health: ProviderHealth | undefined,
  freshForSeconds: number | null,
  now: Date,
): ProviderAvailability {
  if (!health || (!health.lastSuccessAt && !health.lastErrorAt)) return 'not_read_yet';
  if (!health.lastSuccessAt) return 'unavailable';
  const failedSince = (health.lastErrorAt?.getTime() ?? 0) > health.lastSuccessAt.getTime();
  // A source without an age limit of its own is asked several times a day.
  const age = (now.getTime() - health.lastSuccessAt.getTime()) / 1000;
  return failedSince || age > (freshForSeconds ?? 86_400) ? 'old_copy' : 'available';
}

/** Sources that nothing is fetched from: our own tables and other fishermen's reports. */
const OWN = new Set(['saagardrishti-db', 'saagardrishti-community']);

const LINKED_PAGES = new Set<string>(Object.values(OFFICIAL_PAGES));

/**
 * One word for how it stands. "Retrieved and valid" needs a read that worked,
 * lately enough, and that holds for the place and time: `standing` says so for
 * the bulletins, which carry their own area and end.
 */
function statusOf(
  provider: ProviderDeclaration,
  availability: ProviderAvailability,
  health: ProviderHealth | undefined,
  standing: Standing | undefined,
  hoursAhead: number,
): ProviderStatus {
  const { integration, grants } = provider;
  if (provider.id === 'jtwc-warning' && !env.sources.jtwcEnabled) return 'turned_off';
  if (provider.id === 'met-norway' && !env.sources.metNorwayContact) return 'turned_off';
  if (integration === 'link_only') return 'link_only';
  if (integration === 'permission' || integration === 'unavailable') {
    return LINKED_PAGES.has(provider.url) ? 'link_only' : 'not_implemented';
  }
  if (
    integration === 'credentials' &&
    !health?.lastSuccessAt &&
    (!health?.lastError || whyUnread(health.lastError).reason === 'access')
  ) {
    return 'credentials_required';
  }
  if (availability === 'not_read_yet') return 'not_checked';
  if (availability === 'unavailable') return 'temporarily_unavailable';
  if (availability === 'old_copy') {
    const failedSince = (health?.lastErrorAt ?? 0) > (health?.lastSuccessAt ?? 0);
    return failedSince ? 'temporarily_unavailable' : 'expired';
  }
  const reaches =
    grants.length === 0 ||
    grants.some(({ horizonHours }) => horizonHours === null || hoursAhead <= horizonHours);
  return reaches ? (standing ?? 'valid') : 'outside_coverage';
}

/** Pure. Exported for tests. */
export function reportProviders(
  health: ReadonlyMap<string, ProviderHealth>,
  now: Date,
  standings: ReadonlyMap<string, Standing> = new Map(),
  hoursAhead = 0,
): ProviderReport[] {
  return PROVIDERS.map((provider) => {
    const seen = health.get(provider.id);
    const linked = provider.integration === 'link_only' || provider.integration === 'permission';
    const availability = linked
      ? 'unavailable'
      : OWN.has(provider.id)
        ? 'available'
        : availabilityOf(seen, provider.freshForSeconds, now);
    return {
      ...provider,
      availability,
      status: statusOf(provider, availability, seen, standings.get(provider.id), hoursAhead),
      verification:
        linked || OWN.has(provider.id)
          ? 'not_applicable'
          : seen?.lastSuccessAt
            ? 'live'
            : provider.integration === 'credentials'
              ? 'samples_only'
              : 'none',
      failureReason:
        !linked &&
        (availability === 'unavailable' || availability === 'old_copy') &&
        seen?.lastError
          ? whyUnread(seen.lastError).reason
          : null,
      retrievedAt: seen?.lastSuccessAt?.toISOString() ?? null,
    };
  });
}

/**
 * Who answers for each capability here and then. A provider that works still
 * answers only for what it offers: with every forecast model up and IMD down,
 * the coastal bulletin is a link, and nothing else. Pure; exported for tests.
 */
export function reportCapabilities(
  providers: readonly ProviderReport[],
  point: GeoPoint | null,
  hoursAhead: number,
): CapabilityReport[] {
  const working = new Set(providers.filter(({ status }) => status === 'valid').map(({ id }) => id));
  const reaches = (id: string): boolean =>
    id !== 'imd-high-seas' || point === null || highSeasAreaAt(point) !== null;
  return MARINE_CAPABILITIES.map((capability: MarineCapability) => {
    const found = providersFor(capability).find(
      ({ id }) => working.has(id) && provides(id, capability, hoursAhead) && reaches(id),
    );
    if (found) {
      const fallback = found.standsInFor.includes(capability);
      return { capability, state: 'available', providerId: found.id, fallback };
    }
    const page = pageFor(capability);
    return {
      capability,
      state: page ? 'link' : 'none',
      providerId: page?.id ?? null,
      fallback: false,
    };
  });
}

/**
 * Whether the bulletins read last hold for this place and time. Only sources
 * that last answered are looked at, through the same cache the answers use.
 */
async function readStandings(
  health: ReadonlyMap<string, ProviderHealth>,
  point: GeoPoint | null,
  at: Date,
  now: Date,
): Promise<Map<string, Standing>> {
  const standings = new Map<string, Standing>();
  const worked = (id: string): boolean => Boolean(health.get(id)?.lastSuccessAt);
  const [coastal, openSea, coast] = await Promise.all([
    worked('imd-marine-bulletin') ? fetchCoastalBulletins() : null,
    worked('imd-high-seas') ? fetchHighSeasForecast() : null,
    point ? findNearestFeature(point).catch(() => null) : null,
  ]);
  if (coastal?.ok) {
    const state = coast?.properties.state ?? null;
    // Beside no known coast, no bulletin can be said to be the right one.
    standings.set(
      'imd-marine-bulletin',
      point && !state ? 'outside_coverage' : coastalStanding(coastal.value, state, at, now),
    );
  }
  if (openSea?.ok) {
    standings.set('imd-high-seas', highSeasStanding(openSea.value, point, at, now));
  }
  return standings;
}

export async function buildProviders(
  point: GeoPoint | null,
  hoursAhead: number,
  now = new Date(),
): Promise<ProvidersResponse> {
  const { rows } = await query<{
    source_id: string;
    last_success_at: Date | null;
    last_error_at: Date | null;
    last_error: string | null;
  }>('SELECT source_id, last_success_at, last_error_at, last_error FROM source_health');
  const health = new Map(
    rows.map((row) => [
      row.source_id,
      {
        lastSuccessAt: row.last_success_at,
        lastErrorAt: row.last_error_at,
        lastError: row.last_error,
      },
    ]),
  );
  const at = new Date(now.getTime() + hoursAhead * 3_600_000);
  const standings = await readStandings(health, point, at, now);
  const providers = reportProviders(health, now, standings, hoursAhead);
  return {
    generatedAt: now.toISOString(),
    providers,
    capabilities: reportCapabilities(providers, point, hoursAhead),
  };
}
