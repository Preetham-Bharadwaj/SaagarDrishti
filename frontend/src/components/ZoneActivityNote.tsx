import type { ActivityLevel, CommunityReportCategory } from '@saagardrishti/shared';

import type { Translate, UiKey } from '@/lib/i18n';
import type { RankedPfz } from '@/lib/pfzRanking';
import { activityIsOld } from '@/lib/spotText';

export const ACTIVITY_TEXT: Readonly<Record<ActivityLevel, UiKey>> = {
  lower: 'actLower',
  similar: 'actSimilar',
  higher: 'actHigher',
  insufficient: 'actUnknown',
  later: 'actLater',
  unavailable: 'actUnavailable',
};

/**
 * What fishermen share near one zone, for whoever opens it. Kept apart from the
 * decision about the trip, which it is no part of.
 */
export function ZoneActivityNote({
  zone,
  t,
  locale,
}: {
  zone: RankedPfz;
  t: Translate;
  locale: string;
}) {
  const { activity } = zone.advisory;
  if (!activity || activity.level === 'insufficient') {
    return (
      <div data-activity="insufficient">
        <dd className="text-muted">{t('spotsCrowdUnknown')}</dd>
        <Reports zone={zone} t={t} />
      </div>
    );
  }
  const old = activityIsOld(zone);
  return (
    <div data-activity={activity.level}>
      <div className="flex flex-wrap gap-x-1.5">
        <dt>{t('actHeading')}:</dt>
        <dd className="font-medium">{t(ACTIVITY_TEXT[activity.level])}</dd>
      </div>
      {activity.boats !== null ? (
        <dd className="text-muted">
          {t('actBoats', { n: activity.boats, r: activity.radiusKm })}. {t('actOnlyUsers')}
        </dd>
      ) : null}
      {old && activity.observedAt ? (
        <dd className="text-caution-ink">
          {t('actOld', {
            t: new Date(activity.observedAt).toLocaleTimeString(`${locale}-IN`, {
              hour: 'numeric',
              minute: '2-digit',
              timeZone: 'Asia/Kolkata',
            }),
          })}
        </dd>
      ) : null}
      <Reports zone={zone} t={t} />
    </div>
  );
}

function Reports({ zone, t }: { zone: RankedPfz; t: Translate }) {
  const said = Object.entries(zone.advisory.activity?.reports ?? {}) as Array<
    [CommunityReportCategory, number]
  >;
  if (said.length === 0) return null;
  const list = said.map(([category, count]) => `${t(`cat${category}`)} (${count})`).join(', ');
  return <dd className="text-muted">{t('actReports', { list })}</dd>;
}
