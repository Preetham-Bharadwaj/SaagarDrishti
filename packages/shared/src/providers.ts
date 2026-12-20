import type { SourceReason } from './sources';

/**
 * What each provider can and cannot answer for.
 *
 * Kept apart on purpose: a wave model is not a bulletin, a storm's position is
 * not a warning about it, and a forecast for the open sea is not one for the
 * coast. A provider satisfies only the capabilities it lists, and only where
 * and for as far ahead as it lists them.
 */
export const MARINE_CAPABILITIES = [
  'official_coastal_bulletin',
  'official_port_warning',
  'high_seas_bulletin',
  'fishing_zone_advisory',
  'cyclone_track',
  'official_cyclone_warning',
  'wave_forecast',
  'wind_forecast',
  'lightning_observation',
  'thunderstorm_forecast',
  'official_disaster_alert',
  'official_tide_table',
  'estimated_sea_level',
] as const;
export type MarineCapability = (typeof MARINE_CAPABILITIES)[number];

export const CAPABILITY_LABELS: Readonly<Record<MarineCapability, string>> = {
  official_coastal_bulletin: 'Official coastal marine bulletin',
  official_port_warning: 'Official port warning',
  high_seas_bulletin: 'High-seas bulletin',
  fishing_zone_advisory: 'Fishing-zone advisory',
  cyclone_track: 'Cyclone observation or track',
  official_cyclone_warning: 'Official cyclone warning',
  wave_forecast: 'Wave forecast',
  wind_forecast: 'Wind forecast',
  lightning_observation: 'Lightning observation',
  thunderstorm_forecast: 'Thunderstorm forecast',
  official_disaster_alert: 'Official disaster alert',
  official_tide_table: 'Official tide table',
  estimated_sea_level: 'Estimated sea level',
};

/**
 * How the platform stands with a provider.
 * - `automatic`: read by itself, seen working.
 * - `credentials`: built, but the provider wants an account; not seen working.
 * - `partial`: read by itself, but answers for only part of what its name suggests.
 * - `link_only`: people are sent to the official page; nothing is read from it.
 * - `permission`: the provider's agreement is needed before anything may be read.
 * - `unavailable`: no source of it is known that may be used.
 */
export type ProviderIntegration =
  'automatic' | 'credentials' | 'partial' | 'link_only' | 'permission' | 'unavailable';

export const INTEGRATION_LABELS: Readonly<Record<ProviderIntegration, string>> = {
  automatic: 'Working automatically',
  credentials: 'Built, waiting for access from the provider',
  partial: 'Partially supported',
  link_only: 'Official link only',
  permission: 'Requires permission',
  unavailable: 'Unavailable',
};

/** What kind of statement the provider makes. */
export type ProviderEvidence =
  | 'official_bulletin'
  | 'official_alert'
  | 'advisory'
  | 'observation'
  | 'forecast_model'
  | 'reference'
  | 'user_report';

/** One thing a provider can answer for, and the limits of that. */
export interface CapabilityGrant {
  capability: MarineCapability;
  /** How far ahead it reaches, in hours. Null: each item states its own validity. */
  horizonHours: number | null;
}

export interface ProviderDeclaration {
  id: string;
  name: string;
  /** Who issues the information, which is not always who serves it. */
  authority: string;
  dataType: string;
  evidence: ProviderEvidence;
  /** True only when its own words are an official warning in India. */
  officialWarnings: boolean;
  coverage: string;
  forecastPeriod: string;
  /** How its issue time, validity and age are known. */
  issueTime: string;
  validity: string;
  /** Older than this it is shown as old. Null when each item states its own end. */
  freshForSeconds: number | null;
  authentication: 'none' | 'account';
  integration: ProviderIntegration;
  attribution: string;
  licence: string;
  url: string;
  grants: readonly CapabilityGrant[];
  /** Capabilities it may stand in for when the first choice cannot be read. */
  standsInFor: readonly MarineCapability[];
  /** What it must not be taken for, or what is missing. */
  limits: string;
}

export type ProviderAvailability = 'available' | 'old_copy' | 'unavailable' | 'not_read_yet';

/**
 * How things stand with a provider for one place and time, in a word each.
 * - `valid`: read, and it covers the place and time asked about.
 * - `outside_coverage`: read, but not for that place or time.
 * - `expired`: what was read last no longer holds.
 * - `link_only`: people open the official page; nothing is read from it.
 * - `credentials_required`: the provider has not given access yet.
 * - `temporarily_unavailable`: it can be read, but not at the moment.
 * - `not_implemented`: nothing is read and nothing is linked.
 * - `not_checked`: nobody has asked it yet, so nothing is claimed.
 * - `turned_off`: not asked here, by configuration (JTWC in production).
 */
export const PROVIDER_STATUS_LABELS = {
  valid: 'Retrieved and valid',
  outside_coverage: 'Retrieved, but outside the place or time asked about',
  expired: 'Retrieved, but expired',
  link_only: 'Official link only',
  credentials_required: 'Credentials required',
  temporarily_unavailable: 'Temporarily unavailable',
  not_implemented: 'Not implemented',
  not_checked: 'Not checked yet',
  turned_off: 'Turned off on this server',
} as const;
export type ProviderStatus = keyof typeof PROVIDER_STATUS_LABELS;

/** Whether the provider itself was ever seen to answer, or only sample files of ours. */
export const VERIFICATION_LABELS = {
  live: 'Seen working with the provider',
  samples_only: 'Tested with sample data only, never with a real account',
  none: 'Never seen working here',
  not_applicable: '',
} as const;
export type ProviderVerification = keyof typeof VERIFICATION_LABELS;

export interface ProviderReport extends ProviderDeclaration {
  availability: ProviderAvailability;
  status: ProviderStatus;
  verification: ProviderVerification;
  /** A code, never an address, a setting or an error text. */
  failureReason: SourceReason | null;
  retrievedAt: string | null;
}

export interface CapabilityReport {
  capability: MarineCapability;
  /**
   * `available`: a provider that really offers this answered, for this place
   * and time. `link`: only an official page to read. `none`: neither.
   */
  state: 'available' | 'link' | 'none';
  providerId: string | null;
  /** True when `providerId` is standing in for the first choice. */
  fallback: boolean;
}

export interface ProvidersResponse {
  generatedAt: string;
  providers: ProviderReport[];
  capabilities: CapabilityReport[];
}
