import type { DataClass, DatasetCapabilities, LineStatus, ZoneKind } from '@saagardrishti/shared';

/**
 * The boundary data this project may use, where each comes from, and what it
 * may decide. The full register, with what was looked at and left out, is
 * docs/BOUNDARY_DATA_REGISTER.md.
 *
 * Nothing here is operational. A treaty's own coordinates are the agreed
 * limit, and still not a thing to navigate by: the old ones do not name their
 * datum, and all but the 2014 award leave the position at sea to be settled by
 * surveyors of both countries.
 */

export interface DatasetDefinition {
  id: string;
  name: string;
  issuer: string;
  authority: DataClass;
  sourceUrl: string;
  version: string;
  publishedOn: string | null;
  retrievedOn: string;
  effectiveOn: string | null;
  expiresOn: string | null;
  sourceCrs: string;
  transformation: string;
  accuracyM: number | null;
  coverage: string;
  licence: string;
  attribution: string;
  permittedUse: string;
  restrictions: string;
  verification: string;
  legalStatus: string;
  sourceDocument: string;
  capabilities: Partial<DatasetCapabilities>;
}

export interface BoundaryProperties {
  key: string;
  name: string;
  kind: ZoneKind;
  neighbour?: string | null;
  legalStatus?: LineStatus;
  document?: string | null;
  url?: string | null;
  effectiveOn?: string | null;
  note?: string | null;
  description?: string | null;
}

export interface BoundaryFeature {
  type: 'Feature';
  properties: BoundaryProperties;
  geometry: {
    type: 'LineString' | 'MultiLineString' | 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
}

// --- Treaties and the 2014 award -----------------------------------------------------

/** "09 40.15 N 79 22.60 E" or "07 02 24 N 94 55 37 E", as the documents write it. */
export function parsePosition(text: string): [number, number] {
  const match =
    /^(\d+) (\d+(?:\.\d+)?)(?: (\d+(?:\.\d+)?))? ([NS]) (\d+) (\d+(?:\.\d+)?)(?: (\d+(?:\.\d+)?))? ([EW])$/.exec(
      text,
    );
  if (!match) throw new Error(`Not a position: "${text}"`);
  const degrees = (d: string, m: string, s: string | undefined, negative: boolean): number => {
    const [minutes, seconds] = [Number(m), Number(s ?? 0)];
    if (minutes >= 60 || seconds >= 60) throw new Error(`Not a position: "${text}"`);
    return (Number(d) + minutes / 60 + seconds / 3600) * (negative ? -1 : 1);
  };
  return [
    degrees(match[5] as string, match[6] as string, match[7], match[8] === 'W'),
    degrees(match[1] as string, match[2] as string, match[3], match[4] === 'S'),
  ];
}

const UN = 'https://static.un.org/Depts/los/LEGISLATIONANDTREATIES/PDFFILES/TREATIES';
const SEABED_NOTE =
  'A boundary of the sea floor. It does not say who may fish in the water above it.';

interface DocumentedLine extends Omit<BoundaryProperties, 'legalStatus'> {
  positions: string[];
}

/** Positions exactly as printed in each agreement, in its own order. */
const TREATY_LINES: readonly DocumentedLine[] = [
  {
    key: 'lk-1974-palk-strait',
    name: 'India and Sri Lanka, Palk Strait to Adam’s Bridge',
    kind: 'international_boundary',
    neighbour: 'LK',
    document: 'Agreement of 26 and 28 June 1974, Article 1 (UNTS vol. 1049, No. 15802)',
    url: `${UN}/LKA-IND1974BW.PDF`,
    positions: [
      '10 05 N 80 03 E',
      '09 57 N 79 35 E',
      '09 40.15 N 79 22.60 E',
      '09 21.80 N 79 30.70 E',
      '09 13 N 79 32 E',
      '09 06 N 79 32 E',
    ],
  },
  {
    key: 'lk-1976-gulf-of-mannar',
    name: 'India and Sri Lanka, Gulf of Mannar',
    kind: 'international_boundary',
    neighbour: 'LK',
    document:
      'Agreement of 23 March 1976, Article I, and the supplementary agreement of 22 November 1976, Article 1 (UNTS vol. 1049, No. 15804)',
    url: `${UN}/LKA-IND1976MB.PDF`,
    positions: [
      '09 06.0 N 79 32.0 E',
      '09 00.0 N 79 31.3 E',
      '08 53.8 N 79 29.3 E',
      // UNTS vol. 1049, p. 44 prints E here. An older note said a UN copy printed N;
      // that copy could not be read again, and the printed treaty settles it.
      '08 40.0 N 79 18.2 E',
      '08 37.2 N 79 13.0 E',
      '08 31.2 N 79 04.7 E',
      '08 22.2 N 78 55.4 E',
      '08 12.2 N 78 53.7 E',
      '07 35.3 N 78 45.7 E',
      '07 21.0 N 78 38.8 E',
      '06 30.8 N 78 12.2 E',
      '05 53.9 N 77 50.7 E',
      '05 00.0 N 77 10.6 E',
      '04 47.04 N 77 01.40 E',
    ],
  },
  {
    key: 'lk-1976-bay-of-bengal',
    name: 'India and Sri Lanka, Bay of Bengal',
    kind: 'international_boundary',
    neighbour: 'LK',
    document: 'Agreement of 23 March 1976, Article II (UNTS vol. 1049, No. 15804)',
    url: `${UN}/LKA-IND1976MB.PDF`,
    positions: [
      '10 05.0 N 80 03.0 E',
      '10 05.8 N 80 05.0 E',
      '10 08.4 N 80 09.5 E',
      '10 33.0 N 80 46.0 E',
      '10 41.7 N 81 02.5 E',
      '11 02.7 N 81 56.0 E',
      '11 16.0 N 82 24.4 E',
      '11 26.6 N 83 22.0 E',
    ],
  },
  {
    key: 'mm-1986',
    name: 'India and Myanmar, Andaman Sea, Coco Channel and Bay of Bengal',
    kind: 'international_boundary',
    neighbour: 'MM',
    document: 'Agreement of 23 December 1986, Articles I and II (UNTS vol. 1484, No. 25390)',
    url: `${UN}/MMR-IND1986MB.PDF`,
    positions: [
      '09 38 00 N 95 35 25 E',
      '09 53 14 N 95 28 00 E',
      '10 18 42 N 95 16 02 E',
      '10 28 00 N 95 15 58 E',
      '10 44 53 N 95 22 00 E',
      '11 43 17 N 95 26 00 E',
      '12 19 43 N 95 30 00 E',
      '12 54 07 N 95 41 00 E',
      '13 48 00 N 95 02 00 E',
      '13 48 00 N 93 50 00 E',
      '13 34 18 N 93 40 59 E',
      '13 49 11 N 93 08 05 E',
      '13 57 29 N 92 54 50 E',
      '14 00 59 N 92 50 02 E',
      '14 17 42 N 92 24 17 E',
      '15 42 50 N 90 14 01 E',
    ],
  },
  {
    key: 'id-1974-1977-indian-ocean',
    name: 'India and Indonesia, Great Nicobar and the Indian Ocean (sea floor)',
    kind: 'seabed_boundary',
    neighbour: 'ID',
    document:
      'Agreements of 8 August 1974, Article I, and 14 January 1977, Article 2 (UNTS vol. 1208, Nos. 19474 and 19475)',
    url: `${UN}/IND-IDN1977CS.PDF`,
    note: SEABED_NOTE,
    positions: [
      '06 38.5 N 94 38.0 E',
      '06 30.0 N 94 32.4 E',
      '06 16.2 N 94 24.2 E',
      '06 00.0 N 94 10.3 E',
      '05 25 20 N 93 41 12 E',
      '04 27 34 N 92 51 17 E',
      '04 18 31 N 92 43 31 E',
      '04 01 40 N 92 23 55 E',
    ],
  },
  {
    key: 'id-1977-andaman-sea',
    name: 'India and Indonesia, Andaman Sea (sea floor)',
    kind: 'seabed_boundary',
    neighbour: 'ID',
    document:
      'Agreements of 14 January 1977, Article 1, and 22 June 1978 (trijunction), Article I (UNTS vol. 1208, Nos. 19475 and 19476)',
    url: `${UN}/IND-IDN1977CS.PDF`,
    note: SEABED_NOTE,
    positions: [
      '06 38.5 N 94 38.0 E',
      '07 02 24 N 94 55 37 E',
      '07 40 06 N 95 25 45 E',
      '07 46 06 N 95 31 12 E',
      '07 47 00 N 95 31 48 E',
    ],
  },
  {
    key: 'th-1978',
    name: 'India and Thailand, Andaman Sea (sea floor)',
    kind: 'seabed_boundary',
    neighbour: 'TH',
    document:
      'Agreements of 22 June 1978: sea-floor boundary, Article 1 (UNTS vol. 1122, No. 17433), and trijunction, Article I (UNTS vol. 1208, No. 19476)',
    url: `${UN}/THA-IND1978SB.PDF`,
    note: SEABED_NOTE,
    positions: [
      '07 47 00 N 95 31 48 E',
      '07 48 00 N 95 32 48 E',
      '07 57 30 N 95 41 48 E',
      '08 09 54 N 95 39 16 E',
      '08 13 47 N 95 39 11 E',
      '08 45 11 N 95 37 42 E',
      '08 48 04 N 95 37 40 E',
      '09 17 18 N 95 36 31 E',
    ],
  },
];

const AWARD_LINES: readonly DocumentedLine[] = [
  {
    key: 'bd-2014',
    name: 'India and Bangladesh, Bay of Bengal',
    kind: 'international_boundary',
    neighbour: 'BD',
    document:
      'Award of 7 July 2014, paragraph 509 and Appendix: Delimitation Points 1 to 3, then a geodetic line',
    url: 'https://pca-cpa.org/en/cases/18/',
    // Paragraph 505: the award's "grey area". An older note said "from India".
    note: 'More than 200 nautical miles from Bangladesh it divides only the sea floor: India’s rights in the water above are not limited there.',
    positions: [
      '21 38 40.2 N 89 09 20.0 E',
      '21 26 43.6 N 89 10 59.2 E',
      '21 07 44.8 N 89 13 56.5 E',
      // Where the geodetic line of initial azimuth 177°30′ meets the boundary
      // of Bangladesh and Myanmar, as the award's own appendix works it out.
      '16 43 28.77 N 89 25 54.39 E',
    ],
  },
];

const documented = (lines: readonly DocumentedLine[], legalStatus: LineStatus): BoundaryFeature[] =>
  lines.map(({ positions, ...properties }) => ({
    type: 'Feature',
    properties: { ...properties, legalStatus },
    geometry: { type: 'LineString', coordinates: positions.map(parsePosition) },
  }));

// --- The definitions -------------------------------------------------------------------

/** The day the documents were read and the research data was last downloaded by us. */
const READ_ON = '2026-12-20';
const DENSIFIED =
  'Degrees and minutes turned into decimal degrees. Points added every 10 km along great circles, so that a flat map bends as the line does.';

const TREATIES: DatasetDefinition = {
  id: 'un-treaty-lines',
  name: 'India’s maritime boundary agreements, 1974 to 1986',
  issuer: 'The governments that signed; published by the United Nations (DOALOS)',
  authority: 'official_documentary',
  sourceUrl: 'https://www.un.org/depts/los/LEGISLATIONANDTREATIES/STATEFILES/IND.htm',
  version: 'As printed in the United Nations Treaty Series, vols. 1049, 1122, 1208 and 1484',
  publishedOn: null,
  retrievedOn: READ_ON,
  effectiveOn: null,
  expiresOn: null,
  sourceCrs:
    'Geographical coordinates. No agreement names a geodetic datum; the 1978 trijunction points are "derived from" British Admiralty Chart 830 (1975).',
  // Measured on 2026-12-21: a great circle lies at most 345 m (Myanmar, points 15 to 16)
  // from a rhumb line, 22 m or less on the other "straight line" agreements.
  transformation: `${DENSIFIED} The Sri Lanka agreements join their points by arcs of great circles. The Indonesia, Thailand and Myanmar agreements say "straight lines" shown on their charts: a chart's straight line can lie up to 345 m from the great circle drawn here. No datum shift was made, because none is stated.`,
  accuracyM: null,
  coverage: 'Sri Lanka (1974, 1976), Indonesia (1974, 1977), Thailand (1978), Myanmar (1986)',
  licence: 'Text of public treaties',
  attribution: 'United Nations, Division for Ocean Affairs and the Law of the Sea',
  permittedUse: 'Information. Not for navigation, enforcement or legal decisions.',
  restrictions:
    'Each agreement leaves the position of its points at sea to surveyors of both countries.',
  verification:
    'All 65 positions compared on 2026-12-21 with the United Nations Treaty Series printings (vol. 1049 Nos. 15802, 15804 and 15805; vol. 1122 No. 17433; vol. 1208 Nos. 19474 to 19476; vol. 1484 No. 25390): all agree. That checks the copying, not any position at sea.',
  legalStatus: 'In force between the parties; this copy has no legal value',
  sourceDocument: 'See each line',
  capabilities: { visualise: true, proximity: true },
};

const AWARD: DatasetDefinition = {
  id: 'bay-of-bengal-award-2014',
  name: 'Bay of Bengal Maritime Boundary Arbitration (Bangladesh v. India)',
  issuer: 'Arbitral Tribunal under Annex VII of UNCLOS; registry: Permanent Court of Arbitration',
  authority: 'official_documentary',
  sourceUrl: 'https://pca-cpa.org/en/cases/18/',
  version: 'Award of 7 July 2014',
  publishedOn: '2014-07-07',
  retrievedOn: READ_ON,
  effectiveOn: '2014-07-07',
  expiresOn: null,
  sourceCrs: 'WGS 84, as the award states',
  transformation: DENSIFIED,
  // Printed to 0.1 second, about 3 m. That is rounding, not a survey.
  accuracyM: null,
  coverage: 'From the land boundary terminus to the boundary of Bangladesh and Myanmar',
  licence: 'Public award',
  attribution: 'Permanent Court of Arbitration, case 2010-16',
  permittedUse: 'Information. Not for navigation, enforcement or legal decisions.',
  restrictions:
    'One line for the territorial sea, EEZ and continental shelf. More than 200 nm from Bangladesh and within 200 nm of India it divides only the sea floor (paragraph 505).',
  verification:
    'All 4 positions compared on 2026-12-21 with the award in UN Reports of International Arbitral Awards, vol. XXXII: paragraph 509 and the technical report, paragraphs 23 to 25. They agree; the last is the report’s own point, rounded to 0.01″.',
  legalStatus: 'Final and binding on both parties; this copy has no legal value',
  sourceDocument:
    'Award, Chapter XII (Dispositif), paragraph 509, and technical report, paragraphs 23 to 25 (RIAA vol. XXXII)',
  capabilities: { visualise: true, proximity: true },
};

const MARINE_REGIONS: DatasetDefinition = {
  id: 'marine-regions-v12',
  name: 'Maritime Boundaries Geodatabase, World EEZ',
  issuer: 'Flanders Marine Institute (VLIZ)',
  authority: 'research_grade',
  sourceUrl: 'https://www.marineregions.org/downloads.php',
  version: 'v12 (2023-10-25)',
  publishedOn: '2023-10-25',
  retrievedOn: READ_ON,
  effectiveOn: null,
  expiresOn: null,
  sourceCrs: 'EPSG:4326',
  transformation: 'Only lines of India kept. None of the median lines VLIZ drew itself.',
  accuracyM: null,
  coverage: 'India’s treaty lines, the line with the Maldives, and the 200 nautical mile limit',
  licence: 'CC BY 4.0',
  attribution: 'Flanders Marine Institute (2023), Maritime Boundaries Geodatabase, v12',
  permittedUse: 'Scientific, educational and research use',
  restrictions:
    'Not for legal, economic or navigational use. Not to be offered for download elsewhere.',
  verification: 'Not yet compared: compare its vertices with the treaty lines after a download',
  legalStatus: 'None: “The data has no legal value whatsoever”',
  sourceDocument: 'https://www.marineregions.org/disclaimer.php',
  capabilities: { visualise: true, proximity: true },
};

const PROTECTED_AREAS: DatasetDefinition = {
  id: 'osm-protected-areas',
  name: 'Marine protected areas of India in OpenStreetMap',
  issuer: 'OpenStreetMap contributors',
  authority: 'research_grade',
  sourceUrl: 'https://www.openstreetmap.org/',
  version: 'As downloaded',
  publishedOn: null,
  retrievedOn: READ_ON,
  effectiveOn: null,
  expiresOn: null,
  sourceCrs: 'EPSG:4326',
  transformation: 'None',
  accuracyM: null,
  coverage: 'Six marine parks and sanctuaries, listed by name. Not every protected area.',
  licence: 'ODbL 1.0',
  attribution: '© OpenStreetMap contributors',
  permittedUse: 'Any, with attribution and under the same licence',
  restrictions: 'Outlines drawn by volunteers. They carry no rule about fishing or passage.',
  verification: 'Not compared with the government notifications',
  legalStatus: 'None: only the government notification defines a protected area',
  sourceDocument: 'https://www.openstreetmap.org/copyright',
  capabilities: { visualise: true, proximity: true },
};

/** OpenStreetMap object to the name shown. Only areas that lie in the sea. */
export const OSM_AREAS: Readonly<Record<string, string>> = {
  R415570: 'Gulf of Mannar Marine National Park',
  R8334753: 'Gulf of Kachchh Marine National Park',
  W678002187: 'Malvan Marine Sanctuary',
  W158489327: 'Mahatma Gandhi Marine National Park',
  W680484087: 'Rani Jhansi Marine National Park',
  W669652446: 'Gahirmatha Marine Sanctuary',
};

// --- Reading the downloads --------------------------------------------------------------

/** The `line_id` values left out on purpose, whatever their type says. */
const NEIGHBOUR_CODES: Readonly<Record<string, string>> = {
  'Sri Lanka': 'LK',
  Maldives: 'MV',
  Bangladesh: 'BD',
  Myanmar: 'MM',
  Thailand: 'TH',
  Indonesia: 'ID',
};
const INDIAN = new Set(['India', 'Andaman and Nicobar']);

interface DownloadedFeature {
  geometry?: BoundaryFeature['geometry'] | null;
  properties?: Record<string, unknown> | null;
}

/**
 * Marine Regions lines as ours. A "Median line" is one VLIZ worked out where
 * no agreement exists, such as with Pakistan: it is not brought in at all. A
 * "Connection line" only closes a gap in their drawing.
 */
export function fromMarineRegions(features: readonly DownloadedFeature[]): BoundaryFeature[] {
  return features.flatMap(({ geometry, properties }) => {
    const text = (key: string): string => String(properties?.[key] ?? '');
    const type = text('line_type');
    if (!geometry || !['Treaty', 'Court ruling', '200 NM'].includes(type)) return [];
    const other = [text('territory1'), text('territory2')].find(
      (name) => name && !INDIAN.has(name),
    );
    const neighbour = other ? NEIGHBOUR_CODES[other] : undefined;
    if (type !== '200 NM' && !neighbour) return [];
    const seabed = neighbour === 'ID' || neighbour === 'TH';
    return [
      {
        type: 'Feature',
        properties: {
          key: `line-${text('line_id')}`,
          name:
            type === '200 NM'
              ? 'Outer limit of India’s exclusive economic zone, 200 nautical miles'
              : `India and ${other}`,
          kind: type === '200 NM' ? 'eez' : seabed ? 'seabed_boundary' : 'international_boundary',
          neighbour: neighbour ?? null,
          legalStatus:
            type === 'Treaty' ? 'agreed' : type === 'Court ruling' ? 'adjudicated' : 'computed',
          document: text('source1') || null,
          url: 'https://www.marineregions.org/',
          effectiveOn: null,
          note: seabed ? SEABED_NOTE : null,
        },
        geometry,
      },
    ];
  });
}

export function fromOpenStreetMap(features: readonly DownloadedFeature[]): BoundaryFeature[] {
  return features.flatMap(({ geometry, properties }) => {
    const type = String(properties?.osm_type ?? '');
    const id = `${type.charAt(0).toUpperCase()}${String(properties?.osm_id ?? '')}`;
    const name = OSM_AREAS[id];
    return name && geometry && /Polygon$/.test(geometry.type)
      ? [
          {
            type: 'Feature' as const,
            properties: {
              key: id,
              name,
              kind: 'marine_protected_area' as const,
              url: `https://www.openstreetmap.org/${type}/${String(properties?.osm_id)}`,
              description:
                'Outline drawn by OpenStreetMap volunteers. The government notification defines the area and what is allowed in it.',
            },
            geometry,
          },
        ]
      : [];
  });
}

export interface DatasetSource {
  definition: DatasetDefinition;
  /** Held in this file: no network is needed and none is used. */
  builtIn?: () => BoundaryFeature[];
  download?: { url: string; read: (features: readonly DownloadedFeature[]) => BoundaryFeature[] };
}

const query = (base: string, params: Record<string, string>): string =>
  `${base}?${new URLSearchParams(params).toString()}`;

export const DATASET_SOURCES: readonly DatasetSource[] = [
  { definition: TREATIES, builtIn: () => documented(TREATY_LINES, 'agreed') },
  { definition: AWARD, builtIn: () => documented(AWARD_LINES, 'adjudicated') },
  {
    definition: MARINE_REGIONS,
    download: {
      url: query('https://geo.vliz.be/geoserver/MarineRegions/wfs', {
        service: 'WFS',
        version: '2.0.0',
        request: 'GetFeature',
        typeNames: 'MarineRegions:eez_boundaries',
        outputFormat: 'application/json',
        cql_filter:
          "(sovereign1='India' OR sovereign2='India') AND line_type IN ('Treaty','Court ruling','200 NM')",
      }),
      read: fromMarineRegions,
    },
  },
  {
    definition: PROTECTED_AREAS,
    download: {
      url: query('https://nominatim.openstreetmap.org/lookup', {
        osm_ids: Object.keys(OSM_AREAS).join(','),
        format: 'geojson',
        polygon_geojson: '1',
      }),
      read: fromOpenStreetMap,
    },
  },
];

// --- Checking, before any database sees it ------------------------------------------------

/** The Indian Ocean around India: nothing this app uses lies outside it. */
const REGION = { west: 55, south: -2, east: 105, north: 30 };

const isPosition = (value: unknown): value is [number, number] =>
  Array.isArray(value) && typeof value[0] === 'number' && typeof value[1] === 'number';

/** Every line or ring of a shape. */
function partsOf(geometry: BoundaryFeature['geometry']): unknown[][] {
  const { type, coordinates } = geometry;
  if (!Array.isArray(coordinates)) return [];
  const nested = coordinates as unknown[][];
  if (type === 'LineString') return [coordinates];
  if (type === 'MultiPolygon') return (coordinates as unknown[][][]).flat();
  return nested;
}

/**
 * What is wrong with a set of features, in words; empty when nothing is.
 * Nothing is repaired: a shape that needs repair is not what its source drew.
 */
export function featureProblems(features: readonly BoundaryFeature[]): string[] {
  const problems: string[] = [];
  if (features.length === 0) problems.push('there is nothing in it');
  const keys = new Set<string>();
  const shapes = new Map<string, string>();
  for (const { properties, geometry } of features) {
    const say = (problem: string): void => void problems.push(`${properties.key}: ${problem}`);
    if (keys.has(properties.key)) say('the same key twice');
    keys.add(properties.key);
    const area = /Polygon$/.test(geometry.type);
    const parts = partsOf(geometry);
    if (parts.length === 0 || parts.some((part) => part.length < (area ? 4 : 2))) {
      say('an empty or unfinished shape');
      continue;
    }
    const positions = parts.flat();
    if (!positions.every(isPosition)) {
      say('a position that is not two numbers');
      continue;
    }
    const inside = (lon: number, lat: number): boolean =>
      lon >= REGION.west && lon <= REGION.east && lat >= REGION.south && lat <= REGION.north;
    if (!positions.every(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))) {
      say('a position that is not a number');
    } else if (!positions.every(([lon, lat]) => inside(lon, lat))) {
      say(
        positions.every(([lon, lat]) => inside(lat, lon))
          ? 'latitude and longitude are the wrong way round'
          : 'a position far from India',
      );
    }
    if (area && parts.some((ring) => String(ring[0]) !== String(ring.at(-1)))) {
      say('a ring that does not close');
    }
    const shape = JSON.stringify(geometry.coordinates);
    const twin = shapes.get(shape);
    if (twin) say(`the same shape as ${twin}`);
    shapes.set(shape, properties.key);
  }
  return problems;
}
