'use client';

import type { CommunityLayer, GeoPoint } from '@saagardrishti/shared';

import { CATEGORY_ICON, categoryKey, CommunityControls } from './CommunityControls';
import { uiText } from '@/lib/i18n';

interface CommunityPanelProps {
  locale: string;
  community: CommunityLayer | null;
  failed: boolean;
  /** Reports are read around the user's place; without one there is nothing to read. */
  hasPlace: boolean;
  signedIn: boolean;
  position: GeoPoint | null;
  hasGps: boolean;
  accuracyMetres: number | null;
  onChanged: () => void;
  onWithdrawReport: (reportId: string) => void;
}

function ago(iso: string, locale: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  const format = new Intl.RelativeTimeFormat(`${locale}-IN`, { numeric: 'auto' });
  return minutes < 60
    ? format.format(-Math.max(0, minutes), 'minute')
    : format.format(-Math.round(minutes / 60), 'hour');
}

/**
 * What other fishermen share, and the buttons to share. Reports are shown at
 * their published (~1 km) point and boats only as counts per ~5 km cell —
 * never anyone's exact position. None of it is verified, and the panel says
 * so; an empty list is never worded as an empty sea.
 */
export function CommunityPanel({
  locale,
  community,
  failed,
  hasPlace,
  signedIn,
  position,
  hasGps,
  accuracyMetres,
  onChanged,
  onWithdrawReport,
}: CommunityPanelProps) {
  const t = uiText(locale);
  const boats = community?.activity.reduce((sum, cell) => sum + cell.participatingVessels, 0) ?? 0;
  const reports = [...(community?.reports ?? [])]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 8);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-ink">{t('commTitle')}</h2>
        <p className="mt-1 text-sm text-muted">{t('commIntro')}</p>
      </div>

      {!hasPlace ? (
        <p className="rounded-xl bg-surface-2 px-3 py-2.5 text-sm text-ink">{t('commNeedPlace')}</p>
      ) : failed ? (
        <p
          role="status"
          className="rounded-xl bg-caution-soft px-3 py-2.5 text-sm text-caution-ink"
        >
          {t('commUnread')}
        </p>
      ) : community ? (
        <p className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 shadow-soft">
          <span aria-hidden className="text-2xl">
            👥
          </span>
          <span className="text-base font-semibold text-ink">
            {boats > 0 ? t('commBoats', { n: boats }) : t('commBoatsNone')}
          </span>
        </p>
      ) : (
        <p className="text-sm text-muted">…</p>
      )}

      <CommunityControls
        variant="panel"
        signedIn={signedIn}
        position={position}
        hasGps={hasGps}
        accuracyMetres={accuracyMetres}
        locale={locale}
        onChanged={onChanged}
      />

      {hasPlace && !failed && community ? (
        <section className="space-y-2">
          <h3 className="text-base font-semibold text-ink">{t('commRecent')}</h3>
          {reports.length === 0 ? (
            <p className="text-sm text-muted">{t('commNoReports')}</p>
          ) : (
            <ul className="space-y-2">
              {reports.map((report) => (
                <li
                  key={report.id}
                  className="flex items-start gap-3 rounded-2xl border border-line bg-surface p-3"
                >
                  <span aria-hidden className="text-2xl">
                    {CATEGORY_ICON[report.category]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-ink">
                      {t(categoryKey(report.category))}
                    </p>
                    {/* The author's own words: shown as text, never acted on. */}
                    {report.description ? (
                      <p className="text-sm break-words text-ink">“{report.description}”</p>
                    ) : null}
                    <p className="text-xs text-muted">
                      {[
                        ago(report.createdAt, locale),
                        report.distanceKm !== null
                          ? t('distanceAway', { d: report.distanceKm.toFixed(0) })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  {report.mine ? (
                    <button
                      type="button"
                      onClick={() => onWithdrawReport(report.id)}
                      className="min-h-11 shrink-0 rounded-full px-3 text-sm text-muted underline hover:text-ink"
                    >
                      {t('withdrawReport')}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
