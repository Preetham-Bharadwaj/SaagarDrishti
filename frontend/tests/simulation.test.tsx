import {
  SUPPORTED_LOCALES,
  type GeofenceSimulation,
  type SafetyAlert,
  type SimulationFrame,
} from '@saagardrishti/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { FrameReading, StepWarnings } from '@/components/SimulationView';
import { uiText } from '@/lib/i18n';
import { SIMULATION_KEYS } from '@/lib/i18nSimulation';
import { routeLines, shownLimitations } from '@/lib/simulationText';

/** The development-only simulation page: what it says about one step of the boat. */

const frame = (nearest: Partial<NonNullable<SimulationFrame['nearest']>>): SimulationFrame => ({
  minute: 0,
  position: { latitude: 9, longitude: 79 },
  accuracyM: 15,
  checked: true,
  nearest: {
    name: 'TEST AREA',
    area: true,
    distanceKm: 0.6,
    movement: 'moving_away',
    uncertain: false,
    possibleCrossing: false,
    inside: false,
    ...nearest,
  },
  alerts: [],
  ended: [],
  limitations: [],
});

afterEach(cleanup);

describe('one step of the simulated boat', () => {
  it('never calls a boat going further into an area "moving away"', () => {
    // Inside, the distance is to the edge: it grows as the boat goes further in.
    render(<FrameReading frame={frame({ inside: true })} />);
    expect(screen.getByText(/TEST AREA/).textContent).toBe('TEST AREA: inside');
  });

  it('says missing boundary data as missing, never as nothing found', () => {
    const missing = { ...frame({}), nearest: null, limitations: ['boundary_not_loaded' as const] };
    render(<FrameReading frame={missing} />);
    expect(screen.getByText(/our data/).textContent).toBe(
      'No boundary in our data for this water, so no distance.',
    );
    expect(document.body.textContent).not.toMatch(/found/);
  });

  it('still says how a boat outside is moving', () => {
    render(<FrameReading frame={frame({})} />);
    expect(screen.getByText(/TEST AREA/).textContent).toBe('TEST AREA: 0.6 km away, moving away');
  });

  it('rounds a distance as the warning does', () => {
    render(<FrameReading frame={frame({ distanceKm: 12.44 })} />);
    expect(screen.getByText(/TEST AREA/).textContent).toBe('TEST AREA: 12 km away, moving away');
  });
});

/** A warning as the watch sends it, on the simulated area or line. */
const alert = (over: Partial<SafetyAlert>): SafetyAlert => ({
  id: 'zone.test',
  code: 'zone_approaching',
  hazardClass: 'boundary',
  severity: 'moderate',
  title: 'Restricted area',
  description: '',
  params: { name: 'TEST AREA (simulated)', zoneKind: 'restricted_area', d: 4, m: 12 },
  location: { label: 'TEST AREA (simulated)', point: null, coverage: 'area' },
  distanceKm: 4,
  source: { id: 'saagardrishti-db', name: 'Test', url: null, official: true },
  publishedAt: null,
  validFrom: null,
  validTo: null,
  lastCheckedAt: '2026-12-21T00:00:00Z',
  verified: true,
  evidence: [],
  action: 'turn_away',
  status: 'new',
  revision: 1,
  firstSeenAt: '2026-12-21T00:00:00Z',
  acknowledgedAt: null,
  ...over,
});

describe('what the fisherman is told', () => {
  it('says a restricted area ahead in one card: what, how far, how long, what to do', () => {
    const { container } = render(
      <StepWarnings
        frame={{ ...frame({ movement: 'approaching' }), alerts: [alert({})] }}
        locale="en"
      />,
    );
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(container.textContent).toBe(
      'Restricted area' +
        'TEST AREA (simulated) is ahead, about 4 km away. About 12 minutes at this speed.' +
        'Turn away and confirm your position.',
    );
  });

  it('gives minutes only when the movement was measured', () => {
    const { params } = alert({});
    const { m: _measured, ...still } = params;
    render(
      <StepWarnings frame={{ ...frame({}), alerts: [alert({ params: still })] }} locale="en" />,
    );
    expect(document.body.textContent).not.toMatch(/minute/);
  });

  it('says a weak GPS once, without a distance or the GPS figure, and keeps the line approximate', () => {
    const weak = alert({
      code: 'zone_uncertain',
      severity: 'severe',
      params: {
        neighbour: 'LK',
        zoneKind: 'international_boundary',
        d: 0.4,
        a: 600,
        approximate: 1,
      },
      action: 'confirm_position',
    });
    const step: SimulationFrame = {
      ...frame({ uncertain: true, area: false }),
      accuracyM: 600,
      alerts: [weak],
      limitations: ['zones_approximate', 'position_inaccurate'],
    };
    const { container } = render(<StepWarnings frame={step} locale="en" />);
    const text = container.textContent ?? '';
    expect(text).toContain(
      "GPS signal is weak. I can't tell how close you are to the sea border with Sri Lanka.",
    );
    expect(text).toContain('This line is approximate, not the legal boundary.');
    expect(text).toContain('Keep well away and check your position.');
    expect(text).not.toMatch(/\d/);
    // Said by the card: not again underneath.
    expect(text.match(/GPS/g)).toHaveLength(1);
    expect(text.match(/approximate/g)).toHaveLength(1);
    expect(shownLimitations(step)).toEqual([]);
  });

  it('keeps every notice no card says', () => {
    const step = {
      ...frame({}),
      limitations: ['boundary_not_loaded', 'zones_approximate'] as const,
    };
    expect(shownLimitations({ ...step, limitations: [...step.limitations] })).toEqual([
      'boundary_not_loaded',
      'zones_approximate',
    ]);
  });

  it('still says plainly that a step could not be checked', () => {
    render(<StepWarnings frame={{ ...frame({}), checked: false }} locale="en" />);
    expect(document.body.textContent).toContain('No connection: not checked.');
  });

  it('gives no distance when the position is uncertain', () => {
    render(<FrameReading frame={frame({ uncertain: true, movement: 'approaching' })} />);
    expect(document.body.textContent).not.toMatch(/km/);
  });

  const route = (
    over: Partial<NonNullable<GeofenceSimulation['route']>>,
  ): NonNullable<GeofenceSimulation['route']> => ({
    origin: { latitude: 9.7, longitude: 75.65 },
    destination: { latitude: 9.7, longitude: 75.95 },
    clearanceM: 250,
    planned: { path: [], distanceKm: 35.72, closestM: 218, tooClose: true },
    outcome: 'rerouted',
    path: [
      [75.65, 9.7],
      [75.95, 9.7],
    ],
    distanceKm: 36.46,
    closestM: 762.4,
    avoided: [],
    straightCrosses: ['TEST AREA (simulated)'],
    reason: null,
    gpsAccuracyM: 15,
    gpsBeyondMargin: false,
    ...over,
  });
  const said = (input: NonNullable<GeofenceSimulation['route']>) =>
    routeLines(input).map(({ key, values }) => uiText('en')(key, values));

  it('says a too-close route was replaced, and how far the new one keeps', () => {
    expect(said(route({}))).toEqual([
      'Going straight would take you through the restricted area.',
      'Your planned route goes too close to the restricted area.',
      'I found another route that avoids this area.',
      'At its closest, this route is 762 m from the restricted area.',
      'Route: 36.5 km by sea.',
    ]);
  });

  it('gives no distance and no route when none keeps out', () => {
    const none = said(route({ outcome: 'none', path: null, distanceKm: null, closestM: null }));
    expect(none.at(-1)).toBe('I couldn’t find a suitable alternative route.');
    expect(none.join(' ')).not.toMatch(/\d/);
  });

  it('keeps the planned route quietly when it keeps the margin', () => {
    const kept = said(
      route({
        clearanceM: 100,
        planned: { path: [], distanceKm: 35.72, closestM: 218, tooClose: false },
        outcome: 'kept',
        closestM: 218,
        distanceKm: 35.72,
      }),
    );
    expect(kept.join(' ')).not.toMatch(/too close|another route/);
  });

  it('rounds a clearance down, as the API compares it, so a refused route never reads as kept', () => {
    // 217.7 m was reported once as 218 and shown as 217: one rule now, down.
    const kept = said(route({ outcome: 'kept', closestM: 217.7, planned: null }));
    expect(kept).toContain('At its closest, this route is 217 m from the restricted area.');
    const almost = said(route({ outcome: 'kept', closestM: 249.6, planned: null }));
    expect(almost.join(' ')).not.toContain('250 m');
  });

  it('never confirms the boat keeps the margin when its GPS error is as large', () => {
    const weak = said(route({ gpsAccuracyM: 300, gpsBeyondMargin: true }));
    expect(weak).toContain(
      'Your GPS is not accurate enough to confirm you are keeping this distance. Stay further away.',
    );
    // The line's own distance is still the line's.
    expect(weak).toContain('At its closest, this route is 762 m from the restricted area.');
    expect(said(route({})).join(' ')).not.toMatch(/GPS/);
    // With no route there is nothing to keep, and nothing is said about it.
    const none = said(
      route({
        outcome: 'none',
        path: null,
        distanceKm: null,
        closestM: null,
        gpsBeyondMargin: true,
      }),
    );
    expect(none.join(' ')).not.toMatch(/GPS/);
  });

  it('has every sentence in all ten languages, with its figure kept', () => {
    for (const { code } of SUPPORTED_LOCALES) {
      const t = uiText(code);
      for (const key of SIMULATION_KEYS) {
        const text = t(key, { d: 762 });
        if (code !== 'en') expect(text, `${code} ${key}`).not.toBe(uiText('en')(key, { d: 762 }));
        if (/\{d\}/.test(uiText('en')(key))) expect(text, `${code} ${key}`).toContain('762');
        expect(text).not.toMatch(/[{}]/);
      }
    }
  });
});
