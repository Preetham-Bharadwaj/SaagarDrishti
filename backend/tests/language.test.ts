import { describe, expect, it } from 'vitest';

import { detectScript, localeLabel } from '../src/llm/language';

describe('detectScript', () => {
  it('identifies each Indic script unambiguously', () => {
    expect(detectScript('வானிலை எப்படி இருக்கிறது')).toEqual({ locale: 'ta', ambiguous: false });
    expect(detectScript('వాతావరణం ఎలా ఉంది')).toEqual({ locale: 'te', ambiguous: false });
    expect(detectScript('കാലാവസ്ഥ എങ്ങനെയുണ്ട്')).toEqual({ locale: 'ml', ambiguous: false });
    expect(detectScript('ಹವಾಮಾನ ಹೇಗಿದೆ')).toEqual({ locale: 'kn', ambiguous: false });
    expect(detectScript('હવામાન કેવું છે')).toEqual({ locale: 'gu', ambiguous: false });
    expect(detectScript('আবহাওয়া কেমন')).toEqual({ locale: 'bn', ambiguous: false });
    expect(detectScript('ପାଣିପାଗ କେମିତି')).toEqual({ locale: 'or', ambiguous: false });
  });

  it('flags Devanagari as ambiguous because Hindi and Marathi share it', () => {
    const result = detectScript('मौसम कैसा है');
    expect(result?.locale).toBe('hi');
    expect(result?.ambiguous).toBe(true);
  });

  it('returns null for Latin script and for a stray character', () => {
    expect(detectScript('is the sea rough today')).toBeNull();
    expect(detectScript('weather ा')).toBeNull();
  });

  it('picks the dominant script in mixed text', () => {
    expect(detectScript('weather வானிலை எப்படி')?.locale).toBe('ta');
  });
});

describe('localeLabel', () => {
  it('names supported locales and passes through unknown codes', () => {
    expect(localeLabel('ta')).toBe('Tamil');
    expect(localeLabel('en')).toBe('English');
    expect(localeLabel('zz')).toBe('zz');
  });
});
