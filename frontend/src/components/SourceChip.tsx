'use client';

import type { SourceRef, SourceStanding } from '@saagardrishti/shared';

import { uiText } from '@/lib/i18n';
import type { PlaceKey } from '@/lib/i18nPlace';
import { dayText } from '@/lib/tripContext';

const STATUS_STYLE: Record<SourceRef['status'], string> = {
  live: 'border-signal-lime/40 text-signal-lime',
  cached: 'border-signal-amber/40 text-signal-amber',
  unavailable: 'border-signal-coral/40 text-signal-coral',
};

export function formatAge(ageSeconds: number | null): string {
  if (ageSeconds === null) {
    return 'no data';
  }
  if (ageSeconds < 90) {
    return 'just now';
  }
  const minutes = Math.round(ageSeconds / 60);
  if (minutes < 90) {
    return `${minutes} min ago`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}

const STANDING: Readonly<Record<SourceStanding, PlaceKey>> = {
  current: 'freshCurrent',
  kept: 'freshKept',
  expired: 'freshExpired',
  not_current: 'freshNotCurrent',
  no_event: 'freshNoEvent',
  no_bulletin: 'freshNoBulletin',
  outside_coverage: 'freshOutside',
  unavailable: 'freshUnavailable',
  credentials: 'freshCredentials',
  malformed: 'freshMalformed',
  partial: 'freshPartial',
};
/** Its dates are its own only while it is in use or past its time. */
const DATED: ReadonlySet<SourceStanding> = new Set([
  'current',
  'kept',
  'expired',
  'not_current',
  'partial',
]);

/**
 * "JTWC: Newest file is out of date · Issued Tue, 20 Nov 2018 · Checked Sun, 20 Dec,
 * 10:04". When it was issued and when we looked are two different things, and both
 * are said, so a file read a minute ago is never taken for one written then.
 */
export function freshnessLine(source: SourceRef, locale: string): string | null {
  const { freshness } = source;
  if (!freshness) return null;
  const t = uiText(locale);
  const when = (iso: string): string => {
    const at = new Date(iso);
    // An old file says its year: "20 Nov" alone would read as this year's.
    const year = at.getFullYear() !== new Date().getFullYear() ? ` ${at.getFullYear()}` : '';
    return `${dayText(iso, locale, true)}${year}`;
  };
  const parts = [t(STANDING[freshness.standing])];
  if (DATED.has(freshness.standing)) {
    if (freshness.publishedAt) parts.push(t('freshIssued', { t: when(freshness.publishedAt) }));
    if (freshness.observedAt && freshness.observedAt !== freshness.publishedAt) {
      parts.push(t('freshObserved', { t: when(freshness.observedAt) }));
    }
    if (freshness.validUntil && freshness.standing !== 'not_current') {
      parts.push(t('freshValidTo', { t: when(freshness.validUntil) }));
    }
  }
  if (source.retrievedAt) parts.push(t('freshChecked', { t: when(source.retrievedAt) }));
  return `${source.name}: ${parts.join(' · ')}`;
}

export function SourceChip({ source, locale = 'en' }: { source: SourceRef; locale?: string }) {
  const unread = uiText(locale)('layerUnread');
  const standing = source.freshness ? uiText(locale)(STANDING[source.freshness.standing]) : null;
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1.5 rounded-full border bg-abyss-900/60 px-2 py-0.5 text-[10px] transition hover:bg-abyss-800 ${STATUS_STYLE[source.status]}`}
      title={
        source.status === 'unavailable'
          ? `${source.name} · ${unread}`
          : (source.note ?? source.name)
      }
    >
      {source.name}
      <span className="opacity-60">
        · {standing ?? (source.status === 'unavailable' ? unread : formatAge(source.ageSeconds))}
      </span>
    </a>
  );
}
