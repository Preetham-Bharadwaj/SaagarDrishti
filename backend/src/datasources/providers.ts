import {
  GENERAL_BULLETIN_LINK,
  OFFICIAL_PAGES,
  type CapabilityGrant,
  type MarineCapability,
  type ProviderDeclaration,
} from '@saagardrishti/shared';

import { SOURCE_DEFINITIONS, type SourceId } from './sourceRegistry';

/**
 * What every provider is, what it answers for, and on what terms.
 *
 * `SOURCE_DEFINITIONS` names the sources the platform reads. This adds what each
 * of them may be used for, and the official ones that can only be linked. A
 * grant is something the provider itself offers: a wave model is never given
 * `official_coastal_bulletin`, however good it is, so nothing that looks a
 * capability up here can let a forecast or a storm list clear a trip.
 */

const grant = (
  capability: MarineCapability,
  horizonHours: number | null = null,
): CapabilityGrant => ({ capability, horizonHours });

type Declared = Omit<ProviderDeclaration, 'id' | 'name' | 'url'>;

const DAY = 86_400;
const IMD = 'India Meteorological Department (IMD)';
const IMD_ACCOUNT = {
  authority: IMD,
  officialWarnings: true,
  authentication: 'account',
  integration: 'credentials',
  attribution: IMD,
  licence: 'For registered users, on IMD’s terms',
  standsInFor: [],
} as const;
const OPEN_METEO = {
  authority: 'Open-Meteo, from national weather models',
  evidence: 'forecast_model',
  officialWarnings: false,
  forecastPeriod: '7 days, hour by hour',
  issueTime: 'Not stated per value; the time it was read is kept',
  validity: 'Each hour on its own',
  freshForSeconds: 6 * 3600,
  authentication: 'none',
  integration: 'automatic',
  attribution: 'Weather data by Open-Meteo.com',
  licence: 'CC BY 4.0; free for non-commercial use',
  standsInFor: [],
} as const;
const COASTWATCH = {
  authority: 'NOAA CoastWatch (United States)',
  evidence: 'observation',
  officialWarnings: false,
  issueTime: 'Date of each image',
  validity: 'None; always shown with its dates',
  freshForSeconds: 10 * DAY,
  authentication: 'none',
  integration: 'automatic',
  attribution: 'NOAA CoastWatch',
  licence: 'Public domain',
  grants: [],
  standsInFor: [],
} as const;

const READ: Readonly<Record<SourceId, Declared>> = {
  'open-meteo-marine': {
    ...OPEN_METEO,
    dataType: 'Waves, swell, sea temperature and surface current',
    coverage: 'Any point at sea; one model value for an area of several kilometres',
    grants: [grant('wave_forecast', 168)],
    limits: 'A model. It is not an official bulletin and never clears a trip.',
  },
  'open-meteo-forecast': {
    ...OPEN_METEO,
    dataType: 'Wind, gusts, rain, visibility and weather code',
    coverage: 'Any point',
    grants: [grant('wind_forecast', 168), grant('thunderstorm_forecast', 168)],
    limits: 'A model. A thunderstorm in it is a forecast, never an observed strike.',
  },
  'met-norway': {
    ...OPEN_METEO,
    authority: 'Norwegian Meteorological Institute (MET Norway), from the ECMWF model',
    dataType: 'Steady wind, rain and a weather symbol',
    coverage: 'Any point',
    forecastPeriod: 'About two and a half days, hour by hour',
    attribution: 'Data from MET Norway',
    licence:
      'CC BY 4.0. Its terms ask for a contact with each request, so it is off unless MET_NORWAY_CONTACT is set',
    grants: [grant('wind_forecast', 54)],
    standsInFor: ['wind_forecast'],
    limits:
      'A backup, used only while Open-Meteo cannot be read. No gusts, visibility or chance of thunder: those count as not read, so it never makes a sea calm.',
  },
  tide: {
    ...OPEN_METEO,
    dataType: 'Sea level from a model, with the high and low points found in it',
    coverage: 'Open water near the point; harbours and rivers differ',
    grants: [grant('estimated_sea_level', 168)],
    limits: 'An estimate. It is not a tide table.',
  },
  'imd-cyclone': {
    ...IMD_ACCOUNT,
    dataType: 'Observed and forecast positions of a cyclonic storm',
    evidence: 'observation',
    coverage: 'North Indian Ocean',
    forecastPeriod: 'As far as IMD’s track goes',
    issueTime: 'Time of each position (UTC)',
    validity: 'None stated; a track whose newest position is two days old is dropped',
    freshForSeconds: 1800,
    grants: [grant('cyclone_track')],
    limits: 'Where the storm is, not the warning text. Not yet seen working with an account.',
  },
  'imd-marine-bulletin': {
    ...IMD_ACCOUNT,
    dataType: 'Sea-area and coastal bulletins: warning, wind, sea, visibility, port signal',
    evidence: 'official_bulletin',
    coverage: 'Each bulletin names its own stretch of coast or sea',
    forecastPeriod: 'Usually 12 to 24 hours',
    issueTime: 'Stated. The clock it is on is not, so it is read cautiously both ways',
    validity: 'Stated in hours',
    freshForSeconds: 3600,
    grants: [grant('official_coastal_bulletin')],
    limits:
      'Counts only for a coast it names, while it is in force. Not yet seen working with an account.',
  },
  'imd-port-warning': {
    ...IMD_ACCOUNT,
    dataType: 'Warnings for named ports',
    evidence: 'official_bulletin',
    coverage: 'The ports it names',
    forecastPeriod: 'Until IMD withdraws it',
    issueTime: 'Date only',
    validity: 'Not stated',
    freshForSeconds: 3600,
    grants: [grant('official_port_warning')],
    limits: 'Not yet seen working with an account.',
  },
  'imd-high-seas': {
    authority: `${IMD}, issuing service for METAREA VIII (N)`,
    dataType: 'Storm warning, wind, wave height, weather and visibility for ships',
    evidence: 'official_bulletin',
    officialWarnings: true,
    coverage:
      'Open sea only: Arabian Sea and Bay of Bengal from the equator to 23°45′N. Not the coast',
    forecastPeriod: 'About 42 hours',
    issueTime: 'Stated (UTC)',
    validity: 'Stated (UTC), for the bulletin and for each area',
    freshForSeconds: null,
    authentication: 'none',
    integration: 'partial',
    attribution:
      'India Meteorological Department; relayed by the US National Weather Service, which does not endorse this use',
    licence:
      'Served as public-domain information by the US NWS. Quoted unaltered, with attribution, not commercially',
    grants: [grant('high_seas_bulletin')],
    standsInFor: [],
    limits: 'Never counts as the coastal bulletin or a port warning.',
  },
  'imd-outlook': {
    authority: `${IMD}, RSMC Tropical Cyclones New Delhi`,
    dataType:
      'Low-pressure systems, chance of a depression forming day by day, wind and sea warnings',
    evidence: 'official_bulletin',
    officialWarnings: true,
    coverage: 'Bay of Bengal and Arabian Sea as a whole',
    forecastPeriod: '7 days, in 24-hour steps from 0300 UTC',
    issueTime: 'Stated (UTC)',
    validity: 'Not stated beyond its 7 days; not used 36 hours after issue (our own limit)',
    freshForSeconds: 36 * 3600,
    authentication: 'none',
    integration: 'automatic',
    attribution:
      'India Meteorological Department; relayed by the US National Weather Service, which does not endorse this use',
    licence:
      'Served as public-domain information by the US NWS. Quoted unaltered, with attribution, not commercially',
    grants: [grant('cyclone_track', 168)],
    standsInFor: [],
    limits:
      'An outlook for a whole sea. It may add a warning; it never counts as the coastal bulletin or a port warning, and "NIL" in it is not an all-clear for a coast.',
  },
  'imd-storm-bulletin': {
    authority: `${IMD}, issuing service for METAREA VIII (N)`,
    dataType: 'A storm’s position, strength and forecast track, with the open-sea forecast',
    evidence: 'official_bulletin',
    officialWarnings: true,
    coverage: 'Open sea, METAREA VIII (N). Not the coast',
    forecastPeriod: 'About a day, as stated in each bulletin',
    issueTime: 'Stated (UTC); positions in IST',
    validity: 'Stated (UTC). An expired one is never used, though the server keeps it',
    freshForSeconds: null,
    authentication: 'none',
    integration: 'partial',
    attribution:
      'India Meteorological Department; relayed by the US National Weather Service, which does not endorse this use',
    licence:
      'Served as public-domain information by the US NWS. Quoted unaltered, with attribution, not commercially',
    grants: [grant('cyclone_track')],
    standsInFor: [],
    limits:
      'Issued only while there is a storm. None in force says nothing about whether there is one. Seen working only with an expired copy.',
  },
  'jtwc-warning': {
    authority: 'Joint Typhoon Warning Center (US Navy and Air Force)',
    dataType: 'Storm position, movement, 1-minute wind, position accuracy and forecast track',
    evidence: 'observation',
    officialWarnings: false,
    coverage: 'North Indian Ocean (files WTIO31 to WTIO33)',
    forecastPeriod: 'Up to 5 days',
    issueTime: 'Day and hour in the heading; month and year only in the remarks',
    validity: 'Not stated; not used 12 hours after issue (our own limit, they come every 6 hours)',
    freshForSeconds: 12 * 3600,
    authentication: 'none',
    integration: 'automatic',
    attribution: 'Joint Typhoon Warning Center; relayed by the US National Weather Service',
    licence:
      'Relayed by the US NWS. Search-engine copies of JTWC’s notice call its products public information that may be distributed or copied, with the 17 U.S.C. § 403 notice for third parties; JTWC’s own page refused to be read automatically, so this was not confirmed first-hand. Off in production unless JTWC_ENABLED=true',
    grants: [grant('cyclone_track', 120)],
    standsInFor: ['cyclone_track'],
    limits:
      'Not an Indian authority: never an official cyclone or port warning. Its 1-minute wind is not IMD’s 3-minute wind and is never converted into it. Old files stay on the server, so most are not current.',
  },
  'nasa-eonet': {
    authority: 'NASA Earth Observatory Natural Event Tracker',
    dataType: 'Open storm events with their past positions',
    evidence: 'observation',
    officialWarnings: false,
    coverage: 'Whole world; used for the North Indian Ocean only',
    forecastPeriod: 'None: past positions only',
    issueTime: 'Time of each position (UTC)',
    validity:
      'While NASA keeps the event open; a position over a day old is not used (our own limit)',
    freshForSeconds: 6 * 3600,
    authentication: 'none',
    integration: 'automatic',
    attribution: 'NASA EONET',
    licence: 'Public; NASA says it is for visualisation and general information only',
    grants: [grant('cyclone_track')],
    standsInFor: ['cyclone_track'],
    limits:
      'Its storms in this region are taken from JTWC, so it never confirms JTWC. An empty list is never "no cyclone".',
  },
  'gdacs-cyclone': {
    authority: 'GDACS (United Nations and European Commission)',
    dataType: 'Latest position and strength of active cyclones',
    evidence: 'observation',
    officialWarnings: false,
    coverage: 'Whole world; used for the North Indian Ocean',
    forecastPeriod: 'None: the latest position only',
    issueTime: 'Time of the latest update (UTC)',
    validity: 'While GDACS marks the event as current',
    freshForSeconds: 1800,
    authentication: 'none',
    integration: 'automatic',
    attribution: 'GDACS, www.gdacs.org',
    licence: 'Public feed, with attribution',
    grants: [grant('cyclone_track')],
    standsInFor: ['cyclone_track'],
    limits: 'Not an Indian authority: it is never an official cyclone warning.',
  },
  'ndma-sachet': {
    authority: 'National Disaster Management Authority, for IMD and the state authorities',
    dataType: 'Disaster alerts (CAP)',
    evidence: 'official_alert',
    officialWarnings: true,
    coverage: 'India; each alert names or draws its own area',
    forecastPeriod: 'Each alert’s own',
    issueTime: 'Stated',
    validity: 'Stated; an alert past its end is not shown',
    freshForSeconds: 2 * 3600,
    authentication: 'none',
    integration: 'automatic',
    attribution: 'NDMA SACHET and the issuing authority',
    licence: 'Public alert feed',
    grants: [grant('official_disaster_alert')],
    standsInFor: [],
    limits: 'An empty list does not replace the coastal bulletin or a port warning.',
  },
  'incois-pfz': {
    authority: 'INCOIS, Ministry of Earth Sciences',
    dataType: 'Potential Fishing Zone advisory lines',
    evidence: 'advisory',
    officialWarnings: false,
    coverage: 'Indian coast, by sector',
    forecastPeriod: 'The day of issue; INCOIS states no end',
    issueTime: 'Advisory date',
    validity: 'Not stated; after two days it is not used for a new trip (our own limit)',
    freshForSeconds: 12 * 3600,
    authentication: 'none',
    integration: 'automatic',
    attribution: 'INCOIS, Ministry of Earth Sciences, Government of India',
    licence: 'Not for commercial reproduction without permission',
    grants: [grant('fishing_zone_advisory')],
    standsInFor: [],
    limits: 'Where fish are likelier, not where it is safe.',
  },
  'incois-erddap': {
    authority: 'INCOIS, Ministry of Earth Sciences',
    dataType: 'Archive of ocean observations',
    evidence: 'observation',
    officialWarnings: false,
    coverage: 'Indian Ocean',
    forecastPeriod: 'None: past data only',
    issueTime: 'Time of each value',
    validity: 'None',
    freshForSeconds: DAY,
    authentication: 'none',
    integration: 'partial',
    attribution: 'INCOIS',
    licence: 'As stated for each dataset',
    grants: [],
    standsInFor: [],
    limits: 'Its catalogue holds no ocean-state forecast (checked 20 Dec 2026).',
  },
  'noaa-chlorophyll': {
    ...COASTWATCH,
    dataType: 'Satellite chlorophyll',
    coverage: 'Any clear sea; cloud leaves gaps',
    forecastPeriod: 'None: the last ten images',
    limits: 'Says nothing about safety or about where the fish are.',
  },
  'noaa-sst': {
    ...COASTWATCH,
    dataType: 'Blended satellite sea temperature',
    coverage: 'Whole ocean',
    forecastPeriod: 'None: daily images',
    limits: 'Says nothing about safety.',
  },
  'saagardrishti-community': {
    authority: 'Other fishermen using this app',
    dataType: 'Reports from the water',
    evidence: 'user_report',
    officialWarnings: false,
    coverage: 'Where people report',
    forecastPeriod: 'None',
    issueTime: 'Time of the report',
    validity: 'A few hours',
    freshForSeconds: 6 * 3600,
    authentication: 'none',
    integration: 'automatic',
    attribution: 'Users of this app',
    licence: 'Shared by consent',
    grants: [],
    standsInFor: [],
    limits: 'Unverified. No report never means that a place is quiet or safe.',
  },
  'saagardrishti-db': {
    authority: 'Compiled by this project from open data',
    dataType: 'Harbours, coastline and approximate zones',
    evidence: 'reference',
    officialWarnings: false,
    coverage: 'Indian coast',
    forecastPeriod: 'None',
    issueTime: 'Not applicable',
    validity: 'Not applicable',
    freshForSeconds: null,
    authentication: 'none',
    integration: 'automatic',
    attribution: 'Open data and this project’s own approximations, as listed in the documentation',
    licence: 'As listed in the documentation',
    grants: [],
    standsInFor: [],
    limits: 'Approximate. Its lines are not legal boundaries.',
  },
};

const ON_THE_PAGE = {
  issueTime: 'On the official page',
  validity: 'On the official page',
  freshForSeconds: null,
  standsInFor: [],
} as const;
const IMD_PAGE = {
  ...ON_THE_PAGE,
  authority: IMD,
  evidence: 'official_bulletin',
  officialWarnings: true,
  authentication: 'none',
  integration: 'link_only',
  attribution: IMD,
  licence: 'Copyright IMD. No permission for automatic use is stated, so it is not read',
  limits: 'Opened by a person. The app does not know what it says.',
} as const;
const NOT_USED = {
  ...ON_THE_PAGE,
  officialWarnings: false,
  integration: 'permission',
  attribution: 'None: not used',
  grants: [],
} as const;

/** Official sources that nothing is read from. Their grants say what the page is for. */
const LINKED: readonly ProviderDeclaration[] = [
  {
    ...IMD_PAGE,
    id: 'imd-bulletin-pages',
    name: 'IMD coastal bulletin pages',
    dataType: 'Coastal bulletins, one page per forecasting office',
    coverage: 'All coastal states. Puducherry and Daman and Diu are not named on them',
    forecastPeriod: 'Usually 12 to 24 hours',
    url: GENERAL_BULLETIN_LINK.url,
    grants: [grant('official_coastal_bulletin')],
  },
  {
    ...IMD_PAGE,
    id: 'imd-port-page',
    name: 'IMD port warning page',
    dataType: 'Port warnings',
    coverage: 'Indian ports',
    forecastPeriod: 'Until withdrawn',
    url: OFFICIAL_PAGES.portWarnings,
    grants: [grant('official_port_warning')],
  },
  {
    ...IMD_PAGE,
    id: 'imd-cyclone-page',
    name: 'IMD cyclone warnings (RSMC New Delhi)',
    dataType: 'Cyclone bulletins and warnings',
    coverage: 'North Indian Ocean',
    forecastPeriod: 'As stated in each bulletin',
    url: OFFICIAL_PAGES.cyclones,
    grants: [grant('official_cyclone_warning')],
  },
  {
    ...NOT_USED,
    id: 'mosdac-cyclone',
    name: 'ISRO MOSDAC cyclone and satellite products',
    authority: 'Space Applications Centre, ISRO',
    dataType: 'Satellite pictures and cyclone track estimates',
    evidence: 'observation',
    coverage: 'Indian Ocean',
    forecastPeriod: 'As stated on the page',
    authentication: 'account',
    integration: 'link_only',
    licence:
      'Data downloads need a MOSDAC account. Its live pages are web apps with no documented interface; its policy page could not be read',
    url: 'https://www.mosdac.gov.in/cyclone',
    limits: 'Linked only. Nothing is read from it.',
  },
  {
    ...NOT_USED,
    id: 'imd-forecast-programme',
    name: 'IMD tropical cyclone forecast programme (WTIN31)',
    authority: IMD,
    dataType: 'Chance of cyclogenesis, in tables',
    evidence: 'official_bulletin',
    coverage: 'North Indian Ocean',
    forecastPeriod: '7 days',
    authentication: 'none',
    integration: 'unavailable',
    licence: 'Public via the US NWS',
    url: 'https://tgftp.nws.noaa.gov/data/raw/wt/',
    limits:
      'Not used: the text is a PDF turned to text, its tables scattered. The outlook (WTIN20) gives the same chances from the same office.',
  },
  {
    ...NOT_USED,
    id: 'incois-osf',
    name: 'INCOIS Ocean State Forecast',
    authority: 'INCOIS, Ministry of Earth Sciences',
    dataType: 'Waves, swell, currents, sea temperature and sea-state advisories',
    evidence: 'forecast_model',
    coverage: 'Indian seas and coast',
    forecastPeriod: 'Several days',
    authentication: 'none',
    licence: 'No machine access is documented. INCOIS must agree before a program reads its files',
    url: OFFICIAL_PAGES.oceanState,
    limits: 'Linked only. Open-Meteo’s model is used for waves instead, and named as such.',
  },
  {
    ...NOT_USED,
    id: 'lightning-network',
    name: 'Observed lightning (IMD or IITM)',
    authority: 'IMD; Indian Institute of Tropical Meteorology',
    dataType: 'Observed lightning strikes',
    evidence: 'observation',
    coverage: 'India',
    forecastPeriod: 'None',
    authentication: 'account',
    licence: 'Access must be granted by IMD or IITM',
    url: 'https://mausam.imd.gov.in/',
    limits: 'Not integrated. This app observes no lightning; it only has a forecast.',
  },
  {
    ...NOT_USED,
    id: 'official-tide-tables',
    name: 'Official Indian tide tables',
    authority: 'Survey of India',
    dataType: 'Times and heights of high and low water',
    evidence: 'reference',
    coverage: 'Indian ports',
    forecastPeriod: 'One year',
    authentication: 'none',
    licence: 'Permission is needed to reuse them',
    url: 'https://www.surveyofindia.gov.in/',
    limits: 'Not integrated. The tide shown is an estimate from a model.',
  },
];

export const PROVIDERS: readonly ProviderDeclaration[] = [
  ...(Object.keys(READ) as SourceId[]).map((id) => ({
    ...READ[id],
    id,
    ...SOURCE_DEFINITIONS[id],
  })),
  ...LINKED,
];

const BY_ID = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

export const providerOf = (id: string): ProviderDeclaration | undefined => BY_ID.get(id);

export const isReadProvider = ({ integration }: ProviderDeclaration): boolean =>
  integration === 'automatic' || integration === 'credentials' || integration === 'partial';

/** Read providers that really offer a capability, the first choice first. */
export const providersFor = (capability: MarineCapability): ProviderDeclaration[] =>
  PROVIDERS.filter(
    (provider) =>
      isReadProvider(provider) && provider.grants.some((offer) => offer.capability === capability),
  ).sort(
    (a, b) =>
      Number(a.standsInFor.includes(capability)) - Number(b.standsInFor.includes(capability)),
  );

/** The official page for a capability, where there is one to send people to. */
export const pageFor = (capability: MarineCapability): ProviderDeclaration | undefined =>
  LINKED.find(
    ({ integration, grants }) =>
      integration === 'link_only' && grants.some((offer) => offer.capability === capability),
  );

/** Whether a provider answers for this at all, this many hours from now. */
export function provides(id: string, capability: MarineCapability, hoursAhead = 0): boolean {
  const provider = providerOf(id);
  const offer = provider?.grants.find((item) => item.capability === capability);
  return (
    provider !== undefined &&
    isReadProvider(provider) &&
    offer !== undefined &&
    (offer.horizonHours === null || hoursAhead <= offer.horizonHours)
  );
}
