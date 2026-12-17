'use client';

import { SUPPORTED_LOCALES } from '@saagardrishti/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';

import { useAuth } from '@/hooks/useAuth';

type Mode = 'signin' | 'signup';

export default function LoginPage() {
  const router = useRouter();
  const { user, isLoading, signIn, signUp } = useAuth();

  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  // Already signed in? Nothing to do here.
  useEffect(() => {
    if (!isLoading && user) {
      router.replace('/');
    }
  }, [isLoading, user, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setIsBusy(true);

    try {
      if (mode === 'signin') {
        await signIn(email, password);
      } else {
        await signUp({ email, password, displayName });
      }
      router.replace('/');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between border-b border-abyss-800 bg-abyss-900/60 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-3">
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
          <span className="text-base font-semibold tracking-tight">
            Saagar<span className="text-signal-teal">Drishti</span>
          </span>
        </Link>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-full border border-abyss-700 bg-abyss-900 px-3 text-xs text-foam-300 transition hover:border-signal-teal/50 hover:text-signal-teal"
        >
          Continue without an account
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm">
          <h1 className="text-xl font-semibold tracking-tight">
            {mode === 'signin' ? 'Sign in' : 'Create an account'}
          </h1>
          <p className="mt-1 mb-6 text-sm text-foam-300/70">
            {mode === 'signin'
              ? 'Your conversations and history stay private to you.'
              : 'Keeps your chat history and preferred language across devices.'}
          </p>

          <form onSubmit={handleSubmit} className="space-y-3">
            {mode === 'signup' ? (
              <label className="block">
                <span className="mb-1 block text-xs text-foam-300/70">Name</span>
                <input
                  type="text"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  required
                  maxLength={80}
                  autoComplete="name"
                  className="w-full rounded-xl border border-abyss-700 bg-abyss-950 px-3.5 py-2.5 text-sm text-foam-100 placeholder:text-foam-300/40 focus:border-signal-teal/60 focus:ring-1 focus:ring-signal-teal/40 focus:outline-none"
                />
              </label>
            ) : null}

            <label className="block">
              <span className="mb-1 block text-xs text-foam-300/70">Email</span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="email"
                className="w-full rounded-xl border border-abyss-700 bg-abyss-950 px-3.5 py-2.5 text-sm text-foam-100 placeholder:text-foam-300/40 focus:border-signal-teal/60 focus:ring-1 focus:ring-signal-teal/40 focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-xs text-foam-300/70">
                Password{mode === 'signup' ? ' (at least 8 characters)' : ''}
              </span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={mode === 'signup' ? 8 : 1}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                className="w-full rounded-xl border border-abyss-700 bg-abyss-950 px-3.5 py-2.5 text-sm text-foam-100 placeholder:text-foam-300/40 focus:border-signal-teal/60 focus:ring-1 focus:ring-signal-teal/40 focus:outline-none"
              />
            </label>

            {error ? (
              <p className="rounded-lg border border-signal-coral/30 bg-signal-coral/10 px-3 py-2 text-xs text-signal-coral">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={isBusy}
              className="w-full rounded-xl bg-signal-teal py-2.5 text-sm font-medium text-abyss-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isBusy ? 'Working…' : mode === 'signin' ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <p className="mt-4 text-center text-xs text-foam-300/60">
            {mode === 'signin' ? "Don't have an account?" : 'Already have one?'}{' '}
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'signin' ? 'signup' : 'signin');
                setError(null);
              }}
              className="min-h-11 px-1 text-signal-teal transition hover:brightness-125"
            >
              {mode === 'signin' ? 'Create one' : 'Sign in'}
            </button>
          </p>

          <p className="mt-6 text-center text-[11px] text-foam-300/40">
            You can use SaagarDrishti without an account. Signing in only saves your history and
            language ({SUPPORTED_LOCALES.length} supported).
          </p>
        </div>
      </main>
    </div>
  );
}
