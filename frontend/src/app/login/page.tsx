'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import {
  AuthShell,
  ErrorNote,
  InfoNote,
  authErrorText,
  inputClass,
  linkButtonClass,
  primaryButtonClass,
  useAuthLocale,
} from '@/components/auth/AuthShell';
import { GoogleButton } from '@/components/auth/GoogleButton';
import { useAuth } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { uiText } from '@/lib/i18n';

/**
 * Sign in, sign up, and "forgot password", on one page.
 *
 * A password sign-up ends at "check your email": the account exists only once
 * the link in it is opened (/verify-email). Google sign-in needs no email,
 * because Google has already confirmed the address.
 */
type Mode = 'signin' | 'signup' | 'checkEmail' | 'forgot' | 'forgotSent';

export default function LoginPage() {
  const router = useRouter();
  const { user, isLoading, signIn, signUp, adopt } = useAuth();
  const [locale, setLocale] = useAuthLocale();
  const t = uiText(locale);

  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [options, setOptions] = useState<api.AuthOptions | null>(null);

  useEffect(() => {
    if (!isLoading && user) {
      router.replace('/');
    }
  }, [isLoading, user, router]);

  useEffect(() => {
    api
      .fetchAuthOptions()
      .then(setOptions)
      .catch(() => setOptions({ googleClientId: null, emailSignup: true }));
  }, []);

  function go(next: Mode): void {
    setMode(next);
    setError(null);
    setNotice(null);
    setUnverified(false);
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setError(null);
    setNotice(null);
    setIsBusy(true);
    try {
      await action();
    } catch (caught) {
      setUnverified(caught instanceof api.ApiRequestError && caught.code === 'EMAIL_NOT_VERIFIED');
      setError(authErrorText(caught, t));
    } finally {
      setIsBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void run(async () => {
      if (mode === 'signin') {
        await signIn(email, password);
        router.replace('/');
      } else if (mode === 'signup') {
        await signUp({ email, password, displayName, locale });
        setPassword('');
        go('checkEmail');
      } else if (mode === 'forgot') {
        await api.forgotPassword(email);
        go('forgotSent');
      }
    });
  }

  const resend = (): void => {
    void run(async () => {
      await api.resendVerification(email);
      setUnverified(false);
      setNotice(t('authResent'));
    });
  };

  const onGoogle = useCallback(
    (credential: string) => {
      setError(null);
      setNotice(null);
      setIsBusy(true);
      api
        .googleSignIn(credential, locale)
        .then((signedIn) => {
          adopt(signedIn);
          router.replace('/');
        })
        .catch((caught: unknown) => {
          setError(
            caught instanceof api.ApiRequestError && caught.status === 401
              ? t('authGoogleFailed')
              : authErrorText(caught, t),
          );
        })
        .finally(() => setIsBusy(false));
    },
    [adopt, locale, router, t],
  );

  const emailField = (
    <label className="block">
      <span className="mb-1 block text-xs text-foam-300/70">{t('authEmail')}</span>
      <input
        type="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        required
        autoComplete="email"
        className={inputClass}
      />
    </label>
  );

  const google =
    options?.googleClientId && (mode === 'signin' || mode === 'signup') ? (
      <>
        <GoogleButton clientId={options.googleClientId} locale={locale} onCredential={onGoogle} />
        <div className="my-4 flex items-center gap-3 text-[11px] text-foam-300/50">
          <span className="h-px flex-1 bg-abyss-700" />
          {t('authOr')}
          <span className="h-px flex-1 bg-abyss-700" />
        </div>
      </>
    ) : null;

  const errorBox = error ? (
    <ErrorNote>
      {error}
      {unverified ? (
        <>
          {' '}
          <button type="button" onClick={resend} disabled={isBusy} className="underline">
            {t('authResend')}
          </button>
        </>
      ) : null}
    </ErrorNote>
  ) : null;

  if (mode === 'checkEmail' || mode === 'forgotSent') {
    return (
      <AuthShell locale={locale} onLocaleChange={setLocale}>
        <h1 className="text-xl font-semibold tracking-tight">{t('authCheckEmailTitle')}</h1>
        <p className="mt-2 mb-6 text-sm text-foam-300/80">{t('authCheckEmailBody', { email })}</p>
        <div className="space-y-3">
          {notice ? <InfoNote>{notice}</InfoNote> : null}
          {errorBox}
          {mode === 'checkEmail' ? (
            <button type="button" onClick={resend} disabled={isBusy} className={primaryButtonClass}>
              {isBusy ? t('authWorking') : t('authResend')}
            </button>
          ) : null}
          <button type="button" onClick={() => go('signin')} className={linkButtonClass}>
            {t('authBackToSignIn')}
          </button>
        </div>
      </AuthShell>
    );
  }

  const title =
    mode === 'signin'
      ? t('authSignInTitle')
      : mode === 'signup'
        ? t('authSignUpTitle')
        : t('authForgotTitle');
  const hint =
    mode === 'signin'
      ? t('authSignInHint')
      : mode === 'signup'
        ? t('authSignUpHint')
        : t('authForgotHint');
  const emailOff = options !== null && !options.emailSignup;

  return (
    <AuthShell locale={locale} onLocaleChange={setLocale}>
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-1 mb-6 text-sm text-foam-300/70">{hint}</p>

      {google}

      {mode === 'signup' && emailOff ? (
        <InfoNote>{t('authEmailOff')}</InfoNote>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'signup' ? (
            <label className="block">
              <span className="mb-1 block text-xs text-foam-300/70">{t('authName')}</span>
              <input
                type="text"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                maxLength={80}
                autoComplete="name"
                className={inputClass}
              />
            </label>
          ) : null}

          {emailField}

          {mode !== 'forgot' ? (
            <label className="block">
              <span className="mb-1 block text-xs text-foam-300/70">
                {mode === 'signup' ? t('authPasswordNew') : t('authPassword')}
              </span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={mode === 'signup' ? 8 : 1}
                maxLength={72}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                className={inputClass}
              />
            </label>
          ) : null}

          {errorBox}

          <button type="submit" disabled={isBusy} className={primaryButtonClass}>
            {isBusy
              ? t('authWorking')
              : mode === 'signin'
                ? t('authSignInButton')
                : mode === 'signup'
                  ? t('authSignUpButton')
                  : t('authSendLink')}
          </button>

          {mode === 'signin' && !emailOff ? (
            <div className="text-right text-xs">
              <button type="button" onClick={() => go('forgot')} className={linkButtonClass}>
                {t('authForgot')}
              </button>
            </div>
          ) : null}
        </form>
      )}

      <p className="mt-4 text-center text-xs text-foam-300/60">
        {mode === 'forgot' ? (
          <button type="button" onClick={() => go('signin')} className={linkButtonClass}>
            {t('authBackToSignIn')}
          </button>
        ) : (
          <>
            {mode === 'signin' ? t('authNoAccount') : t('authHaveAccount')}{' '}
            <button
              type="button"
              onClick={() => go(mode === 'signin' ? 'signup' : 'signin')}
              className={linkButtonClass}
            >
              {mode === 'signin' ? t('authCreateOne') : t('authSignInButton')}
            </button>
          </>
        )}
      </p>

      <p className="mt-6 text-center text-[11px] text-foam-300/40">{t('authNoAccountNeeded')}</p>
    </AuthShell>
  );
}
