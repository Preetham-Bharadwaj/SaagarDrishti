/** Another language says the same things differently. Nothing else may change. */
import { bulletinLinkFor, type PfzAdvisory } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '@/app/page';
import { AuthProvider } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

type Drawn = {
  selectedPfzId: string | null;
  chosenRoute: { id: string } | null;
  visibleLayers: string[];
  rankedPfz: Array<{ advisory: PfzAdvisory; rank: number | null }>;
};
const map = vi.hoisted(() => ({ props: null as unknown, mounts: 0 }));
vi.mock('next/dynamic', async () => {
  const { useEffect } = await import('react');
  return {
    default: () =>
      function FakeMap(props: unknown) {
        map.props = props;
        // A map put up anew would lose its position and zoom.
        useEffect(() => void (map.mounts += 1), []);
        return null;
      },
  };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const PORTS = {
  'Chennai Port': { at: { latitude: 13.1, longitude: 80.3 }, state: 'Tamil Nadu' },
  'Cochin Port': { at: { latitude: 9.97, longitude: 76.24 }, state: 'Kerala' },
  'New Mangalore Port': { at: { latitude: 12.93, longitude: 74.8 }, state: 'Karnataka' },
} as const;
type PortName = keyof typeof PORTS;
const CHENNAI = PORTS['Chennai Port'].at;
const IST = 5.5 * 3_600_000;
const midnight = Math.ceil((Date.now() + IST) / 86_400_000) * 86_400_000 - IST;
const TOMORROW = {
  fromIso: new Date(midnight).toISOString(),
  toIso: new Date(midnight + 86_400_000).toISOString(),
  label: 'tomorrow',
};
const ZONE = {
  id: 'zone-off-chennai',
  issuedAt: new Date().toISOString(),
  advisoryDate: new Date().toISOString().slice(0, 10),
  validOn: new Date().toISOString().slice(0, 10),
  point: CHENNAI,
  nearestPoint: { latitude: 13.2, longitude: 80.6 },
  distanceKm: 29,
  lines: [
    [
      [80.6, 13.2],
      [80.7, 13.3],
    ],
  ],
  geofenceWarning: null,
} as unknown as PfzAdvisory;
const WARNING = {
  id: 'w1',
  sourceId: 'ndma-sachet',
  issuedBy: 'IMD Chennai',
  severity: 'severe',
  eventType: 'Squall',
  headline: 'Squally weather off Chennai',
  description: '',
  areas: ['Chennai'],
  effectiveAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
};
/** A way that was already worked out, as the answer itself carries it. */
const WAY = {
  requestId: 'r',
  assessedAt: new Date().toISOString(),
  departAt: new Date(midnight + 5 * 3_600_000).toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  mode: 'outbound',
  origin: CHENNAI,
  departure: null,
  selectedId: 'o1',
  selection: { code: 'li_grid' },
  limitations: [],
  options: [
    {
      id: 'o1',
      destination: {
        type: 'fishing_zone',
        id: ZONE.id,
        name: 'fishing zone 1',
        state: null,
        point: { latitude: 13.2, longitude: 80.6 },
        straightLineKm: 29,
        home: false,
      },
      strategy: 'shortest',
      status: 'candidate_for_comparison',
      plan: {
        path: [
          [80.3, 13.1],
          [80.6, 13.2],
        ],
        totalDistanceKm: 31,
        estimatedHours: 2,
        assumedSpeedKmh: 15,
        avoided: [],
      },
      reasons: [],
      limitations: [],
      samples: [],
      coverage: 1,
      worst: { level: 'low', waveM: 0.8, swellM: null, windKmh: 12, gustKmh: null },
      exposure: null,
      warnings: [],
    },
  ],
};

let turn = 0;
const answer = (more: { route?: boolean } = {}) => {
  turn += 1;
  const message = (id: string, role: string, metadata: object) => ({
    id,
    sessionId: 's',
    role,
    content: role === 'user' ? `question ${turn}` : `The English answer ${turn}.`,
    location: null,
    metadata,
    createdAt: new Date().toISOString(),
  });
  return {
    userMessage: message(`u${turn}`, 'user', {}),
    assistantMessage: message(`a${turn}`, 'assistant', {
      phase: 6,
      locale: 'en',
      trace: [],
      evidence: [],
      sources: [],
      risk: null,
      llm: { provider: 'rule-based', model: null },
      officialBulletin: bulletinLinkFor('Tamil Nadu'),
      officialPages: ['cyclones', 'portWarnings'],
      understanding: {
        primary: 'CHECK_FISHING_CONDITIONS',
        place: { source: 'named', label: 'Chennai Port, Tamil Nadu' },
        timeWindow: TOMORROW,
      },
      map: { highlightPfzIds: [ZONE.id], selectedPfzId: ZONE.id, layers: ['wind'] },
      layers: {
        focus: CHENNAI,
        pfz: [ZONE],
        route: null,
        routeAssessment: more.route ? WAY : null,
        cyclones: [],
        alerts: [],
        community: null,
      },
    }),
  } as unknown as Awaited<ReturnType<typeof api.sendMessage>>;
};

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 60))));
async function ask(text: string) {
  const box = document.querySelector('textarea')!;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await settle();
}
async function pick(name: PortName) {
  fireEvent.click(document.querySelector('header button')!);
  const row = [...document.querySelectorAll('[role="dialog"] li button')].find((button) =>
    button.textContent?.includes(name),
  );
  fireEvent.click(row!);
  await settle();
}
async function speak(locale: string) {
  fireEvent.change(document.querySelector('header select')!, { target: { value: locale } });
  await settle();
}

/** All that a language must not touch. */
const standing = () => {
  const { selectedPfzId, chosenRoute, visibleLayers, rankedPfz } = map.props as Drawn;
  return {
    said: [...document.querySelectorAll('[data-role]')].map((bubble) => bubble.textContent),
    viewing: /Chennai Port/.test(document.querySelector('[data-viewing]')?.textContent ?? ''),
    links: [...document.querySelectorAll('a[href*="imd.gov.in"]')].map((a) =>
      a.getAttribute('href'),
    ),
    selectedPfzId,
    route: chosenRoute?.id ?? null,
    layers: [...visibleLayers].sort(),
    zones: rankedPfz.map(({ advisory, rank }) => `${rank} ${advisory.id}`),
    mounts: map.mounts,
  };
};
const said = (state: ReturnType<typeof standing>) =>
  state.said.map((text) => /(question|The English answer) \d+/.exec(text ?? '')?.[0]);
const expectSame = (now: ReturnType<typeof standing>, before: ReturnType<typeof standing>) => {
  expect({ ...now, said: said(now) }).toEqual({ ...before, said: said(before) });
};
const reads = () =>
  [api.createSession, api.createSessionWithLocale, api.planRoute, api.listPfz, api.listAlertsNear]
    .map((read) => vi.mocked(read).mock.calls.length)
    .join();

async function open(user: object | null = null) {
  vi.spyOn(api, 'fetchCurrentUser').mockResolvedValue(user as never);
  render(<HomePage />, { wrapper: AuthProvider });
  await settle();
}

beforeEach(() => {
  map.mounts = 0;
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  vi.spyOn(api, 'getHealth').mockResolvedValue({ status: 'ok' } as never);
  vi.spyOn(api, 'createSession').mockResolvedValue({ id: 's', locale: 'en' } as never);
  vi.spyOn(api, 'createSessionWithLocale').mockImplementation(
    async (locale) => ({ session: { id: 'another', locale } }) as never,
  );
  vi.spyOn(api, 'listFeatures').mockResolvedValue(
    Object.entries(PORTS).map(([name, { at, state }]) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [at.longitude, at.latitude] },
      properties: { id: name, name, state, kind: 'major_port' },
    })) as never,
  );
  vi.spyOn(api, 'listZones').mockResolvedValue([]);
  vi.spyOn(api, 'listNearbyFeatures').mockResolvedValue([]);
  vi.spyOn(api, 'planRoute').mockResolvedValue({ route: null, assessment: WAY } as never);
  vi.spyOn(api, 'listPfz').mockResolvedValue({
    advisories: [],
    availability: { state: 'available' },
  } as never);
  vi.spyOn(api, 'listAlertsNear').mockImplementation(
    async (point) =>
      ({
        alerts: point.longitude > 80 ? [WARNING] : [],
        feed: { status: 'checked', checkedAt: new Date().toISOString() },
      }) as never,
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('changing the language during a trip', () => {
  it.each(['Cochin Port', 'New Mangalore Port'] as const)(
    'leaving from %s and looking at Chennai tomorrow, keeps all of it',
    async (harbour) => {
      await open();
      await pick(harbour);
      const send = vi.spyOn(api, 'sendMessage').mockResolvedValue(answer());
      await ask('Can I go fishing tomorrow from Chennai Port?');
      const before = standing();
      const read = reads();
      expect(before).toMatchObject({ viewing: true, selectedPfzId: ZONE.id });
      expect(before.links).toContain(bulletinLinkFor('Tamil Nadu').url);

      await speak('kn');
      expectSame(standing(), before);
      const text = document.body.textContent ?? '';
      expect(text).toContain(uiText('kn')('officialCheckTime'));
      expect(text).not.toContain(uiText('en')('officialCheckTime'));
      expect(document.querySelector('header')?.textContent).toContain(harbour);
      // The warning read for Chennai is still shown, and was not asked for again.
      expect(text).toContain(WARNING.headline);

      for (const locale of ['ta', 'hi', 'kn', 'or', 'en']) await speak(locale);
      expectSame(standing(), before);
      expect(reads()).toBe(read);
      expect(api.createSessionWithLocale).not.toHaveBeenCalled();

      // The next question goes to the same chat, from the same harbour and fix.
      await speak('kn');
      await ask('And the waves there?');
      const [asked] = send.mock.calls.at(-1)!;
      expect(asked).toMatchObject({
        sessionId: 's',
        locale: 'kn',
        location: PORTS[harbour].at,
        context: { harbourName: harbour, languageChosen: true, selectedPfzId: ZONE.id },
      });
      expect(asked.context).not.toHaveProperty('ownPlace');
    },
  );

  it('keeps the route that was checked, and checks nothing again', async () => {
    await open();
    await pick('Chennai Port');
    vi.spyOn(api, 'sendMessage').mockResolvedValue(answer({ route: true }));
    await ask('Show me the route to the closest zone tomorrow');
    const before = standing();
    const read = reads();
    expect(before.route).toBe('o1');
    await speak('kn');
    expectSame(standing(), before);
    await speak('en');
    expectSame(standing(), before);
    expect(reads()).toBe(read);
  });

  it('lets a question on its way finish, in the same chat', async () => {
    await open();
    await pick('Cochin Port');
    let reply: (value: Awaited<ReturnType<typeof api.sendMessage>>) => void = () => undefined;
    const send = vi
      .spyOn(api, 'sendMessage')
      .mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
    await ask('Can I go fishing tomorrow from Chennai Port?');
    await speak('kn');
    await speak('en');
    await speak('kn');
    expect(send.mock.calls[0]![2]?.signal?.aborted).toBe(false);
    expect(document.body.textContent).toContain('Can I go fishing tomorrow from Chennai Port?');
    expect(document.querySelector('textarea')!.value).toBe('');
    await act(async () => reply(answer()));
    expect(standing()).toMatchObject({ viewing: true, selectedPfzId: ZONE.id });
    expect(document.querySelectorAll('[data-role="assistant"]')).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('keeps the chat of somebody signed in, and saves the language with the account', async () => {
    const user = { id: 'u', email: 'a@example.test', displayName: 'A', locale: 'en' };
    const save = vi
      .spyOn(api, 'saveLocale')
      .mockImplementation(async (locale) => ({ ...user, locale }) as never);
    await open(user);
    await pick('Cochin Port');
    const send = vi.spyOn(api, 'sendMessage').mockResolvedValue(answer());
    await ask('Can I go fishing tomorrow from Chennai Port?');
    const before = standing();
    await speak('kn');
    expectSame(standing(), before);
    expect(save).toHaveBeenCalledWith('kn');
    await ask('And the waves?');
    expect(send.mock.calls.at(-1)![0]).toMatchObject({ sessionId: 's', locale: 'kn' });
    expect(api.createSessionWithLocale).not.toHaveBeenCalled();
  });

  it('keeps a language picked before the first connection', async () => {
    vi.mocked(api.getHealth).mockRejectedValueOnce(new TypeError('offline'));
    await open();
    await speak('kn');
    fireEvent.click(
      [...document.querySelectorAll('button')].find(
        (button) => button.textContent === uiText('kn')('tryAgain'),
      )!,
    );
    await settle();
    expect(api.createSessionWithLocale).toHaveBeenCalledTimes(1);
    expect(document.querySelector<HTMLSelectElement>('header select')!.value).toBe('kn');
  });
});
