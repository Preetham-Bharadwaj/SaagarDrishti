'use client';

import { useRef, type ReactNode } from 'react';

import { uiText, type UiKey } from '@/lib/i18n';

export type Panel = 'ask' | 'community' | 'safety';
export type SheetState = 'collapsed' | 'half' | 'full';
export type NavTarget = Panel | 'map';

const NAV: Array<{ id: NavTarget; label: UiKey; icon: ReactNode }> = [
  {
    id: 'ask',
    label: 'navAsk',
    icon: <path d="M4 5h16v11H8l-4 4V5Z" strokeLinejoin="round" />,
  },
  {
    id: 'map',
    label: 'navMap',
    icon: (
      <>
        <path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2V6Z" strokeLinejoin="round" />
        <path d="M9 4v14M15 6v14" />
      </>
    ),
  },
  {
    id: 'community',
    label: 'navCommunity',
    icon: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path
          d="M3 19a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M18 19a5 5 0 0 0-3-4.6"
          strokeLinecap="round"
        />
      </>
    ),
  },
  {
    id: 'safety',
    label: 'navSafety',
    icon: <path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6l-8-3Z" strokeLinejoin="round" />,
  },
];

/** Which nav item is lit: "Map" whenever the sheet is folded down. */
export function activeNav(panel: Panel, sheet: SheetState): NavTarget {
  return sheet === 'collapsed' ? 'map' : panel;
}

/** The phone's bottom bar. Every item opens something real. */
export function BottomNav({
  locale,
  active,
  onSelect,
  safetyBadge,
}: {
  locale: string;
  active: NavTarget;
  onSelect: (target: NavTarget) => void;
  /** A count of warnings in force, shown on Safety. */
  safetyBadge: number | null;
}) {
  const t = uiText(locale);
  return (
    <nav
      aria-label="SaagarDrishti"
      data-bottom-nav
      className="pb-safe relative z-[1600] flex shrink-0 border-t border-line bg-surface lg:hidden"
    >
      {NAV.map((item) => {
        const on = item.id === active;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            aria-current={on ? 'page' : undefined}
            className={`relative flex min-h-12 flex-1 flex-col items-center justify-center text-[11px] leading-tight font-semibold ${
              on ? 'text-ocean' : 'text-muted'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5.5 w-5.5"
              fill={on ? 'currentColor' : 'none'}
              fillOpacity={on ? 0.15 : 0}
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              {item.icon}
            </svg>
            {t(item.label)}
            {item.id === 'safety' && safetyBadge ? (
              <span className="absolute top-1.5 left-[calc(50%+6px)] flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-danger-ink px-1 text-[10px] font-bold text-white">
                {safetyBadge}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}

/**
 * The phone's three snaps, as the share of the screen the sheet takes: folded
 * (about a quarter: the quick actions and the box to ask in), a short answer
 * with the map still in view, and reading or typing. `dvh` follows the keyboard.
 * Half is measured for each answer (`useSheetFit`), so that the answer is in it.
 */
export const SHEET_HEIGHT: Record<SheetState, string> = {
  collapsed: 'max-lg:shrink-0',
  half: 'max-lg:h-(--sheet-half,46dvh) max-lg:shrink-0',
  full: 'max-lg:h-[calc(100%-0.75rem)]',
};

const ORDER: SheetState[] = ['collapsed', 'half', 'full'];

/**
 * The handle on top of the phone's sheet: drag it up or down (or tap it) to
 * step between folded, half and full. Pointer events, so touch, pen and
 * mouse all work, and the map underneath keeps its own gestures.
 */
export function SheetHandle({
  locale,
  sheet,
  onChange,
}: {
  locale: string;
  sheet: SheetState;
  onChange: (next: SheetState) => void;
}) {
  const t = uiText(locale);
  const start = useRef<number | null>(null);
  const index = ORDER.indexOf(sheet);
  const step = (delta: number) =>
    onChange(ORDER[Math.max(0, Math.min(ORDER.length - 1, index + delta))] ?? sheet);

  return (
    <button
      type="button"
      aria-label={sheet === 'full' ? t('sheetCollapse') : t('sheetExpand')}
      aria-expanded={sheet !== 'collapsed'}
      onPointerDown={(event) => {
        start.current = event.clientY;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={(event) => {
        const from = start.current;
        start.current = null;
        if (from === null) return;
        const moved = event.clientY - from;
        if (moved < -30) step(moved < -220 ? 2 : 1);
        else if (moved > 30) step(moved > 220 ? -2 : -1);
        else step(sheet === 'full' ? -2 : 1);
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp') step(1);
        if (event.key === 'ArrowDown') step(-1);
      }}
      className="flex h-5 w-full shrink-0 touch-none items-center justify-center lg:hidden"
    >
      <span className="h-1 w-9 rounded-full bg-abyss-600" aria-hidden />
    </button>
  );
}

/** Desktop tabs over the left column: the same three destinations. */
export function PanelTabs({
  locale,
  panel,
  onSelect,
  safetyBadge,
}: {
  locale: string;
  panel: Panel;
  onSelect: (panel: Panel) => void;
  safetyBadge: number | null;
}) {
  const t = uiText(locale);
  return (
    <div role="tablist" className="hidden shrink-0 gap-1 rounded-full bg-surface-2 p-1 lg:flex">
      {NAV.filter((item): item is (typeof NAV)[number] & { id: Panel } => item.id !== 'map').map(
        (item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={panel === item.id}
            onClick={() => onSelect(item.id)}
            className={`flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold transition ${
              panel === item.id ? 'bg-surface text-ocean shadow-soft' : 'text-muted hover:text-ink'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              className="h-4.5 w-4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              {item.icon}
            </svg>
            {t(item.label)}
            {item.id === 'safety' && safetyBadge ? (
              <span className="rounded-full bg-danger-ink px-1.5 text-[11px] font-bold text-white">
                {safetyBadge}
              </span>
            ) : null}
          </button>
        ),
      )}
    </div>
  );
}
