'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  AuthShell,
  ErrorNote,
  authErrorText,
  linkButtonClass,
  readLinkToken,
  useAuthLocale,
} from '@/components/auth/AuthShell';
import { useAuth } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

/** Opened from the confirmation email: confirms the address and signs in. */
export default function VerifyEmailPage() {
  const router = useRouter();
  const { adopt } = useAuth();
  const [locale, setLocale] = useAuthLocale();
  const t = uiText(locale);
  const [error, setError] = useState<unknown>(null);
  // A link works once: StrictMode's second effect run must not spend it again.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    const token = readLinkToken();
    if (!token) {
      setError(new api.ApiRequestError('missing', 400, 'LINK_INVALID'));
      return;
    }
    api
      .verifyEmail(token)
      .then((user) => {
        adopt(user);
        router.replace('/');
      })
      .catch(setError);
  }, [adopt, router]);

  const loginHref = `/login?lang=${encodeURIComponent(locale)}`;

  return (
    <AuthShell locale={locale} onLocaleChange={setLocale}>
      {error ? (
        <div className="space-y-4">
          <ErrorNote>{authErrorText(error, t)}</ErrorNote>
          <Link href={loginHref} className={linkButtonClass}>
            {t('authBackToSignIn')}
          </Link>
        </div>
      ) : (
        <p role="status" className="text-center text-sm text-foam-300/80">
          {t('authVerifying')}
        </p>
      )}
    </AuthShell>
  );
}
