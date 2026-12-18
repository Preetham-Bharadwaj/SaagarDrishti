'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import {
  AuthShell,
  ErrorNote,
  authErrorText,
  inputClass,
  linkButtonClass,
  primaryButtonClass,
  readLinkToken,
  useAuthLocale,
} from '@/components/auth/AuthShell';
import { useAuth } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

/** Opened from the reset email: choose a new password, then signed in. */
export default function ResetPasswordPage() {
  const router = useRouter();
  const { adopt } = useAuth();
  const [locale, setLocale] = useAuthLocale();
  const t = uiText(locale);
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [isBusy, setIsBusy] = useState(false);

  const started = useRef(false);

  // Kept in memory only, once taken off the address bar. Read once: on
  // StrictMode's second run the address bar is already clean.
  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    const found = readLinkToken();
    if (found) {
      setToken(found);
    } else {
      setError(new api.ApiRequestError('missing', 400, 'LINK_INVALID'));
    }
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!token) {
      return;
    }
    setError(null);
    setIsBusy(true);
    api
      .resetPassword(token, password)
      .then((user) => {
        adopt(user);
        router.replace('/');
      })
      .catch(setError)
      .finally(() => setIsBusy(false));
  }

  const loginHref = `/login?lang=${encodeURIComponent(locale)}`;

  return (
    <AuthShell locale={locale} onLocaleChange={setLocale}>
      <h1 className="text-xl font-semibold tracking-tight">{t('authNewPasswordTitle')}</h1>
      <p className="mt-1 mb-6 text-sm text-foam-300/70">{t('authNewPasswordHint')}</p>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-xs text-foam-300/70">{t('authPasswordNew')}</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            minLength={8}
            maxLength={72}
            autoComplete="new-password"
            disabled={!token}
            className={inputClass}
          />
        </label>
        {error ? <ErrorNote>{authErrorText(error, t)}</ErrorNote> : null}
        <button type="submit" disabled={isBusy || !token} className={primaryButtonClass}>
          {isBusy ? t('authWorking') : t('authSavePassword')}
        </button>
      </form>
      <p className="mt-4 text-center text-xs">
        <Link href={loginHref} className={linkButtonClass}>
          {t('authBackToSignIn')}
        </Link>
      </p>
    </AuthShell>
  );
}
