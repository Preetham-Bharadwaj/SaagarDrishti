import {
  rankPfz,
  SUPPORTED_LOCALES,
  type CommunityLayer,
  type MarineAlert,
  type OceanField,
  type PfzAdvisory,
  type Position,
  type RouteOption,
  type WindField,
} from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import L from 'leaflet';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { LayerPanel, layerReadings } from '@/components/map/LayerPanel';
import { routeLabel } from '@/components/map/RouteLines';
import { seaColor } from '@/components/map/seaScale';
import { seaMarks } from '@/components/map/SeaPicture';
import { layersForAnswer, MAP_LAYERS, withLayers, type MapLayerId } from '@/components/mapLayers';
import MarineMap from '@/components/MarineMap';
import { uiText } from '@/lib/i18n';
import { MAP_EN, MAP_KEYS, MAP_TRANSLATIONS } from '@/lib/i18nMap';
import {
  boxAround,
  detailFor,
  GROUP_RADIUS,
  groupPlaced,
  labelsWithRoom,
  resultPoints,
  windAt,
  windVector,
} from '@/lib/mapDetail';

const t = uiText('en');
const HOUR = 3_600_000;
const CHENNAI = { latitude: 13.1, longitude: 80.3 };

beforeAll(() => {
  // jsdom lays nothing out, and Leaflet draws nothing on a map without a size.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { get: () => 900 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { get: () => 700 });
});
afterEach(cleanup);

/** An INCOIS line of `points` vertices, `east` degrees off Chennai. */
function zone(id: string, east: number, north = 0, points = 5): PfzAdvisory {
  const line = Array.from({ length: points }, (_, index): Position => [
    80.3 + east + index * 0.02,
    13.1 + north + (index % 2) * 0.01,
  ]);
  return {
    id,
    advisoryDate: new Date().toISOString().slice(0, 10),
    validFrom: null,
    validTo: null,
    checkedFor: {
      from: new Date().toISOString(),
      to: new Date(Date.now() + 6 * HOUR).toISOString(),
    },
    lines: [line],
    nearestPoint: { latitude: 13.1 + north, longitude: 80.3 + east },
    distanceKm: east * 108,
    bearingDeg: 90,
    description: null,
    geofenceWarning: null,
    conditions: {
      windowLabel: 'today',
      maxWaveHeightM: 0.8,
      maxWindKmh: 12,
      level: 'low',
      officialWarning: null,
      warningsChecked: true,
    },
  };
}

const option = (id: string, status: RouteOption['status']): RouteOption =>
  ({
    id,
    destination: { type: 'fishing_zone', id: 'a', rank: 1, point: CHENNAI },
    strategy: 'shortest',
    status,
    plan: {
      path: [
        [80.3, 13.1],
        [80.6, 13.15],
        [80.9, 13.1],
      ],
      totalDistanceKm: 65,
      estimatedHours: 4,
    },
    reasons: [],
    limitations: [],
    samples: [],
  }) as unknown as RouteOption;

type MapProps = React.ComponentProps<typeof MarineMap>;
const baseProps: MapProps = {
  basemap: 'marine',
  onBasemapUnreachable: vi.fn(),
  onChlorophyll: vi.fn(),
  features: [],
  userLocation: CHENNAI,
  accuracyM: 20,
  safetyAlerts: [],
  safetyFeatures: [],
  locationIsAssumed: false,
  viewPoint: null,
  assumedLocationLabel: null,
  rankedPfz: [],
  selectedPfzId: null,
  onSelectPfz: vi.fn(),
  alerts: [],
  zones: [],
  cyclones: [],
  oceanField: null,
  windField: null,
  windMoving: false,
  routeOptions: [],
  chosenRoute: null,
  routeDoubtful: false,
  onChooseRoute: vi.fn(),
  onOpenRoute: vi.fn(),
  routeDetails: false,
  visibleLayers: ['features', 'pfz', 'alerts', 'cyclones', 'route'],
  locale: 'en',
  community: null,
  answerKey: null,
  cover: null,
};
const map = (props: Partial<MapProps>) => {
  const view = render(<MarineMap {...baseProps} {...props} />);
  const all = (selector: string) => [...view.container.querySelectorAll(selector)];
  return { ...view, all };
};

describe('fishing zones on the map', () => {
  it('draws the INCOIS line as a line, never as an area or a made-up shape', () => {
    const ranked = rankPfz([zone('a', 0.5, 0, 40)], CHENNAI, []);
    const before = JSON.stringify(ranked);
    const { all } = map({ rankedPfz: ranked });
    const [line] = all('path.pfz-line');
    expect(line).toBeDefined();
    expect(line?.getAttribute('fill')).toBe('none');
    expect(line?.getAttribute('d')).not.toMatch(/z\s*$/i);
    // Drawing never touches the geometry that distances and checks use.
    expect(JSON.stringify(ranked)).toBe(before);
  });

  it('marks each with a small number, and the chosen one apart from the rest', () => {
    const ranked = rankPfz([zone('a', 0.4), zone('b', 0.4, 0.1)], CHENNAI, []);
    const { all } = map({ rankedPfz: ranked, selectedPfzId: 'b' });
    expect(all('.zone-mark--selected')).toHaveLength(1);
    expect(all('.zone-mark--dim')).toHaveLength(1);
    expect(all('path.pfz-line--selected')).toHaveLength(1);
  });

  it('selects the zone whose number is tapped', () => {
    const onSelectPfz = vi.fn();
    const { all } = map({ rankedPfz: rankPfz([zone('a', 0.5)], CHENNAI, []), onSelectPfz });
    fireEvent.click(all('.zone-mark')[0]?.closest('.leaflet-marker-icon') as Element);
    expect(onSelectPfz).toHaveBeenCalledWith('a', expect.anything());
  });

  it('draws a zone past its date faint, broken and without a number', () => {
    const old = { ...zone('a', 0.5), advisoryDate: '2020-01-01' };
    const { all } = map({ rankedPfz: rankPfz([old], CHENNAI, []) });
    expect(all('path.pfz-line')).toHaveLength(0);
    expect(all('.zone-mark')).toHaveLength(0);
    expect(all('path[stroke-dasharray="4 6"]')).toHaveLength(1);
  });

  it('switches off with its layer', () => {
    const { all } = map({
      rankedPfz: rankPfz([zone('a', 0.5)], CHENNAI, []),
      visibleLayers: ['features'],
    });
    expect(all('path.pfz-line')).toHaveLength(0);
    expect(all('.zone-mark')).toHaveLength(0);
  });
});

describe('what each zoom shows', () => {
  it('goes from the country to a coast to a harbour', () => {
    expect([4, 6, 7, 8, 9, 14].map(detailFor)).toEqual([
      'country',
      'country',
      'region',
      'region',
      'local',
      'local',
    ]);
  });

  it('groups marks that would touch, and loses none', () => {
    const marks = Array.from({ length: 87 }, (_, index) => ({
      id: String(index),
      x: (index * 37) % 300,
      y: (index * 53) % 400,
    }));
    const groups = groupPlaced(marks, GROUP_RADIUS.country);
    expect(groups.flatMap(({ members }) => members)).toHaveLength(87);
    for (const a of groups)
      for (const b of groups)
        if (a !== b)
          expect(Math.hypot(a.lead.x - b.lead.x, a.lead.y - b.lead.y)).toBeGreaterThanOrEqual(
            GROUP_RADIUS.country,
          );
    // A group stands on a real zone, never on an average that may be land.
    expect(marks).toContain(groups[0]?.lead);
  });

  it('never prints a label over another, or over a mark', () => {
    const labels = [0, 20, 60].map((x) => ({ id: String(x), box: boxAround(x, 0, 30) }));
    expect([...labelsWithRoom(labels, [])]).toEqual(['0', '60']);
    expect([...labelsWithRoom(labels, [boxAround(0, 0, 10)])]).toEqual(['20', '60']);
  });

  it('shows counts and no distances from far away, distances from near', async () => {
    const ranked = rankPfz(
      [0.4, 0.5, 0.6].map((east, index) => zone(`z${index}`, east, index * 0.15)),
      CHENNAI,
      [],
    );
    const { all } = map({ rankedPfz: ranked });
    expect(all('.map-word').some((word) => /\d km/.test(word.textContent ?? ''))).toBe(true);
    for (let step = 0; step < 7; step += 1) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: t('mapZoomOut') }));
        await new Promise((done) => setTimeout(done, 320));
      });
    }
    expect(all('.zone-group')).toHaveLength(1);
    expect(all('.zone-group')[0]?.textContent).toContain('3');
    expect(all('.map-word').some((word) => /\d km/.test(word.textContent ?? ''))).toBe(false);
  });

  it('moves a zone aside from a warning, so neither covers the other', () => {
    const ranked = rankPfz([zone('z1', 0.4)], CHENNAI, []);
    const warning: MarineAlert = {
      id: 'w1',
      kind: 'high_wave',
      severity: 'severe',
      headline: 'Test warning',
      description: null,
      areas: ['Test district'],
      issuedBy: 'Test issuer',
      issuedAt: null,
      effectiveFrom: null,
      expiresAt: null,
      polygon: null,
      centroid: ranked[0]!.point,
      sourceId: 'test',
      sourceUrl: null,
    };
    const { all } = map({ rankedPfz: ranked, alerts: [warning] });
    const placeOf = (sign: string) => {
      const marker = all(sign)[0]?.closest<HTMLElement>('.leaflet-marker-icon');
      return L.DomUtil.getPosition(marker!);
    };
    expect(placeOf('.alert-mark').distanceTo(placeOf('.zone-mark'))).toBeGreaterThan(28);
  });

  it('fits nearby results without stretching to the other coast', () => {
    const found = {
      routes: [],
      zones: [
        { id: 'near', lines: [[[80.8, 13.1] as Position]], distanceKm: 54, usable: true },
        { id: 'far', lines: [[[72, 18] as Position]], distanceKm: 1_050, usable: true },
      ],
      selectedId: null,
      origin: CHENNAI,
      reachKm: 200,
    };
    expect(resultPoints(found)).toEqual([
      [80.8, 13.1],
      [80.3, 13.1],
    ]);
    // A storm never pulls the map away from the zones that were found.
    expect(resultPoints({ ...found, storms: [[86.5, 12]] })).toEqual([
      [80.8, 13.1],
      [80.3, 13.1],
    ]);
  });

  it('shows the storm when nothing else was found', () => {
    const found = { routes: [], zones: [], selectedId: null, origin: CHENNAI, reachKm: 200 };
    expect(resultPoints(found)).toEqual([]);
    expect(resultPoints({ ...found, storms: [[86.5, 12]] })).toEqual([
      [86.5, 12],
      [80.3, 13.1],
    ]);
  });
});

describe('routes on the map', () => {
  const routes = [option('a', 'caution'), option('b', 'insufficient_evidence')];

  it('draws the chosen way whole and the other one quieter', () => {
    const { all } = map({ routeOptions: routes, chosenRoute: routes[0] as RouteOption });
    expect(all('path.route-chosen')[0]?.getAttribute('stroke-dasharray')).toBeNull();
    expect(all('path.route-other')).toHaveLength(1);
    expect(all('.route-arrow').length).toBeGreaterThan(0);
    expect(all('.route-label')[0]?.textContent).toContain('65 km');
  });

  it('breaks the line and says why when too little is known or it is out of date', () => {
    const unsure = map({ routeOptions: routes, chosenRoute: routes[1] as RouteOption });
    expect(unsure.all('path.route-chosen')[0]?.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(unsure.all('.route-label--doubtful')).toHaveLength(1);
    cleanup();
    const old = map({
      routeOptions: routes,
      chosenRoute: routes[0] as RouteOption,
      routeDoubtful: true,
    });
    expect(old.all('path.route-chosen')[0]?.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(old.all('.route-label')[0]?.textContent).toContain(t('routeOutdated'));
  });

  it('never words a route as safe', () => {
    for (const status of ['caution', 'insufficient_evidence', 'candidate_for_comparison'] as const)
      expect(routeLabel(option('a', status), false, t, 'en')).not.toMatch(/safe|clear/i);
  });
});

describe('pictures of the sea', () => {
  const field: OceanField = {
    center: CHENNAI,
    radiusKm: 60,
    generatedAt: new Date().toISOString(),
    forecastFor: new Date().toISOString(),
    unread: [{ latitude: 13.4, longitude: 80.6 }],
    points: [
      { point: CHENNAI, sstC: 28, currentKmh: null, currentDirectionDeg: null, waveHeightM: 1 },
    ],
  };
  const wind = (cells: WindField['cells']): WindField => ({
    south: 13,
    west: 80,
    stepDeg: 0.5,
    rows: 2,
    cols: 2,
    forecastFor: new Date().toISOString(),
    cells,
  });
  const north = { speedKmh: 20, gustKmh: 30, directionDeg: 0 };

  it('marks a point that was not read as a gap, not as a calm sea', () => {
    const titles = seaMarks('waves', field, null, t).map(({ title }) => title);
    expect(titles).toEqual(['Waves 1.0 m', t('layerNoData')]);
    expect(seaMarks('currents', field, null, t)[0]?.title).toBe(t('layerNoData'));
    const { all } = map({ visibleLayers: ['waves'], oceanField: field });
    expect(all('.sea-value--none').length).toBeGreaterThan(0);
  });

  it('draws wind the way it blows, and only between points that were read', () => {
    // A north wind comes from the north and goes south.
    expect(windVector(north).north).toBeCloseTo(-20);
    expect(windAt(wind([north, north, north, north]), 0.5, 0.5)?.speedKmh).toBeCloseTo(20);
    expect(windAt(wind([north, north, north, null]), 0.5, 0.5)).toBeNull();
    expect(windAt(wind([north, north, north, north]), 1.2, 0)).toBeNull();
  });

  it('uses no green for a low figure: a colour must not say "safe"', () => {
    for (const layer of ['wind', 'waves'] as const) {
      const [red, green, blue] = (seaColor(layer, 0).match(/\w\w/g) ?? []).map((part) =>
        parseInt(part, 16),
      ) as [number, number, number];
      expect(green > red && green > blue).toBe(false);
    }
  });

  it('keeps one picture of the sea at a time', () => {
    expect(withLayers(['pfz', 'wind'], ['waves'])).toEqual(['pfz', 'waves']);
    expect(withLayers(['pfz', 'wind'], ['route'])).toEqual(['pfz', 'wind', 'route']);
  });
});

describe('layers and answers', () => {
  it('shows what the question was about and keeps dangers on', () => {
    const shown = layersForAnswer(['pfz', 'route', 'features'], ['waves'], []);
    expect(shown).toEqual(expect.arrayContaining(['waves', 'alerts', 'cyclones', 'features']));
    expect(shown).not.toContain('pfz');
  });

  it('keeps what was switched on by hand, and does nothing for plain talk', () => {
    expect(layersForAnswer(['pfz'], ['community'], ['zones'])).toContain('zones');
    expect(layersForAnswer(['pfz', 'wind'], [], [])).toEqual(['pfz', 'wind']);
  });

  const found: Parameters<typeof layerReadings>[0] = {
    harbours: 30,
    zones: 0,
    pfzUnread: true,
    alerts: 0,
    alertStatus: 'unavailable',
    limits: 7,
    cyclones: 0,
    routes: 0,
    community: 0,
    communityFailed: false,
    hasPlace: true,
    fieldState: 'failed',
    field: null,
    windState: 'loading',
    wind: null,
    chlorophyllRead: true,
  };

  it('tells "not read" apart from "none"', () => {
    const unread = layerReadings(found);
    expect(unread.alerts.reading).toBe('failed');
    expect(unread.pfz.reading).toBe('failed');
    expect(unread.waves.reading).toBe('failed');
    expect(unread.wind.reading).toBe('loading');
    expect(unread.community.reading).toBe('none');
    expect(layerReadings({ ...found, alertStatus: 'ok' }).alerts.reading).toBe('none');
    expect(layerReadings({ ...found, alertStatus: 'partial' }).alerts.reading).toBe('partial');
    expect(layerReadings({ ...found, limits: 0 }).zones.reading).toBe('failed');
  });

  it('never passes off satellite pictures that did not arrive as cloud', () => {
    expect(layerReadings(found).chlorophyll.reading).toBe('ready');
    expect(layerReadings({ ...found, chlorophyllRead: false }).chlorophyll.reading).toBe('failed');
  });

  it('says so in the panel, and switches a layer with one tap', () => {
    const onToggle = vi.fn<(layer: MapLayerId) => void>();
    render(
      <LayerPanel
        basemap="marine"
        onBasemap={vi.fn()}
        unreachable={['satellite']}
        visible={['pfz', 'alerts']}
        readings={layerReadings(found)}
        onToggle={onToggle}
        field={null}
        wind={null}
        windMoving
        onWindMoving={vi.fn()}
        onClose={vi.fn()}
        locale="en"
      />,
    );
    const alerts = screen.getByRole('switch', { name: /alerts/i });
    expect(alerts.textContent).toContain(t('layerUnread'));
    expect(screen.getByText(t('viewNote'), { exact: false })).toBeTruthy();
    expect(screen.getByText(t('viewUnreachable', { name: 'Satellite' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: /waves/i }));
    expect(onToggle).toHaveBeenCalledWith('waves');
  });
});

describe('other fishermen on the map', () => {
  it('shows a count for an area, and nothing about who or exactly where', () => {
    const community = {
      reports: [],
      activity: [{ position: CHENNAI, participatingVessels: 4, cellSizeKm: 5, userId: 'secret-1' }],
      evidence: null,
    } as unknown as CommunityLayer;
    const { all, container } = map({
      community,
      visibleLayers: ['community'],
      userLocation: null,
      viewPoint: CHENNAI,
    });
    expect(all('.boats-mark')[0]?.textContent).toContain('4');
    expect(container.innerHTML).not.toContain('secret-1');
    cleanup();
    expect(map({ community }).all('.boats-mark')).toHaveLength(0);
  });
});

describe('boundaries', () => {
  const ring = [
    [80.4, 13],
    [80.8, 13],
    [80.8, 13.3],
    [80.4, 13],
  ];
  // A line is published as a path, and its look comes from whose work it is, never
  // from a bare `official` flag: an approximate line marked official stays broken.
  const line = { id: 'eez', name: 'EEZ', kind: 'international_boundary', rings: [], paths: [ring] };

  it('draws an approximate line broken and an official one whole', () => {
    const dash = (official: boolean) => {
      const { all } = map({
        visibleLayers: ['zones'],
        zones: [
          {
            ...line,
            official,
            neighbour: 'LK',
            dataClass: official ? 'official_documentary' : 'derived_approximation',
          },
        ] as unknown as MapProps['zones'],
      });
      const value = all('.leaflet-limits-pane path, path[stroke="#7c3aed"]')[0]?.getAttribute(
        'stroke-dasharray',
      );
      cleanup();
      return value;
    };
    expect(dash(false)).toBeTruthy();
    expect(dash(true)).toBeFalsy();
  });

  it('keeps the asked-about line on top of its white edge when a later answer asks', () => {
    // Found in Phase 8C.1: the edge was added after the line, so it was drawn
    // over it and the boundary a fisherman had just asked about showed white.
    const zones = [
      {
        ...line,
        official: true,
        neighbour: 'LK',
        dataClass: 'official_documentary',
      },
    ] as unknown as MapProps['zones'];
    const view = map({ visibleLayers: ['zones'], zones, askedBoundary: null });
    view.rerender(
      <MarineMap
        {...baseProps}
        visibleLayers={['zones']}
        zones={zones}
        askedBoundary={{ neighbour: 'LK', nearest: { latitude: 13.2, longitude: 80.5 } }}
      />,
    );
    const drawn = view.all('path');
    const edge = drawn.findIndex(
      (path) =>
        path.getAttribute('stroke') === '#ffffff' && path.getAttribute('stroke-width') === '9',
    );
    const boundary = drawn.findIndex((path) => path.getAttribute('stroke') === '#9f1239');
    expect(edge).toBeGreaterThanOrEqual(0);
    expect(boundary).toBeGreaterThan(edge);
  });
});

describe('map words', () => {
  it('are all there in ten languages, with their figures', () => {
    const marks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
    for (const locale of SUPPORTED_LOCALES.map((item) =>
      typeof item === 'string' ? item : (item as { code: string }).code,
    )) {
      if (locale === 'en') continue;
      for (const key of MAP_KEYS) {
        const text = MAP_TRANSLATIONS[locale]?.[key];
        expect(text, `${locale}.${key}`).toBeTruthy();
        expect(marks(text ?? ''), `${locale}.${key}`).toBe(marks(MAP_EN[key]));
      }
    }
  });

  it('give every layer a name in the panel', () => {
    for (const { textKey } of MAP_LAYERS) expect(t(textKey)).toBeTruthy();
  });
});
