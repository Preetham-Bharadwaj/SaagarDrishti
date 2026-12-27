'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { uiText } from '@/lib/i18n';
import { useAuth } from '@/hooks/useAuth';

export function UserMenu({ locale = 'en' }: { locale?: string }) {
  const t = uiText(locale);
  const { user, isLoading, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  /*
   * Close on an outside click via a document listener rather than a
   * `fixed inset-0` overlay.
   *
   * The header uses `backdrop-blur`, and an element with backdrop-filter
   * becomes the containing block for fixed-position descendants — so that
   * overlay covered the header box instead of the viewport, and sat over the
   * menu's own items. `pointerdown` also fires before `click`, so the menu
   * closes before a stray click lands anywhere else.
   */
  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: PointerEvent): void {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (isLoading) {
    return <span className="text-xs text-foam-300/40">…</span>;
  }

  if (!user) {
    return (
      <Link
        href={`/login?lang=${encodeURIComponent(locale)}`}
        aria-label={t('signIn')}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-sm font-medium whitespace-nowrap text-ink transition hover:border-ocean hover:text-ocean max-lg:min-w-10 max-lg:border-transparent max-lg:px-2"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" strokeLinecap="round" />
        </svg>
        {/* A phone keeps the room for the place name; the icon says it. */}
        <span className="max-sm:hidden">{t('signIn')}</span>
      </Link>
    );
  }

  const initial = user.displayName.trim().charAt(0).toUpperCase() || '?';

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((previous) => !previous)}
        className="flex h-11 w-11 items-center justify-center rounded-full bg-signal-teal max-lg:h-8 max-lg:w-8 text-xs font-semibold text-abyss-950 transition hover:brightness-110"
        title={user.displayName}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {initial}
      </button>

      {open ? (
        <>
          {/* Leaflet's panes run to z-index 600, so the menu must clear them. */}
          <div className="absolute right-0 z-[2000] mt-2 w-56 rounded-xl border border-abyss-700 bg-abyss-900 p-1.5 shadow-xl">
            <div className="border-b border-abyss-800 px-2.5 py-2">
              <p className="truncate text-sm text-foam-100">{user.displayName}</p>
              <p className="truncate text-[11px] text-foam-300/50">{user.email}</p>
            </div>
            <Link
              href="/dashboard"
              onClick={() => setOpen(false)}
              className="flex min-h-11 items-center rounded-lg px-2.5 text-sm text-foam-300 transition hover:bg-abyss-800 hover:text-foam-100"
            >
              {t('dashboardHistory')}
            </Link>
            <button
              type="button"
              onClick={() => {
                signOut();
                setOpen(false);
              }}
              className="block min-h-11 w-full rounded-lg px-2.5 text-left text-sm text-signal-coral transition hover:bg-abyss-800"
            >
              {t('signOut')}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
