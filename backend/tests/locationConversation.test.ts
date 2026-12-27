import type { AgentFindings, ChatClientContext, GeoPoint } from '@saagardrishti/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HARBOURS, harboursNear } from './helpers/harbours';

/**
 * Whole conversations about one place after another, with the real registry and
 * the real harbour list. The sea, the land mask and the agents are fixtures.
 */

vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
}));
vi.mock('../src/llm/providers', () => ({
  providerChain: () => [],
  resetProviders: () => undefined,
}));
vi.mock('../src/services/geoService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/geoService')>()),
  listFeatures: async () => HARBOURS,
  findNearestFeature: async (point: GeoPoint) => harboursNear(point)[0] ?? null,
  findFeaturesNearby: async (input: { origin: GeoPoint; radiusKm: number; limit: number }) =>
    harboursNear(input.origin, input.radiusKm, input.limit),
}));
const BENGALURU: GeoPoint = { latitude: 12.97, longitude: 77.59 };
const OFFSHORE: GeoPoint = { latitude: 13.2, longitude: 74.3 };
vi.mock('../src/services/routeNetwork', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/routeNetwork')>()),
  placeFacts: async (point: GeoPoint) =>
    Math.abs(point.longitude - BENGALURU.longitude) < 0.1
      ? { onLand: true, coastKm: 290, zones: [] }
      : { onLand: false, coastKm: 0, zones: [] },
}));
vi.mock('../src/services/zoneService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneService')>()),
  listZoneGeometries: vi.fn(async () => []),
  restrictedAreasCrossed: vi.fn(async () => []),
}));
// The sea at each zone would be asked of Open-Meteo itself: slow on a bad day, and no fixture.
vi.mock('../src/services/zoneComparison', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/zoneComparison')>()),
  attachZoneConditions: async <T>(advisories: T[]) => ({ advisories, sources: [], checked: 0 }),
}));

const agents = {
  weather: (await import('../src/agents/weatherAgent')).weatherAgent,
  pfz: (await import('../src/agents/pfzAgent')).pfzAgent,
  ocean: (await import('../src/agents/oceanDataAgent')).oceanDataAgent,
  risk: (await import('../src/agents/gisRiskAgent')).gisRiskAgent,
  community: (await import('../src/agents/communityAgent')).communityAgent,
  route: (await import('../src/agents/routeAgent')).routeAgent,
};
const { graphOrchestrator } = await import('../src/services/agentOrchestrator');
const { emptyContext, parseContext } = await import('../src/services/conversationContext');
type Memory = ReturnType<typeof emptyContext>;

const ran: string[] = [];
beforeEach(() => {
  ran.length = 0;
  for (const [name, agent] of Object.entries(agents)) {
    vi.spyOn(agent, 'run').mockImplementation(async (context) => {
      ran.push(name);
      const at = context.location;
      const findings: AgentFindings =
        name === 'pfz' && at
          ? {
              pfz: [
                {
                  id: `zone-off-${at.longitude.toFixed(1)}`,
                  advisoryDate: new Date().toISOString().slice(0, 10),
                  lines: [
                    [
                      [at.longitude, at.latitude],
                      [at.longitude + 0.1, at.latitude],
                    ],
                  ],
                  nearestPoint: at,
                  distanceKm: 12,
                  bearingDeg: 270,
                  description: null,
                  geofenceWarning: null,
                },
              ],
            }
          : {};
      return { findings, evidence: [], sources: [], status: 'ok', summary: 'fake' };
    });
  }
});

/** One question after another; the phone's place is the harbour picked, or a fix. */
function conversation(phone: { at: GeoPoint; client: ChatClientContext }) {
  let memory: Memory = emptyContext();
  return async (content: string, locale = 'en', placeId?: string) => {
    const reply = await graphOrchestrator.handle({
      content,
      location: phone.at,
      locale,
      client: { ...phone.client, ...(placeId ? { placeId } : {}) },
      conversation: memory,
    });
    memory = parseContext(reply.context);
    const { departure } = reply.metadata;
    // What the phone does with it.
    if (departure) {
      phone.at = departure.point;
      phone.client = { locationSource: 'manual', harbourName: departure.name };
    }
    const { place, timeWindow } = reply.metadata.understanding ?? {};
    return { ...reply, place, day: timeWindow?.label, memory };
  };
}
const harbour = (name: string) => {
  const found = HARBOURS.find(({ properties }) => properties.name === name);
  if (!found) throw new Error(name);
  const [longitude, latitude] = found.geometry.coordinates;
  return {
    at: { latitude, longitude },
    client: { locationSource: 'manual', harbourName: name } as ChatClientContext,
  };
};
const atGps = (at: GeoPoint, mode: 'shore' | 'sea') => ({
  at,
  client: { locationSource: 'gps', locatedAt: new Date().toISOString(), mode } as ChatClientContext,
});

describe('one place after another', () => {
  it('Kochi, Chennai, Mangaluru, my harbour, then leave from Malpe', async () => {
    const phone = harbour('Cochin Port');
    const say = conversation(phone);

    const chennai = await say('Can I fish tomorrow near Chennai?');
    expect(chennai).toMatchObject({ place: { source: 'named', label: 'Chennai, Tamil Nadu' } });
    expect(chennai.day).toBe('tomorrow');
    // The trip still leaves from Kochi.
    expect(chennai.metadata.departure).toBeUndefined();
    expect(phone.client.harbourName).toBe('Cochin Port');

    const wind = await say('What about the wind there?');
    expect(wind.place?.label).toBe('Chennai, Tamil Nadu');
    expect(wind.day).toBe('tomorrow');

    const mangaluru = await say('What about Mangaluru?');
    expect(mangaluru.place?.label).toBe('Mangaluru, Karnataka');
    expect(JSON.stringify(mangaluru.metadata.layers?.pfz ?? [])).not.toContain('zone-off-80');
    // The list for Chennai is remembered as Chennai's, and is not used here.
    const first = await say('What are the waves at the first zone?');
    expect(first.metadata.map?.selectedPfzId ?? '').not.toContain('80');

    const mine = await say('What about my harbour?');
    expect(mine.place).toMatchObject({ source: 'manual', label: 'Cochin Port' });

    const malpe = await say('Leave from Malpe instead.');
    expect(malpe.metadata.departure).toMatchObject({ name: 'Malpe Fishing Harbour' });
    expect(malpe.content).toContain('You now leave from Malpe Fishing Harbour.');
    expect(malpe.memory.zones.every(({ id }) => id === 'zone-off-74.7')).toBe(true);
    expect(malpe.memory.route).toBeNull();
    // Another harbour is not another day.
    expect(malpe.day).toBe('tomorrow');
    expect(phone.client.harbourName).toBe('Malpe Fishing Harbour');
    expect((await say('What about my harbour?')).place?.label).toBe('Malpe Fishing Harbour');
  });

  it('Mangaluru, Chennai tomorrow, wind there', async () => {
    const say = conversation(harbour('New Mangalore Port'));
    await say('How is the sea?');
    await say('Can I go fishing near Chennai tomorrow?');
    const wind = await say('How is the wind there?');
    expect(wind.place?.label).toBe('Chennai, Tamil Nadu');
    expect(wind.day).toBe('tomorrow');
  });

  it('Rameswaram, Dhanushkodi, then how far the boundary is', async () => {
    const say = conversation(harbour('Nagapattinam Fishing Harbour'));
    await say('How are the waves near Rameswaram?');
    const next = await say('What about Dhanushkodi?');
    expect(next.place?.label).toMatch(/^Dhanushkodi/);
    const line = await say('How far is the border from there?');
    expect(line.place?.label).toMatch(/^Dhanushkodi/);
    expect(line.metadata.understanding?.primary).toBe('CHECK_BOUNDARY');
  });

  it('a phone in Bengaluru asking about Malpe is answered for Malpe at once', async () => {
    const say = conversation(atGps(BENGALURU, 'shore'));
    const first = await say('Can I go fishing near Malpe tomorrow?');
    expect(first.metadata.clarification).toBeUndefined();
    expect(first.place).toMatchObject({ source: 'named', label: 'Malpe, Karnataka' });
    const zones = await say('Show fishing zones there');
    expect(zones.place?.label).toBe('Malpe, Karnataka');
    expect(ran).toContain('pfz');
    // Asking about Malpe did not make it theirs.
    const mine = await say('What about my harbour?');
    expect(mine.metadata.clarification?.options?.length).toBeGreaterThan(1);
  });

  it('a phone in Bengaluru with no place named is asked, fishing harbours first', async () => {
    const reply = await conversation(atGps(BENGALURU, 'shore'))('Can I go fishing tomorrow?');
    const options = reply.metadata.clarification?.options ?? [];
    expect(options.length).toBeGreaterThan(1);
    expect(options[0]).not.toMatch(/Port$/);
    expect(ran).toEqual([]);
  });

  it('a boat offshore stays where it is when asked for the nearest harbour', async () => {
    const say = conversation(atGps(OFFSHORE, 'sea'));
    await say('How are the waves near Chennai?');
    const home = await say('Take me back to the nearest harbour');
    expect(home.place?.source).toBe('gps');
    expect(home.metadata.layers?.focus).toMatchObject(OFFSHORE);
    expect(ran).toContain('route');
  });

  it('English, Kannada, English: the place and the day stay', async () => {
    const say = conversation(harbour('Cochin Port'));
    await say('Can I go fishing near Chennai tomorrow?');
    const kannada = await say('ಅಲ್ಲಿ ಗಾಳಿ ಹೇಗಿದೆ?', 'kn');
    expect(kannada.metadata.locale).toBe('kn');
    expect(kannada.place?.label).toBe('Chennai, Tamil Nadu');
    const back = await say('And the waves there?');
    expect(back.place?.label).toBe('Chennai, Tamil Nadu');
    expect(back.day).toBe('tomorrow');
  });
});

describe('a line of the search list, tapped', () => {
  it('is answered for that very place, of all with the name, and moves nothing', async () => {
    const { locationRegistry } = await import('../src/services/locationRegistry');
    // Two hamlets with one name in one district: words cannot tell them apart.
    const { places } = locationRegistry();
    const key = (place: (typeof places)[number]) => `${place.name}, ${place.district}`;
    const first = places.find((one) =>
      places.some(
        (other) => one !== other && key(one) === key(other) && Math.abs(one.lat - other.lat) > 0.3,
      ),
    );
    if (!first) throw new Error('no twins in the registry');
    const twins = places.filter((place) => key(place) === key(first));
    for (const twin of twins) {
      const phone = harbour('Cochin Port');
      const reply = await conversation(phone)(
        `Can I go fishing near ${key(first)}, ${first.state}?`,
        'en',
        twin.id,
      );
      expect(reply.metadata.layers?.focus).toMatchObject({
        latitude: twin.lat,
        longitude: twin.lon,
      });
      expect(phone.client.harbourName).toBe('Cochin Port');
    }
  });

  it('a choice tapped after "which one?" still answers the question asked', async () => {
    const say = conversation(harbour('Cochin Port'));
    const asked = await say('Can I go fishing near Kovalam tomorrow?');
    const option = asked.metadata.clarification?.options?.find((entry) => /Tamil/.test(entry));
    const reply = await say(option ?? '');
    expect(reply.place?.label).toMatch(/^Kovalam.*Tamil Nadu$/);
    expect(reply.day).toBe('tomorrow');
    expect(reply.metadata.understanding?.primary).toBe('CHECK_FISHING_CONDITIONS');
  });

  it('is asked about in words when the id is nobody’s', async () => {
    const reply = await conversation(harbour('Cochin Port'))(
      'Can I fish near Kovalam?',
      'en',
      'geonames:1',
    );
    expect(reply.content).toContain('Which Kovalam do you mean?');
  });
});

describe('leaving from somewhere else', () => {
  it('offers the nearest harbour for a village without one, and chooses nothing itself', async () => {
    const phone = harbour('Cochin Port');
    const reply = await conversation(phone)('Leave from Jakhau instead.');
    expect(reply.metadata.departure).toBeUndefined();
    expect(reply.content).toMatch(/no harbour at Jakhau.*\d+ km away in a straight line/);
    expect(phone.client.harbourName).toBe('Cochin Port');
  });

  it('asks which one when two places have the name', async () => {
    const reply = await conversation(harbour('Cochin Port'))('Leave from Kovalam');
    expect(reply.content).toContain('Which Kovalam do you mean?');
    expect(reply.metadata.clarification?.options?.[0]).toMatch(/^Leave from Kovalam, /);
  });

  it('says so when nobody knows the place', async () => {
    const reply = await conversation(harbour('Cochin Port'))('Leave from Xyzpur instead');
    expect(reply.content).toContain(
      "I couldn't find Xyzpur. Can you tell me the nearby fishing harbour or district?",
    );
    expect(reply.metadata.departure).toBeUndefined();
  });

  it('chooses the fishing harbour of a city, unless its port is named', async () => {
    const city = await conversation(harbour('Cochin Port'))('Leave from Chennai');
    expect(city.metadata.departure?.name).toBe('Kasimedu Fishing Harbour');
    const port = await conversation(harbour('Cochin Port'))('Leave from Chennai Port');
    expect(port.metadata.departure?.name).toBe('Chennai Port');
  });
});

/** Real registry and real harbour list; only the fix or the harbour picked changes. */
describe('a place named in the question comes before the phone', () => {
  const DHANUSHKODI: GeoPoint = { latitude: 9.1827, longitude: 79.4101 };
  const FIXES: Array<[string, GeoPoint, 'shore' | 'sea']> = [
    ['at sea, 11 km away', { latitude: 9.15, longitude: 79.5 }, 'sea'],
    ['2 km away', { latitude: 9.17, longitude: 79.425 }, 'sea'],
    ['on the spot', DHANUSHKODI, 'shore'],
    ['in Bengaluru', BENGALURU, 'shore'],
  ];
  const BORDER_FROM_DHANUSHKODI: Array<[string, string]> = [
    ['en', 'How far is the Sri Lankan border from Dhanushkodi?'],
    ['en', 'How far is the Sri Lankan border near Dhanushkodi?'],
    ['ta', 'தனுஷ்கோடியிலிருந்து இலங்கை எல்லை எவ்வளவு தூரம்?'],
    ['ta', 'தனுஷ்கோடி அருகில் இலங்கை எல்லை எவ்வளவு தூரம்?'],
    ['hi', 'धनुषकोडी से श्रीलंका की सीमा कितनी दूर है?'],
    ['hi', 'धनुषकोडी के पास श्रीलंका की सीमा कितनी दूर है?'],
    ['kn', 'ಧನುಷ್ಕೋಡಿಯಿಂದ ಶ್ರೀಲಂಕಾ ಗಡಿ ಎಷ್ಟು ದೂರ?'],
    ['kn', 'ಧನುಷ್ಕೋಡಿ ಹತ್ತಿರ ಶ್ರೀಲಂಕಾ ಗಡಿ ಎಷ್ಟು ದೂರ?'],
  ];
  const FROM_WHERE_I_AM: Array<[string, string]> = [
    ['en', 'How far is the border from my current location?'],
    ['ta', 'எனது தற்போதைய இடத்திலிருந்து எல்லை எவ்வளவு தூரம்?'],
    ['ta', 'நான் இருக்கும் இடத்திலிருந்து எல்லை எவ்வளவு தூரம்?'],
    ['hi', 'मेरी मौजूदा जगह से सीमा कितनी दूर है?'],
    ['hi', 'मेरी लोकेशन से सीमा कितनी दूर है?'],
    ['kn', 'ನನ್ನ ಈಗಿನ ಸ್ಥಳದಿಂದ ಗಡಿ ಎಷ್ಟು ದೂರ?'],
    ['kn', 'ನಾನು ಇರುವ ಸ್ಥಳದಿಂದ ಗಡಿ ಎಷ್ಟು ದೂರ?'],
  ];
  const near = (focus: unknown, point: GeoPoint): void => {
    expect((focus as GeoPoint).latitude).toBeCloseTo(point.latitude, 3);
    expect((focus as GeoPoint).longitude).toBeCloseTo(point.longitude, 3);
  };

  describe.each(FIXES)('phone %s', (_where, at, mode) => {
    it.each(BORDER_FROM_DHANUSHKODI)('%s: "%s"', async (locale, question) => {
      const reply = await conversation(atGps(at, mode))(question, locale);
      expect(reply.metadata.clarification).toBeUndefined();
      expect(reply.metadata.understanding?.primary).toBe('CHECK_BOUNDARY');
      expect(reply.place).toMatchObject({ source: 'named', label: 'Dhanushkodi, Tamil Nadu' });
      near(reply.metadata.layers?.focus, DHANUSHKODI);
    });
  });

  it.each(FROM_WHERE_I_AM)('%s: "%s" is measured from the phone', async (locale, question) => {
    const [, boat] = FIXES[0] as [string, GeoPoint, string];
    const say = conversation(atGps(boat, 'sea'));
    // Also straight after another place was talked about.
    await say('How far is the Sri Lankan border from Dhanushkodi?');
    const reply = await say(question, locale);
    expect(reply.place?.source).toBe('gps');
    near(reply.metadata.layers?.focus, boat);
  });

  it.each(FROM_WHERE_I_AM)('%s: "%s" from inland is not the place before', async (locale, q) => {
    const say = conversation(atGps(BENGALURU, 'shore'));
    await say('How far is the Sri Lankan border from Dhanushkodi?');
    const reply = await say(q, locale);
    expect(reply.place?.label ?? null).not.toBe('Dhanushkodi, Tamil Nadu');
  });

  it.each([
    ['en', 'What about Rameswaram?'],
    ['ta', 'ராமேஸ்வரம் பற்றி என்ன?'],
    ['hi', 'रामेश्वरम का क्या?'],
    ['kn', 'ರಾಮೇಶ್ವರಂ ಬಗ್ಗೆ ಏನು?'],
  ])('%s: "%s" keeps the question and changes the place', async (locale, question) => {
    for (const [, at, mode] of FIXES) {
      const say = conversation(atGps(at, mode));
      await say('How far is the Sri Lankan border from Dhanushkodi?');
      const reply = await say(question, locale);
      expect(reply.place).toMatchObject({ source: 'named', label: 'Rameswaram, Tamil Nadu' });
      expect(reply.metadata.understanding?.primary).toBe('CHECK_BOUNDARY');
    }
  });

  it.each([
    ['en', 'Am I near the Sri Lankan border off Dhanushkodi?'],
    ['en', 'I am near Dhanushkodi. How far is the border?'],
    ['ta', 'நான் தனுஷ்கோடி அருகில் இருக்கிறேன். எல்லை எவ்வளவு தூரம்?'],
    ['hi', 'मैं धनुषकोडी के पास हूँ। सीमा कितनी दूर है?'],
    ['kn', 'ನಾನು ಧನುಷ್ಕೋಡಿ ಹತ್ತಿರ ಇದ್ದೇನೆ. ಗಡಿ ಎಷ್ಟು ದೂರ?'],
  ])('%s: "%s" asks about the boat, which is there', async (locale, question) => {
    const [, boat] = FIXES[0] as [string, GeoPoint, string];
    const there = await conversation(atGps(boat, 'sea'))(question, locale);
    expect(there.place?.source).toBe('gps');
    near(there.metadata.layers?.focus, boat);
    // A phone somewhere else altogether cannot stand in for the place they say.
    const away = await conversation(atGps(BENGALURU, 'shore'))(question, locale);
    expect(away.place).toMatchObject({ source: 'named', label: 'Dhanushkodi, Tamil Nadu' });
  });

  it('asks which one when the name is not one place, wherever the phone is', async () => {
    // Beside the Kovalam of Kerala.
    const beside = atGps({ latitude: 8.38, longitude: 76.97 }, 'sea');
    const reply = await conversation(beside)('How far is the border from Kovalam?');
    expect(reply.metadata.clarification?.options?.length).toBeGreaterThan(1);
    expect(ran).toEqual([]);
  });

  it('does not take a picked harbour for its neighbour, and leaves the harbour picked', async () => {
    const phone = harbour('Chennai Port');
    const say = conversation(phone);
    const next = await say('How are the waves at Kasimedu?');
    expect(next.place).toMatchObject({ source: 'named' });
    expect(next.place?.label).toMatch(/^Kasimedu/);
    expect(next.metadata.departure).toBeUndefined();
    expect(phone.client.harbourName).toBe('Chennai Port');
    // Its own name is still the harbour that was picked.
    expect((await say('How are the waves in Chennai?')).place?.source).toBe('manual');
  });

  it('keeps the way back at the boat, whatever place is named beside it', async () => {
    const [, boat] = FIXES[0] as [string, GeoPoint, string];
    const reply = await conversation(atGps(boat, 'sea'))('Take me back to shore at Rameswaram');
    expect(reply.place?.source).toBe('gps');
    near(reply.metadata.layers?.focus, boat);
  });
});
