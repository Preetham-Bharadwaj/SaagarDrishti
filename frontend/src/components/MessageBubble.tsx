'use client';

import {
  SUPPORTED_LOCALES,
  type AssistantMetadata,
  type ChatMessage,
  type TripAssessment,
} from '@saagardrishti/shared';
import { useEffect, useState } from 'react';

import { AnswerDetailsView, AnswerSourcesView } from './AnswerDetailsView';
import { AnswerLinks } from './OfficialLinks';
import { ExecutionView } from './ExecutionView';
import { RiskBadge } from './RiskBadge';
import { dayText } from '@/lib/tripContext';
import { uiText, type UiKey } from '@/lib/i18n';
import { downloadReport } from '@/lib/report';
import { isVoiceOutputSupported, speakText, stopSpeaking } from '@/lib/speech';
import { isStandingNote } from '@/lib/standingNote';

type Panel = 'details' | 'sources' | 'agents';

const PANEL_LABELS: Record<Panel, UiKey> = {
  details: 'showDetails',
  sources: 'tabSources',
  agents: 'tabAgents',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Said only when an answer is not wholly in the language it was meant for:
 * anyone can see which language the rest is in. `locale` alone would be a
 * small lie about what the user is looking at.
 */
function languageBadge(metadata: AssistantMetadata): string | null {
  if (metadata.locale === 'en' || !metadata.partlyEnglish) return null;
  const entry = SUPPORTED_LOCALES.find((candidate) => candidate.code === metadata.locale);
  return `${entry?.endonym ?? metadata.locale} + English`;
}

/** The answer, with any caveat of its own set apart beneath it. */
function AnswerText({ content }: { content: string }) {
  const lines = content.split('\n');
  const isCaveat = (line: string): boolean => line.trimStart().startsWith('⚠');
  const caveats = lines
    .filter(isCaveat)
    .map((line) => line.replace(/^\s*⚠\s*/, '').trim())
    .filter((line) => line.length > 0 && !isStandingNote(line));
  const body = lines
    .filter((line) => !isCaveat(line))
    .join('\n')
    .trim();

  return (
    <>
      <div data-answer className="space-y-2">
        {body.split(/\n{2,}/).map((paragraph, index) => (
          <p key={index} className="whitespace-pre-line">
            {paragraph}
          </p>
        ))}
      </div>
      {caveats.length > 0 ? (
        <ul className="mt-3 space-y-1 rounded-xl bg-caution-soft px-3 py-2">
          {caveats.map((caveat) => (
            <li key={caveat} className="flex gap-1.5 text-sm leading-snug text-ink">
              <span aria-hidden className="text-caution-ink">
                ⚠
              </span>
              <span>{caveat}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** The metadata column is free-form jsonb, so narrow it defensively. */
function readMetadata(metadata: Record<string, unknown>): AssistantMetadata | null {
  return typeof metadata.phase === 'number' && Array.isArray(metadata.trace)
    ? (metadata as unknown as AssistantMetadata)
    : null;
}

export function MessageBubble({
  message,
  question = '',
  trip = null,
  uiLocale = 'en',
}: {
  message: ChatMessage;
  /** The user's question this answer responds to, for the downloadable report. */
  question?: string;
  /** The trip as it stands now, for the newest answer; older ones keep their own. */
  trip?: TripAssessment | null;
  /** The interface language — not the language this answer is written in. */
  uiLocale?: string;
}) {
  const t = uiText(uiLocale);
  const [open, setOpen] = useState<Panel | null>(null);
  const isUser = message.role === 'user';
  const metadata = isUser ? null : readMetadata(message.metadata);
  // Resolved after mount so server and client render the same markup.
  const [canSpeak, setCanSpeak] = useState(false);
  // The execution view is for whoever runs the platform: add `?dev=1`.
  const [isDeveloper, setIsDeveloper] = useState(false);
  useEffect(() => {
    setCanSpeak(isVoiceOutputSupported());
    setIsDeveloper(new URLSearchParams(window.location.search).get('dev') === '1');
  }, []);
  const [speaking, setSpeaking] = useState(false);
  const [noVoice, setNoVoice] = useState(false);

  const language = metadata ? languageBadge(metadata) : null;

  // Which harbour and day an answer is for stays with it, so that an old one
  // cannot be read as being about the place or the day chosen since.
  // An answer about a whole sea names the sea, never the harbour picked earlier.
  const region = metadata?.region;
  const place = region
    ? region.seas.length > 1
      ? t('seaBoth')
      : t(region.seas[0] === 'arabian_sea' ? 'seaArabian' : 'seaBay')
    : (metadata?.assumedLocation?.split(',')[0] ?? metadata?.understanding?.place?.label ?? null);
  const from = (metadata?.trip?.window ?? metadata?.understanding?.timeWindow)?.fromIso;
  const day = from ? dayText(from, uiLocale) : null;

  const panels: Panel[] = [];
  if (metadata) {
    const { details, evidence, sources } = metadata;
    if ((details?.sections.length ?? 0) > 0 || evidence.length > 0) panels.push('details');
    if (sources.length > 0) panels.push('sources');
    // How the platform ran is not something a fisherman needs to read to act
    // on an answer, so it stays hidden unless asked for.
    if (isDeveloper && metadata.execution) panels.push('agents');
  }

  const iconButton =
    'flex h-11 w-11 items-center justify-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ocean max-lg:h-9 max-lg:w-9';

  if (isUser) {
    return (
      <div data-role="user" className="flex justify-end">
        <div className="max-w-[85%] rounded-3xl rounded-br-md bg-ocean px-4 py-2.5 text-base leading-relaxed font-medium whitespace-pre-line text-white max-lg:rounded-2xl max-lg:rounded-br-md max-lg:px-3 max-lg:py-1.5 max-lg:leading-snug">
          {message.content}
        </div>
      </div>
    );
  }

  return (
    <div data-role={message.role} className="flex justify-start gap-2.5">
      <span
        aria-hidden
        // A phone gives its width to the words.
        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ocean-soft text-ocean max-lg:hidden"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-4.5 w-4.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
        >
          <path d="M2 15c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2" strokeLinecap="round" />
          <path d="M2 10c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2" strokeLinecap="round" />
        </svg>
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        {metadata?.risk || place || day || language ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {metadata?.risk ? <RiskBadge level={metadata.risk.level} locale={uiLocale} /> : null}
            {place || day ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-ink">
                <span aria-hidden>📍</span>
                {[place, day].filter(Boolean).join(' · ')}
              </span>
            ) : null}
            {language ? (
              <span className="inline-flex items-center rounded-full bg-caution-soft px-2.5 py-0.5 text-xs font-medium text-caution-ink">
                {language}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="text-base leading-relaxed text-ink max-lg:leading-normal">
          <AnswerText content={message.content} />
        </div>
        <AnswerLinks
          bulletin={metadata?.officialBulletin}
          pages={metadata?.officialPages}
          locale={uiLocale}
        />
        {open && metadata ? (
          <div className="rounded-2xl border border-line bg-surface p-3">
            {open === 'details' ? (
              <AnswerDetailsView metadata={metadata} trip={trip} uiLocale={uiLocale} />
            ) : open === 'sources' ? (
              <AnswerSourcesView metadata={metadata} uiLocale={uiLocale} />
            ) : (
              <ExecutionView metadata={metadata} />
            )}
          </div>
        ) : null}

        <div className="-ml-2 flex flex-wrap items-center gap-x-1">
          {canSpeak ? (
            <button
              type="button"
              aria-label={speaking ? t('stopReading') : t('listen')}
              title={speaking ? t('stopReading') : t('listen')}
              aria-pressed={speaking}
              onClick={() => {
                if (speaking) {
                  stopSpeaking();
                  setSpeaking(false);
                  return;
                }
                setSpeaking(true);
                setNoVoice(false);
                // Even an answer no model could translate opens with a
                // summary in this language, and that is the part to hear.
                speakText(message.content, metadata?.locale ?? 'en', (outcome) => {
                  setSpeaking(false);
                  setNoVoice(outcome === 'no_voice');
                });
              }}
              className={`${iconButton} ${speaking ? 'bg-ocean-soft text-ocean' : ''}`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden
              >
                <path d="M4 9v6h4l5 4V5L8 9H4Z" strokeLinejoin="round" />
                {speaking ? (
                  <path d="M17 9v6M20 9v6" strokeLinecap="round" />
                ) : (
                  <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" strokeLinecap="round" />
                )}
              </svg>
            </button>
          ) : null}
          {panels.map((panel) => (
            <button
              key={panel}
              type="button"
              aria-expanded={open === panel}
              onClick={() => setOpen(open === panel ? null : panel)}
              className={`min-h-11 rounded-full px-3 text-sm font-medium transition hover:bg-surface-2 ${
                open === panel ? 'bg-ocean-soft text-ocean-dark' : 'text-muted'
              }`}
            >
              {t(PANEL_LABELS[panel])} <span aria-hidden>{open === panel ? '▴' : '▾'}</span>
            </button>
          ))}
          {metadata ? (
            <button
              type="button"
              onClick={() => downloadReport(question, message)}
              aria-label={t('downloadReport')}
              title={t('downloadReport')}
              className={iconButton}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden
              >
                <path
                  d="M12 4v11M7 10l5 5 5-5M5 20h14"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          ) : null}
          <span className="px-1 text-xs text-muted">{formatTime(message.createdAt)}</span>
        </div>
        {noVoice ? (
          <p role="status" className="text-sm text-muted">
            {t('voiceNoVoice', {
              lang: SUPPORTED_LOCALES.find(({ code }) => code === metadata?.locale)?.endonym ?? '',
            })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
