import { SUPPORTED_LOCALES, type AlertFeedReport, type MarineAlert } from '@saagardrishti/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  alertFeedState,
  SafetyAlerts,
  type AlertFeedStatus,
  type WatchControls,
} from '@/components/SafetyAlerts';
import { uiText } from '@/lib/i18n';

afterEach(cleanup);

const en = uiText('en');

const controls = {
  watch: {
    running: false,
    state: 'stopped',
    result: null,
    checking: false,
    failed: false,
    start: vi.fn(),
    stop: vi.fn(),
    checkNow: vi.fn(),
    acknowledge: vi.fn(),
  },
  manualLabel: null,
  accuracyMetres: null,
  locationProblem: null,
  speaking: false,
  onSpeakingChange: vi.fn(),
  onAskWhy: vi.fn(),
  onReturnToShore: vi.fn(),
} satisfies WatchControls;

const cyclone: MarineAlert = {
  id: 'a1',
  kind: 'cyclone',
  severity: 'severe',
  headline: 'Simulated cyclone warning',
  description: null,
  areas: ['Test district'],
  issuedBy: 'Test issuer',
  issuedAt: null,
  effectiveFrom: null,
  expiresAt: null,
  polygon: null,
  centroid: null,
  sourceId: 'test',
  sourceUrl: null,
};

const show = (status: AlertFeedStatus, alerts: MarineAlert[] = [], locale = 'en'): string =>
  render(
    <SafetyAlerts
      alerts={alerts}
      status={status}
      checkedAt="2026-01-01T06:00:00Z"
      open={false}
      onOpenChange={vi.fn()}
      onRetry={vi.fn()}
      locale={locale}
      controls={controls}
    />,
  ).container.textContent ?? '';

const report = (status: AlertFeedReport['status']): AlertFeedReport => ({
  status,
  checkedAt: '2026-01-01T06:00:00Z',
  coverage: { retrieved: 10, valid: 9, rejected: 1, unresolved: 0, gap: false },
});

describe('the warnings banner', () => {
  it('says "none" only for a feed that was read in full', () => {
    expect(alertFeedState(report('checked'), 0)).toBe('ok');
    expect(show('ok')).toContain(en('alertsNone'));
  });

  it.each(['partial', 'stale', 'unavailable'] as const)(
    'never turns a feed that is %s into "none"',
    (status) => {
      const text = show(alertFeedState(report(status), 0));
      expect(text).not.toContain(en('alertsNone'));
      expect(text.length).toBeGreaterThan(40);
    },
  );

  it('announces a feed that could not be read, and offers to try again', () => {
    show('unavailable');
    expect(screen.getByRole('alert').textContent).toContain(en('alertsUnavailable'));
    expect(screen.getByRole('button', { name: en('tryAgain') })).toBeTruthy();
  });

  it('shows the warnings it has and says that some may be missing', () => {
    const text = show('partial', [cyclone]);
    expect(text).toContain(cyclone.headline);
    expect(text).toContain(en('alertsPartial'));
  });
});

describe('in each language', () => {
  it.each(SUPPORTED_LOCALES.filter(({ code }) => code !== 'en').map(({ code }) => code))(
    '%s: a warning and an unread feed are said in that language',
    (locale) => {
      const t = uiText(locale);
      const warned = show('partial', [cyclone], locale);
      expect(warned).toContain(t('kindCyclone'));
      expect(warned).toContain(t('severitySevere'));
      expect(warned).toContain(t('alertsPartial'));
      // The issuer's headline is quoted, never translated by us.
      expect(warned).toContain(cyclone.headline);
      cleanup();
      expect(show('unavailable', [], locale)).toContain(t('alertsUnavailable'));
      for (const key of ['kindCyclone', 'alertsPartial', 'alertsUnavailable'] as const) {
        expect(t(key), key).not.toBe(en(key));
      }
    },
  );
});
