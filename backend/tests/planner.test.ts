import { describe, expect, it } from 'vitest';

import { extractDestination, planWithRules } from '../src/llm/planner';

describe('planWithRules', () => {
  // The rule planner is the fallback that has to hold when Gemini is slow or
  // unreachable — which is exactly when a fisherman at sea is using this.
  // Before native-script keywords it matched nothing in a regional-language
  // question and asked one weather agent, so "which is the nearest fishing
  // zone" came back as a wind forecast with no advisory in it.
  it.each([
    ['kn', 'ಮಂಗಳೂರಿನ ಹತ್ತಿರದ ಮೀನುಗಾರಿಕೆ ವಲಯ ಯಾವುದು?'],
    ['hi', 'मंगलोर के पास मछली पकड़ने का क्षेत्र कहाँ है?'],
    ['ta', 'சென்னை அருகில் மீன்பிடி மண்டலம் எங்கே?'],
    ['ml', 'കൊച്ചിക്ക് അടുത്ത് മീൻപിടി മേഖല എവിടെയാണ്?'],
  ])('finds the fishing intent in a %s question', (_locale, question) => {
    const plan = planWithRules(question);
    expect(plan.intent).toBe('fishing');
    expect(plan.agents).toContain('pfz_agent');
  });

  it.each([
    ['kn', 'ನಾಳೆ ಸಮುದ್ರಕ್ಕೆ ಹೋಗುವುದು ಸುರಕ್ಷಿತವೇ?'],
    ['bn', 'আগামীকাল সমুদ্রে যাওয়া কি নিরাপদ?'],
    ['te', 'రేపు సముద్రంలోకి వెళ్లడం సురక్షితమేనా?'],
  ])('finds the safety intent in a %s question', (_locale, question) => {
    const plan = planWithRules(question);
    expect(plan.intent).toBe('safety');
    expect(plan.agents).toContain('gis_risk_agent');
  });

  it('still reads an English question the same way', () => {
    expect(planWithRules('nearest fishing zone').intent).toBe('fishing');
  });

  it('pulls in both safety agents for a go/no-go question', () => {
    const plan = planWithRules('Is it safe to go fishing tomorrow near Chennai?');
    expect(plan.intent).toBe('safety');
    expect(plan.agents).toContain('weather_agent');
    expect(plan.agents).toContain('gis_risk_agent');
    expect(plan.timeframe).toBe('tomorrow');
  });

  it('routes a fishing question to PFZ, weather and risk, and not to satellite images', () => {
    const plan = planWithRules('Where can I find fish today?');
    expect(plan.intent).toBe('fishing');
    expect(plan.agents).toEqual(
      expect.arrayContaining(['pfz_agent', 'weather_agent', 'gis_risk_agent']),
    );
    // Seconds of waiting for figures that say nothing about the zones listed.
    expect(plan.agents).not.toContain('ocean_data_agent');
    expect(plan.timeframe).toBe('today');
  });

  it('always includes the weather agent, even for an unclassifiable question', () => {
    expect(planWithRules('hello').agents).toContain('weather_agent');
    expect(planWithRules('').agents).toContain('weather_agent');
  });

  it('adds the weather agent whenever risk scoring is planned', () => {
    const plan = planWithRules('am I near the international boundary?');
    expect(plan.agents).toContain('gis_risk_agent');
    expect(plan.agents).toContain('weather_agent');
  });

  it('detects timeframes including transliterated Indian forms', () => {
    expect(planWithRules('mausam kal kaisa hai').timeframe).toBe('tomorrow');
    expect(planWithRules('conditions for the next few days').timeframe).toBe('coming_days');
    expect(planWithRules('what are conditions now').timeframe).toBe('now');
  });
});

describe('extractDestination', () => {
  it('reads a named destination from common phrasings', () => {
    expect(extractDestination('plan a route to Kochi')).toBe('Kochi');
    expect(extractDestination('how far is Visakhapatnam')).toBe('Visakhapatnam');
    expect(extractDestination('distance to Paradip Port')).toBe('Paradip Port');
  });

  it('strips trailing time words and punctuation', () => {
    expect(extractDestination('route to Mangalore tomorrow?')).toBe('Mangalore');
  });

  it('returns null when no destination was named', () => {
    expect(extractDestination('is the sea rough')).toBeNull();
    expect(extractDestination('what is the wave height')).toBeNull();
    // Too short to be a place name.
    expect(extractDestination('go to xy')).toBeNull();
  });
});

describe('harbour questions', () => {
  it('selects the Route Agent when asked where the nearest harbour is', () => {
    for (const question of [
      'Where are the nearest fishing harbours?',
      'closest port to me',
      'where can I find shelter',
    ]) {
      expect(planWithRules(question).agents).toContain('route_agent');
    }
  });

  it('does not select the Route Agent for a plain conditions question', () => {
    expect(planWithRules('is the sea rough today').agents).not.toContain('route_agent');
    expect(planWithRules('what is the wave height').agents).not.toContain('route_agent');
  });
});
