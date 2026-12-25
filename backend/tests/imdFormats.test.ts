import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseHighSeas, parseStormBulletin } from '../src/datasources/highSeas';
import {
  outlookInUse,
  outlookWarningFor,
  parseTropicalOutlook,
} from '../src/datasources/imdOutlook';
import { highSeasAt, highSeasStanding } from '../src/services/bulletinStanding';

/**
 * IMD does not keep to one layout. The files are real, saved from the US NWS server:
 * "old" on 20 Dec 2026, "new" on 24 Dec 2026, the day the readers refused both of
 * IMD's bulletins. What is changed in a test to break a file is changed here, in view.
 */
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const OUTLOOK_OLD = fixture('wtin20.dems.txt');
const OUTLOOK_NEW = fixture('wtin20.columns.txt');
const SEAS_OLD = fixture('imd-high-seas.txt');
const SEAS_NEW = fixture('imd-high-seas.no-issue-time.txt');
const STORM = fixture('wtin01.dems.txt');

const MANGALURU = { latitude: 12.9, longitude: 74.7 };
const CHENNAI = { latitude: 13.1, longitude: 80.3 };
const NEW_DAY = new Date('2026-12-24T19:00:00Z');

const ROW = 'NIL NIL NIL NIL NIL NIL NIL';
/** The new outlook with the Bay's seven figures replaced. */
const bayRow = (row: string): string => OUTLOOK_NEW.replace(ROW, row);
const bayOf = (text: string) =>
  parseTropicalOutlook(text).basins.find(({ basin }) => basin === 'bay_of_bengal');
const chances = (text: string) => bayOf(text)?.genesis.map(({ chance }) => chance);

describe('the tropical outlook, its table sent column by column', () => {
  it('is read: times, both seas, seven days each', () => {
    const outlook = parseTropicalOutlook(OUTLOOK_NEW);
    expect(outlook).toMatchObject({
      id: 'WTIN20 DEMS 240600',
      issuedAt: '2026-12-24T06:00:00.000Z',
      basedOn: '2026-12-24T03:00:00.000Z',
      windWarning: null,
      seaWarning: null,
    });
    expect(outlook.basins.map(({ basin }) => basin)).toEqual(['bay_of_bengal', 'arabian_sea']);
    for (const { genesis } of outlook.basins) {
      expect(genesis.map(({ chance }) => chance)).toEqual(Array(7).fill('nil'));
      expect(genesis[0]?.from).toBe('2026-12-24T03:00:00.000Z');
      expect(genesis[6]?.to).toBe('2026-12-31T03:00:00.000Z');
    }
    // "Lay over ... and became less marked": it is there no more.
    expect(outlook.basins[0]?.strongest).toBeNull();
  });

  it('keeps each figure on its own day, whichever way the cells run', () => {
    const wanted = ['nil', 'low', 'moderate', 'high', null, null, null];
    expect(chances(bayRow('NIL LOW MODERATE HIGH - -- \\U2013'))).toEqual(wanted);
    // Each period with its figure under it.
    const paired = OUTLOOK_NEW.replace(
      /24\nHOURS\n[\s\S]*?144-168\nHOURS\nNIL NIL NIL NIL NIL NIL NIL/,
      '24 HOURS NIL 24-48 HOURS LOW 48-72 HOURS MOD 72-96 HOURS HIGH 96-120 HOURS - 120-144 HOURS - 144-168 HOURS -',
    );
    expect(paired).not.toBe(OUTLOOK_NEW);
    expect(chances(paired)).toEqual(wanted);
    expect(chances(OUTLOOK_OLD)).toEqual(['nil', 'low', 'moderate', 'moderate', null, null, null]);
  });

  it.each([
    ['a figure missing', 'NIL NIL NIL NIL NIL NIL'],
    ['a figure too many', `${ROW} LOW`],
    ['a word it does not know', 'NIL NIL NIL LIKELY NIL NIL NIL'],
    ['no figures at all', ''],
  ])('leaves a sea out for %s, and never calls it NIL', (_what, row) => {
    const outlook = parseTropicalOutlook(bayRow(row));
    expect(outlook.basins.map(({ basin }) => basin)).toEqual(['arabian_sea']);
  });

  it('refuses a table with a period missing or out of order, in both seas', () => {
    const without = OUTLOOK_NEW.replace(/72-96\nHOURS\n/g, '');
    expect(() => parseTropicalOutlook(without)).toThrow(/no table that can be read/);
    const swapped = OUTLOOK_NEW.replace(/24-48/g, 'X')
      .replace(/48-72/g, '24-48')
      .replace(/X/g, '48-72');
    expect(() => parseTropicalOutlook(swapped)).toThrow(/no table that can be read/);
  });

  it('says a low is there when IMD writes only that it "lay over" a sea', () => {
    const still = OUTLOOK_NEW.replace(
      /AT 0000 UTC AND BECAME LESS\nMARKED AT 0300 UTC/,
      'AT 0300 UTC',
    );
    expect(still).not.toBe(OUTLOOK_NEW);
    expect(bayOf(still)?.strongest).toBe('low pressure area');
  });

  it('reads the warnings of both seas, and quotes to a coast only the one that names it', () => {
    const arabian = OUTLOOK_NEW.replace(
      'REMARKS',
      '(I) WIND WARNING:\nSQUALLY WEATHER LIKELY ALONG & OFF KERALA.\n(II) SEA CONDITIONS:\nROUGH OVER SOUTHEAST ARABIAN SEA: ALONG & OFF KERALA.\nREMARKS',
    );
    const both = parseTropicalOutlook(
      arabian.replace(
        'ARABIAN SEA:\nSCATTERED',
        '(I) WIND WARNING:\nGALE LIKELY OFF ODISHA.\n(II) SEA CONDITIONS:\nHIGH SEA.\nARABIAN SEA:\nSCATTERED',
      ),
    );
    expect(both.basins).toHaveLength(2);
    expect(outlookWarningFor(both, 'Kerala')).toBe('SQUALLY WEATHER LIKELY ALONG & OFF KERALA.');
    expect(outlookWarningFor(both, 'Odisha')).toBe('GALE LIKELY OFF ODISHA.');
    expect(outlookWarningFor(both, 'Gujarat')).toBeNull();
    expect(both.seaWarning).toMatch(/HIGH SEA[\s\S]*ROUGH OVER SOUTHEAST ARABIAN SEA: ALONG/);
  });

  it('is not used when too old, nor when dated days ahead', () => {
    const outlook = parseTropicalOutlook(OUTLOOK_NEW);
    expect(outlookInUse(outlook, NEW_DAY)).not.toBeNull();
    expect(outlookInUse(outlook, new Date('2026-12-25T18:00:00Z'))).toBeNull();
    expect(outlookInUse(outlook, new Date('2026-12-20T18:00:00Z'))).toBeNull();
  });
});

describe('the open-sea bulletin without its line for the time of issue', () => {
  it('is read, and its time of issue is not known rather than guessed', () => {
    const read = parseHighSeas(SEAS_NEW);
    expect(read).toMatchObject({
      id: 'FQIN01 DEMS 241800',
      issuedAt: null,
      validFrom: '2026-12-24T18:00:00.000Z',
      validTo: '2026-12-26T12:00:00.000Z',
      stormWarning: null,
    });
    expect(read.areas).toHaveLength(8);
    expect(highSeasAt(read, MANGALURU, NEW_DAY)?.area?.waveHeight).toBe('1.5-3.0 MTR.');
    // The old layout gives it, and it is still read from there.
    expect(parseHighSeas(SEAS_OLD).issuedAt).toBe('2026-12-19T17:00:00.000Z');
  });

  it('is labelled expired once its validity is over', () => {
    const read = parseHighSeas(SEAS_NEW);
    expect(highSeasStanding(read, CHENNAI, NEW_DAY, NEW_DAY)).toBe('valid');
    const later = new Date('2026-12-26T12:00:00Z');
    expect(highSeasStanding(read, CHENNAI, later, later)).toBe('expired');
    expect(highSeasAt(read, CHENNAI, later)).toBeNull();
  });

  it('still gives a storm warning to the sea it names', () => {
    const read = parseHighSeas(
      SEAS_NEW.replace('STORM WARNING: NIL.', 'STORM WARNING: DEEP DEPRESSION OVER BAY OF BENGAL.'),
    );
    expect(highSeasAt(read, CHENNAI, NEW_DAY)?.stormWarning).toMatch(/DEEP DEPRESSION/);
    expect(highSeasAt(read, MANGALURU, NEW_DAY)?.stormWarning).toBeNull();
  });

  it.each([
    ['a heading of another day than its validity', SEAS_NEW.replace('DEMS 241800', 'DEMS 111800')],
    ['a heading that is no date', SEAS_NEW.replace('DEMS 241800', 'DEMS 991800')],
    ['no validity', SEAS_NEW.replace('VALID FROM 18 UTC OF 24 TH DECEMBER 2026 TO', '')],
    ['no storm-warning part', SEAS_NEW.replace('PART-I STORM WARNING: NIL.', '')],
    [
      'a time of issue it cannot read',
      SEAS_NEW.replace('GMDSS BULLETIN', 'DATE/TIME OF ISSUE: TODAY\nGMDSS BULLETIN'),
    ],
    ['a message cut short', SEAS_NEW.slice(0, 760)],
  ])('refuses %s', (_what, text) => {
    expect(text).not.toBe(SEAS_NEW);
    expect(() => parseHighSeas(text)).toThrow();
  });

  it('takes the turn of a month for what it is', () => {
    const turn = SEAS_NEW.replace('DEMS 241800', 'DEMS 311800')
      .replace(/24 TH DEC(EMBER)? 2026/g, '31 ST DECEMBER 2026')
      .replace(/25\s+TH DEC(EMBER)? 2026/g, '01 ST JANUARY 2027')
      .replace(/26\s+TH DEC(EMBER)?\s+2026/g, '02 ND JANUARY 2027');
    expect(parseHighSeas(turn)).toMatchObject({
      validFrom: '2026-12-31T18:00:00.000Z',
      validTo: '2027-01-02T12:00:00.000Z',
    });
  });
});

describe('the storm bulletin', () => {
  it('is read with or without its time of issue, and refused when that does not fit', () => {
    const said = parseStormBulletin(STORM);
    expect(said.issuedAt).not.toBeNull();
    const line = /DATE\/TIME OF ISSUE:[^\n]*\n/;
    expect(STORM).toMatch(line);
    const unsaid = parseStormBulletin(STORM.replace(line, ''));
    expect(unsaid.issuedAt).toBeNull();
    expect(unsaid.tracks[0]?.issuedAt).toBeNull();
    expect(unsaid).toMatchObject({ validFrom: said.validFrom, validTo: said.validTo });
    expect(unsaid.tracks[0]?.observed).toEqual(said.tracks[0]?.observed);
    expect(() =>
      parseStormBulletin(
        STORM.replace(line, '').replace(/WTIN01 DEMS \d{6}/, 'WTIN01 DEMS 251800'),
      ),
    ).toThrow(/same day/);
  });

  it('is refused without its own validity: that of one sea is not that of the whole', () => {
    const without = STORM.replace(/^VALID FROM [^\n]*\n2026\.\n/m, '');
    expect(without).not.toBe(STORM);
    expect(() => parseStormBulletin(without)).toThrow(/lacks its validity/);
  });
});
