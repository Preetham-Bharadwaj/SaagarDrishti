/**
 * Questions as a speech recogniser writes them: no capitals, no question marks, numbers in
 * words. What the user said is never changed; these are what the rules make of it.
 */
import { soundsLikeEmergency } from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import { ordinalSaid } from '../src/llm/capabilities';
import { planWithRules } from '../src/llm/planner';
import { spokenNumbers } from '../src/llm/spokenNumbers';
import { parseTimeExpression } from '../src/llm/timeExpressions';

// Wednesday 23 December 2026, 6 in the morning in India.
const NOW = new Date('2026-12-23T00:30:00Z');
const IST = 5.5 * 3_600_000;
/** The day from today and the hour in India that a question is about. */
const hourOf = (text: string): string => {
  const { window } = parseTimeExpression(text, NOW, 'Asia/Kolkata');
  if (!window) return 'none';
  const at = new Date(Date.parse(window.fromIso) + IST);
  return `${at.getUTCDate() - 23}@${at.getUTCHours()}:${String(at.getUTCMinutes()).padStart(2, '0')}`;
};

describe('a time said in words', () => {
  it.each([
    ['tomorrow morning at five', '1@5:00'],
    ['can i leave tomorrow at five thirty in the morning', '1@5:30'],
    ['what about half past six in the evening', '0@18:30'],
    ['will it rain at quarter to four in the afternoon today', '0@15:45'],
    ["how are the waves at seven o'clock tomorrow morning", '1@7:00'],
    ['tomorrow at 5:00 in the morning', '1@5:00'],
    ['कल सुबह पाँच बजे हवा कैसी रहेगी', '1@5:00'],
    ['ನಾಳೆ ಬೆಳಿಗ್ಗೆ ಐದು ಗಂಟೆಗೆ ಗಾಳಿ ಹೇಗಿರುತ್ತದೆ', '1@5:00'],
    ['நாளை காலை ஐந்து மணிக்கு காற்று எப்படி இருக்கும்', '1@5:00'],
    ['repu udayam aidu gantalaku alalu ela untayi', '1@5:00'],
  ])('"%s" is %s', (text, expected) => {
    expect(hourOf(text)).toBe(expected);
  });
});

describe('a distance said in words', () => {
  it.each([
    ['only within thirty kilometres', 30],
    ['find a fishing spot within twenty five km', 25],
    ['i do not want to go more than a hundred kilometres', 100],
    ['only within 30 km', 30],
    ['no more than forty kilometres', 40],
    ['at most thirty five km', 35],
    ['maximum 20 km', 20],
    ['तीस किलोमीटर के अंदर मछली कहाँ मिलेगी', 30],
    ['ಮೂವತ್ತು ಕಿಲೋಮೀಟರ್ ಒಳಗೆ ಮೀನು ಎಲ್ಲಿ ಸಿಗುತ್ತದೆ', 30],
  ])('"%s" is %d km', (text, km) => {
    expect(planWithRules(text, NOW).withinKm).toBe(km);
  });
});

describe('a call for help as it is said aloud', () => {
  it.each([
    'ನಮ್ಮ ಬೋಟ್ ಮುಳುಗ್ತಿದೆ',
    'ಇಂಜಿನ್ ನಿಂತು ಹೋಗಿದೆ',
    'எங்க படகு முழுகுது',
    'காப்பாத்துங்க',
    'नाव में पानी भर रहा है',
    'हमें बचा लो',
  ])('"%s"', (text) => {
    expect(soundsLikeEmergency(text)).toBe(true);
  });
  it.each(['ಇವತ್ತು ಅಲೆ ಹೇಗಿದೆ', 'இன்னைக்கு கடல் எப்படி இருக்கு', 'आज पानी कैसा है'])('not "%s"', (text) => {
    expect(soundsLikeEmergency(text)).toBe(false);
  });
});

describe('what stays as it was said', () => {
  it.each([
    'show me zone one',
    'which one of them is closer',
    'the first two zones',
    'two boats are near me',
    'one more question',
    'ondu prashne',
  ])('"%s"', (text) => {
    expect(spokenNumbers(text)).toBe(text);
  });

  it('never changes a figure', () => {
    expect(spokenNumbers('waves of 1.8 m and 25 km/h at 14:30')).toBe(
      'waves of 1.8 m and 25 km/h at 14:30',
    );
  });
});

describe('pointing at one of several', () => {
  it.each([
    ['the first one', 1],
    ['second one', 2],
    ['number two', 2],
    ['दूसरा वाला', 2],
    ['ಎರಡನೇದು', 2],
    ['இரண்டாவது', 2],
  ])('"%s" is number %d', (text, place) => {
    expect(ordinalSaid(text)).toBe(place);
  });

  it('is not heard in a question about something else', () => {
    expect(ordinalSaid('how are the waves near malpe')).toBeNull();
  });
});
