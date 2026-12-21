import { describe, expect, it } from 'vitest';
import { DATASET_SOURCES } from '../src/db/boundarySources';

/**
 * Every built-in boundary position, as printed in the official texts. Read on
 * 2026-12-21 from the United Nations Treaty Series (vols. 1049, 1122, 1208, 1484)
 * and UN Reports of International Arbitral Awards, vol. XXXII, independently of
 * boundarySources.ts, and written here in one notation: ° ′ ″ as printed, the
 * minutes' decimals ("06'.0" in the treaty) after the minutes.
 *
 * This checks the copying only. It says nothing about where the points lie at sea:
 * each agreement leaves that to surveyors, and none names a datum.
 */
const PRINTED: Record<string, { source: string; points: [string, string][] }> = {
  'lk-1974-palk-strait': {
    source: 'UNTS vol. 1049, No. 15802, Article 1',
    points: [
      ['Position 1', '10°05′N 80°03′E'],
      ['Position 2', '09°57′N 79°35′E'],
      ['Position 3', '09°40.15′N 79°22.60′E'],
      ['Position 4', '09°21.80′N 79°30.70′E'],
      ['Position 5', '09°13′N 79°32′E'],
      ['Position 6', '09°06′N 79°32′E'],
    ],
  },
  'lk-1976-gulf-of-mannar': {
    source: 'UNTS vol. 1049, No. 15804, Article I, and its supplementary agreement, Article 1',
    points: [
      ['1 m', '09°06.0′N 79°32.0′E'],
      ['2 m', '09°00.0′N 79°31.3′E'],
      ['3 m', '08°53.8′N 79°29.3′E'],
      ['4 m', '08°40.0′N 79°18.2′E'],
      ['5 m', '08°37.2′N 79°13.0′E'],
      ['6 m', '08°31.2′N 79°04.7′E'],
      ['7 m', '08°22.2′N 78°55.4′E'],
      ['8 m', '08°12.2′N 78°53.7′E'],
      ['9 m', '07°35.3′N 78°45.7′E'],
      ['10 m', '07°21.0′N 78°38.8′E'],
      ['11 m', '06°30.8′N 78°12.2′E'],
      ['12 m', '05°53.9′N 77°50.7′E'],
      ['13 m', '05°00.0′N 77°10.6′E'],
      ['Point T', '04°47.04′N 77°01.40′E'],
    ],
  },
  'lk-1976-bay-of-bengal': {
    source: 'UNTS vol. 1049, No. 15804, Article II',
    points: [
      ['1 b', '10°05.0′N 80°03.0′E'],
      ['1 ba', '10°05.8′N 80°05.0′E'],
      ['1 bb', '10°08.4′N 80°09.5′E'],
      ['2 b', '10°33.0′N 80°46.0′E'],
      ['3 b', '10°41.7′N 81°02.5′E'],
      ['4 b', '11°02.7′N 81°56.0′E'],
      ['5 b', '11°16.0′N 82°24.4′E'],
      ['6 b', '11°26.6′N 83°22.0′E'],
    ],
  },
  'mm-1986': {
    source: 'UNTS vol. 1484, No. 25390, Articles I and II',
    points: [
      ['1', '09°38′00″N 95°35′25″E'],
      ['2', '09°53′14″N 95°28′00″E'],
      ['3', '10°18′42″N 95°16′02″E'],
      ['4', '10°28′00″N 95°15′58″E'],
      ['5', '10°44′53″N 95°22′00″E'],
      ['6', '11°43′17″N 95°26′00″E'],
      ['7', '12°19′43″N 95°30′00″E'],
      ['8', '12°54′07″N 95°41′00″E'],
      ['9', '13°48′00″N 95°02′00″E'],
      ['10', '13°48′00″N 93°50′00″E'],
      ['11', '13°34′18″N 93°40′59″E'],
      ['12', '13°49′11″N 93°08′05″E'],
      ['13', '13°57′29″N 92°54′50″E'],
      ['14', '14°00′59″N 92°50′02″E'],
      ['15', '14°17′42″N 92°24′17″E'],
      ['16', '15°42′50″N 90°14′01″E'],
    ],
  },
  'id-1974-1977-indian-ocean': {
    source: 'UNTS vol. 1208, No. 19474, Article I (1 to 4), and No. 19475, Article 2 (R to U)',
    points: [
      ['1', '06°38.5′N 94°38.0′E'],
      ['2', '06°30.0′N 94°32.4′E'],
      ['3', '06°16.2′N 94°24.2′E'],
      ['4', '06°00.0′N 94°10.3′E'],
      ['R', '05°25′20″N 93°41′12″E'],
      ['S', '04°27′34″N 92°51′17″E'],
      ['T', '04°18′31″N 92°43′31″E'],
      ['U', '04°01′40″N 92°23′55″E'],
    ],
  },
  'id-1977-andaman-sea': {
    source: 'UNTS vol. 1208, No. 19475, Article 1, and No. 19476, Article I',
    points: [
      ['1', '06°38.5′N 94°38.0′E'],
      ['K', '07°02′24″N 94°55′37″E'],
      ['N', '07°40′06″N 95°25′45″E'],
      ['O', '07°46′06″N 95°31′12″E'],
      ['Trijunction', '07°47′00″N 95°31′48″E'],
    ],
  },
  'th-1978': {
    source: 'UNTS vol. 1208, No. 19476, Article I, and vol. 1122, No. 17433, Article 1',
    points: [
      ['Trijunction', '07°47′00″N 95°31′48″E'],
      ['1', '07°48′00″N 95°32′48″E'],
      ['2', '07°57′30″N 95°41′48″E'],
      ['3', '08°09′54″N 95°39′16″E'],
      ['4', '08°13′47″N 95°39′11″E'],
      ['5', '08°45′11″N 95°37′42″E'],
      ['6', '08°48′04″N 95°37′40″E'],
      ['7', '09°17′18″N 95°36′31″E'],
    ],
  },
  'bd-2014': {
    source: 'RIAA vol. XXXII: award, paragraph 509; technical report, paragraph 23',
    points: [
      ['Delimitation Point 1', '21°38′40.2″N 89°09′20.0″E'],
      ['Delimitation Point 2', '21°26′43.6″N 89°10′59.2″E'],
      ['Delimitation Point 3', '21°07′44.8″N 89°13′56.5″E'],
      // The report's own figure; the line ends where the 177°30′ geodetic line meets
      // the Bangladesh–Myanmar boundary. The project keeps it to 0.01″.
      ['End of the geodetic line', '16°43′28.77187″N 89°25′54.39092″E'],
    ],
  },
};

/** A second converter, written apart from parsePosition, so that each checks the other. */
function printedToLonLat(text: string): [number, number] {
  const part = String.raw`(\d+)°(\d+(?:\.\d+)?)′(?:(\d+(?:\.\d+)?)″)?`;
  const match = new RegExp(`^${part}([NS]) ${part}([EW])$`).exec(text);
  if (!match) throw new Error(`Not a printed position: ${text}`);
  const [, latD, latM, latS, ns, lonD, lonM, lonS, ew] = match;
  const value = (d?: string, m?: string, s?: string) =>
    Number(d) + Number(m) / 60 + Number(s ?? 0) / 3600;
  return [
    value(lonD, lonM, lonS) * (ew === 'W' ? -1 : 1),
    value(latD, latM, latS) * (ns === 'S' ? -1 : 1),
  ];
}

const builtInLines = () =>
  DATASET_SOURCES.filter(({ builtIn }) => builtIn).flatMap(({ builtIn }) => builtIn?.() ?? []);

describe('the built-in boundary lines, against the printed texts', () => {
  it('holds every line that was checked, and nothing else', () => {
    const keys = builtInLines().map(({ properties }) => properties.key);
    expect(keys.sort()).toEqual(Object.keys(PRINTED).sort());
    const positions = Object.values(PRINTED).reduce((n, { points }) => n + points.length, 0);
    expect(keys).toHaveLength(8);
    expect(positions).toBe(69);
  });

  it('copies every position as printed, in the printed order', () => {
    for (const feature of builtInLines()) {
      const printed = PRINTED[feature.properties.key];
      expect(printed, feature.properties.key).toBeDefined();
      const coordinates = feature.geometry.coordinates as [number, number][];
      expect(coordinates).toHaveLength(printed?.points.length ?? -1);
      printed?.points.forEach(([label, text], i) => {
        const [lon, lat] = printedToLonLat(text);
        const [projectLon, projectLat] = coordinates[i] as [number, number];
        // 1e-6° is about 0.1 m, far below the smallest printed step (0.1″, 3 m).
        expect(Math.abs(projectLon - lon), `${feature.properties.key} ${label}`).toBeLessThan(1e-6);
        expect(Math.abs(projectLat - lat), `${feature.properties.key} ${label}`).toBeLessThan(1e-6);
      });
    }
  });

  it('names the printed source of every line', () => {
    for (const { properties } of builtInLines()) {
      if (properties.key === 'bd-2014') continue;
      expect(properties.document, properties.key).toMatch(/UNTS vol\. \d+/);
    }
    const award = DATASET_SOURCES.find(
      ({ definition }) => definition.id === 'bay-of-bengal-award-2014',
    );
    expect(award?.definition.sourceDocument).toMatch(/RIAA vol\. XXXII/);
  });

  it('places the award’s sea-floor-only stretch by Bangladesh’s 200 miles, as paragraph 505 does', () => {
    const line = builtInLines().find(({ properties }) => properties.key === 'bd-2014');
    expect(line?.properties.note).toMatch(/200 nautical miles from Bangladesh/);
    expect(line?.properties.note).not.toMatch(/from India/);
  });

  it('never calls a sea-floor agreement a border on the water', () => {
    for (const { properties } of builtInLines()) {
      if (/^(id|th)-/.test(properties.key)) expect(properties.kind).toBe('seabed_boundary');
    }
  });
});
