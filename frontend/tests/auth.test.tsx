import { SUPPORTED_LOCALES } from '@saagardrishti/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authErrorText, readLinkToken } from '@/components/auth/AuthShell';
import { AuthProvider } from '@/hooks/useAuth';
import * as api from '@/lib/api';
import { AUTH_KEYS, AUTH_TRANSLATIONS } from '@/lib/i18nAuth';
import { uiText } from '@/lib/i18n';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('next/script', () => ({ default: () => null }));

const { default: LoginPage } = await import('@/app/login/page');

type Route = (url: string, init: RequestInit) => { status: number; body: unknown };
const serve = (route: Route) =>
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { status, body } = route(url, init);
    return new Response(JSON.stringify(body), { status });
  });

beforeEach(() => window.history.replaceState(null, '', '/login'));
afterEach(() => {
  cleanup();
  api.setAuthToken(null);
});

describe('sign-in text', () => {
  it('has every sign-in string in all ten languages', () => {
    for (const { code } of SUPPORTED_LOCALES.filter((entry) => entry.code !== 'en')) {
      const missing = AUTH_KEYS.filter((key) => !AUTH_TRANSLATIONS[code]?.[key]);
      expect(missing, code).toEqual([]);
    }
  });

  it('chooses the message by error code, in the reader language', () => {
    const t = uiText('kn');
    const error = new api.ApiRequestError('Confirm your email first', 403, 'EMAIL_NOT_VERIFIED');
    expect(authErrorText(error, t)).toBe(t('authNotVerified'));
    expect(authErrorText(error, t)).not.toMatch(/Confirm/);
    expect(authErrorText(new api.ApiRequestError('x', 401, 'VALIDATION_ERROR'), t)).toBe(
      t('authWrong'),
    );
  });

  it('takes an email link token off the address bar as it reads it', () => {
    window.history.replaceState(null, '', '/verify-email?lang=hi#token=abc');
    expect(readLinkToken()).toBe('abc');
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?lang=hi');
  });
});

describe('the sign-in page', () => {
  it('ends a sign-up at "check your email", signed out', async () => {
    serve((url) =>
      url.endsWith('/auth/options')
        ? { status: 200, body: { googleClientId: null, emailSignup: true } }
        : { status: 202, body: { status: 'check_email' } },
    );
    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Create one' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ravi' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ravi@example.com' } });
    fireEvent.change(screen.getByLabelText(/Password/), { target: { value: 'long enough' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Check your email')).toBeTruthy();
    expect(screen.getByText(/ravi@example.com/)).toBeTruthy();
    expect(api.loadAuthToken()).toBeNull();
  });

  it('offers to resend the link when the email is not confirmed yet', async () => {
    serve((url) =>
      url.endsWith('/auth/options')
        ? { status: 200, body: { googleClientId: null, emailSignup: true } }
        : {
            status: 403,
            body: { error: { code: 'EMAIL_NOT_VERIFIED', message: 'Confirm your email first' } },
          },
    );
    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );
    fireEvent.change(await screen.findByLabelText('Email'), {
      target: { value: 'ravi@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'whatever' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Confirm/));
    expect(screen.getByRole('button', { name: 'Send the email again' })).toBeTruthy();
  });

  it('says email sign-up is off instead of showing a form that cannot work', async () => {
    serve(() => ({ status: 200, body: { googleClientId: null, emailSignup: false } }));
    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Create one' }));
    await waitFor(() => expect(screen.getByText(/not available yet/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
  });
});
