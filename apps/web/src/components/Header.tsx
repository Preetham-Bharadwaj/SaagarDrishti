'use client';

import type { HealthResponse } from '@saagardrishti/shared';
import Link from 'next/link';

import { uiText } from '@/lib/i18n';
import { LanguageSelect } from './LanguageSelect';
import { StatusBadge, type ConnectionState } from './StatusBadge';
import { UserMenu } from './UserMenu';

interface HeaderProps {
  connection: ConnectionState;
  health: HealthResponse | null;
  locale: string;
  onLocaleChange: (locale: string) => void;
  languageDisabledReason: string | null;
}

export function Header({
  connection,
  health,
  locale,
  onLocaleChange,
  languageDisabledReason,
}: HeaderProps) {
  const t = uiText(locale);
  return (
    <header className="relative z-[2000] flex shrink-0 items-center justify-between gap-4 border-b border-abyss-800 bg-abyss-900/60 px-4 py-3 backdrop-blur sm:px-6">
      <div className="flex items-center gap-3">
        <span
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-signal-teal text-abyss-950"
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
        <div className="leading-tight">
          <h1 className="text-base font-semibold tracking-tight sm:text-lg">
            Saagar<span className="text-signal-teal">Drishti</span>
          </h1>
          <p className="hidden text-xs text-foam-300/70 sm:block">{t('tagline')}</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <LanguageSelect
          value={locale}
          onChange={onLocaleChange}
          disabledReason={languageDisabledReason}
        />
        <Link
          href="/dashboard"
          className="hidden rounded-full border border-abyss-700 bg-abyss-900 px-2.5 py-1 text-xs text-foam-300 transition hover:border-signal-teal/50 hover:text-signal-teal lg:inline-flex"
        >
          {t('tabDashboard')}
        </Link>
        <StatusBadge state={connection} health={health} locale={locale} />
        <UserMenu locale={locale} />
      </div>
    </header>
  );
}
