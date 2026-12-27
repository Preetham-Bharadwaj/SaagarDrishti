'use client';

import { uiText } from '@/lib/i18n';

/**
 * Said whenever the conversation is about one place and the trip leaves from
 * another, so that neither is taken for the other. Asking about Mangaluru never
 * moves the user there: only "Leave from here" does.
 */
export function PlaceStrip({
  viewing,
  leaving,
  onLeaveHere,
  onBack,
  locale,
}: {
  viewing: string;
  /** "Leaving from Chennai Port", or null when no place of one's own is known. */
  leaving: string | null;
  onLeaveHere: () => void;
  onBack: () => void;
  locale: string;
}) {
  const t = uiText(locale);
  const button = 'min-h-11 text-sm font-semibold text-ocean hover:text-ocean-dark';
  return (
    <div
      role="status"
      data-viewing
      // Long words take a line of their own and the buttons the next one: squeezed in
      // beside the buttons, the Tamil ones stood five lines high.
      className="flex flex-wrap items-center gap-x-3 rounded-2xl border border-ocean/30 bg-ocean-soft px-3 py-1 max-lg:rounded-xl max-lg:border-transparent max-lg:py-0"
    >
      <p className="min-w-[48%] flex-1 text-sm leading-tight text-ink max-lg:text-[13px]">
        <span className="block font-semibold">{t('viewing', { name: viewing })}</span>
        {leaving ? <span className="block text-muted">{leaving}</span> : null}
      </p>
      <span className="ml-auto flex shrink-0 items-center gap-3">
        <button type="button" onClick={onLeaveHere} className={button}>
          {t('viewLeaveHere')}
        </button>
        {leaving ? (
          <button type="button" onClick={onBack} aria-label={t('viewBack')} className={button}>
            <span className="max-sm:hidden">{t('viewBack')}</span>
            {/* A narrow phone has no room for both in words. */}
            <span
              aria-hidden
              className="flex h-11 w-9 items-center justify-center text-lg text-muted sm:hidden"
            >
              ✕
            </span>
          </button>
        ) : null}
      </span>
    </div>
  );
}
