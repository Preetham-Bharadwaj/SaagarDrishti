'use client';

import {
  COMMUNITY_LIMITS,
  COMMUNITY_REPORT_CATEGORIES,
  type CommunityReportCategory,
  type GeoPoint,
} from '@saagardrishti/shared';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { useLocationSharing } from '@/hooks/useLocationSharing';
import * as api from '@/lib/api';
import { uiText, type Translate, type UiKey } from '@/lib/i18n';

export const CATEGORY_ICON: Record<CommunityReportCategory, string> = {
  GOOD_CATCH: '🐟',
  LOW_CATCH: '🪝',
  CROWDED_AREA: '⛵',
  ROUGH_SEA: '🌊',
  FLOATING_OBSTACLE: '🪵',
  LOCAL_HAZARD: '⚠️',
  GENERAL_OBSERVATION: '💬',
};

export const categoryKey = (category: CommunityReportCategory): UiKey => `cat${category}`;

const SHARE_HOURS = [1, 2, 4, 8] as const;

interface CommunityControlsProps {
  signedIn: boolean;
  position: GeoPoint | null;
  /** True only for a device GPS fix — never a harbour picked from the list. */
  hasGps: boolean;
  accuracyMetres: number | null;
  locale: string;
  /** Called after anything changes what the map should show. */
  onChanged: () => void;
  /**
   * `panel`: large report buttons for the Community panel. `bar`: the two
   * compact buttons used before the redesign.
   */
  variant?: 'bar' | 'panel';
}

/** The big buttons of the Community panel, each opening the report form preset. */
const PANEL_REPORTS: Array<{
  category: CommunityReportCategory | null;
  label: UiKey;
  icon: string;
}> = [
  { category: 'GOOD_CATCH', label: 'commReportCatch', icon: '🐟' },
  { category: 'ROUGH_SEA', label: 'commReportRough', icon: '🌊' },
  { category: 'LOCAL_HAZARD', label: 'commReportHazard', icon: '⚠️' },
  { category: null, label: 'commOther', icon: '💬' },
];

/**
 * A plain modal: focus moves in on open, Escape closes. Portalled to <body>
 * because the chat column is a bottom sheet under the map's controls on a
 * phone, and a dialog inside it would be trapped there.
 */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  // Separate from the focus effect: `onClose` changes identity on re-render,
  // and re-focusing then would pull the cursor out of the note mid-word.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[2000] flex items-end justify-center bg-ink/45 p-3 sm:items-center"
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-2xl outline-none"
      >
        <h2 className="mb-3 text-lg font-semibold text-foam-100">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function ReportDialog({
  t,
  position,
  initialCategory = null,
  onClose,
  onSent,
}: {
  t: Translate;
  position: GeoPoint;
  /** Chosen by the button that opened the dialog; still changeable here. */
  initialCategory?: CommunityReportCategory | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const [category, setCategory] = useState<CommunityReportCategory | null>(initialCategory);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!category || sending) return;
    setSending(true);
    setError(null);
    try {
      await api.createCommunityReport({
        category,
        description: note.trim().length > 0 ? note.trim() : null,
        position,
      });
      onSent();
    } catch (caught) {
      // A validation message (e.g. "Phone numbers cannot be included") is
      // worth showing as well; it is English, so it sits under the
      // translated line rather than replacing it.
      const detail =
        caught instanceof api.ApiRequestError && caught.status === 400 ? caught.message : null;
      setError(detail ? `${t('reportFailed')} (${detail})` : t('reportFailed'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog title={t('reportDialogTitle')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div
          role="radiogroup"
          aria-label={t('reportDialogTitle')}
          className="grid grid-cols-2 gap-2"
        >
          {COMMUNITY_REPORT_CATEGORIES.map((option) => {
            const chosen = option === category;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={chosen}
                onClick={() => setCategory(option)}
                className={`flex min-h-12 items-center gap-2 rounded-xl border px-3 text-left text-sm font-medium ${
                  chosen
                    ? 'border-signal-teal bg-signal-teal/15 text-foam-100'
                    : 'border-abyss-600 bg-abyss-800 text-foam-300 hover:border-abyss-500'
                }`}
              >
                <span aria-hidden className="text-lg">
                  {CATEGORY_ICON[option]}
                </span>
                {t(categoryKey(option))}
              </button>
            );
          })}
        </div>
        <label className="block text-sm text-foam-300">
          {t('reportDescriptionLabel')}
          <textarea
            value={note}
            onChange={(event) =>
              setNote(event.target.value.slice(0, COMMUNITY_LIMITS.descriptionMaxLength))
            }
            maxLength={COMMUNITY_LIMITS.descriptionMaxLength}
            rows={2}
            className="mt-1 w-full rounded-lg border border-abyss-600 bg-abyss-950 p-2 text-base text-foam-100"
          />
        </label>
        <p className="text-xs text-foam-300/80">{t('reportPrivacy')}</p>
        {error ? (
          <p role="alert" className="text-sm text-signal-coral">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-lg border border-abyss-600 px-4 text-sm text-foam-300"
          >
            {t('communityCancel')}
          </button>
          <button
            type="submit"
            disabled={!category || sending}
            className="min-h-11 rounded-lg bg-signal-teal px-4 text-sm font-semibold text-abyss-950 disabled:opacity-50"
          >
            {t('reportSubmit')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ConsentDialog({
  t,
  busy,
  onAgree,
  onClose,
}: {
  t: Translate;
  busy: boolean;
  onAgree: (minutes: number) => void;
  onClose: () => void;
}) {
  const [hours, setHours] = useState<number>(2);
  return (
    <Dialog title={t('shareConsentTitle')} onClose={onClose}>
      <p className="mb-3 text-sm text-foam-300">{t('shareConsentBody')}</p>
      <p className="mb-1 text-sm font-medium text-foam-100">{t('shareFor')}</p>
      <div role="radiogroup" aria-label={t('shareFor')} className="mb-4 flex gap-2">
        {SHARE_HOURS.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={option === hours}
            onClick={() => setHours(option)}
            className={`min-h-11 flex-1 rounded-lg border text-sm ${
              option === hours
                ? 'border-signal-teal bg-signal-teal/15 text-foam-100'
                : 'border-abyss-600 text-foam-300'
            }`}
          >
            {t('shareHours', { n: option })}
          </button>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 rounded-lg border border-abyss-600 px-4 text-sm text-foam-300"
        >
          {t('communityCancel')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onAgree(hours * 60)}
          className="min-h-11 rounded-lg bg-signal-teal px-4 text-sm font-semibold text-abyss-950 disabled:opacity-50"
        >
          {t('shareAgree')}
        </button>
      </div>
    </Dialog>
  );
}

const bringIntoView = (element: HTMLElement | null): void =>
  element?.scrollIntoView?.({ block: 'center' });

/**
 * Share an observation, and opt in to (or out of) approximate location
 * sharing. Everything here needs an account; reading reports does not.
 */
export function CommunityControls({
  signedIn,
  position,
  hasGps,
  accuracyMetres,
  locale,
  onChanged,
  variant = 'bar',
}: CommunityControlsProps) {
  const t = uiText(locale);
  const sharing = useLocationSharing(signedIn);
  const [dialog, setDialog] = useState<'report' | 'consent' | null>(null);
  const [notice, setNoticeKey] = useState<UiKey | null>(null);
  // Counts taps, so that the same notice is brought back into view again.
  const [noticeCount, setNoticeCount] = useState(0);
  const setNotice = (next: UiKey | null): void => {
    setNoticeKey(next);
    setNoticeCount((n) => n + 1);
  };
  const [preset, setPreset] = useState<CommunityReportCategory | null>(null);

  const timeFormat = new Intl.DateTimeFormat(locale === 'en' ? 'en-IN' : `${locale}-IN`, {
    hour: '2-digit',
    minute: '2-digit',
  });

  function openReport(category: CommunityReportCategory | null = null): void {
    if (!signedIn) return setNotice('communityNeedsSignIn');
    if (!position) return setNotice('reportNeedsLocation');
    setNotice(null);
    setPreset(category);
    setDialog('report');
  }

  function openConsent(): void {
    if (!signedIn) return setNotice('communityNeedsSignIn');
    if (!position || !hasGps) return setNotice('sharingNeedsGps');
    setNotice(null);
    setDialog('consent');
  }

  const buttons =
    variant === 'panel' ? (
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          {PANEL_REPORTS.map((entry) => (
            <button
              key={entry.label}
              type="button"
              onClick={() => openReport(entry.category)}
              className="flex min-h-20 flex-col items-start justify-center gap-1 rounded-2xl border border-line bg-surface p-3 text-left text-sm font-semibold text-ink shadow-soft hover:border-ocean"
            >
              <span aria-hidden className="text-2xl">
                {entry.icon}
              </span>
              {t(entry.label)}
            </button>
          ))}
        </div>
        {sharing.sharing ? null : (
          <button
            type="button"
            role="switch"
            aria-checked={false}
            onClick={openConsent}
            className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-line bg-surface-2 px-4 text-left text-sm font-semibold text-ink hover:border-ocean"
          >
            <span aria-hidden className="text-2xl">
              📍
            </span>
            {t('shareLocation')}
          </button>
        )}
      </div>
    ) : null;

  return (
    <div className={variant === 'panel' ? 'space-y-3' : 'space-y-2 border-b border-line px-3 py-2'}>
      {/* Above the buttons and brought into view: under them it is off a
          phone's screen, and the tap would seem to do nothing. */}
      {notice ? (
        <p
          key={noticeCount}
          ref={bringIntoView}
          role="status"
          className="rounded-xl bg-caution-soft px-3 py-2.5 text-sm font-medium text-caution-ink"
        >
          {t(notice)}{' '}
          {notice === 'communityNeedsSignIn' ? (
            <Link href="/login" className="font-semibold underline">
              {t('communitySignIn')}
            </Link>
          ) : null}
        </p>
      ) : null}
      {buttons}
      <div className="flex flex-wrap gap-2" hidden={variant === 'panel'}>
        <button
          type="button"
          onClick={() => openReport()}
          className="min-h-11 rounded-lg border border-abyss-600 bg-abyss-800 px-3 text-sm font-medium text-foam-100 hover:border-signal-teal"
        >
          <span aria-hidden>＋ </span>
          {t('shareObservation')}
        </button>
        {sharing.sharing ? null : (
          <button
            type="button"
            role="switch"
            aria-checked={false}
            onClick={openConsent}
            className="min-h-11 rounded-lg border border-abyss-600 bg-abyss-800 px-3 text-sm font-medium text-foam-100 hover:border-signal-teal"
          >
            <span aria-hidden>📍 </span>
            {t('shareLocation')}
          </button>
        )}
      </div>

      {sharing.sharing && sharing.status?.expiresAt ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-signal-lime/40 bg-signal-lime/10 px-3 py-2"
        >
          <span className="text-sm text-foam-100">
            {t('sharingOn', { d: timeFormat.format(new Date(sharing.status.expiresAt)) })}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked
            disabled={sharing.busy}
            onClick={() => {
              void sharing.stop().then((done) => done && onChanged());
            }}
            className="min-h-11 rounded-lg bg-signal-coral px-3 text-sm font-semibold text-abyss-950 disabled:opacity-60"
          >
            {t('sharingStop')}
          </button>
        </div>
      ) : null}

      {sharing.error ? (
        <p role="alert" className="text-sm text-signal-coral">
          {t(sharing.error)}
        </p>
      ) : null}

      {dialog === 'report' && position ? (
        <ReportDialog
          t={t}
          position={position}
          initialCategory={preset}
          onClose={() => setDialog(null)}
          onSent={() => {
            setDialog(null);
            setNotice('reportSent');
            onChanged();
          }}
        />
      ) : null}
      {dialog === 'consent' && position ? (
        <ConsentDialog
          t={t}
          busy={sharing.busy}
          onClose={() => setDialog(null)}
          onAgree={(minutes) => {
            void sharing.start(position, accuracyMetres ?? 100, minutes).then((done) => {
              setDialog(null);
              if (done) onChanged();
            });
          }}
        />
      ) : null}
    </div>
  );
}
