import type { CoastalFeature } from '@saagardrishti/shared';

import { uiText } from '@/lib/i18n';

/**
 * Shown to somebody far from the sea, or whose place is not known: nothing on
 * the map is "near" them until they say where they leave from. Offers the
 * nearest harbours of the platform's own list and never picks one itself.
 */
export function HarbourInvite({
  nearest,
  onChoose,
  onOther,
  locale,
}: {
  nearest: Array<{ feature: CoastalFeature; km: number }>;
  onChoose: (feature: CoastalFeature) => void;
  onOther: () => void;
  locale: string;
}) {
  const t = uiText(locale);
  const button =
    'min-h-11 rounded-full border border-ocean/40 bg-surface px-3.5 text-sm font-medium text-ocean-dark hover:border-ocean';
  return (
    <section
      aria-label={t('inviteTitle')}
      className="space-y-2 rounded-2xl bg-ocean-soft px-3 py-2.5 max-lg:space-y-1.5 max-lg:py-2"
    >
      <h2 className="text-base font-semibold text-ink max-lg:text-sm">{t('inviteTitle')}</h2>
      <div className="flex flex-wrap gap-2 max-lg:gap-1.5">
        {nearest.map(({ feature, km }) => (
          <button
            key={feature.properties.id}
            type="button"
            onClick={() => onChoose(feature)}
            className={button}
          >
            <span aria-hidden>⚓ </span>
            {feature.properties.name}
            <span className="font-normal text-muted"> · {km.toFixed(0)} km</span>
          </button>
        ))}
        <button type="button" onClick={onOther} className={button}>
          {nearest.length > 0 ? t('inviteOther') : t('chooseHarbour')}
        </button>
      </div>
      {nearest.length > 0 ? <p className="text-xs text-muted">{t('locStraight')}</p> : null}
    </section>
  );
}
