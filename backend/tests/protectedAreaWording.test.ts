import {
  describeSafetyAlert,
  SUPPORTED_LOCALES,
  type AgentFindings,
  type SafetyAlert,
  type ZoneCheck,
} from '@saagardrishti/shared';
import { describe, expect, it } from 'vitest';

import { boundaryTalk } from '../src/agents/boundaryTalk';
import type { AgentContext } from '../src/agents/types';
import { detectCapabilities, namesFishingZone } from '../src/llm/capabilities';
import { talk, type TalkKey } from '../src/llm/talkText';
import { warningFor } from '../src/services/zoneService';

/**
 * Phase 8C.1. Asked "How far is the Sri Lankan maritime boundary from
 * Rameswaram?", the answer said "This spot is inside Gulf of Mannar Marine
 * National Park, where fishing may not be allowed." The park was a circle drawn
 * round its published centre, and Rameswaram was a town somebody named: neither
 * says where a boat is, or that it is inside anything.
 */

const PARK = 'Gulf of Mannar Marine National Park';
const QUESTION = 'How far is the Sri Lankan maritime boundary from Rameswaram?';

const park = (over: Partial<ZoneCheck['zone']> = {}, inside = true): ZoneCheck =>
  ({
    zone: {
      id: 'gom',
      name: PARK,
      kind: 'marine_protected_area',
      authority: 'Derived approximation — not an official boundary',
      dataClass: 'derived_approximation',
      ...over,
    },
    inside,
    distanceToBoundaryKm: inside ? 0 : 8.4,
    warning: 'near',
  }) as unknown as ZoneCheck;

const findings = (checks: ZoneCheck[]): AgentFindings =>
  ({
    geofence: {
      checks,
      boundary: {
        basis: 'place',
        lines: [
          {
            id: 'lk',
            name: 'India and Sri Lanka, Palk Strait to Adam’s Bridge',
            kind: 'international_boundary',
            neighbour: 'LK',
            distanceKm: 24.3,
            nearestPoint: { latitude: 9.4, longitude: 79.5 },
            dataClass: 'official_documentary',
            legalStatus: 'agreed',
            source: null,
            sourceUrl: null,
            effectiveOn: null,
            note: null,
            conflict: false,
          },
        ],
        reachKm: 60,
        lineReachKm: 60,
        gap: null,
        uncertain: false,
        movement: 'unknown',
        possibleCrossing: false,
      },
    },
  }) as unknown as AgentFindings;

function answer(
  checks: ZoneCheck[],
  { locale = 'en', gps = false, question = QUESTION } = {},
): string {
  const context = {
    question,
    locale,
    location: { latitude: 9.2876, longitude: 79.3129 },
    assumedPlace: gps ? null : 'Rameswaram, Tamil Nadu',
    client: gps ? { locationSource: 'gps', accuracyM: 20 } : undefined,
    plan: { capabilities: ['CHECK_BOUNDARY'] },
    history: [],
  } as unknown as AgentContext;
  const say = (key: TalkKey, values?: Record<string, string | number>) => talk(locale, key, values);
  return boundaryTalk(context, findings(checks), say).answer.join(' ');
}

describe('a protected area in an answer', () => {
  it('is never "inside" for a named place in an approximate circle', () => {
    const said = answer([park()]);
    expect(said).not.toMatch(/inside|this spot/i);
    expect(said).toContain(talk('en', 'areaMaybeNear', { name: PARK }));
    // The boundary is still measured, from the place, and said to be approximate.
    expect(said).toMatch(/about 24 km from Rameswaram/);
    expect(said).toContain(talk('en', 'borderApprox'));
  });

  it('says the same in Kannada and Tamil, and never the old sentence', () => {
    for (const locale of ['kn', 'ta']) {
      const said = answer([park()], { locale });
      expect(said, locale).toContain(talk(locale, 'areaMaybeNear', { name: PARK }));
      expect(said, locale).not.toContain(talk(locale, 'areaInside', { name: PARK }));
    }
  });

  it('is not "inside" a circle even for a measured GPS position', () => {
    const said = answer([park()], { gps: true });
    expect(said).toContain(talk('en', 'areaMaybeNear', { name: PARK }));
    expect(said).not.toMatch(/you are inside|this spot is inside/i);
  });

  it('reads "protected fishing areas" as areas with rules, never as fishing zones', () => {
    // Found in the browser: the question was answered with the nearest PFZ.
    const question = 'Are there protected fishing areas nearby?';
    expect(namesFishingZone(question)).toBe(false);
    expect(detectCapabilities(question)).toContain('CHECK_BOUNDARY');
    expect(detectCapabilities(question)).not.toContain('FIND_PFZ');
    expect(answer([park({}, false)], { question })).toContain(
      talk('en', 'areaMaybeNear', { name: PARK }),
    );
    // "Fishing restrictions" too: once answered with the three nearest PFZs.
    const rules = 'Are there fishing restrictions near Mangaluru?';
    expect(detectCapabilities(rules)).toContain('CHECK_BOUNDARY');
    expect(detectCapabilities(rules)).not.toContain('FIND_PFZ');
    // A fishing zone asked about by name is still a fishing zone.
    expect(namesFishingZone('Is this fishing zone restricted?')).toBe(true);
    expect(detectCapabilities('Show fishing zones near Visakhapatnam')).toContain('FIND_PFZ');
  });

  it('gives no distance to the edge of a circle', () => {
    const said = answer([park({}, false)], { question: 'Are there protected areas near me?' });
    expect(said).toContain(talk('en', 'areaMaybeNear', { name: PARK }));
    expect(said).not.toMatch(/8 km|8\.4/);
  });

  it('says only "may be inside" for a mapped outline nobody official drew', () => {
    const outline = park({ dataClass: 'research_grade', authority: null });
    expect(answer([outline], { gps: true })).toContain(
      talk('en', 'areaMaybeInside', { name: PARK }),
    );
    // A town somebody named is not where the boat is.
    expect(answer([outline])).toContain(talk('en', 'areaMaybeNear', { name: PARK }));
  });

  it('still says a rule that a verified source gives', () => {
    const closed = park({
      dataClass: 'authoritative_operational',
      authority: 'Test authority',
      fishing: 'prohibited',
    });
    expect(answer([closed], { gps: true })).toContain(talk('en', 'areaNoFishing', { name: PARK }));
  });

  it('has the two new sentences in all ten languages, with their name', () => {
    for (const key of ['areaMaybeNear', 'areaMaybeInside'] as const) {
      const said = SUPPORTED_LOCALES.map(({ code }) => talk(code, key, { name: PARK }));
      expect(new Set(said).size, key).toBe(10);
      said.forEach((text) => expect(text).toContain(PARK));
    }
  });
});

describe('a protected area in a safety alert', () => {
  const alert = (approximate: boolean) =>
    ({
      code: 'zone_inside',
      params: {
        name: PARK,
        zoneKind: 'marine_protected_area',
        ...(approximate ? { approximate: 1 } : {}),
      },
    }) as unknown as SafetyAlert;

  it('is "may be inside" for an approximate outline, in every language', () => {
    for (const { code } of SUPPORTED_LOCALES) {
      const approximate = describeSafetyAlert(alert(true), code);
      expect(approximate, code).not.toBe(describeSafetyAlert(alert(false), code));
      expect(approximate, code).toContain(PARK);
      expect(approximate, code).not.toMatch(/undefined|\{/);
    }
    const english = describeSafetyAlert(alert(true), 'en');
    expect(english).toMatch(/may be inside/);
    // An area is an outline: the note about a "line" was wrong for it.
    expect(english).toMatch(/outline of this area is approximate/);
    expect(english).not.toMatch(/You are inside|This line/);
  });
});

describe('a protected area in the brief', () => {
  it('is never "inside" when the outline is not official', () => {
    const row = {
      id: 'gom',
      name: PARK,
      kind: 'marine_protected_area',
      authority: null,
      description: null,
      official: false,
      inside: true,
      boundary_km: 0,
      on_land: false,
    } as unknown as Parameters<typeof warningFor>[0];
    expect(warningFor(row)).toMatch(/may be near/);
    expect(warningFor(row)).not.toMatch(/is inside/);
    expect(warningFor({ ...row, official: true })).toMatch(/is inside/);
  });
});
