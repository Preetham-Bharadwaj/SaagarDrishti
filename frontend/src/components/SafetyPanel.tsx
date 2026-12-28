'use client';

import type { MarineAlert } from '@saagardrishti/shared';
import type { ReactNode } from 'react';

import { OfficialLinks } from './OfficialLinks';
import {
  SafetyAlerts,
  type AlertFeedStatus,
  type WarningsAbout,
  type WatchControls,
} from './SafetyAlerts';
import { uiText } from '@/lib/i18n';

interface SafetyPanelProps {
  locale: string;
  alerts: MarineAlert[];
  status: AlertFeedStatus;
  checkedAt: string | null;
  watchOpen: boolean;
  onWatchOpenChange: (open: boolean) => void;
  onRetry: () => void;
  controls: WatchControls;
  /** True only when an official international boundary line is loaded. */
  hasOfficialBoundary: boolean;
  /** The state whose coast is looked at, for its own bulletin. */
  coast?: string | null;
  /** Whose warnings these are: a place's, or all of India's while no place is known. */
  about?: WarningsAbout;
  onChoosePlace?: () => void;
  onUseGps?: () => void;
  onEmergency: () => void;
  /** "Tell my family", where the server can keep a trip. */
  family?: ReactNode;
  /** The trip card as a picture. Under the warnings, which come first. */
  picture?: ReactNode;
}

/**
 * Everything about staying safe in one place: the watch, the official
 * warnings as issued, the way back, emergency numbers, and what this app
 * cannot check. No scores; nothing here is behind a fold except the watch's
 * own settings.
 */
export function SafetyPanel({
  locale,
  alerts,
  status,
  checkedAt,
  watchOpen,
  onWatchOpenChange,
  onRetry,
  controls,
  hasOfficialBoundary,
  coast = null,
  about,
  onChoosePlace,
  onUseGps,
  onEmergency,
  family,
  picture,
}: SafetyPanelProps) {
  const t = uiText(locale);
  return (
    <div className="space-y-5">
      <h2 className="text-xl font-bold text-ink">{t('safetyTitle')}</h2>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={controls.onReturnToShore}
          className="flex min-h-16 items-center gap-2 rounded-2xl border border-line bg-surface p-3 text-left text-sm font-semibold text-ink shadow-soft hover:border-ocean"
        >
          <span aria-hidden className="text-2xl">
            ⚓
          </span>
          {t('qaReturnShore')}
        </button>
        <button
          type="button"
          onClick={onEmergency}
          className="flex min-h-16 items-center gap-2 rounded-2xl bg-danger-ink p-3 text-left text-sm font-semibold text-white shadow-soft hover:brightness-110"
        >
          <span aria-hidden className="text-2xl">
            🆘
          </span>
          {t('safetyEmergency')}
        </button>
      </div>

      {family}

      <SafetyAlerts
        variant="panel"
        alerts={alerts}
        status={status}
        checkedAt={checkedAt}
        open={watchOpen}
        onOpenChange={onWatchOpenChange}
        onRetry={onRetry}
        locale={locale}
        controls={controls}
        {...(about ? { about } : {})}
        {...(onChoosePlace ? { onChoosePlace } : {})}
        {...(onUseGps ? { onUseGps } : {})}
      />

      {picture}

      <OfficialLinks state={coast} locale={locale} />

      <section className="space-y-1.5 rounded-2xl bg-surface-2 p-3.5">
        <h3 className="text-sm font-semibold text-ink">{t('safetyCoverage')}</h3>
        {hasOfficialBoundary ? null : <p className="text-sm text-ink">{t('safetyNoBoundary')}</p>}
        <p className="text-sm text-ink">{t('safetyAdvisory')}</p>
      </section>
    </div>
  );
}
