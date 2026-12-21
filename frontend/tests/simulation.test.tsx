import type { SimulationFrame } from '@saagardrishti/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { FrameReading } from '@/components/SimulationView';

/** The development-only simulation page: what it says about one step of the boat. */

const frame = (nearest: Partial<NonNullable<SimulationFrame['nearest']>>): SimulationFrame => ({
  minute: 0,
  position: { latitude: 9, longitude: 79 },
  accuracyM: 15,
  checked: true,
  nearest: {
    name: 'TEST AREA',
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
});
