'use client';

import type { GeolocationStatus } from '@/hooks/useGeolocation';
import { uiText } from '@/lib/i18n';
import { LanguageSelect } from './LanguageSelect';
import { UserMenu } from './UserMenu';

interface HeaderProps {
  locale: string;
  onLocaleChange: (locale: string) => void;
  languageDisabledReason: string | null;
  locationStatus: GeolocationStatus;
  onRequestLocation: () => void;
  /** Distinct official warnings in force; null while the feed is unread or unavailable. */
  warningCount: number | null;
  warningCritical: boolean;
  onOpenWarnings: () => void;
}

/**
 * A compact header for fishermen: who we are, where you are, what is warned,
 * which language, and who is signed in. Connection and database diagnostics
 * live on the dashboard, not here.
 */
export function Header({
  locale,
  onLocaleChange,
  languageDisabledReason,
  locationStatus,
  onRequestLocation,
  warningCount,
  warningCritical,
  onOpenWarnings,
}: HeaderProps) {
  const t = uiText(locale);
  const located = locationStatus === 'granted' || locationStatus === 'manual';

  return (
    <header className="relative z-[2000] flex shrink-0 items-center justify-between gap-2 border-b border-abyss-800 bg-abyss-900/80 px-3 py-2 backdrop-blur sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-signal-teal text-abyss-950"
          aria-hidden
        >
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M2 17c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2" strokeLinecap="round" />
            <path d="M2 12c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2" strokeLinecap="round" />
            <path d="M12 3v6M9 6l3-3 3 3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        {/* A phone has room for the sign but not the name, beside the controls. */}
        <h1 className="truncate text-lg font-semibold tracking-tight max-sm:sr-only">
          Saagar<span className="text-signal-teal">Drishti</span>
        </h1>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onRequestLocation}
          disabled={locationStatus === 'locating'}
          aria-label={t('myLocation')}
          title={t('myLocation')}
          className={`flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-sm transition disabled:cursor-wait ${
            located
              ? 'border-signal-teal/60 bg-signal-teal/15 text-signal-teal'
              : 'border-abyss-700 bg-abyss-900 text-foam-100 hover:border-signal-teal/60'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className={`h-5 w-5 ${locationStatus === 'locating' ? 'animate-pulse' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <circle cx="12" cy="12" r="3.5" fill={located ? 'currentColor' : 'none'} />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" strokeLinecap="round" />
            <circle cx="12" cy="12" r="7.5" />
          </svg>
          <span className="hidden md:inline">
            {locationStatus === 'locating' ? t('locating') : t('myLocation')}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenWarnings}
          aria-label={
            warningCount === null ? t('notifications') : `${t('notifications')}: ${warningCount}`
          }
          title={t('notifications')}
          className="relative flex h-11 w-11 items-center justify-center rounded-xl border border-abyss-700 bg-abyss-900 text-foam-100 transition hover:border-signal-teal/60"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <path
              d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9Z"
              strokeLinejoin="round"
            />
            <path d="M10 20a2 2 0 0 0 4 0" strokeLinecap="round" />
          </svg>
          {warningCount !== null && warningCount > 0 ? (
            <span
              className={`absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold text-abyss-950 ${
                warningCritical ? 'bg-signal-coral' : 'bg-signal-amber'
              }`}
            >
              {warningCount}
            </span>
          ) : null}
        </button>

        <LanguageSelect
          value={locale}
          onChange={onLocaleChange}
          disabledReason={languageDisabledReason}
        />
        <UserMenu locale={locale} />
      </div>
    </header>
  );
}
