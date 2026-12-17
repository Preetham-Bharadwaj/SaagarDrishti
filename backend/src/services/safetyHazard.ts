import { describeSafetyAlert, type SafetyAlert } from '@saagardrishti/shared';

import { SOURCE_DEFINITIONS, type SourceId } from '../datasources';

/** Evidence that is read, and can fail, together. */
export type HazardFamily =
  | 'sachet'
  | 'bulletins'
  | 'cyclones'
  | 'waves'
  | 'weather'
  | 'destination_waves'
  | 'destination_weather'
  | 'zones'
  | 'community'
  | 'route';

/** One danger as the evidence shows it now, before any history is considered. */
export interface Hazard extends Omit<
  SafetyAlert,
  'lastCheckedAt' | 'verified' | 'status' | 'revision' | 'firstSeenAt' | 'acknowledgedAt'
> {
  family: HazardFamily;
  /** A change in this is news even when the severity is the same. */
  materialKey: string;
}

/** Fills in the English text of a hazard whose sentence comes from a template. */
export function worded(hazard: Omit<Hazard, 'description'>): Hazard {
  return {
    ...hazard,
    description: describeSafetyAlert({ ...hazard, description: '', verified: true }, 'en'),
  };
}

export function hazardSource(
  id: SourceId,
  official: boolean,
  url: string | null = SOURCE_DEFINITIONS[id].url,
): Hazard['source'] {
  return { id, name: SOURCE_DEFINITIONS[id].name, url, official };
}
