import { routeStatusLabel, type RouteAssessment, type RouteOption } from '@saagardrishti/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RouteCards } from '@/components/RouteCards';
import type { RoutePlanner } from '@/hooks/useRoutePlanner';
import { uiText } from '@/lib/i18n';

afterEach(cleanup);

const t = uiText('en');

const option = (id: string, status: RouteOption['status'], drawn: boolean) =>
  ({
    id,
    destination: {
      type: 'harbour',
      id,
      name: `Harbour ${id}`,
      state: 'Test',
      point: { latitude: 12.9, longitude: 74.8 },
      straightLineKm: 20,
      home: false,
    },
    strategy: 'shortest',
    status,
    plan: drawn
      ? { totalDistanceKm: 24, estimatedHours: null, assumedSpeedKmh: null, avoided: [] }
      : null,
    reasons: [],
    limitations: [],
    samples: [],
    coverage: 0,
    worst: { level: 'unknown', waveM: null, swellM: null, windKmh: null, gustKmh: null },
    exposure: null,
    warnings: [],
  }) as unknown as RouteOption;

const cards = (options: RouteOption[]) => {
  const assessment = {
    requestId: 'r1',
    assessedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    mode: 'outbound',
    options,
    selectedId: null,
    selection: { code: 'se_none' },
    limitations: [],
  } as unknown as RouteAssessment;
  const planner = {
    assessment,
    chosen: options[0],
    trigger: null,
    update: null,
    loading: false,
    problem: null,
    departures: null,
    home: null,
    saved: false,
    speedKmh: null,
    choose: vi.fn(),
  } as unknown as RoutePlanner;
  return render(
    <RouteCards
      planner={planner}
      watching={false}
      onOpenWatch={vi.fn()}
      onShowOnMap={vi.fn()}
      locale="en"
    />,
  ).container;
};

describe('route cards', () => {
  const doubtful = option('a', 'insufficient_evidence', true);
  const closed = option('b', 'excluded', false);

  it('say what is missing in words, and keep the disclaimer in view', () => {
    const card = cards([doubtful, closed]);
    // Folded: the verdict and the disclaimer. The figures are one tap away.
    expect(card.textContent).toContain(routeStatusLabel('insufficient_evidence', 'en'));
    expect(card.textContent).toContain(t('safetyDisclaimer'));
    expect(card.textContent).not.toContain(t('routeSpeed'));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('viewDetails')) }));
    const text = card.textContent ?? '';
    expect(text).toContain(t('routeNoForecast'));
    expect(text).toContain(t('safetyDisclaimer'));
    expect(text).not.toContain(t('routeWhy'));
  });

  it('list an excluded option with its status and no way to draw it', () => {
    cards([doubtful, closed]);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('viewDetails')) }));
    fireEvent.click(screen.getByRole('button', { name: /options|compare/i }));
    expect(document.body.textContent).toContain(routeStatusLabel('excluded', 'en'));
    expect(screen.queryByRole('button', { name: t('routeShow') })).toBeNull();
  });
});
