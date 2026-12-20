'use client';

import type { AssistantMetadata, TripAssessment } from '@saagardrishti/shared';

import { ForecastChart } from './ForecastChart';
import { freshnessLine, SourceChip } from './SourceChip';
import { TripNote } from './TripNote';
import { uiText } from '@/lib/i18n';

const HEADING = 'text-xs font-semibold tracking-wide text-foam-300 uppercase';

/**
 * Everything behind an answer: each figure, how the conditions were rated and
 * what is not known. The chat says the short version; nothing is left out here.
 */
export function AnswerDetailsView({
  metadata,
  trip = metadata.trip ?? null,
  uiLocale,
}: {
  metadata: AssistantMetadata;
  /** The trip as it stands now; the answer's own when it is an older one. */
  trip?: TripAssessment | null;
  uiLocale: string;
}) {
  const t = uiText(uiLocale);
  const { details, risk } = metadata;
  return (
    <div className="space-y-3 text-sm text-foam-100">
      {uiLocale !== 'en' ? <p className="text-xs text-foam-300">{t('detailsEnglish')}</p> : null}

      <TripNote trip={trip} t={t} />

      {metadata.layers?.focus ? (
        <section>
          <h4 className={HEADING}>Forecast chart</h4>
          <ForecastChart
            point={metadata.layers.focus}
            window={metadata.trip?.window ?? metadata.understanding?.timeWindow ?? null}
          />
        </section>
      ) : null}

      {(details?.sections ?? [])
        .filter((section) => section.lines.length > 0)
        .map((section) => (
          <section key={section.heading}>
            <h4 className={HEADING}>{section.heading}</h4>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {section.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        ))}

      {risk && risk.level !== 'unknown' ? (
        <section>
          <h4 className={HEADING}>How the conditions were rated</h4>
          <p className="mt-1">
            {risk.level} ({risk.score} of 100){risk.incomplete ? ', some inputs were missing' : ''}
          </p>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {risk.factors.map((factor) => (
              <li key={factor.id}>
                {factor.label}: {factor.observed} — {factor.level} (limit: {factor.threshold})
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {metadata.evidence.length > 0 ? (
        <section>
          <h4 className={HEADING}>Figures used</h4>
          <ul className="mt-1 space-y-1.5">
            {metadata.evidence.map((item) => (
              <li key={item.id} className="border-l-2 border-signal-teal/40 pl-2.5">
                <p>
                  {item.label}: {item.value}
                </p>
                <p className="text-xs text-foam-300/70">
                  {metadata.sources.find((source) => source.id === item.sourceId)?.name ??
                    item.sourceId}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {(details?.limits.length ?? 0) > 0 || metadata.partial ? (
        <section>
          <h4 className={HEADING}>What is not known</h4>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {metadata.partial ? <li>Some of the data could not be read.</li> : null}
            {details?.limits.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** India's official sea warnings come from these. One of them unread is one gap, not four. */
const isOfficial = (id: string): boolean => id.startsWith('imd-') || id === 'ndma-sachet';

/**
 * Who each reading came from and when. A source that could not be read keeps
 * its own chip, and why it matters is said once, in words for a fisherman:
 * what is wrong on our side belongs in the server's log.
 */
export function AnswerSourcesView({
  metadata,
  uiLocale = 'en',
}: {
  metadata: AssistantMetadata;
  uiLocale?: string;
}) {
  const t = uiText(uiLocale);
  const unread = metadata.sources.filter((source) => source.status === 'unavailable');
  return (
    <div className="space-y-2">
      {unread.some((source) => isOfficial(source.id)) ? (
        <p className="text-sm font-medium text-ink">{t('sourcesOfficialUnread')}</p>
      ) : null}
      {unread
        .filter((source) => !isOfficial(source.id))
        .map((source) => (
          <p key={`${source.id}-unread`} className="text-sm text-ink">
            {t('sourceUnread', { name: source.name })}
          </p>
        ))}
      <div className="flex flex-wrap gap-1.5">
        {metadata.sources.map((source) => (
          <SourceChip key={source.id} source={source} locale={uiLocale} />
        ))}
      </div>
      {metadata.sources.flatMap((source) => {
        const line = freshnessLine(source, uiLocale);
        return line
          ? [
              <p
                key={`${source.id}-fresh`}
                data-freshness={source.freshness?.standing}
                className="text-xs text-ink"
              >
                {line}
              </p>,
            ]
          : [];
      })}
      {metadata.sources
        .filter((source) => source.note && source.status !== 'unavailable')
        .map((source) => (
          <p key={`${source.id}-note`} className="text-xs text-foam-300/80">
            {source.name}: {source.note}
          </p>
        ))}
    </div>
  );
}
