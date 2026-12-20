import type { ZoneStanding } from '@saagardrishti/shared';

import type { Translate } from '@/lib/i18n';
import type { RankedPfz } from '@/lib/pfzRanking';
import { spotTags, type SpotTag } from '@/lib/spotText';

/** Told apart by a sign as well as a colour, for sunlight and colour-blind eyes. */
const STYLE: Record<SpotTag['tone'], string> = {
  good: 'bg-ocean text-white',
  info: 'bg-ocean-soft text-ocean-dark',
  warn: 'bg-caution-soft text-caution-ink',
  bad: 'bg-danger-soft text-danger-ink',
  neutral: 'bg-surface-2 text-muted',
};
const SIGN: Record<SpotTag['tone'], string> = {
  good: '★ ',
  info: '',
  warn: '! ',
  bad: '⚠ ',
  neutral: '',
};

/**
 * A fishing zone in words: at most one badge, which is the decision, and what
 * it may be compared by beside it in plain text.
 */
export function SpotLabels({
  zone,
  standing,
  decided = false,
  t,
}: {
  zone: RankedPfz;
  standing: ZoneStanding;
  /** The decision is already written out beside this. */
  decided?: boolean;
  t: Translate;
}) {
  const tags = spotTags(zone, standing);
  const badge = decided ? undefined : tags.find((tag) => !tag.quiet);
  const facts = tags.filter((tag) => tag.quiet);
  if (!badge && facts.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      {badge ? (
        <span
          data-decision
          className={`rounded-full px-2 py-0.5 font-semibold ${STYLE[badge.tone]}`}
        >
          {SIGN[badge.tone]}
          {t(badge.key)}
        </span>
      ) : null}
      {facts.length > 0 ? (
        <span className="text-muted">{facts.map((tag) => t(tag.key)).join(' · ')}</span>
      ) : null}
    </span>
  );
}
