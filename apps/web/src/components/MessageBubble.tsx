'use client';

import {
  AGENT_LABELS,
  SUPPORTED_LOCALES,
  type AssistantMetadata,
  type ChatMessage,
} from '@saagardrishti/shared';
import { useEffect, useState } from 'react';

import { ForecastChart } from './ForecastChart';
import { RiskBadge } from './RiskBadge';
import { SourceChip } from './SourceChip';
import { uiText, type UiKey } from '@/lib/i18n';
import { downloadReport } from '@/lib/report';
import { isVoiceOutputSupported, speakText } from '@/lib/speech';

type Tab = 'answer' | 'evidence' | 'sources' | 'agents';

const TAB_LABELS: Record<Tab, UiKey> = {
  answer: 'tabAnswer',
  evidence: 'tabEvidence',
  sources: 'tabSources',
  agents: 'tabAgents',
};

const TRACE_STYLE: Record<string, string> = {
  ok: 'text-signal-lime',
  degraded: 'text-signal-amber',
  failed: 'text-signal-coral',
  skipped: 'text-foam-300/50',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

interface LanguageBadge {
  text: string;
  title: string;
  warn: boolean;
}

/**
 * What language this one answer is actually in.
 *
 * Shown only when that is not obvious — i.e. when the answer was meant for a
 * language other than English, which is exactly when the user cannot tell at a
 * glance whether detection worked.
 *
 * The important case is the warning one: `locale` records the language the
 * answer was MEANT to be in, but when no model was available to render it the
 * deterministic writer produces English regardless. Badging that as "हिन्दी"
 * would be the UI telling a small lie about what the user is looking at, so a
 * failed translation says so instead.
 */
function languageBadge(metadata: AssistantMetadata): LanguageBadge | null {
  const { locale } = metadata;
  if (locale === 'en') {
    return null;
  }

  const entry = SUPPORTED_LOCALES.find((candidate) => candidate.code === locale);
  const endonym = entry?.endonym ?? locale;
  const englishName = entry?.label ?? locale;
  const rendered = metadata.llm.provider === 'gemini';

  if (!rendered) {
    return {
      text: `English — not ${englishName}`,
      title:
        `This answer was meant for ${englishName}, but no language model was available to ` +
        `render it, so the text you are reading is English.` +
        (metadata.llm.fallbackReason ? ` (${metadata.llm.fallbackReason})` : ''),
      warn: true,
    };
  }

  return {
    text: metadata.detectedLanguage ? `${endonym} · detected` : endonym,
    title: metadata.detectedLanguage
      ? `Your question was identified as ${englishName}, so this answer is written in ${englishName}.`
      : `This answer is written in ${englishName}.`,
    warn: false,
  };
}

/**
 * Renders an answer with its caveat lines set apart.
 *
 * Every advisory must carry SAFETY_DISCLAIMER and its caveats, so they cannot
 * be dropped — but run together with the answer they bury the one or two
 * lines the fisherman actually needs. Splitting on the warning marker keeps
 * them on screen while letting the answer read short.
 */
function AnswerText({ content }: { content: string }) {
  const lines = content.split('\n');
  const firstCaveat = lines.findIndex((line) => line.trimStart().startsWith('⚠'));
  const body = (firstCaveat === -1 ? lines : lines.slice(0, firstCaveat)).join('\n').trim();
  const caveats =
    firstCaveat === -1
      ? []
      : lines
          .slice(firstCaveat)
          .map((line) => line.replace(/^\s*⚠\s*/, '').trim())
          .filter((line) => line.length > 0);

  return (
    <>
      <p className="whitespace-pre-line">{body}</p>
      {caveats.length > 0 ? (
        <ul className="mt-3 space-y-1 border-t border-abyss-700 pt-2">
          {caveats.map((caveat) => (
            <li key={caveat} className="flex gap-1.5 text-[11px] leading-snug text-foam-300/70">
              <span aria-hidden className="text-signal-amber">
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
  uiLocale = 'en',
}: {
  message: ChatMessage;
  /** The user's question this answer responds to, for the downloadable report. */
  question?: string;
  /** The interface language — not the language this answer is written in. */
  uiLocale?: string;
}) {
  const t = uiText(uiLocale);
  const [tab, setTab] = useState<Tab>('answer');
  const isUser = message.role === 'user';
  const metadata = isUser ? null : readMetadata(message.metadata);
  // Resolved after mount so server and client render the same markup.
  const [canSpeak, setCanSpeak] = useState(false);
  useEffect(() => setCanSpeak(isVoiceOutputSupported()), []);

  const language = metadata ? languageBadge(metadata) : null;

  const availableTabs: Tab[] = ['answer'];
  if (metadata) {
    if (metadata.evidence.length > 0) availableTabs.push('evidence');
    if (metadata.sources.length > 0) availableTabs.push('sources');
    if (metadata.trace.length > 0) availableTabs.push('agents');
  }

  return (
    <div data-role={message.role} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[92%] space-y-1.5 ${isUser ? 'items-end' : 'items-start'}`}>
        <div className="flex flex-wrap items-center gap-1.5">
          {metadata?.risk && metadata.risk.level !== 'unknown' ? (
            <RiskBadge
              level={metadata.risk.level}
              score={metadata.risk.score}
              incomplete={metadata.risk.incomplete}
            />
          ) : null}

          {metadata?.assumedLocation ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-signal-amber/40 bg-signal-amber/10 px-2.5 py-0.5 text-[11px] text-signal-amber"
              title="No position was shared, so this answer is for the place named in your question"
            >
              assuming {metadata.assumedLocation}
            </span>
          ) : null}

          {language ? (
            <span
              lang={language.warn ? 'en' : metadata?.locale}
              title={language.title}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] ${
                language.warn
                  ? 'border-signal-amber/40 bg-signal-amber/10 text-signal-amber'
                  : 'border-abyss-600 bg-abyss-800/60 text-foam-300'
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-3 w-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M3 12h18M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18" strokeLinecap="round" />
              </svg>
              {language.text}
            </span>
          ) : null}
        </div>

        <div
          className={`rounded-2xl text-sm leading-relaxed ${
            isUser
              ? 'rounded-br-sm bg-signal-teal px-3.5 py-2.5 font-medium whitespace-pre-line text-abyss-950'
              : 'rounded-bl-sm border border-abyss-700 bg-abyss-800/70 text-foam-100'
          }`}
        >
          {isUser ? (
            message.content
          ) : (
            <>
              {availableTabs.length > 1 ? (
                <div className="flex gap-1 border-b border-abyss-700 px-2 pt-2">
                  {availableTabs.map((candidate) => (
                    <button
                      key={candidate}
                      type="button"
                      onClick={() => setTab(candidate)}
                      className={`rounded-t-md px-2.5 py-1 text-[11px] font-medium transition ${
                        tab === candidate
                          ? 'bg-abyss-700 text-foam-100'
                          : 'text-foam-300/60 hover:text-foam-100'
                      }`}
                    >
                      {t(TAB_LABELS[candidate])}
                      {candidate === 'evidence' && metadata ? ` (${metadata.evidence.length})` : ''}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="px-3.5 py-2.5">
                {tab === 'answer' ? <AnswerText content={message.content} /> : null}

                {tab === 'evidence' && metadata ? (
                  <ul className="space-y-2">
                    {metadata.layers?.focus ? (
                      <li className="border-l-2 border-signal-teal/40 pl-2.5">
                        <p className="mb-1 text-[11px] tracking-wide text-foam-300/60 uppercase">
                          Forecast chart
                        </p>
                        <ForecastChart point={metadata.layers.focus} />
                      </li>
                    ) : null}
                    {metadata.evidence.map((item) => (
                      <li key={item.id} className="border-l-2 border-signal-teal/40 pl-2.5">
                        <p className="text-[11px] tracking-wide text-foam-300/60 uppercase">
                          {item.label}
                        </p>
                        <p className="text-sm">{item.value}</p>
                        <p className="text-[10px] text-foam-300/40">
                          {metadata.sources.find((source) => source.id === item.sourceId)?.name ??
                            item.sourceId}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {tab === 'sources' && metadata ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {metadata.sources.map((source) => (
                        <SourceChip key={source.id} source={source} />
                      ))}
                    </div>
                    {metadata.sources
                      .filter((source) => source.note)
                      .map((source) => (
                        <p key={`${source.id}-note`} className="text-[11px] text-foam-300/60">
                          <span className="text-foam-300/80">{source.name}:</span> {source.note}
                        </p>
                      ))}
                  </div>
                ) : null}

                {tab === 'agents' && metadata ? (
                  <ul className="space-y-1.5">
                    {metadata.trace.map((entry, index) => (
                      <li key={`${entry.agent}-${index}`} className="text-[11px]">
                        <span className="inline-flex w-32 shrink-0 font-medium text-foam-100">
                          {AGENT_LABELS[entry.agent]}
                        </span>
                        <span className={`mr-2 ${TRACE_STYLE[entry.status] ?? ''}`}>
                          {entry.status}
                        </span>
                        <span className="text-foam-300/40">{entry.durationMs} ms</span>
                        <p className="mt-0.5 text-foam-300/70">{entry.summary}</p>
                      </li>
                    ))}
                    <li className="border-t border-abyss-700 pt-1.5 text-[10px] text-foam-300/50">
                      Composed by{' '}
                      {metadata.llm.provider === 'gemini'
                        ? `Gemini (${metadata.llm.model})`
                        : 'the deterministic writer'}
                      {metadata.llm.fallbackReason ? ` — ${metadata.llm.fallbackReason}` : ''}
                    </li>
                  </ul>
                ) : null}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <p className={`text-[11px] text-foam-300/70 ${isUser ? 'text-right' : 'text-left'}`}>
            {formatTime(message.createdAt)}
            {message.location
              ? ` · ${message.location.latitude.toFixed(3)}, ${message.location.longitude.toFixed(3)}`
              : ''}
            {metadata?.partial ? ' · partial data' : ''}
          </p>
          {!isUser && metadata ? (
            <button
              type="button"
              onClick={() => downloadReport(question, message)}
              className="text-[10px] text-foam-300/50 underline decoration-dotted underline-offset-2 transition hover:text-signal-teal"
              title="Download this answer, with its evidence and sources, as a Markdown report"
            >
              {t('downloadReport')}
            </button>
          ) : null}
          {!isUser && canSpeak ? (
            <button
              type="button"
              // Speak the language the text is ACTUALLY in: a failed
              // translation leaves English text, which a Hindi voice would
              // mangle.
              onClick={() =>
                speakText(message.content, language?.warn ? 'en' : (metadata?.locale ?? 'en'))
              }
              className="text-[10px] text-foam-300/50 underline decoration-dotted underline-offset-2 transition hover:text-signal-teal"
              title="Read this answer aloud"
            >
              {t('listen')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
