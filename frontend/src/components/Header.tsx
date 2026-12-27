'use client';

import type { GeolocationStatus } from '@/hooks/useGeolocation';
import { uiText } from '@/lib/i18n';
import { LanguageSelect } from './LanguageSelect';
import { NetDot, type NetState } from './OfflineStrip';
import { UserMenu } from './UserMenu';

interface HeaderProps {
  locale: string;
  onLocaleChange: (locale: string) => void;
  englishOnly: boolean;
  locationStatus: GeolocationStatus;
  /** Where the answers are for, in words ("Leaving from Chennai Port"). */
  locationLabel: string;
  /** The same for a narrow phone ("Chennai Port"). */
  locationShort?: string;
  onOpenLocation: () => void;
  /** Distinct official warnings in force; null while the feed is unread or unavailable. */
  warningCount: number | null;
  warningCritical: boolean;
  onOpenWarnings: () => void;
  /** How the connection stands. Left out where nobody watches it. */
  net?: NetState | null;
}

function Logo() {
  return (
    // On a narrow phone the place matters more than the sign: it goes first.
    <span
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-ocean text-white max-sm:hidden"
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
  );
}

/**
 * Brand, where the answers are for, language, warnings and account. The
 * place is said in words; exact coordinates stay in an answer's Details.
 */
export function Header({
  locale,
  onLocaleChange,
  englishOnly,
  locationStatus,
  locationLabel,
  locationShort = locationLabel,
  onOpenLocation,
  warningCount,
  warningCritical,
  onOpenWarnings,
  net = null,
}: HeaderProps) {
  const t = uiText(locale);
  const located = locationStatus === 'granted' || locationStatus === 'manual';

  return (
    <header className="relative z-[2000] flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2 max-lg:gap-1 max-lg:border-transparent max-lg:px-2 max-lg:py-1 max-lg:shadow-soft sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <Logo />
        {/* A phone has room for the sign but not the name, beside the controls. */}
        <h1 className="truncate text-lg font-bold tracking-tight text-ink max-md:sr-only">
          Saagar<span className="text-ocean">Drishti</span>
        </h1>
        <button
          type="button"
          onClick={onOpenLocation}
          aria-label={`${t('locDialogTitle')} — ${locationLabel}`}
          // On a phone it is plain words with a pin, as a title is, not one more box.
          className={`flex min-h-11 min-w-0 items-center sm:ml-1 gap-1.5 rounded-full border px-3 text-sm font-medium transition max-lg:border-transparent max-lg:bg-transparent max-lg:px-2 max-lg:text-[15px] max-lg:font-semibold ${
            located
              ? 'border-ocean/30 bg-ocean-soft text-ocean-dark hover:border-ocean'
              : 'border-caution/50 bg-caution-soft text-caution-ink hover:border-caution'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className={`h-4.5 w-4.5 shrink-0 ${locationStatus === 'locating' ? 'animate-pulse' : ''}`}
            fill={located ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z" />
            <circle cx="12" cy="9.5" r="2.5" fill={located ? 'white' : 'none'} />
          </svg>
          <span className="truncate max-sm:hidden">{locationLabel}</span>
          <span className="truncate text-left sm:hidden">{locationShort}</span>
          <span aria-hidden className="text-xs">
            ▾
          </span>
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 max-lg:gap-0 sm:gap-2">
        {net ? <NetDot state={net} locale={locale} /> : null}
        <LanguageSelect value={locale} onChange={onLocaleChange} englishOnly={englishOnly} />
        <button
          type="button"
          onClick={onOpenWarnings}
          aria-label={
            warningCount === null || warningCount === 0
              ? t('notifications')
              : `${t('notifications')}: ${warningCount}`
          }
          title={t('notifications')}
          className="relative flex h-11 w-11 items-center justify-center rounded-full text-ink transition hover:bg-surface-2 max-lg:w-10"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-5.5 w-5.5"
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
              className={`absolute top-0.5 right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold text-white ${
                warningCritical ? 'bg-danger' : 'bg-caution-ink'
              }`}
            >
              {warningCount}
            </span>
          ) : null}
        </button>
        <UserMenu locale={locale} />
      </div>
    </header>
  );
}
