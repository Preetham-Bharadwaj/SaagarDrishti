/**
 * Talking on the page itself: the same chat, place, trip and map as typing. The microphone,
 * the voice and the server are stand-ins here.
 */
import type { PfzAdvisory, SafetyAlert } from '@saagardrishti/shared';
import { dangerAsked } from '@saagardrishti/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import HomePage from '@/app/page';
import { AuthProvider } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';
import { silenceAll } from '@/lib/speech';
import { END_OF_SPEECH_MS } from '@/lib/voiceConversation';
import { TRIP_KEY } from '@/lib/offlineTrip';
import { saved } from './savedTripFixture';
import { FakeRecognition, pretendVoice, type FakeSpeech } from './voiceMocks';

type Drawn = {
  selectedPfzId: string | null;
  chosenRoute: { id: string } | null;
  visibleLayers: string[];
};
const page = vi.hoisted(() => ({
  map: null as unknown,
  news: null as null | ((alerts: unknown[], gaps: unknown[]) => void),
}));
vi.mock('next/dynamic', () => ({
  default: () => (props: unknown) => {
    page.map = props;
    return null;
  },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('@/hooks/useSafetyMonitor', async (original) => {
  const real = await original<typeof import('@/hooks/useSafetyMonitor')>();
  return {
    ...real,
    useSafetyMonitor: (options: Parameters<typeof real.useSafetyMonitor>[0]) => {
      page.news = options.onNews as typeof page.news;
      return real.useSafetyMonitor(options);
    },
  };
});

const t = uiText('en');
const PORTS = {
  'Malpe Fishing Harbour': { latitude: 13.35, longitude: 74.7 },
  'Cochin Port': { latitude: 9.97, longitude: 76.24 },
};
const MALPE = PORTS['Malpe Fishing Harbour'];
const today = (): string => new Date().toISOString().slice(0, 10);
const zone = (id: string, longitude: number): PfzAdvisory =>
  ({
    id,
    issuedAt: new Date().toISOString(),
    advisoryDate: today(),
    validOn: today(),
    point: MALPE,
    nearestPoint: { latitude: 13.3, longitude },
    distanceKm: Math.round((74.7 - longitude) * 108),
    lines: [
      [
        [longitude, 13.3],
        [longitude - 0.1, 13.4],
      ],
    ],
    geofenceWarning: null,
  }) as unknown as PfzAdvisory;
const NEAR = zone('zone-near', 74.5);
const FAR = zone('zone-far', 74.3);
const way = () => ({
  requestId: 'r',
  assessedAt: new Date().toISOString(),
  departAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  mode: 'outbound',
  origin: MALPE,
  departure: null,
  selectedId: 'o1',
  selection: { code: 'li_grid' },
  limitations: [],
  options: [
    {
      id: 'o1',
      destination: {
        type: 'fishing_zone',
        id: FAR.id,
        name: 'fishing zone 2',
        state: null,
        point: FAR.nearestPoint,
        straightLineKm: 43,
        home: false,
      },
      strategy: 'shortest',
      status: 'candidate_for_comparison',
      plan: {
        path: [
          [74.7, 13.35],
          [74.3, 13.3],
        ],
        totalDistanceKm: 45,
        estimatedHours: 3,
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
});

type Reply = Awaited<ReturnType<typeof api.sendMessage>>;
let count = 0;
const reply = (
  question: string,
  content: string,
  more: { primary?: string; layers?: object; map?: object; options?: string[] } = {},
): Reply => {
  count += 1;
  const message = (id: string, role: string, text: string, metadata: object) => ({
    id,
    sessionId: 's',
    role,
    content: text,
    location: null,
    metadata,
    createdAt: new Date().toISOString(),
  });
  return {
    userMessage: message(`u${count}`, 'user', question, {}),
    assistantMessage: message(`a${count}`, 'assistant', content, {
      phase: 6,
      locale: 'en',
      trace: [],
      evidence: [],
      sources: [],
      risk: null,
      llm: { provider: 'rule-based', model: null },
      understanding: {
        primary: more.primary ?? 'GET_FORECAST',
        place: { source: 'named', label: 'Malpe, Karnataka' },
        timeWindow: null,
      },
      ...(more.options
        ? { clarification: { missing: 'location', options: more.options, question: content } }
        : {}),
      map: { highlightPfzIds: [], selectedPfzId: null, layers: [], ...more.map },
      layers: {
        focus: MALPE,
        pfz: [],
        route: null,
        routeAssessment: null,
        cyclones: [],
        alerts: [],
        community: null,
        ...more.layers,
      },
    }),
  } as unknown as Reply;
};

let speech: FakeSpeech;
let send: MockInstance<typeof api.sendMessage>;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const state = (): string | null =>
  document.querySelector<HTMLElement>('[data-voice]')?.dataset.voice ?? null;
/** Until the answer has been read out and the microphone is open again. */
const listening = async (): Promise<void> => {
  for (let i = 0; i < 80 && state() !== 'listening'; i += 1) await wait(250);
  expect(state()).toBe('listening');
};
const say = async (text: string): Promise<void> => {
  await listening();
  const words = text.split(' ');
  for (let i = 1; i <= words.length; i += 1) {
    // A call for help is not waited out to its last word.
    if (FakeRecognition.running.length === 0) break;
    act(() => FakeRecognition.now.interim(words.slice(0, i).join(' ')));
    await wait(100);
  }
  if (FakeRecognition.running.length > 0) act(() => FakeRecognition.now.final(text));
  await wait(END_OF_SPEECH_MS + 100);
};
const type = async (text: string): Promise<void> => {
  const box = document.querySelector('textarea')!;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await wait(100);
};
const press = async (name: string): Promise<void> => {
  // The round button and the one with words below it do the same.
  fireEvent.click(screen.getAllByRole('button', { name })[0]!);
  await wait(50);
};
const pick = async (name: keyof typeof PORTS): Promise<void> => {
  fireEvent.click(document.querySelector('header button')!);
  await wait(50);
  const row = [...document.querySelectorAll('[role="dialog"] li button')].find((button) =>
    button.textContent?.includes(name),
  );
  fireEvent.click(row!);
  await wait(50);
};
const bubbles = (role: string): string[] =>
  [...document.querySelectorAll(`[data-role=${role}]`)].map(({ textContent }) => textContent ?? '');
const open = async (): Promise<ReturnType<typeof render>> => {
  const shown = render(<HomePage />, { wrapper: AuthProvider });
  await wait(500);
  return shown;
};
const talk = async (): Promise<void> => {
  await press(t('voiceTalk'));
  await listening();
};
const asked = (index = -1) => send.mock.calls.at(index)![0];

let phoneOnline = true;
const network = (online: boolean): void => {
  phoneOnline = online;
  act(() => void window.dispatchEvent(new Event(online ? 'online' : 'offline')));
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-23T03:00:00Z') });
  speech = pretendVoice();
  count = 0;
  phoneOnline = true;
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => phoneOnline);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  vi.spyOn(api, 'fetchCurrentUser').mockResolvedValue(null as never);
  vi.spyOn(api, 'getHealth').mockResolvedValue({ status: 'ok' } as never);
  vi.spyOn(api, 'createSession').mockResolvedValue({ id: 's', locale: 'en' } as never);
  vi.spyOn(api, 'createSessionWithLocale').mockImplementation(
    async (locale) => ({ session: { id: 'another', locale } }) as never,
  );
  vi.spyOn(api, 'listFeatures').mockResolvedValue(
    Object.entries(PORTS).map(([name, at]) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [at.longitude, at.latitude] },
      properties: { id: name, name, state: 'Karnataka', kind: 'fishing_harbour' },
    })) as never,
  );
  vi.spyOn(api, 'listZones').mockResolvedValue([]);
  vi.spyOn(api, 'listNearbyFeatures').mockResolvedValue([]);
  vi.spyOn(api, 'planRoute').mockResolvedValue({ route: null, assessment: way() } as never);
  vi.spyOn(api, 'listPfz').mockResolvedValue({
    advisories: [],
    availability: { state: 'available' },
  } as never);
  vi.spyOn(api, 'listAlertsNear').mockResolvedValue({
    alerts: [],
    feed: { status: 'checked', checkedAt: new Date().toISOString() },
  } as never);
  send = vi
    .spyOn(api, 'sendMessage')
    .mockImplementation(async ({ content }) => reply(content, `An answer about ${content}`));
});
afterEach(() => {
  cleanup();
  silenceAll();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('beginning and ending', () => {
  it('opens no microphone until it is asked to, and closes it at the end', async () => {
    await open();
    await wait(5_000);
    expect(FakeRecognition.all).toHaveLength(0);
    await talk();
    expect(FakeRecognition.running).toHaveLength(1);
    expect(FakeRecognition.now.lang).toBe('en-IN');
    expect(document.body.textContent).toContain(t('voicePrivacy'));
    await press(t('voiceEnd'));
    expect(FakeRecognition.running).toHaveLength(0);
    expect(document.body.textContent).toContain(t('voiceEnded'));
    // The button is back where it was, and the words go away by themselves.
    await wait(6_000);
    expect(document.body.textContent).not.toContain(t('voiceEnded'));
    expect(screen.getByRole('button', { name: t('voiceTalk') })).toBeTruthy();
  });

  it('has one way in by voice, and typing beside it', async () => {
    await open();
    const named = (name: string) => screen.queryAllByRole('button', { name });
    expect(named(t('voiceTalk'))).toHaveLength(1);
    expect(named(t('speak'))).toHaveLength(0);
    // The microphone is drawn once, on the button that opens the conversation.
    const form = document.querySelector('form')!;
    expect([...form.querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      t('voiceTalk'),
      '',
    ]);
    expect(named(t('send'))).toHaveLength(1);
    await type('How are the waves?');
    expect(asked().content).toBe('How are the waves?');
    expect(FakeRecognition.running).toHaveLength(0);
  });

  it('goes back to the message box with "type instead", and the microphone closes', async () => {
    await open();
    await talk();
    for (const name of ['voicePauseMic', 'voiceRepeat', 'voiceTypeInstead', 'voiceEnd'] as const) {
      expect(screen.getAllByRole('button', { name: t(name) }).length).toBeGreaterThan(0);
    }
    await press(t('voiceTypeInstead'));
    expect(FakeRecognition.running).toHaveLength(0);
    expect(document.activeElement).toBe(document.querySelector('textarea'));
    expect(screen.getAllByRole('button', { name: t('voiceTalk') })).toHaveLength(1);
  });

  it('closes it with the page, and when the page is hidden', async () => {
    const shown = await open();
    await talk();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(FakeRecognition.running).toHaveLength(0);
    expect(state()).toBe('paused');
    hidden.mockReturnValue(false);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await wait(2_000);
    // Coming back does not listen by itself.
    expect(FakeRecognition.running).toHaveLength(0);
    await press(t('voiceEnd'));
    await talk();
    shown.unmount();
    expect(FakeRecognition.running).toHaveLength(0);
  });

  it('says so where the browser cannot listen, and typing goes on', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    await open();
    await press(t('voiceTalk'));
    expect(document.body.textContent).toContain(t('voiceUnsupported'));
    await type('How is the wind?');
    expect(bubbles('assistant')).toHaveLength(1);
  });
});

describe('one conversation, typed and spoken', () => {
  it('asks in the same chat, with the same harbour, and reads each answer once', async () => {
    await open();
    await pick('Malpe Fishing Harbour');
    await type('How are the waves today?');
    expect(speech.said).toHaveLength(0);
    await talk();
    await say('What about tomorrow morning?');
    await listening();
    await type('And the wind?');
    await listening();
    await say('How far is it?');
    await listening();
    expect(send.mock.calls.map(([question]) => question.content)).toEqual([
      'How are the waves today?',
      'What about tomorrow morning?',
      'And the wind?',
      'How far is it?',
    ]);
    for (const [question] of send.mock.calls) {
      expect(question).toMatchObject({
        sessionId: 's',
        location: MALPE,
        context: { harbourName: 'Malpe Fishing Harbour', locationSource: 'manual' },
      });
    }
    expect(bubbles('user')).toHaveLength(4);
    expect(bubbles('assistant')).toHaveLength(4);
    expect(speech.said.map(({ text }) => text)).toEqual([
      'An answer about What about tomorrow morning?',
      'An answer about And the wind?',
      'An answer about How far is it?',
    ]);
    expect(FakeRecognition.most).toBe(1);
    expect(speech.heardItself).toBe(false);
    expect(speech.overlapped).toBe(false);
  });

  it('rests while something is typed, and does not send what was half said', async () => {
    await open();
    await talk();
    act(() => FakeRecognition.now.interim('how are the'));
    fireEvent.focus(document.querySelector('textarea')!);
    await wait(5_000);
    expect(state()).toBe('paused');
    expect(send).not.toHaveBeenCalled();
  });

  it('asks from the new harbour once another is picked', async () => {
    await open();
    await pick('Malpe Fishing Harbour');
    await talk();
    await say('How is the wind?');
    await listening();
    await pick('Cochin Port');
    await say('How is the wind now?');
    expect(asked()).toMatchObject({
      location: PORTS['Cochin Port'],
      context: { harbourName: 'Cochin Port' },
    });
  });

  it('goes on in the new language, with everything that was there', async () => {
    await open();
    await pick('Malpe Fishing Harbour');
    await talk();
    await say('How is the wind?');
    await listening();
    fireEvent.change(document.querySelector('header select')!, { target: { value: 'kn' } });
    await wait(100);
    await listening();
    expect(FakeRecognition.now.lang).toBe('kn-IN');
    expect(FakeRecognition.running).toHaveLength(1);
    expect(bubbles('user')).toHaveLength(1);
    await say('ನಾಳೆ ಬೆಳಿಗ್ಗೆ?');
    expect(asked()).toMatchObject({
      sessionId: 's',
      locale: 'kn',
      content: 'ನಾಳೆ ಬೆಳಿಗ್ಗೆ?',
      context: { harbourName: 'Malpe Fishing Harbour' },
    });
    expect(api.createSessionWithLocale).not.toHaveBeenCalled();
  });

  it('asks once more in a new chat when the old one is no longer this browser’s', async () => {
    await open();
    await talk();
    send.mockRejectedValueOnce(new api.ApiRequestError('no such chat', 404, 'NOT_FOUND'));
    await say('How is the wind?');
    await listening();
    expect(send.mock.calls.map(([question]) => question.sessionId)).toEqual(['s', 'another']);
    expect(bubbles('user')).toHaveLength(1);
    expect(speech.said).toHaveLength(1);
  });

  it('says that no answer came, keeps no draft of it, and listens again', async () => {
    await open();
    await talk();
    send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await say('How is the wind?');
    await listening();
    expect(speech.words).toContain(t('voiceNoAnswer'));
    expect(document.querySelector('textarea')!.value).toBe('');
    expect(bubbles('user')).toHaveLength(0);
    await say('How is the wind now?');
    await listening();
    expect(bubbles('assistant')).toHaveLength(1);
  });

  it('reads the answer to a question typed just before the tap', async () => {
    await open();
    let done: (value: Reply) => void = () => undefined;
    send.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    await type('How is the wind?');
    await press(t('voiceTalk'));
    expect(state()).toBe('processing');
    expect(FakeRecognition.running).toHaveLength(0);
    await act(async () => done(reply('How is the wind?', 'The wind is light.')));
    await listening();
    expect(speech.words).toBe('The wind is light.');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('lets go of a question that is taken back, and never shows or reads its answer', async () => {
    await open();
    await talk();
    let done: (value: Reply) => void = () => undefined;
    send.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    await say('How is the wind?');
    expect(state()).toBe('processing');
    await press(t('voiceInterrupt'));
    expect(send.mock.calls[0]![2]?.signal?.aborted).toBe(true);
    await act(async () => done(reply('How is the wind?', 'Too late.')));
    await listening();
    expect(speech.words).not.toContain('Too late.');
    expect(document.body.textContent).not.toContain('Too late.');
  });
});

describe('the map while talking', () => {
  const drawn = () => page.map as Drawn;

  it('marks the zone and draws the way that the answer is about', async () => {
    await open();
    await pick('Malpe Fishing Harbour');
    await talk();
    send.mockImplementation(async ({ content }) =>
      /route/.test(content)
        ? reply(content, 'Here is the way to zone 2.', {
            primary: 'PLAN_ROUTE',
            layers: { pfz: [NEAR, FAR], routeAssessment: way() },
            map: { selectedPfzId: FAR.id, highlightPfzIds: [FAR.id], layers: ['route'] },
          })
        : reply(content, 'This is zone 2.', {
            primary: 'FIND_PFZ',
            layers: { pfz: [NEAR, FAR] },
            map: { selectedPfzId: FAR.id, highlightPfzIds: [FAR.id] },
          }),
    );
    await say('Show me the second one.');
    await listening();
    expect(drawn().selectedPfzId).toBe(FAR.id);
    await say('Show me the route.');
    expect(asked().context).toMatchObject({ selectedPfzId: FAR.id });
    await listening();
    expect(drawn().chosenRoute?.id).toBe('o1');
    expect(drawn().visibleLayers).toContain('route');
  });

  it('opens the comparison when the zones are to be compared', async () => {
    await open();
    await pick('Malpe Fishing Harbour');
    await talk();
    send.mockImplementation(async ({ content }) =>
      reply(content, 'Zone 1 is nearer.', {
        primary: 'COMPARE_PFZ',
        layers: { pfz: [NEAR, FAR] },
      }),
    );
    await say('Compare these fishing zones.');
    await listening();
    const shown = screen.getAllByRole('button', { expanded: true });
    expect(shown.map(({ textContent }) => textContent)).toContain(t('spotsCompareClose'));
  });

  it('offers the places an answer asks about, by voice and by hand', async () => {
    await open();
    await talk();
    send.mockResolvedValueOnce(
      reply('Waves near Kovalam', 'Which Kovalam do you mean?', {
        options: ['Kovalam, Kerala', 'Kovalam, Tamil Nadu'],
      }),
    );
    await say('How are the waves near Kovalam?');
    await listening();
    const panel = document.querySelector('[data-voice]')!;
    const offered = [...panel.querySelectorAll('button')].filter((button) =>
      button.textContent?.includes('Kovalam'),
    );
    expect(offered).toHaveLength(2);
    fireEvent.click(offered[0]!);
    await wait(100);
    expect(asked().content).toBe('Kovalam, Kerala');
    await listening();
    expect(speech.words).toContain('An answer about Kovalam, Kerala');
  });
});

describe('danger and a lost connection', () => {
  it('shows and says the rescue numbers without waiting for the server', async () => {
    await open();
    await pick('Malpe Fishing Harbour');
    await talk();
    send.mockReturnValue(new Promise(() => undefined));
    await say('help my boat is sinking');
    expect(document.querySelector('a[href="tel:1554"]')).not.toBeNull();
    expect(document.querySelector('a[href="tel:112"]')).not.toBeNull();
    await wait(10_000);
    expect(speech.words).toContain('1 5 5 4');
    // The picked harbour is not where the boat is.
    expect(speech.words).not.toMatch(/Malpe|13[.\s]/);
    expect(FakeRecognition.running).toHaveLength(0);
  });

  it('has the rescue numbers one tap away while talking', async () => {
    await open();
    await talk();
    const panel = document.querySelector<HTMLElement>('[data-voice]')!;
    fireEvent.click(within(panel).getByRole('button', { name: t('safetyEmergency') }));
    expect(document.querySelector('a[href="tel:1554"]')).not.toBeNull();
    expect(document.querySelector('a[href="tel:112"]')).not.toBeNull();
    // Only shown: nothing is called or sent.
    expect(send).not.toHaveBeenCalled();
  });

  it('asks about a call it may have misheard, by voice and by hand', async () => {
    await open();
    await talk();
    const { text, options } = dangerAsked('en');
    const doubt = reply('my boat is thinking', text, { options });
    Object.assign(doubt.assistantMessage.metadata, {
      emergency: true,
      clarification: { missing: 'danger', question: text, options },
    });
    send.mockResolvedValueOnce(doubt);
    await say('my boat is thinking');
    expect(document.querySelector('a[href="tel:1554"]')).not.toBeNull();
    // Nothing about fishing beside it.
    expect(document.querySelector('[data-viewing]')).toBeNull();
    expect(screen.queryByText(t('qaFindZones'))).toBeNull();
    await listening();
    const panel = document.querySelector<HTMLElement>('[data-voice]')!;
    fireEvent.click(within(panel).getByRole('button', { name: options[1] }));
    await wait(100);
    expect(asked().content).toBe(options[1]);
    expect(document.querySelector('a[href="tel:1554"]')).toBeNull();
    await listening();
  });

  it('reads a severe warning of the safety watch over an answer, one voice at a time', async () => {
    await open();
    await talk();
    send.mockImplementation(async ({ content }) =>
      reply(content, 'One. Two of them. Three of them. Four of them.'),
    );
    await say('How is the wind?');
    expect(state()).toBe('speaking');
    const alert = {
      id: 'x',
      code: 'official_warning',
      hazardClass: 'official_warning',
      severity: 'severe',
      title: 'High waves',
      description: 'High waves off Karnataka.',
      params: { event: 'High waves', issuer: 'INCOIS' },
      action: 'follow_issuer',
      distanceKm: null,
      validTo: null,
      source: { id: 'ndma-sachet', name: 'NDMA SACHET', url: null, official: true },
      location: { label: null, point: null, coverage: 'region_text' },
      evidence: [],
      acknowledgedAt: null,
      verified: true,
    } as unknown as SafetyAlert;
    const before = speech.said.length;
    act(() => page.news?.([alert], []));
    await listening();
    expect(speech.overlapped).toBe(false);
    expect(speech.heardItself).toBe(false);
    // The warning at once and whole. Then the answer it broke into, from its beginning: what
    // was cut off may have been the decision.
    const after = speech.said.slice(before);
    const again = after.findIndex(({ text }) => text === 'One.');
    expect(after[0]?.text).toBe('Warning.');
    expect(
      after
        .slice(0, again)
        .map(({ text }) => text)
        .join(' '),
    ).toMatch(/High waves/);
    expect(after.slice(again, again + 4).map(({ text }) => text)).toEqual([
      'One.',
      'Two of them.',
      'Three of them.',
      'Four of them.',
    ]);
    expect(after.every(({ whole }) => whole)).toBe(true);
  });

  it('sends nothing said while the connection was gone, then or later', async () => {
    await open();
    await talk();
    act(() => FakeRecognition.now.interim('is it safe to'));
    network(false);
    vi.mocked(api.getHealth).mockRejectedValue(new TypeError('Failed to fetch'));
    await wait(3_000);
    expect(state()).toBe('offline');
    expect(FakeRecognition.running).toHaveLength(0);
    expect(document.querySelector('[data-voice]')?.textContent).toContain(t('voiceOffline'));
    vi.mocked(api.getHealth).mockResolvedValue({ status: 'ok' } as never);
    network(true);
    await listening();
    await wait(5_000);
    expect(send).not.toHaveBeenCalled();
    // A short loss: the conversation goes on, with nothing left of the half sentence.
    expect(state()).toBe('listening');
    expect(document.querySelector('[data-voice]')?.textContent).not.toContain('is it safe to');
  });

  it('reads the saved trip aloud without a connection, as old and with no go-ahead', async () => {
    window.localStorage.setItem(TRIP_KEY, JSON.stringify(saved()));
    await open();
    await talk();
    network(false);
    vi.mocked(api.getHealth).mockRejectedValue(new TypeError('Failed to fetch'));
    await wait(3_000);
    expect(state()).toBe('offline');
    const before = speech.said.length;
    await press(t('voiceReadSaved'));
    await wait(60_000);
    const words = speech.said
      .slice(before)
      .map(({ text }) => text)
      .join(' ');
    expect(words).toContain('Malpe Fishing Harbour');
    expect(words).toContain('High waves off Karnataka');
    expect(words).toMatch(/offline|saved/i);
    expect(words).not.toMatch(/you can (plan to )?go|is safe|favourable/i);
    expect(send).not.toHaveBeenCalled();
    expect(FakeRecognition.running).toHaveLength(0);
  });
});
