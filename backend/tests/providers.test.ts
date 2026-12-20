import { readFileSync } from 'node:fs';

import {
  bulletinLinkFor,
  COASTAL_BULLETIN_LINKS,
  MARINE_CAPABILITIES,
  type AgentFindings,
  type MarineBulletin,
} from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nearest = vi.hoisted(() => ({ state: 'Karnataka' as string | null }));
vi.mock('../src/services/geoService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/geoService')>()),
  findNearestFeature: async () =>
    nearest.state ? { properties: { state: nearest.state, name: 'Test harbour' } } : null,
}));
// No database here: nothing is stored between reads.
vi.mock('../src/db/pool', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/db/pool')>()),
  query: async () => ({ rows: [], rowCount: 0 }),
}));

import { weatherAgent } from '../src/agents/weatherAgent';
import { env } from '../src/config/env';
import {
  fetchCoastalBulletins,
  fetchCycloneTracks,
  fetchHighSeasForecast,
  highSeasAreaAt,
  PROVIDERS,
  providerOf,
  provides,
  SOURCE_DEFINITIONS,
} from '../src/datasources';
import { clearMemoryCache } from '../src/datasources/cache';
import { parseHighSeas } from '../src/datasources/highSeas';
import { parseBulletins, parsePortWarnings } from '../src/datasources/imd';
import { planWithRules } from '../src/llm/planner';
import {
  bulletinConcerns,
  bulletinEnded,
  bulletinInForce,
  bulletinsFor,
  coastalStanding,
  highSeasStanding,
  type Standing,
  coastalBulletinCovers,
  highSeasAt,
} from '../src/services/bulletinStanding';
import { reportCapabilities, reportProviders } from '../src/services/providerService';
import { assessRisk } from '../src/services/riskService';
import { validateSafety } from '../src/services/safetyValidation';

/**
 * Contract tests for the marine providers, and what happens to an answer when
 * they fail, disagree or speak of somewhere else. Every reply here is made up,
 * except the high-seas bulletin: that is IMD's own message of 19 Dec 2026, kept
 * as it was received. Nothing here shows that a live provider works.
 */

const HIGH_SEAS = readFileSync(new URL('./fixtures/imd-high-seas.txt', import.meta.url), 'utf8');
/** Inside the fixture's validity (18 UTC on the 19th to 12 UTC on the 21st). */
const NOW = new Date('2026-12-20T06:00:00Z');
const MANGALURU = { latitude: 12.9, longitude: 74.7 };
const CHENNAI = { latitude: 13.1, longitude: 80.4 };

const bulletin = (change: Partial<MarineBulletin> = {}): MarineBulletin => ({
  id: 'coastal:1',
  kind: 'coastal',
  issuedBy: 'CWC THIRUVANANTHAPURAM',
  validFrom: '2026-12-20 06:00:00',
  validity: '24',
  area: 'Karnataka coast',
  warning: null,
  wind: 'North Easterly, 5 - 10 Knots',
  seaCondition: 'Smooth to Slight',
  weather: null,
  visibility: 'Good',
  ...change,
});

/** IMD's documented sample, with today's dates. */
const COASTAL_ROW = {
  Id: '108',
  'Date of Observation': '2026-12-20',
  Layer: 'Karnataka coast',
  'Issued by': 'CWC THIRUVANANTHAPURAM',
  'Valid From': '2026-12-20 06:00:00',
  Validity: '24',
  'TTT Warning': 'NIL',
  Wind: 'North Easterly, 5 - 10 Knots',
  'Synoptic Situation': 'NIL',
  Weather: 'Fair',
  Visibility: 'Good',
  'Sea Condition': 'Smooth to Slight',
  'Port Signal': 'NIL at all Ports',
  'Update Time': '2026-12-20 06:27:17',
};

describe('the provider registry', () => {
  it('declares every source the platform reads, once', () => {
    const ids = PROVIDERS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of Object.keys(SOURCE_DEFINITIONS)) expect(ids).toContain(id);
  });

  it.each(PROVIDERS.map((provider) => [provider.id, provider] as const))(
    '%s states who, what, where, when and on what terms',
    (_id, provider) => {
      for (const field of [
        'name',
        'authority',
        'dataType',
        'coverage',
        'forecastPeriod',
        'issueTime',
        'validity',
        'attribution',
        'licence',
        'limits',
      ] as const) {
        expect(provider[field].length, field).toBeGreaterThan(3);
      }
      expect(provider.url).toMatch(/^https:\/\//);
      // Public: how an account is set up, or with what, is nobody's business.
      expect(JSON.stringify(provider)).not.toMatch(
        /IMD_API|AUTH_TOKEN|x-api-key|bearer|register\.php|\.env/i,
      );
      // Only a source whose own words are official may stand for something official.
      const official = provider.grants.filter(({ capability }) =>
        capability.startsWith('official_'),
      );
      if (official.length > 0) expect(provider.officialWarnings).toBe(true);
    },
  );

  it('lets nothing stand in for a coastal bulletin or a port warning', () => {
    for (const { id, standsInFor } of PROVIDERS) {
      expect(standsInFor, id).not.toContain('official_coastal_bulletin');
      expect(standsInFor, id).not.toContain('official_port_warning');
    }
    for (const id of ['open-meteo-marine', 'gdacs-cyclone', 'ndma-sachet', 'imd-high-seas']) {
      expect(provides(id, 'official_coastal_bulletin'), id).toBe(false);
      expect(provides(id, 'official_port_warning'), id).toBe(false);
      expect(provides(id, 'official_cyclone_warning'), id).toBe(false);
    }
  });

  it('keeps an estimated tide apart from an official one, and a forecast from a strike', () => {
    expect(provides('tide', 'estimated_sea_level')).toBe(true);
    expect(provides('tide', 'official_tide_table')).toBe(false);
    expect(provides('open-meteo-forecast', 'thunderstorm_forecast')).toBe(true);
    expect(PROVIDERS.some(({ id }) => provides(id, 'lightning_observation'))).toBe(false);
  });

  it('does not answer for a day past the end of the forecast', () => {
    expect(provides('open-meteo-marine', 'wave_forecast', 24)).toBe(true);
    expect(provides('open-meteo-marine', 'wave_forecast', 24 * 9)).toBe(false);
  });
});

describe('who answers for what', () => {
  const ok = { lastSuccessAt: NOW, lastErrorAt: null, lastError: null };
  const down = (lastError: string) => ({ lastSuccessAt: null, lastErrorAt: NOW, lastError });
  const read = (health: Record<string, ReturnType<typeof down> | typeof ok>) =>
    reportProviders(new Map(Object.entries(health)), NOW);
  const state = (providers: ReturnType<typeof read>, capability: string, point = MANGALURU) =>
    reportCapabilities(providers, point, 0).find((item) => item.capability === capability);

  it('sends people to the official page when IMD cannot be read, whatever else works', () => {
    const providers = read({
      'open-meteo-marine': ok,
      'open-meteo-forecast': ok,
      'gdacs-cyclone': ok,
      'ndma-sachet': ok,
      'imd-high-seas': ok,
      tide: ok,
      'imd-marine-bulletin': down('no credentials are configured'),
      'imd-port-warning': down('HTTP 401 Unauthorized'),
      'imd-cyclone': down('HTTP 503 Service Unavailable'),
    });
    expect(state(providers, 'official_coastal_bulletin')).toMatchObject({ state: 'link' });
    expect(state(providers, 'official_port_warning')).toMatchObject({ state: 'link' });
    expect(state(providers, 'official_cyclone_warning')).toMatchObject({ state: 'link' });
    expect(state(providers, 'cyclone_track')).toMatchObject({
      state: 'available',
      providerId: 'gdacs-cyclone',
      fallback: true,
    });
    expect(state(providers, 'high_seas_bulletin')).toMatchObject({ state: 'available' });
    expect(state(providers, 'official_tide_table')).toMatchObject({ state: 'none' });
    expect(state(providers, 'lightning_observation')).toMatchObject({ state: 'none' });
    // Why is a code. What went wrong on our side is not told.
    expect(JSON.stringify(providers)).not.toMatch(/credentials are configured|HTTP \d/);
  });

  it('prefers IMD for the storm track when IMD answers', () => {
    const providers = read({ 'imd-cyclone': ok, 'gdacs-cyclone': ok });
    expect(state(providers, 'cyclone_track')).toMatchObject({
      providerId: 'imd-cyclone',
      fallback: false,
    });
  });

  it('claims nothing when nothing has been read, or all of it failed', () => {
    const everyOther = (health: Parameters<typeof read>[0]) =>
      reportCapabilities(read(health), MANGALURU, 0).filter((item) => item.state === 'available');
    expect(everyOther({})).toEqual([]);
    expect(
      everyOther(
        Object.fromEntries(
          Object.keys(SOURCE_DEFINITIONS).map((id) => [id, down('connect ECONNREFUSED')]),
        ),
      ),
    ).toEqual([]);
    expect(reportCapabilities(read({}), null, 0)).toHaveLength(MARINE_CAPABILITIES.length);
  });

  it('does not offer the open-sea bulletin outside its own water', () => {
    const providers = read({ 'imd-high-seas': ok });
    // Palk Strait lies between its areas; Cape Town is in another ocean.
    for (const point of [
      { latitude: 10.2, longitude: 79.6 },
      { latitude: -34, longitude: 18 },
    ]) {
      expect(state(providers, 'high_seas_bulletin', point)?.state).toBe('none');
    }
  });
});

describe('how each provider stands, in a word', () => {
  const HOUR = 3_600_000;
  const ok = { lastSuccessAt: NOW, lastErrorAt: null, lastError: null };
  const down = (lastError: string) => ({ lastSuccessAt: null, lastErrorAt: NOW, lastError });
  const read = (
    id: string,
    health?: typeof ok | ReturnType<typeof down> | object,
    standing?: Standing,
    hoursAhead = 0,
  ) =>
    reportProviders(
      new Map(health ? [[id, health as typeof ok]] : []),
      NOW,
      new Map(standing ? [[id, standing]] : []),
      hoursAhead,
    ).find((provider) => provider.id === id)!;

  it('keeps the seven apart', () => {
    expect(read('open-meteo-marine', ok).status).toBe('valid');
    expect(read('open-meteo-marine', ok, undefined, 24 * 9).status).toBe('outside_coverage');
    expect(read('imd-high-seas', ok, 'outside_coverage').status).toBe('outside_coverage');
    expect(read('imd-high-seas', ok, 'expired').status).toBe('expired');
    expect(read('imd-port-page').status).toBe('link_only');
    expect(read('incois-osf').status).toBe('link_only');
    expect(read('imd-port-warning', down('HTTP 401 Unauthorized')).status).toBe(
      'credentials_required',
    );
    expect(read('ndma-sachet', down('HTTP 503')).status).toBe('temporarily_unavailable');
    expect(read('lightning-network').status).toBe('not_implemented');
    expect(read('official-tide-tables').status).toBe('not_implemented');
    // Nothing is claimed for one nobody has asked.
    expect(read('ndma-sachet').status).toBe('not_checked');
  });

  it('tells a source that fails now from one whose last copy is merely too old', () => {
    const old = new Date(NOW.getTime() - 9 * HOUR);
    const was = { lastSuccessAt: old, lastErrorAt: null, lastError: null };
    expect(read('ndma-sachet', was).status).toBe('expired');
    const failing = { lastSuccessAt: old, lastErrorAt: NOW, lastError: 'HTTP 503' };
    expect(read('ndma-sachet', failing).status).toBe('temporarily_unavailable');
  });

  it('says that IMD’s account feeds were only ever tried on sample data', () => {
    for (const id of ['imd-cyclone', 'imd-marine-bulletin', 'imd-port-warning']) {
      expect(read(id)).toMatchObject({
        status: 'credentials_required',
        verification: 'samples_only',
      });
      expect(read(id, ok).verification).toBe('live');
    }
    expect(read('open-meteo-marine', ok).verification).toBe('live');
    expect(read('imd-port-page').verification).toBe('not_applicable');
  });

  it('counts an expired or foreign bulletin for nothing', () => {
    for (const standing of ['expired', 'outside_coverage'] as const) {
      const providers = reportProviders(
        new Map([
          ['imd-marine-bulletin', ok],
          ['imd-high-seas', ok],
        ]),
        NOW,
        new Map([
          ['imd-marine-bulletin', standing],
          ['imd-high-seas', standing],
        ]),
      );
      const stateOf = (name: string) =>
        reportCapabilities(providers, MANGALURU, 0).find(({ capability }) => capability === name);
      expect(stateOf('official_coastal_bulletin')?.state).toBe('link');
      expect(stateOf('high_seas_bulletin')?.state).toBe('none');
    }
  });

  it('judges a bulletin by its own coast and hours', () => {
    const old = bulletin({ validFrom: '2026-12-17 06:00:00' });
    const later = new Date(NOW.getTime() + 48 * HOUR);
    expect(coastalStanding([bulletin()], 'Karnataka', NOW, NOW)).toBe('valid');
    expect(coastalStanding([bulletin()], 'Tamil Nadu', NOW, NOW)).toBe('outside_coverage');
    expect(coastalStanding([bulletin()], 'Karnataka', later, NOW)).toBe('outside_coverage');
    expect(coastalStanding([old], 'Karnataka', NOW, NOW)).toBe('expired');
    expect(coastalStanding([old], null, NOW, NOW)).toBe('expired');
    expect(coastalStanding([bulletin({ kind: 'port' })], 'Karnataka', NOW, NOW)).toBe(
      'outside_coverage',
    );
    const sea = parseHighSeas(HIGH_SEAS);
    expect(highSeasStanding(sea, MANGALURU, NOW, NOW)).toBe('valid');
    expect(highSeasStanding(sea, { latitude: 10.2, longitude: 79.6 }, NOW, NOW)).toBe(
      'outside_coverage',
    );
    expect(highSeasStanding(sea, MANGALURU, later, NOW)).toBe('outside_coverage');
    expect(highSeasStanding(sea, MANGALURU, later, later)).toBe('expired');
  });
});

describe('links to the official bulletin', () => {
  it('uses only the pages IMD lists, each for the coasts IMD names', () => {
    expect(bulletinLinkFor('Karnataka').url).toMatch(/\?id=2$/);
    expect(bulletinLinkFor('Kerala').url).toMatch(/\?id=2$/);
    expect(bulletinLinkFor('Tamil Nadu').url).toMatch(/\?id=6$/);
    expect(bulletinLinkFor('Goa').url).toMatch(/\?id=4$/);
    // IMD links this one without a number.
    expect(bulletinLinkFor('West Bengal').url).toMatch(/coastal_bulletin_new\.php$/);
    const coasts = COASTAL_BULLETIN_LINKS.flatMap((link) => link.coasts);
    expect(new Set(coasts).size).toBe(coasts.length);
  });

  it.each(['Puducherry', 'Dadra and Nagar Haveli and Daman and Diu', null, 'Atlantis'])(
    'gives the general page, not a guess, for %s',
    (state) => {
      const link = bulletinLinkFor(state);
      expect(link.office).toBeNull();
      expect(link.url).not.toContain('id=');
    },
  );
});

describe('IMD bulletins: what they say', () => {
  it('reads the documented sample, and "NIL" as no warning', () => {
    const [read] = parseBulletins([COASTAL_ROW], 'coastal');
    expect(read).toMatchObject({
      id: 'coastal:108',
      area: 'Karnataka coast',
      warning: null,
      validity: '24',
    });
    // A "NIL" once counted as a warning in force and made every trip "high".
    expect(assessRisk({ bulletins: [read as MarineBulletin] }).factors).toEqual([]);
  });

  it('takes a hoisted port signal for the warning it is', () => {
    const [read] = parseBulletins(
      [{ ...COASTAL_ROW, 'Port Signal': 'LC III at Mangaluru' }],
      'coastal',
    );
    expect(read?.warning).toBe('Port signal: LC III at Mangaluru');
  });

  it('keeps the newer of two copies of one bulletin', () => {
    const read = parseBulletins(
      [
        { ...COASTAL_ROW, 'TTT Warning': 'Gale', 'Update Time': '2026-12-20 12:00:00' },
        COASTAL_ROW,
      ],
      'coastal',
    );
    expect(read).toHaveLength(1);
    expect(read[0]?.warning).toBe('Gale');
    // A later "NIL" ends the warning before it.
    const port = { 'Port Id': '7', 'Port Name': 'Karwar', 'Issued By': 'CWC' };
    expect(
      parsePortWarnings([
        { ...port, 'Date of Issue': '2026-12-19', Warning: 'Signal No. 3' },
        { ...port, 'Date of Issue': '2026-12-20', Warning: 'NIL' },
      ]),
    ).toEqual([]);
  });

  it.each([
    ['an error body', { error: 'API key missing' }],
    ['nothing', null],
    ['a login page', '<html>'],
    ['rows with nothing in them', [{ a: 1 }]],
  ])('refuses %s instead of reading it as "no bulletin"', (_what, body) => {
    expect(() => parseBulletins(body, 'coastal')).toThrow();
    expect(() => parsePortWarnings(body)).toThrow();
  });

  it('takes a true empty list as read', () => {
    expect(parsePortWarnings([])).toEqual([]);
    expect(parseBulletins({ data: [] }, 'sea_area')).toEqual([]);
  });
});

describe('IMD bulletins: for whom and until when', () => {
  it('reads a bare "12" as hours, so a warning is not taken for one of 2001', () => {
    const warning = bulletin({ warning: 'Squally weather', validity: '12' });
    expect(bulletinEnded(warning, NOW)).toBe(false);
    expect(bulletinsFor([warning], 'Karnataka', NOW)).toHaveLength(1);
  });

  it('leans to caution about the clock IMD does not name', () => {
    const item = bulletin({ validFrom: '2026-12-20 00:00:00', validity: '12' });
    const at = (iso: string) => new Date(iso);
    // Ended by Indian time, perhaps not by UTC: no longer counted, not yet dropped.
    expect(bulletinInForce(item, at('2026-12-20T08:00:00Z'))).toBe(false);
    expect(bulletinEnded(item, at('2026-12-20T08:00:00Z'))).toBe(false);
    expect(bulletinEnded(item, at('2026-12-20T12:00:00Z'))).toBe(true);
    expect(bulletinInForce(item, at('2026-12-20T05:00:00Z'))).toBe(true);
  });

  it('never counts an expired bulletin, or one that does not say how long it holds', () => {
    const old = bulletin({ validFrom: '2026-12-17 06:00:00' });
    expect(coastalBulletinCovers([old], 'Karnataka', NOW)).toBe(false);
    expect(bulletinsFor([{ ...old, warning: 'Gale' }], 'Karnataka', NOW)).toEqual([]);
    const open = bulletin({ validity: null, warning: 'Gale' });
    expect(coastalBulletinCovers([open], 'Karnataka', NOW)).toBe(false);
    expect(bulletinsFor([open], 'Karnataka', NOW)).toHaveLength(1);
  });

  it('counts only the coastal bulletin of this coast', () => {
    expect(coastalBulletinCovers([bulletin()], 'Karnataka', NOW)).toBe(true);
    expect(coastalBulletinCovers([bulletin()], 'Tamil Nadu', NOW)).toBe(false);
    expect(coastalBulletinCovers([bulletin()], null, NOW)).toBe(false);
    for (const kind of ['sea_area', 'port'] as const) {
      expect(coastalBulletinCovers([bulletin({ kind })], 'Karnataka', NOW)).toBe(false);
    }
    // A bulletin for tonight says nothing about the day after tomorrow.
    const later = new Date(NOW.getTime() + 48 * 3_600_000);
    expect(coastalBulletinCovers([bulletin()], 'Karnataka', later)).toBe(false);
  });

  it('warns the right coast, and keeps what it cannot place', () => {
    const port = (area: string, issuedBy: string) =>
      bulletin({ kind: 'port', area, issuedBy, warning: 'Signal No. 3' });
    expect(bulletinConcerns(port('Paradip', 'CWC Bhubaneswar'), 'Karnataka')).toBe(false);
    expect(bulletinConcerns(port('Paradip', 'CWC Bhubaneswar'), 'Odisha')).toBe(true);
    expect(bulletinConcerns(port('Somewhere', 'IMD'), 'Karnataka')).toBe(true);
    // Puducherry has no bulletin of its own: its neighbours' warnings are for it.
    expect(bulletinConcerns(port('Cuddalore', 'ACWC Chennai'), 'Puducherry')).toBe(true);
    const sea = (area: string) => bulletin({ kind: 'sea_area', area });
    expect(bulletinConcerns(sea('South West Bay'), 'Karnataka')).toBe(false);
    expect(bulletinConcerns(sea('South West Bay'), 'Tamil Nadu')).toBe(true);
    expect(bulletinConcerns(sea('East Central Arabian Sea'), 'Karnataka')).toBe(true);
    expect(bulletinConcerns(sea('Comorin area'), 'Kerala')).toBe(true);
  });
});

describe('the open-sea bulletin', () => {
  it('reads IMD’s own message: identity, times, warning and areas', () => {
    const read = parseHighSeas(HIGH_SEAS);
    expect(read).toMatchObject({
      id: 'FQIN01 DEMS 191200',
      number: 'IL 191800',
      issuedAt: '2026-12-19T17:00:00.000Z',
      validFrom: '2026-12-19T18:00:00.000Z',
      validTo: '2026-12-21T12:00:00.000Z',
      stormWarning: null,
    });
    expect(read.areas.map(({ code }) => code)).toEqual([
      'ARB A1',
      'ARB A1',
      'ARB A2',
      'ARB A2',
      'BOB A3',
      'BOB A3',
      'BOB A4',
      'BOB A4',
    ]);
    expect(read.areas[2]).toMatchObject({
      wind: 'NE-LY 05/15 KTS.',
      waveHeight: '0.5-2.0 MTR.',
      weather: 'FAIR.',
      visibility: 'GOOD.',
      validTo: '2026-12-20T12:00:00.000Z',
    });
  });

  it.each([
    ['another bulletin', HIGH_SEAS.replace('FQIN01 DEMS', 'FQPK01 OPKC')],
    ['a web page', '<html><body>Moved</body></html>'],
    ['one cut short', HIGH_SEAS.slice(0, 700)],
    ['one without a storm-warning part', HIGH_SEAS.replace('PART-I STORM WARNING: NIL.', '')],
    ['an impossible date', HIGH_SEAS.replace('21 ST DECEMBER', '41 ST DECEMBER')],
    ['an end before its start', HIGH_SEAS.replace('21 ST DECEMBER', '11 TH DECEMBER')],
    ['nothing', ''],
  ])('refuses %s', (_what, text) => {
    expect(() => parseHighSeas(text)).toThrow();
  });

  it('leaves out an area with a part missing, and still reads the rest', () => {
    const read = parseHighSeas(HIGH_SEAS.replace('II) WAVE HEIGHT: 0.5-2.0 MTR.', ''));
    expect(read.areas).toHaveLength(7);
  });

  it('places a boat in IMD’s areas, and says when it is in none', () => {
    expect(highSeasAreaAt(MANGALURU)).toBe('ARB A2');
    expect(highSeasAreaAt({ latitude: 9.9, longitude: 76 })).toBe('ARB A1');
    expect(highSeasAreaAt(CHENNAI)).toBe('BOB A4');
    expect(highSeasAreaAt({ latitude: 8.5, longitude: 81.5 })).toBe('BOB A3');
    expect(highSeasAreaAt({ latitude: 10.2, longitude: 79.6 })).toBeNull();
    expect(highSeasAreaAt({ latitude: 25, longitude: 66 })).toBeNull();
  });

  it('is silent once it has expired, and outside its water', () => {
    const read = parseHighSeas(HIGH_SEAS);
    expect(highSeasAt(read, MANGALURU, NOW)?.area?.code).toBe('ARB A2');
    expect(highSeasAt(read, MANGALURU, new Date('2026-12-21T12:00:00Z'))).toBeNull();
    expect(highSeasAt(read, { latitude: 10.2, longitude: 79.6 }, NOW)).toBeNull();
  });

  it('gives a storm warning to the sea it names, and to both when it names neither', () => {
    const storm = (text: string) =>
      parseHighSeas(HIGH_SEAS.replace('STORM WARNING: NIL.', `STORM WARNING: ${text}`));
    const bay = storm('DEEP DEPRESSION OVER SOUTHWEST BAY OF BENGAL.');
    expect(highSeasAt(bay, CHENNAI, NOW)?.stormWarning).toMatch(/DEEP DEPRESSION/);
    expect(highSeasAt(bay, MANGALURU, NOW)?.stormWarning).toBeNull();
    const vague = storm('GALE FORCE WINDS EXPECTED.');
    expect(highSeasAt(vague, MANGALURU, NOW)?.stormWarning).toMatch(/GALE/);
  });
});

// --- The whole way through the agent -------------------------------------------------

type Reply = unknown | Error | 'hangs';

function hours(value: number): Record<string, unknown> {
  const time = Array.from({ length: 96 }, (_, index) =>
    new Date(NOW.getTime() - 12 * 3_600_000 + index * 3_600_000).toISOString().slice(0, 16),
  );
  const all = (number: number) => time.map(() => number);
  return {
    ...MANGALURU,
    utc_offset_seconds: 0,
    hourly: {
      time,
      wave_height: all(value),
      wave_direction: all(200),
      wave_period: all(7),
      swell_wave_height: all(value / 2),
      wind_speed_10m: all(10),
      wind_gusts_10m: all(14),
      wind_direction_10m: all(20),
      precipitation: all(0),
      visibility: all(20_000),
      weather_code: all(1),
    },
  };
}

/** Answers by address; anything not listed is refused, so nothing is read by chance. */
function serve(replies: Record<string, Reply>): ReturnType<typeof vi.fn> {
  const fetched = vi.fn(async (url: string, { signal }: RequestInit = {}) => {
    const key = Object.keys(replies).find((part) => String(url).includes(part));
    const reply = key === undefined ? new Error('connect ECONNREFUSED') : replies[key];
    if (reply === 'hangs') {
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason as Error));
      });
    }
    if (reply instanceof Error) throw reply;
    return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply));
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

const FORECASTS = { 'marine-api.open-meteo': hours(0.6), 'api.open-meteo': hours(0.6) };
const NO_STORMS = { type: 'FeatureCollection', features: [] };

async function look(location = MANGALURU, question = 'Can I go fishing today?') {
  const { findings, sources } = await weatherAgent.run({
    question,
    location,
    locale: 'en',
    plan: planWithRules(question),
    history: [],
    findings: {},
    assumedPlace: null,
  });
  // The alert feed was read in full and lists nothing: the best case beside IMD.
  const all: AgentFindings = {
    ...findings,
    alerts: [],
    alertFeed: { status: 'checked', checkedAt: NOW.toISOString() },
  };
  all.risk = assessRisk(all);
  const safety = validateSafety({
    plan: planWithRules(question),
    findings: all,
    sources,
    ran: new Set(['weather_agent', 'gis_risk_agent']),
    locationNote: null,
    routeCrossings: null,
    now: NOW,
  });
  return { findings: all, sources, safety };
}

const signIn = (): void => {
  vi.spyOn(env.sources, 'imdApiKey', 'get').mockReturnValue('test-key');
  vi.spyOn(env.sources, 'imdAuthToken', 'get').mockReturnValue('test-token');
};

describe('an answer when providers fail or disagree (all simulated)', () => {
  beforeEach(() => {
    nearest.state = 'Karnataka';
    clearMemoryCache();
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    vi.spyOn(env.sources, 'imdApiKey', 'get').mockReturnValue(null);
    vi.spyOn(env.sources, 'imdAuthToken', 'get').mockReturnValue(null);
    vi.spyOn(env.fetching, 'retries', 'get').mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('without credentials asks IMD nothing, links its bulletin, and does not clear the trip', async () => {
    const fetched = serve({ ...FORECASTS, gdacsapi: NO_STORMS, tgftp: HIGH_SEAS });
    const { findings, safety } = await look();
    expect(fetched.mock.calls.filter(([url]) => String(url).includes('imd.gov.in'))).toEqual([]);
    // Calm forecasts, no storm, no alert, an open-sea "NIL": and still not cleared.
    expect(findings.risk?.level).toBe('low');
    expect(findings.highSeas?.stormWarning).toBeNull();
    expect(findings.bulletinsRead).toBe(false);
    expect(findings.officialBulletin?.url).toMatch(/\?id=2$/);
    expect(safety.officialWarnings).toBe('partial');
  });

  it('counts IMD’s current bulletin for this coast', async () => {
    signIn();
    const fetched = serve({
      ...FORECASTS,
      cyclonetrack: { status: true, data: null },
      coastalbulletin: [COASTAL_ROW],
      seabulletin: [],
      portwarning: [],
    });
    const { findings, safety } = await look();
    expect(findings.bulletinsRead).toBe(true);
    expect(findings.officialBulletin).toBeUndefined();
    expect(findings.cyclones).toEqual([]);
    expect(safety.officialWarnings).toBe('checked');
    // The path IMD documents. It was once asked for as `/cyclone_track`.
    const asked = fetched.mock.calls.map(([url]) => String(url));
    expect(asked).toContain('https://api.imd.gov.in/api/v1/cyclonetrack');
  });

  it('puts a current official warning before a calm forecast', async () => {
    signIn();
    serve({
      ...FORECASTS,
      cyclonetrack: { status: true, data: null },
      coastalbulletin: [{ ...COASTAL_ROW, 'TTT Warning': 'Fishermen advised not to venture out' }],
      seabulletin: [],
      portwarning: [],
    });
    const { findings, safety } = await look();
    expect(findings.marine?.summary.maxWaveHeightM).toBe(0.6);
    expect(findings.risk?.level).toBe('high');
    expect(safety.issues.map(({ code }) => code)).toContain('official_warning_in_force');
  });

  it.each([
    [
      'a sea-area bulletin alone',
      { seabulletin: [{ ...COASTAL_ROW, Layer: 'East Central Arabian Sea' }] },
    ],
    [
      'a bulletin for another coast',
      { coastalbulletin: [{ ...COASTAL_ROW, Layer: 'Gujarat coast' }] },
    ],
    [
      'an expired bulletin',
      { coastalbulletin: [{ ...COASTAL_ROW, 'Valid From': '2026-12-18 06:00:00' }] },
    ],
    ['a malformed bulletin', { coastalbulletin: { error: 'try later' } }],
    ['an empty list', { coastalbulletin: [] }],
  ])('does not take %s for this coast’s bulletin', async (_what, imd) => {
    signIn();
    serve({ ...FORECASTS, cyclonetrack: { status: true, data: null }, portwarning: [], ...imd });
    const { findings, safety } = await look();
    expect(findings.bulletinsRead).toBe(false);
    expect(findings.officialBulletin?.office).toBe('Thiruvananthapuram');
    expect(safety.officialWarnings).not.toBe('checked');
  });

  it('raises the danger for an open-sea storm warning, and still asks for the coast’s own', async () => {
    nearest.state = 'Tamil Nadu';
    serve({
      ...FORECASTS,
      gdacsapi: NO_STORMS,
      tgftp: HIGH_SEAS.replace(
        'STORM WARNING: NIL.',
        'STORM WARNING: CYCLONIC STORM OVER SOUTHWEST BAY OF BENGAL.',
      ),
    });
    const { findings, safety } = await look(CHENNAI);
    expect(findings.risk?.level).toBe('high');
    expect(safety.issues.map(({ code }) => code)).toContain('official_warning_in_force');
    expect(findings.bulletinsRead).toBe(false);
  });

  it('says nothing is known when every provider is down', async () => {
    serve({});
    const { findings, sources, safety } = await look();
    expect(findings).not.toHaveProperty('marine');
    expect(findings.cyclones).toBeUndefined();
    expect(findings.highSeas).toBeUndefined();
    expect(findings.risk?.incomplete).toBe(true);
    expect(findings.risk?.level).toBe('unknown');
    expect(sources.every(({ status }) => status === 'unavailable')).toBe(true);
    expect(safety.officialWarnings).not.toBe('checked');
    expect(safety.issues.map(({ code }) => code)).toContain('forecast_missing');
  });

  it('answers without the open-sea bulletin when it does not come in time', async () => {
    serve({ ...FORECASTS, gdacsapi: NO_STORMS, tgftp: 'hangs' });
    const startedAt = performance.now();
    const { findings, sources } = await look();
    expect(performance.now() - startedAt).toBeLessThan(3_000);
    expect(findings.highSeas).toBeUndefined();
    expect(sources.find(({ id }) => id === 'imd-high-seas')).toMatchObject({
      status: 'unavailable',
      reason: 'slow',
    });
  });

  it('does not report an old storm as active, or an error as "no storm"', async () => {
    signIn();
    const fix = { CYCLONE_NAME: 'BULBUL', lat: '13.2', lon: '91.2', Category: 'DEPRESSION' };
    const track = (stamp: string) => ({
      status: true,
      data: { observed: [{ ...fix, 'Date/Time': stamp }], forecast: [] },
    });
    const ask = async (body: unknown) => {
      clearMemoryCache();
      serve({ cyclonetrack: body });
      return fetchCycloneTracks(null);
    };
    expect(await ask(track('05.11.19/1200'))).toMatchObject({ ok: true, value: [] });
    expect(await ask(track('20.12.26/0300'))).toMatchObject({ value: [{ name: 'BULBUL' }] });
    expect((await ask({ error: 'Invalid or expired JWT token' })).ok).toBe(false);
    expect((await ask({ status: true, data: { observed: [{ x: 1 }] } })).ok).toBe(false);
  });

  it('never tells anyone why IMD refused', async () => {
    signIn();
    serve({ coastalbulletin: { error: 'API key missing' } });
    const { ok, source } = await fetchCoastalBulletins();
    expect(ok).toBe(false);
    expect(JSON.stringify(source)).not.toMatch(/key|token|credential/i);
    serve({ tgftp: 'not a bulletin' });
    expect((await fetchHighSeasForecast()).ok).toBe(false);
  });

  it('has a declared provider behind every source an answer names', async () => {
    serve(FORECASTS);
    const { sources } = await look();
    for (const { id } of sources) expect(providerOf(id), id).toBeDefined();
  });
});
