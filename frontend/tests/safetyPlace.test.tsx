/**
 * Whose warnings the Safety tab shows. Every warning here is SIMULATED.
 * "Can I go from Jakhau?" with no GPS and no harbour once left the tab with snow
 * warnings for Ladakh, under the plain heading "Official warnings".
 */
import { SUPPORTED_LOCALES, type MarineAlert } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '@/app/page';
import { AuthProvider } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const t = uiText('en');
const JAKHAU = { latitude: 23.22, longitude: 68.6 };
const KOCHI = { latitude: 9.96, longitude: 76.24 };

const warning = (id: string, more: Partial<MarineAlert> = {}): MarineAlert => ({
  id,
  kind: 'wind',
  severity: 'severe',
  headline: `SIMULATED ${id}`,
  description: null,
  areas: [],
  issuedBy: 'Test office',
  issuedAt: '2026-01-01T06:00:00Z',
  effectiveFrom: null,
  expiresAt: '2099-01-01T06:00:00Z',
  polygon: null,
  centroid: null,
  sourceId: 'test',
  sourceUrl: `https://warnings.test/${id}`,
  reading: { relevance: 'marine', basis: ['event_name'], hazard: null },
  ...more,
});
const away = { relevance: 'outside_area', basis: ['drawn_elsewhere'], hazard: null } as const;
const land = { relevance: 'land', basis: ['event_name'], hazard: 'fire' } as const;

const snow = warning('snow', {
  severity: 'extreme',
  areas: ['Leh, Ladakh'],
  reading: { ...away, basis: [...away.basis] },
});
const seaOffKerala = warning('sea off Kerala', { areas: ['Kerala coast'] });

type List = Awaited<ReturnType<typeof api.listAlerts>>;
const list = (alerts: MarineAlert[], status = 'checked') =>
  ({
    alerts,
    bySeverity: {},
    feed: {
      status,
      checkedAt: '2026-01-01T06:00:00Z',
      coverage: { retrieved: 9, valid: 9, rejected: 0, unresolved: 0, gap: false },
    },
  }) as unknown as List;

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 60))));
/** The Safety tab's own list; the red strip above the page is not part of it. */
const safety = () =>
  screen
    .getByRole('heading', { name: t('safetyTitle') })
    .parentElement!.querySelectorAll<HTMLElement>('section')[1]!;
const badge = () =>
  screen.getAllByRole('button', { name: new RegExp(`^${t('notifications')}`) })[0]!.textContent;

const harbour = (id: string, name: string, at: typeof JAKHAU, state: string) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [at.longitude, at.latitude] },
  properties: { id, name, state, kind: 'fishing_harbour' },
});

/** An answer about a named place, as the server gives it. */
const answerFor = (name: string, focus: typeof JAKHAU, alerts: MarineAlert[] = []) => {
  const message = (id: string, role: string, metadata: object) => ({
    id,
    sessionId: 's',
    role,
    content: role,
    location: null,
    metadata,
    createdAt: new Date().toISOString(),
  });
  return {
    userMessage: message(`u-${name}`, 'user', {}),
    assistantMessage: message(`a-${name}`, 'assistant', {
      phase: 6,
      locale: 'en',
      trace: [],
      evidence: [],
      sources: [],
      risk: null,
      llm: { provider: 'rule-based', model: null },
      assumedLocation: `${name}, Test`,
      understanding: {
        primary: 'CHECK_FISHING_CONDITIONS',
        place: { source: 'named', label: name },
      },
      map: { highlightPfzIds: [], selectedPfzId: null, layers: [] },
      layers: {
        focus,
        pfz: [],
        route: null,
        routeAssessment: null,
        cyclones: [],
        alerts,
        community: null,
      },
    }),
  } as unknown as Awaited<ReturnType<typeof api.sendMessage>>;
};

async function ask(text: string) {
  const box = document.querySelector('textarea')!;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await settle();
}

async function pick(name: string) {
  fireEvent.click(document.querySelector('header button')!);
  const row = [...screen.getByRole('dialog').querySelectorAll('li button')].find((button) =>
    button.textContent?.includes(name),
  );
  fireEvent.click(row!);
  await settle();
}

const near = () => vi.mocked(api.listAlertsNear);
const open = async () => {
  render(<HomePage />, { wrapper: AuthProvider });
  await settle();
};

beforeEach(() => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  vi.spyOn(api, 'getHealth').mockResolvedValue({ status: 'ok' } as never);
  vi.spyOn(api, 'createSession').mockResolvedValue({ id: 's', locale: 'en' } as never);
  vi.spyOn(api, 'listFeatures').mockResolvedValue([
    harbour('h1', 'Jakhau Fishing Harbour', JAKHAU, 'Gujarat'),
    harbour('h2', 'Kochi Fishing Harbour', KOCHI, 'Kerala'),
  ] as never);
  vi.spyOn(api, 'listZones').mockResolvedValue([]);
  vi.spyOn(api, 'listNearbyFeatures').mockResolvedValue([]);
  vi.spyOn(api, 'listAlerts').mockResolvedValue(list([seaOffKerala, snow]));
  vi.spyOn(api, 'listAlertsNear').mockResolvedValue(list([]));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('with no GPS, no harbour and no place asked about', () => {
  it('asks for the place, and calls the list what it is: all of India', async () => {
    await open();
    const tab = safety();
    expect(tab.textContent).toContain(t('warnNoPlace'));
    expect(tab.textContent).toContain(t('warnIndia'));
    expect(tab.textContent).toContain(t('warnIndiaWhy'));
    expect(tab.textContent).toContain(seaOffKerala.headline);
    // Kept, but apart: a closed group that says what it holds.
    const inland = tab.querySelector('details')!;
    expect(inland.open).toBe(false);
    expect(inland.querySelector('summary')?.textContent).toBe(t('warnInland', { n: 1 }));
    expect(inland.textContent).toContain(snow.headline);
    fireEvent.click(within(tab).getByRole('button', { name: new RegExp(t('chooseHarbour')) }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('puts no number on the bell and no red strip over the page', async () => {
    await open();
    expect(badge()).toBe('');
    // The only place its headline stands is the list itself.
    expect(screen.getAllByText(seaOffKerala.headline)).toHaveLength(1);
  });

  it('never words an empty or unread list as "none for you"', async () => {
    vi.mocked(api.listAlerts).mockResolvedValue(list([snow]));
    await open();
    expect(safety().textContent).toContain(t('warnIndiaNone'));
    expect(safety().textContent).not.toContain(t('alertsNone'));
    cleanup();
    vi.mocked(api.listAlerts).mockRejectedValue(new TypeError('offline'));
    await open();
    expect(safety().textContent).toContain(t('alertsUnavailable'));
    expect(safety().textContent).toContain(t('warnNoPlace'));
    expect(safety().textContent).not.toContain(t('warnIndiaNone'));
  });
});

describe('"Can I go from Jakhau?" with no GPS and no harbour', () => {
  beforeEach(
    () => void vi.spyOn(api, 'sendMessage').mockResolvedValue(answerFor('Jakhau', JAKHAU)),
  );

  it('reads and shows the warnings of Jakhau, and nothing from elsewhere', async () => {
    const gale = warning('gale off Kutch', { areas: ['Gujarat coast'], distanceKm: 0 });
    near().mockResolvedValue(list([gale]));
    await open();
    await ask('Can I go fishing from Jakhau today?');
    expect(near().mock.lastCall?.[0]).toEqual(JAKHAU);
    const text = safety().textContent;
    expect(text).toContain(t('warnFor', { name: 'Jakhau' }));
    expect(text).toContain(gale.headline);
    for (const other of [snow, seaOffKerala]) expect(text).not.toContain(other.headline);
    expect(text).not.toContain(t('warnNoPlace'));
    expect(badge()).toBe('1');
  });

  it('says none was found, could not be read, or is old, each in its own words', async () => {
    await open();
    await ask('Can I go fishing from Jakhau today?');
    expect(safety().textContent).toContain(t('alertsNone'));
    expect(badge()).toBe('');
    cleanup();

    near().mockRejectedValue(new TypeError('offline'));
    await open();
    await ask('Can I go fishing from Jakhau today?');
    expect(safety().textContent).toContain(t('alertsUnavailable'));
    expect(safety().textContent).not.toContain(t('alertsNone'));
    expect(safety().textContent).not.toContain(snow.headline);
    cleanup();

    near().mockResolvedValue(list([warning('old gale', { distanceKm: 3 })], 'stale'));
    await open();
    await ask('Can I go fishing from Jakhau today?');
    expect(safety().textContent).toMatch(/last read at/);
    expect(safety().textContent).toContain('SIMULATED old gale');
  });

  it('keeps a land warning and a far one, below and under their own heading', async () => {
    const fire = warning('forest fire', { distanceKm: 0, reading: { ...land, basis: ['issuer'] } });
    const far = warning('rain far off', { distanceKm: 180 });
    near().mockResolvedValue(list([far, fire]));
    await open();
    await ask('Can I go fishing from Jakhau today?');
    const text = safety().textContent!;
    const at = (part: string) => text.indexOf(part);
    expect(at(t('warnCloseNone'))).toBeGreaterThan(-1);
    expect(at(t('warnFar'))).toBeGreaterThan(at(t('warnCloseNone')));
    expect(at(fire.headline)).toBeGreaterThan(at(t('warnFar')));
    expect(at(far.headline)).toBeGreaterThan(at(t('warnFar')));
  });
});

describe('with a harbour picked', () => {
  it('shows that harbour, and drops the list of India at once', async () => {
    await open();
    near().mockReturnValue(new Promise(() => undefined)); // Still being read.
    await pick('Kochi Fishing Harbour');
    const text = safety().textContent;
    expect(text).toContain(t('warnFor', { name: 'Kochi Fishing Harbour' }));
    expect(text).toContain(t('alertsLoading'));
    for (const old of [snow, seaOffKerala]) expect(text).not.toContain(old.headline);
  });

  it('gives way to the place named in the question, and keeps its own on the bell', async () => {
    const [own, asked] = [
      warning('own gale', { distanceKm: 1 }),
      warning('gale', { distanceKm: 2 }),
    ];
    near().mockImplementation(async (at) => list(at.latitude < 15 ? [own] : [asked]));
    vi.spyOn(api, 'sendMessage').mockResolvedValue(answerFor('Jakhau', JAKHAU));
    await open();
    await pick('Kochi Fishing Harbour');
    await ask('Can I go fishing from Jakhau today?');
    const text = safety().textContent;
    expect(text).toContain(t('warnFor', { name: 'Jakhau' }));
    expect(text).toContain(asked.headline);
    expect(text).not.toContain(own.headline);
    expect(badge()).toBe('1');
  });
});

describe('one warning given for several states', () => {
  it('keeps each one’s area, issuer, link, times and severity', async () => {
    const headline = 'SIMULATED fire risk';
    const states = [
      ['Himachal Pradesh', 'Office A', 'severe', '2099-01-02T06:00:00Z'],
      ['Uttarakhand', 'Office B', 'moderate', '2099-01-03T06:00:00Z'],
      ['Gujarat', 'Office C', 'moderate', '2099-01-04T06:00:00Z'],
    ] as const;
    vi.mocked(api.listAlerts).mockResolvedValue(
      list(
        states.map(([area, issuedBy, severity, expiresAt]) =>
          warning(area, { headline, areas: [area], issuedBy, severity, expiresAt }),
        ),
      ),
    );
    await open();
    expect(screen.getAllByText(headline)).toHaveLength(1);
    expect(safety().textContent).toContain(t('warnSeparate', { n: 3 }));
    for (const [area, issuer, severity] of states) {
      const link = screen.getByRole('link', { name: issuer });
      expect(link.getAttribute('href')).toBe(`https://warnings.test/${area}`);
      const notice = link.closest('dl')!.textContent!;
      expect(notice).toContain(area);
      expect(notice).toContain(t(severity === 'severe' ? 'severitySevere' : 'severityModerate'));
      for (const [other] of states) if (other !== area) expect(notice).not.toContain(other);
    }
  });

  it('counts the areas it has no room for, and says when none is named', async () => {
    const areas = Array.from({ length: 9 }, (_, i) => `District ${i}`);
    vi.mocked(api.listAlerts).mockResolvedValue(
      list([warning('many', { areas }), warning('nowhere named')]),
    );
    await open();
    expect(safety().textContent).toContain(`District 5 ${t('alertsMore', { n: 3 })}`);
    expect(safety().textContent).toContain(t('warnNoArea'));
  });
});

it.each(SUPPORTED_LOCALES.filter(({ code }) => code !== 'en').map(({ code }) => code))(
  '%s: says all of it in that language',
  (locale) => {
    const own = uiText(locale);
    for (const key of [
      'warnFor',
      'warnNear',
      'warnNoPlace',
      'warnIndia',
      'warnIndiaWhy',
      'warnIndiaNone',
      'warnInland',
      'warnFar',
      'warnCloseNone',
      'warnNoArea',
      'warnSeparate',
    ] as const) {
      expect(own(key), key).not.toBe(t(key));
      for (const slot of ['{name}', '{n}']) {
        expect(own(key).includes(slot), key).toBe(t(key).includes(slot));
      }
    }
  },
);
