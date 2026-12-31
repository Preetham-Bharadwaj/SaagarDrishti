import {
  GENERAL_BULLETIN_LINK,
  OFFICIAL_PAGES,
  type SourceReason,
  type SourceRef,
  type SourceStatus,
} from '@saagardrishti/shared';

/** Every external provider the platform may quote, declared in one place. */
export const SOURCE_DEFINITIONS = {
  'open-meteo-marine': {
    name: 'Open-Meteo Marine Forecast',
    url: 'https://open-meteo.com/en/docs/marine-weather-api',
  },
  'open-meteo-forecast': {
    name: 'Open-Meteo Weather Forecast',
    url: 'https://open-meteo.com/en/docs',
  },
  // Only while Open-Meteo cannot be read, and only with a contact set. See `metNorway.ts`.
  'met-norway': {
    name: 'Data from MET Norway (backup wind and rain forecast)',
    url: 'https://api.met.no/doc/License',
  },
  'imd-cyclone': {
    name: 'IMD Cyclone Warning',
    url: 'https://rsmcnewdelhi.imd.gov.in/',
  },
  'imd-marine-bulletin': {
    name: 'IMD Sea Area & Coastal Bulletin',
    url: GENERAL_BULLETIN_LINK.url,
  },
  'imd-port-warning': {
    name: 'IMD Port Warning',
    url: OFFICIAL_PAGES.portWarnings,
  },
  // Open sea only. Never the coastal bulletin: see `highSeas.ts`.
  'imd-high-seas': {
    name: 'IMD High-Seas Forecast (open sea), via the US National Weather Service',
    url: 'https://wwmiws.wmo.int/index.php/metareas/bulletinset/8N/html',
  },
  // An outlook, not a warning: never the coastal bulletin. See `imdOutlook.ts`.
  'imd-outlook': {
    name: 'IMD Tropical Weather Outlook (North Indian Ocean), via the US National Weather Service',
    url: 'https://rsmcnewdelhi.imd.gov.in/',
  },
  // Only while it is in force; the file on the server is often an old one.
  'imd-storm-bulletin': {
    name: 'IMD special storm bulletin for ships (METAREA VIII), via the US National Weather Service',
    url: 'https://rsmcnewdelhi.imd.gov.in/',
  },
  // Supplementary: a US military centre, not an Indian authority.
  'jtwc-warning': {
    name: 'Joint Typhoon Warning Center (US) cyclone warnings, via the US National Weather Service',
    url: 'https://www.metoc.navy.mil/jtwc/jtwc.html',
  },
  'nasa-eonet': {
    name: 'NASA EONET natural events (severe storms), for general information',
    url: 'https://eonet.gsfc.nasa.gov/docs/v3',
  },
  'gdacs-cyclone': {
    name: 'GDACS Tropical Cyclone Alerts (UN/EU)',
    url: 'https://www.gdacs.org/',
  },
  'ndma-sachet': {
    name: 'NDMA SACHET Disaster Alerts (CAP)',
    url: 'https://sachet.ndma.gov.in/',
  },
  'incois-pfz': {
    name: 'INCOIS Potential Fishing Zone Advisory',
    url: 'https://incois.gov.in/MarineFisheries/PfzAdvisory',
  },
  'incois-erddap': {
    name: 'INCOIS ERDDAP Ocean Data',
    url: 'https://incois.gov.in/',
  },
  'noaa-chlorophyll': {
    name: 'NOAA CoastWatch satellite chlorophyll (NOAA-20 VIIRS)',
    url: 'https://coastwatch.noaa.gov/thredds/catalog/socd/coastwatch/catalog_viirs_n20_global_chlora_daily.html',
  },
  'noaa-sst': {
    name: 'NOAA CoastWatch blended sea surface temperature',
    url: 'https://coastwatch.noaa.gov/thredds/catalog/socd/coastwatch/catalog_coastwatch_sst_blended_ghrsst_aggregated.html',
  },
  tide: {
    name: 'Open-Meteo sea-level model (tide estimate, not a tide table)',
    url: 'https://open-meteo.com/en/docs/marine-weather-api',
  },
  // User-reported and unverified; never an official source.
  'saagardrishti-community': {
    name: 'SaagarDrishti community reports (user-reported, unverified)',
    url: 'https://github.com/',
  },
  'saagardrishti-db': {
    name: 'SaagarDrishti reference dataset',
    url: 'https://github.com/',
  },
} as const satisfies Record<string, { name: string; url: string }>;

export type SourceId = keyof typeof SOURCE_DEFINITIONS;

/** Forecast models: their facts are about the hours asked for, not about "now". */
export const isForecastSource = (id: string): boolean =>
  id.startsWith('open-meteo') || id === 'met-norway';

export interface BuildSourceRefInput {
  id: SourceId;
  status: SourceStatus;
  retrievedAt?: Date | string | null;
  note?: string;
  reason?: SourceReason;
}

export function buildSourceRef(input: BuildSourceRefInput): SourceRef {
  const definition = SOURCE_DEFINITIONS[input.id];
  const retrieved =
    input.retrievedAt == null
      ? null
      : input.retrievedAt instanceof Date
        ? input.retrievedAt
        : new Date(input.retrievedAt);

  const retrievedValid = retrieved !== null && !Number.isNaN(retrieved.getTime());

  return {
    id: input.id,
    name: definition.name,
    url: definition.url,
    status: input.status,
    retrievedAt: retrievedValid ? retrieved.toISOString() : null,
    ageSeconds: retrievedValid
      ? Math.max(0, Math.round((Date.now() - retrieved.getTime()) / 1000))
      : null,
    ...(input.note === undefined ? {} : { note: input.note }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  };
}

/** Collapses duplicates, keeping the freshest reference for each source. */
export function mergeSourceRefs(refs: SourceRef[]): SourceRef[] {
  const byId = new Map<string, SourceRef>();
  const rank: Record<SourceStatus, number> = { live: 2, cached: 1, unavailable: 0 };

  for (const ref of refs) {
    const existing = byId.get(ref.id);
    if (!existing) {
      byId.set(ref.id, ref);
      continue;
    }
    const better =
      rank[ref.status] > rank[existing.status] ||
      (rank[ref.status] === rank[existing.status] &&
        (ref.ageSeconds ?? Number.MAX_SAFE_INTEGER) <
          (existing.ageSeconds ?? Number.MAX_SAFE_INTEGER));
    if (better) {
      byId.set(ref.id, ref);
    }
  }

  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}
