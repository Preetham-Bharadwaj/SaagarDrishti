/**
 * Where a person can read the official bulletin for their own coast.
 *
 * IMD publishes one coastal bulletin page per forecasting office. Which page
 * belongs to which coast is taken from IMD's own list
 * (https://mausam.imd.gov.in/responsive/coastal_forecast.php, read on 20 Dec 2026),
 * and each page's heading was read to check that it names that coast.
 *
 * Never work out a page number: one that does not exist (`id=8`) does not fail,
 * it shows Kolkata's bulletin. A coast that IMD's list does not name gets the
 * general page instead.
 */
export interface OfficialBulletinLink {
  url: string;
  /** The IMD office that issues it, as it signs itself. Null for the general page. */
  office: string | null;
  /** The coasts IMD's list names for it. */
  coasts: readonly string[];
}

const COASTAL_PAGE = 'https://mausam.imd.gov.in/Forecast/coastal_bulletin_new.php';

export const COASTAL_BULLETIN_LINKS: readonly OfficialBulletinLink[] = [
  { url: COASTAL_PAGE, office: 'Kolkata', coasts: ['West Bengal', 'Andaman and Nicobar'] },
  {
    url: `${COASTAL_PAGE}?id=2`,
    office: 'Thiruvananthapuram',
    coasts: ['Kerala', 'Karnataka', 'Lakshadweep'],
  },
  { url: `${COASTAL_PAGE}?id=3`, office: 'Ahmedabad', coasts: ['Gujarat'] },
  { url: `${COASTAL_PAGE}?id=4`, office: 'Mumbai', coasts: ['Maharashtra', 'Goa'] },
  { url: `${COASTAL_PAGE}?id=5`, office: 'Bhubaneswar', coasts: ['Odisha'] },
  { url: `${COASTAL_PAGE}?id=6`, office: 'Chennai', coasts: ['Tamil Nadu'] },
  { url: `${COASTAL_PAGE}?id=7`, office: 'Visakhapatnam', coasts: ['Andhra Pradesh'] },
];

/** IMD's page that lists every marine bulletin, for a coast not named above. */
export const GENERAL_BULLETIN_LINK: OfficialBulletinLink = {
  url: 'https://mausam.imd.gov.in/responsive/marine_forecast.php',
  office: null,
  coasts: [],
};

/** Other official pages the app can only point at. */
export const OFFICIAL_PAGES = {
  portWarnings: 'https://rsmcnewdelhi.imd.gov.in/port-warning.php',
  cyclones: 'https://rsmcnewdelhi.imd.gov.in/',
  oceanState: 'https://incois.gov.in/site/services/osf.jsp',
} as const;
export type OfficialPage = keyof typeof OFFICIAL_PAGES;

export function bulletinLinkFor(state: string | null | undefined): OfficialBulletinLink {
  return (
    COASTAL_BULLETIN_LINKS.find(({ coasts }) => coasts.includes(state ?? '')) ??
    GENERAL_BULLETIN_LINK
  );
}
