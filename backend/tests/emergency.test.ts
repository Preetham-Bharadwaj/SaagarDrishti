import {
  dangerAsked,
  dangerGuide,
  dangerOver,
  emergencySpoken,
  emergencyText,
  readDanger,
  replyToDanger,
  soundsLikeEmergency,
  SUPPORTED_LOCALES,
} from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import {
  AUDITED,
  CALLS,
  DENIED,
  HALF_HEARD,
  HEARD,
  LONG_AGO,
  LOST_IN_HEARING,
  ORDINARY,
  STILL_REAL,
  SUPPOSED,
  UNSEEN,
} from './fixtures/emergencies';

/** Reading a call for help. No model, network or database: rules over the words alone. */
describe('the calls spoken to the browsers in the audio audit', () => {
  it.each(AUDITED)('typed: %s', (text) => expect(readDanger(text)).toBe('active'));
  it.each(HEARD)('%s wrote: %s', (_by, text, reading) => expect(readDanger(text)).toBe(reading));
  it.each(UNSEEN)('typed, unseen: %s', (text) => expect(readDanger(text)).toBe('active'));
  it.each(HALF_HEARD)('half heard: %s', (text) => expect(soundsLikeEmergency(text)).toBe(true));
  it.each(LOST_IN_HEARING)('nothing is left of the call in: %s', (text) =>
    expect(readDanger(text)).toBe('none'),
  );
});

describe.each(Object.entries(CALLS))('danger in %s', (_locale, kinds) => {
  const all = Object.entries(kinds).flatMap(([kind, texts]) => texts.map((text) => [kind, text]));
  it.each(all)('%s: %s', (_kind, text) => expect(readDanger(text ?? '')).toBe('active'));
});

describe('what is not happening now', () => {
  it.each(SUPPOSED)('supposed: %s', (text) => expect(readDanger(text)).toBe('hypothetical'));
  it.each(DENIED)('denied: %s', (text) => expect(['denied', 'none']).toContain(readDanger(text)));
  it.each(LONG_AGO)('long ago: %s', (text) => expect(readDanger(text)).toBe('past'));
  it.each(ORDINARY)('ordinary: %s', (text) => expect(soundsLikeEmergency(text)).toBe(false));
  it.each(STILL_REAL)('real all the same: %s', (text) => expect(readDanger(text)).toBe('active'));
});

describe('a boat that thinks', () => {
  it('is only doubted beside a boat, and only at the end', () => {
    expect(readDanger('my boat is thinking help')).toBe('active');
    for (const text of ['I am thinking', 'the boat owner is thinking about it', 'she is singing']) {
      expect(readDanger(text), text).toBe('none');
    }
  });
  it('asks when it is itself a question', () => {
    expect(readDanger('Is my boat sinking?')).toBe('suspected');
    expect(readDanger('My boat is sinking?')).toBe('active');
  });
});

it('is read in no time, however long the message', () => {
  const long = 'the water near the boat and the engine is calm today and we go fishing '.repeat(28);
  const started = performance.now();
  readDanger(long);
  for (const text of ORDINARY) readDanger(text);
  expect(performance.now() - started).toBeLessThan(250);
});

describe.each(SUPPORTED_LOCALES.map(({ code }) => code))(
  'the question asked back in %s',
  (code) => {
    it('says the numbers first, and its own two answers are understood', () => {
      const { text, options } = dangerAsked(code);
      expect(text).toMatch(/1554[^]*112/);
      expect(options.map(replyToDanger)).toEqual(['yes', 'no']);
      // Tapped after the question is forgotten, "yes" is still a call for help.
      expect(readDanger(options[0])).toBe('active');
      expect(soundsLikeEmergency(options[1])).toBe(false);
    });
    it('has no other number in it, and is short when read out', () => {
      for (const text of [emergencySpoken(code), dangerOver(code), dangerAsked(code).text]) {
        expect(text.match(/\d+/g), text).toEqual(['1554', '112']);
      }
      expect(dangerGuide(code).match(/\d+/g)).toEqual(['1554', '112', '16']);
      expect(emergencyText(code, { kind: 'unknown' }).startsWith(emergencySpoken(code))).toBe(true);
      expect(emergencySpoken(code).length).toBeLessThan(130);
    });
  },
);

describe('the reply to it', () => {
  it.each(['yes', 'Yes!', 'haan', 'ಹೌದು', 'ஆம்', 'yes please help'])('yes: %s', (text) =>
    expect(replyToDanger(text)).toBe('yes'),
  );
  it.each(['no', 'No.', 'we are fine', 'nahi, sab theek hai', 'ಇಲ್ಲ'])('no: %s', (text) =>
    expect(replyToDanger(text)).toBe('no'),
  );
  it('is a call for help before it is a "no"', () => {
    expect(replyToDanger('no no the boat is sinking')).toBe('yes');
    expect(replyToDanger('How is the wind at Malpe?')).toBeNull();
  });
});
