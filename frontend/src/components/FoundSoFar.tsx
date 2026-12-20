import type { SeaReading, TurnFinding } from '@saagardrishti/shared';

import type { Translate } from '@/lib/i18n';
import { dayText } from '@/lib/tripContext';

/**
 * What has been read for a question that is not answered yet: the place and
 * day, the sea, the fishing zones, the warnings, in the order they arrive.
 *
 * Figures and counts only. Nothing here says whether to go: that waits for the
 * whole check, and the line at the end says so. No warnings found is not said
 * at all, because at this point it would read as an all-clear.
 */
export function FoundSoFar({
  found,
  reading,
  ownPlace,
  stopped = false,
  locale,
  t,
}: {
  found: TurnFinding[];
  reading: SeaReading | null;
  /** What to call the user's own position. */
  ownPlace: string | null;
  /** The answer will not come: what was read stands, marked as unfinished. */
  stopped?: boolean;
  locale: string;
  t: Translate;
}) {
  const lines: Array<{ key: string; icon: string; text: string; doubt?: boolean }> = [];
  for (const item of found) {
    if (item.kind === 'place') {
      const name = item.label?.split(',')[0] ?? ownPlace;
      const day = dayText(item.from, locale);
      lines.push({ key: 'place', icon: '⚓', text: name ? `${name} · ${day}` : day });
    } else if (item.kind === 'zones') {
      lines.push({
        key: 'zones',
        icon: '🐟',
        doubt: item.count === null,
        text:
          item.count === null
            ? t('stZonesUnread')
            : item.count === 0
              ? t('stZonesNone')
              : `${t('stZones', { n: item.count })}${
                  item.nearestKm === null ? '' : ` · ${item.nearestKm.toFixed(0)} km`
                }`,
      });
    } else if (item.count > 0) {
      lines.push({
        key: 'warnings',
        icon: '⚠',
        doubt: true,
        text: t('stWarnings', { n: item.count }),
      });
    }
    if (item.kind === 'warnings' && !item.complete) {
      lines.push({ key: 'unread', icon: '⚠', doubt: true, text: t('stWarningsPart') });
    }
  }
  const sea = [
    reading?.maxWaveM == null ? null : `🌊 ${t('spotWaves', { w: reading.maxWaveM.toFixed(1) })}`,
    reading?.maxWindKmh == null
      ? null
      : `💨 ${t('spotWind', { k: reading.maxWindKmh.toFixed(0) })}`,
  ].filter(Boolean);
  if (lines.length === 0 && sea.length === 0) return null;
  return (
    <div className="space-y-0.5 text-sm text-muted" data-found>
      {lines
        .filter(({ key }) => key === 'place')
        .map(({ key, icon, text }) => (
          <p key={key} className="font-medium text-ink">
            <span aria-hidden>{icon} </span>
            {text}
          </p>
        ))}
      {sea.length > 0 ? <p>{sea.join(' · ')}</p> : null}
      {lines
        .filter(({ key }) => key !== 'place')
        .map(({ key, icon, text, doubt }) => (
          <p key={key} className={doubt ? 'text-caution-ink' : undefined}>
            <span aria-hidden>{icon} </span>
            {text}
          </p>
        ))}
      <p className={stopped ? 'font-medium text-caution-ink' : 'text-xs'}>
        {t(stopped ? 'stStopped' : 'stNotYet')}
      </p>
    </div>
  );
}
