'use client';

import type { RegionAnswer } from '@saagardrishti/shared';

import { uiText } from '@/lib/i18n';
import { dayText } from '@/lib/tripContext';

/**
 * Over the map of a whole-sea answer: which sea, and the IMD outlook it was
 * read from with its dates. With no storm drawn nothing more is said here: an
 * empty sea on the map is not "no storm", the answer says what was read. It
 * is not a `data-map-cover`: a strip at the top would push the sea aside.
 */
export function RegionNote({ region, locale }: { region: RegionAnswer; locale: string }) {
  const t = uiText(locale);
  const sea =
    region.seas.length > 1
      ? t('seaBoth')
      : t(region.seas[0] === 'arabian_sea' ? 'seaArabian' : 'seaBay');
  const { outlook } = region;
  return (
    <div
      data-region={region.seas.join(' ')}
      role="note"
      className="absolute top-3 left-3 z-[1000] max-w-[min(22rem,70%)] rounded-2xl bg-white px-3 py-2 text-ink shadow-float"
    >
      <p className="text-sm font-semibold">{t('regionFor', { sea })}</p>
      <p className="text-xs text-muted">
        {outlook
          ? t('regionIssued', {
              t: dayText(outlook.issuedAt, locale, true),
              d: dayText(outlook.coversUntil ?? outlook.usableUntil, locale),
            })
          : t('regionNoOutlook')}
      </p>
    </div>
  );
}
