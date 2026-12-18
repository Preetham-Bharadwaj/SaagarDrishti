'use client';

import { SUPPORTED_LOCALES } from '@saagardrishti/shared';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';

import { LanguageSelect } from '@/components/LanguageSelect';
import { ApiRequestError } from '@/lib/api';
import { uiText, type Translate, type UiKey } from '@/lib/i18n';

/**
 * The frame shared by the sign-in, confirm-email and new-password pages, and
 * the language they are shown in.
 */

/**
 * The language comes from `?lang=`, which the app's sign-in link and every
 * email link carry. Read after the first render, not during it, so the server
 * and the browser render the same thing first.
 */
export function useAuthLocale(): [string, (locale: string) => void] {
  const [locale, setLocale] = useState('en');
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('lang');
    if (asked && SUPPORTED_LOCALES.some((entry) => entry.code === asked)) {
      setLocale(asked);
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return [locale, setLocale];
}

/** The token from an email link: after `#`, so it never reached a server log. */
export function readLinkToken(): string | null {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  // Taken off the address bar at once: not left in history or a screenshot.
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return token;
}

/** A message in the reader's language, chosen by the error's code. */
export function authErrorText(error: unknown, t: Translate): string {
  if (!(error instanceof ApiRequestError)) {
    return t('authFailed');
  }
  const byCode: Record<string, UiKey> = {
    NETWORK_ERROR: 'offlineNotice',
    EMAIL_NOT_VERIFIED: 'authNotVerified',
    NOT_CONFIGURED: 'authEmailOff',
    LINK_INVALID: 'authLinkInvalid',
    SIGNUP_CONFLICT: 'authSignupConflict',
    ACCOUNT_EXISTS: 'authAccountExists',
    RATE_LIMITED: 'authTooMany',
  };
  const key = byCode[error.code] ?? (error.status === 401 ? 'authWrong' : 'authFailed');
  return t(key);
}

export const inputClass =
  'w-full rounded-xl border border-abyss-700 bg-abyss-950 px-3.5 py-2.5 text-sm text-foam-100 placeholder:text-foam-300/40 focus:border-signal-teal/60 focus:ring-1 focus:ring-signal-teal/40 focus:outline-none';
export const primaryButtonClass =
  'min-h-11 w-full rounded-xl bg-signal-teal py-2.5 text-sm font-medium text-abyss-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';
export const linkButtonClass =
  'min-h-11 px-1 text-signal-teal transition hover:brightness-125 disabled:opacity-50';

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-lg border border-signal-coral/30 bg-signal-coral/10 px-3 py-2 text-xs text-signal-coral"
    >
      {children}
    </p>
  );
}

export function InfoNote({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="rounded-lg border border-signal-teal/30 bg-signal-teal/10 px-3 py-2 text-xs text-foam-100"
    >
      {children}
    </p>
  );
}

export function AuthShell({
  locale,
  onLocaleChange,
  children,
}: {
  locale: string;
  onLocaleChange: (locale: string) => void;
  children: ReactNode;
}) {
  const t = uiText(locale);
  const home = '/';
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between gap-2 border-b border-abyss-800 bg-abyss-900/60 px-4 py-3 sm:px-6">
        <Link href={home} className="flex items-center gap-3">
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
          <span className="text-base font-semibold tracking-tight max-sm:sr-only">
            Saagar<span className="text-signal-teal">Drishti</span>
          </span>
        </Link>
        <div className="flex min-w-0 items-center gap-2">
          <LanguageSelect value={locale} onChange={onLocaleChange} disabledReason={null} />
          <Link
            href={home}
            className="inline-flex min-h-11 max-w-36 items-center rounded-2xl border border-abyss-700 bg-abyss-900 px-3 py-1 text-center text-xs leading-tight text-foam-300 transition hover:border-signal-teal/50 hover:text-signal-teal sm:max-w-none sm:rounded-full"
          >
            {t('authContinueWithout')}
          </Link>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
