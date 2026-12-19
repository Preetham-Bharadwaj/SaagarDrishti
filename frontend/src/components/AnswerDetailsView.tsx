'use client';

import type { AssistantMetadata } from '@saagardrishti/shared';

import { ForecastChart } from './ForecastChart';
import { SourceChip } from './SourceChip';
import { uiText } from '@/lib/i18n';

const HEADING = 'text-xs font-semibold tracking-wide text-foam-300 uppercase';

/**
 * Everything behind an answer: each figure, how the conditions were rated and
 * what is not known. The chat says the short version; nothing is left out here.
 */
export function AnswerDetailsView({
  metadata,
  uiLocale,
}: {
  metadata: AssistantMetadata;
  uiLocale: string;
}) {
  const t = uiText(uiLocale);
  const { details, risk } = metadata;
  return (
    <div className="space-y-3 text-sm text-foam-100">
      {uiLocale !== 'en' ? <p className="text-xs text-foam-300">{t('detailsEnglish')}</p> : null}

      {metadata.layers?.focus ? (
        <section>
          <h4 className={HEADING}>Forecast chart</h4>
          <ForecastChart point={metadata.layers.focus} />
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

export function AnswerSourcesView({ metadata }: { metadata: AssistantMetadata }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {metadata.sources.map((source) => (
          <SourceChip key={source.id} source={source} />
        ))}
      </div>
      {metadata.sources
        .filter((source) => source.note)
        .map((source) => (
          <p key={`${source.id}-note`} className="text-xs text-foam-300/80">
            {source.name}: {source.note}
          </p>
        ))}
    </div>
  );
}
