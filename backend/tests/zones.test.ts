import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/pool', () => ({ query: vi.fn() }));

import { warningFor, type ZoneRow } from '../src/services/zoneService';

const eez = (boundaryKm: number, inside = true): ZoneRow => ({
  id: 'eez',
  name: 'Indian Exclusive Economic Zone',
  kind: 'eez',
  authority: null,
  description: null,
  official: false,
  inside,
  boundary_km: boundaryKm,
});

describe('EEZ outer-limit warning', () => {
  it('does not warn a boat in harbour, where the polygon edge is the coastline', () => {
    // New Mangalore Port measured 0.9 km to the EEZ ring: its landward side.
    expect(warningFor(eez(0.9), true)).toBeNull();
  });

  it('still warns offshore, outside territorial waters, near the outer limit', () => {
    expect(warningFor(eez(5), false)).toMatch(/approximate line for the limit/);
  });

  it('still warns outside our approximate EEZ, without claiming a crossing', () => {
    expect(warningFor(eez(5, false), true)).toMatch(/cannot tell which side/);
  });
});
