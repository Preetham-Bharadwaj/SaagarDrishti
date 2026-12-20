'use client';

import type { SourceRef } from '@saagardrishti/shared';

import { uiText } from '@/lib/i18n';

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

export function SourceChip({ source, locale = 'en' }: { source: SourceRef; locale?: string }) {
  const unread = uiText(locale)('layerUnread');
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
        · {source.status === 'unavailable' ? unread : formatAge(source.ageSeconds)}
      </span>
    </a>
  );
}
