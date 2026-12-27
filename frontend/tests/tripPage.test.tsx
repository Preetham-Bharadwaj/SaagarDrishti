/** The page as a whole: what is left on the map when the place changes. */
import { assessTrip, type PfzAdvisory } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '@/app/page';
import { AuthProvider } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

const map = vi.hoisted(() => ({ props: null as null | { selectedPfzId: string | null } }));
vi.mock('next/dynamic', () => ({
  default: () => (props: { selectedPfzId: string | null }) => {
    map.props = props;
    return null;
  },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

const MANGALURU = { latitude: 12.93, longitude: 74.8 };
const CHENNAI = { latitude: 13.1, longitude: 80.3 };
const OFF_CHENNAI = {
  id: 'zone-off-chennai',
  issuedAt: new Date().toISOString(),
  validOn: new Date().toISOString().slice(0, 10),
  point: CHENNAI,
  lines: [
    [
      [80.8, 13.4],
      [80.9, 13.6],
    ],
  ],
  geofenceWarning: null,
} as unknown as PfzAdvisory;

let turn = 0;
/** An answer, for a named place or for where the user is. */
const answer = (source: 'named' | 'gps', zone: PfzAdvisory | null) => {
  turn += 1;
  const message = (id: string, role: string, metadata: object) => ({
    id,
    sessionId: 's',
    role,
    content: `${role} ${turn}`,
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
      understanding: { primary: 'FIND_PFZ', place: { source, label: 'x' } },
      map: { highlightPfzIds: [], selectedPfzId: zone?.id ?? null, layers: [] },
      layers: {
        focus: source === 'named' ? CHENNAI : MANGALURU,
        pfz: zone ? [zone] : [],
        route: null,
        routeAssessment: null,
        cyclones: [],
        alerts: [],
        community: null,
      },
    }),
  } as unknown as Awaited<ReturnType<typeof api.sendMessage>>;
};

const harbour = (id: string, name: string, at: typeof CHENNAI) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [at.longitude, at.latitude] },
  properties: { id, name, state: 'Test', kind: 'major_port' },
});
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 60))));

async function ask(text: string) {
  const box = document.querySelector('textarea')!;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await settle();
}

beforeEach(async () => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  const features = [
    harbour('h1', 'Chennai Port', CHENNAI),
    harbour('h2', 'New Mangalore Port', MANGALURU),
  ] as never;
  vi.spyOn(api, 'getHealth').mockResolvedValue({ status: 'ok' } as never);
  vi.spyOn(api, 'createSession').mockResolvedValue({ id: 's', locale: 'en' } as never);
  vi.spyOn(api, 'listFeatures').mockResolvedValue(features);
  vi.spyOn(api, 'listZones').mockResolvedValue([]);
  vi.spyOn(api, 'listNearbyFeatures').mockResolvedValue([]);
  render(<HomePage />, { wrapper: AuthProvider });
  await settle();
  await pick('New Mangalore Port');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function pick(name: string) {
  fireEvent.click(document.querySelector('header button')!);
  const dialog = screen.getByRole('dialog');
  const row = [...dialog.querySelectorAll('li button')].find((button) =>
    button.textContent?.includes(name),
  );
  fireEvent.click(row!);
  await settle();
}

describe('a zone off a place asked about', () => {
  beforeEach(async () => {
    vi.spyOn(api, 'sendMessage').mockResolvedValueOnce(answer('named', OFF_CHENNAI));
    await ask('Where can I find fish near Chennai?');
    expect(map.props?.selectedPfzId).toBe('zone-off-chennai');
  });

  it('goes with the next answer about the sea here', async () => {
    vi.mocked(api.sendMessage).mockResolvedValueOnce(answer('gps', null));
    await ask('How strong are the waves today?');
    expect(map.props?.selectedPfzId).toBeNull();
  });

  it('goes when another harbour is picked', async () => {
    await pick('Chennai Port');
    expect(map.props?.selectedPfzId).toBeNull();
    expect(document.querySelector('header')?.textContent).toContain('Chennai Port');
  });
});

describe('"Can I go today?" from Mangaluru, then Chennai, then "What about tomorrow?"', () => {
  const IST = 5.5 * 3_600_000;
  const midnight = Math.ceil((Date.now() + IST) / 86_400_000) * 86_400_000 - IST;
  const window = {
    fromIso: new Date(midnight).toISOString(),
    toIso: new Date(midnight + 86_400_000).toISOString(),
    label: 'tomorrow',
  };
  const far = {
    ...OFF_CHENNAI,
    advisoryDate: new Date().toISOString().slice(0, 10),
    validFrom: null,
    validTo: null,
    nearestPoint: { latitude: 13.4, longitude: 81.2 },
    distanceKm: 102,
    bearingDeg: 80,
    description: null,
    checkedFor: { from: window.fromIso, to: window.toIso },
    conditions: {
      windowLabel: 'tomorrow',
      maxWaveHeightM: 1,
      maxWindKmh: 16,
      level: 'moderate',
      officialWarning: null,
      warningsChecked: true,
    },
  } as unknown as PfzAdvisory;
  const tomorrow = () => {
    const reply = answer('gps', far);
    Object.assign(reply.assistantMessage.metadata, {
      trip: assessTrip(
        {
          advisory: 'current',
          zone: {
            id: far.id,
            rank: 1,
            nearest: true,
            check: 'full',
            candidate: true,
            against: false,
          },
          sea: 'moderate',
          seaComplete: true,
          feedRead: true,
          bulletinRead: false,
          stayAshore: false,
          route: 'not_checked',
        },
        window,
      ),
    });
    const { layers } = reply.assistantMessage.metadata as { layers: { focus: unknown } };
    layers.focus = CHENNAI;
    return reply;
  };
  const way = {
    route: null,
    assessment: {
      requestId: 'r',
      assessedAt: new Date().toISOString(),
      departAt: new Date(midnight + 5 * 3_600_000).toISOString(),
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      mode: 'outbound',
      origin: CHENNAI,
      departure: null,
      selectedId: null,
      selection: { code: 'se_none' },
      limitations: [],
      options: [
        {
          id: 'o1',
          destination: {
            type: 'fishing_zone',
            id: far.id,
            name: 'fishing zone 1',
            state: null,
            point: { latitude: 13.4, longitude: 81.2 },
            straightLineKm: 102,
            home: false,
          },
          strategy: 'shortest',
          status: 'insufficient_evidence',
          plan: {
            path: [
              [80.3, 13.1],
              [81.2, 13.4],
            ],
            totalDistanceKm: 102,
            estimatedHours: 6.8,
            assumedSpeedKmh: 15,
            avoided: [],
          },
          reasons: [],
          limitations: [],
          samples: [],
          coverage: 0,
          worst: { level: 'unknown', waveM: null, swellM: null, windKmh: null, gustKmh: null },
          exposure: null,
          warnings: [],
        },
      ],
    },
  } as unknown as Awaited<ReturnType<typeof api.planRoute>>;

  beforeEach(async () => {
    vi.spyOn(api, 'planRoute').mockResolvedValue(way);
    vi.spyOn(api, 'getWindField').mockResolvedValue({
      south: 11.5,
      west: 79,
      stepDeg: 0.5,
      rows: 1,
      cols: 1,
      forecastFor: new Date(midnight + 12 * 3_600_000).toISOString(),
      cells: [{ speedKmh: 16, directionDeg: 45, gustKmh: 41 }],
    } as never);
    vi.spyOn(api, 'sendMessage').mockResolvedValueOnce(answer('gps', null));
    await ask('Can I go fishing today from Mangalore Port?');
    await pick('Chennai Port');
    vi.mocked(api.sendMessage).mockResolvedValueOnce(tomorrow());
    await ask('What about tomorrow?');
  });

  it('recommends nothing anywhere, says why, and keeps the zone to look at', () => {
    expect(map.props?.selectedPfzId).toBe(far.id);
    const page = document.body.textContent ?? '';
    expect(page).not.toContain('Recommended');
    expect(page).not.toContain('warnings checked');
    expect(page).toContain('Not recommended yet');
    expect(page).toContain('102 km');
    expect(page).toContain('Not all official warnings could be confirmed.');
    expect(page).not.toMatch(/6\.8 h/);
  });

  it('plans the way and draws the wind for tomorrow, not for now', async () => {
    const asked = vi.mocked(api.planRoute).mock.calls.at(-1)![0];
    expect(asked.departAt).toBe(new Date(midnight + 5 * 3_600_000).toISOString());
    fireEvent.click(document.querySelector('.map-control')!);
    fireEvent.click(screen.getByRole('switch', { name: /^Wind/ }));
    await settle();
    expect(vi.mocked(api.getWindField).mock.calls.at(-1)![2]).toBe(
      new Date(midnight + 12 * 3_600_000).toISOString(),
    );
    // One panel at a time: the list took the place of the zone's card.
    expect(document.querySelectorAll('[data-map-cover]')).toHaveLength(1);
  });

  describe('while it is asked about once more', () => {
    type Drawn = { chosenRoute: unknown; routeUpdating: boolean };
    const shown = () => map.props as unknown as Drawn;
    const about = (more: object) => ({
      kind: 'place' as const,
      label: 'Chennai Port',
      point: CHENNAI,
      from: window.fromIso,
      trip: 'outbound' as const,
      ...more,
    });
    const waiting = async (text: string) => {
      let tell: (found: ReturnType<typeof about>) => void = () => undefined;
      let reply: (value: Awaited<ReturnType<typeof api.sendMessage>>) => void = () => undefined;
      vi.mocked(api.sendMessage).mockImplementationOnce((_input, _step, options) => {
        tell = (found) => options?.onFound?.(found);
        return new Promise((resolve) => (reply = resolve));
      });
      await ask(text);
      return {
        tell: (found: ReturnType<typeof about>) => act(async () => tell(found)),
        reply: (value: Awaited<ReturnType<typeof api.sendMessage>>) =>
          act(async () => reply(value)),
      };
    };

    it('keeps the same trip on the map, marked as being worked out', async () => {
      expect(shown()).toMatchObject({ routeUpdating: false });
      // The very same words: marked before the server has said anything.
      const question = await waiting(`user ${turn}`);
      expect(shown()).toMatchObject({ routeUpdating: true });
      await question.tell(about({}));
      expect(shown().chosenRoute).not.toBeNull();
      expect(shown().routeUpdating).toBe(true);
      expect(document.body.textContent).toContain('Updating trip');
      await question.reply(tomorrow());
      await settle();
      expect(shown().routeUpdating).toBe(false);
      expect(document.body.textContent).not.toContain('Updating trip');
    });

    it.each([
      ['another place', { point: MANGALURU }],
      ['another day', { from: new Date().toISOString() }],
      ['the way back', { trip: 'return' as const }],
    ])('takes it off at once for %s', async (_what, more) => {
      const question = await waiting('And now?');
      expect(shown().chosenRoute).not.toBeNull();
      await question.tell(about(more));
      expect(shown()).toMatchObject({ chosenRoute: null, routeUpdating: false });
      expect(map.props?.selectedPfzId).toBeNull();
    });

    it('leaves it alone for a question that plans nothing', async () => {
      const question = await waiting('When is high tide?');
      await question.tell(about({ trip: null, from: new Date().toISOString() }));
      expect(shown().chosenRoute).not.toBeNull();
      expect(shown().routeUpdating).toBe(false);
    });
  });

  it('marks in the thread where the harbour changed', () => {
    const change = screen.getByText('Departure harbour changed to Chennai Port.', {
      exact: false,
      selector: '[role="status"] span',
    });
    const [before, after] = document.querySelectorAll('[data-role="user"]');
    expect(before!.compareDocumentPosition(change)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after!.compareDocumentPosition(change)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });
});

describe('a question still on its way when the harbour is changed', () => {
  it('is let go, its late answer is dropped and its words come back', async () => {
    let reply: (value: Awaited<ReturnType<typeof api.sendMessage>>) => void = () => undefined;
    const send = vi
      .spyOn(api, 'sendMessage')
      .mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
    await ask('Can I go fishing today?');
    await pick('Chennai Port');
    expect(send.mock.calls[0]![2]?.signal?.aborted).toBe(true);
    await act(async () => reply(answer('gps', OFF_CHENNAI)));
    expect(map.props?.selectedPfzId).toBeNull();
    expect(document.querySelector('[data-role="assistant"]')).toBeNull();
    expect(document.querySelector('textarea')!.value).toBe('Can I go fishing today?');
  });
});

describe('looking at one place while leaving from another', () => {
  const strip = () => document.querySelector('[data-viewing]')?.textContent ?? '';
  const viewChennai = async () => {
    vi.spyOn(api, 'listPfz').mockResolvedValue({
      advisories: [],
      availability: { state: 'available' },
    } as never);
    vi.spyOn(api, 'listAlertsNear').mockResolvedValue({
      alerts: [],
      feed: { status: 'checked', checkedAt: new Date().toISOString() },
    } as never);
    vi.spyOn(api, 'sendMessage').mockResolvedValueOnce(answer('named', OFF_CHENNAI));
    await ask('Where can I find fish near Chennai?');
  };

  it('says both, and never moves the user', async () => {
    await viewChennai();
    expect(strip()).toContain('Viewing');
    expect(strip()).toContain('Leaving from New Mangalore Port');
    expect(document.querySelector('header')?.textContent).toContain('New Mangalore Port');
    // The next question still carries the harbour, not the place looked at.
    vi.mocked(api.sendMessage).mockResolvedValueOnce(answer('named', null));
    await ask('What about wind there tomorrow?');
    const sent = vi.mocked(api.sendMessage).mock.calls.at(-1)![0];
    expect(sent.location).toEqual(MANGALURU);
    expect(sent.context).toMatchObject({ harbourName: 'New Mangalore Port' });
    expect(strip()).toContain('Viewing');
  });

  it('reads the zones and the warnings of the place looked at', async () => {
    await viewChennai();
    expect(vi.mocked(api.listPfz).mock.calls.at(-1)![0]).toEqual(CHENNAI);
    expect(vi.mocked(api.listAlertsNear).mock.calls.at(-1)![0]).toEqual(CHENNAI);
  });

  it('goes back to the own harbour when asked to, for the map and the next question', async () => {
    await viewChennai();
    fireEvent.click(screen.getByRole('button', { name: 'Back to my place' }));
    await settle();
    expect(strip()).toBe('');
    expect(map.props?.selectedPfzId).toBeNull();
    vi.mocked(api.sendMessage).mockResolvedValueOnce(answer('gps', null));
    await ask('How is the wind?');
    expect(vi.mocked(api.sendMessage).mock.calls.at(-1)![0].context).toMatchObject({
      ownPlace: true,
    });
    vi.mocked(api.sendMessage).mockResolvedValueOnce(answer('gps', null));
    await ask('And the waves?');
    expect(vi.mocked(api.sendMessage).mock.calls.at(-1)![0].context).not.toHaveProperty('ownPlace');
  });

  it('changes the departure harbour only on "Leave from here"', async () => {
    await viewChennai();
    fireEvent.click(screen.getByRole('button', { name: 'Leave from here' }));
    await settle();
    expect(document.querySelector('header')?.textContent).toContain('Leaving from Chennai Port');
    expect(strip()).toBe('');
  });

  it('says nothing of two places when the named one is the harbour itself', async () => {
    await pick('Chennai Port');
    vi.spyOn(api, 'sendMessage').mockResolvedValueOnce(answer('named', OFF_CHENNAI));
    await ask('Can I go from Chennai Port?');
    expect(strip()).toBe('');
  });
});

describe('the sheet on a phone', () => {
  const sheet = () => document.querySelector('aside')!.className;
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    vi.spyOn(api, 'sendMessage').mockImplementation(async () => answer('gps', null));
  });

  it('comes back to half after a short answer, so that the map is seen', async () => {
    fireEvent.focus(document.querySelector('textarea')!);
    expect(sheet()).toContain('100%');
    await ask('How strong are the waves today?');
    expect(sheet()).toContain('--sheet-half');
  });

  it('puts the keyboard away once the question is sent', async () => {
    const box = document.querySelector('textarea')!;
    box.focus();
    expect(document.activeElement).toBe(box);
    await ask('How strong are the waves today?');
    expect(document.activeElement).not.toBe(box);
  });

  it('keeps the last question and answer in sight when folded, one tap from the rest', async () => {
    await ask('How strong are the waves today?');
    expect(document.querySelector('[data-last-words]')).toBeNull();
    fireEvent.click(document.querySelectorAll('[data-bottom-nav] button')[1]!);
    const words = document.querySelector<HTMLElement>('[data-last-words]')!;
    const said = [...document.querySelectorAll('[data-role]')].slice(-2);
    expect(words.textContent).toContain(said[0]!.textContent!);
    fireEvent.click(words);
    expect(sheet()).toContain('--sheet-half');
    expect(document.querySelector('[data-last-words]')).toBeNull();
  });

  it('stays up when it was pulled up by hand', async () => {
    const handle = document.querySelector('aside > button')!;
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(sheet()).toContain('100%');
    await ask('How strong are the waves today?');
    expect(sheet()).toContain('100%');
  });
});

describe('what went wrong', () => {
  it('is said in plain words, never in those of the server', async () => {
    vi.spyOn(api, 'sendMessage').mockRejectedValueOnce(
      new api.ApiRequestError(
        'GEMINI_API_KEY is not set at http://localhost:4000',
        500,
        'INTERNAL',
      ),
    );
    await ask('Can I go today?');
    expect(document.body.textContent).toContain('Your question could not be answered');
    expect(document.body.innerHTML).not.toMatch(/API_KEY|localhost/);
  });
});

describe('the way back, from a phone not known to be at sea', () => {
  it('is asked in the chat and draws no trip out', async () => {
    const plan = vi.spyOn(api, 'planRoute').mockRejectedValue(new Error('not to be called'));
    const send = vi.spyOn(api, 'sendMessage').mockResolvedValue(answer('gps', null));
    fireEvent.click(
      screen.getAllByRole('button', { name: new RegExp(uiText('en')('qaReturnShore')) })[0]!,
    );
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(plan).not.toHaveBeenCalled();
  });
});
