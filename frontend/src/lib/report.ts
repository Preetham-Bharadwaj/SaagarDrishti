import {
  AGENT_LABELS,
  SAFETY_DISCLAIMER,
  type AssistantMetadata,
  type ChatMessage,
} from '@saagardrishti/shared';

/** The metadata column is free-form jsonb, so narrow it defensively. */
function readMetadata(message: ChatMessage): AssistantMetadata | null {
  const metadata = message.metadata;
  return typeof metadata.phase === 'number' && Array.isArray(metadata.trace)
    ? (metadata as unknown as AssistantMetadata)
    : null;
}

/**
 * Builds a Markdown report from one answer already in hand — the same
 * content, evidence, sources and risk the chat bubble shows, just assembled
 * into a document the user can keep or hand to someone else. Nothing here is
 * computed or fetched again: every line traces back to this message's own
 * metadata, so the report can never say anything the chat answer didn't.
 */
export function buildReportMarkdown(question: string, answer: ChatMessage): string {
  const metadata = readMetadata(answer);
  const generatedAt = new Date().toLocaleString();
  const lines: string[] = [
    '# SaagarDrishti marine advisory report',
    '',
    `*Generated ${generatedAt}*`,
    '',
    '## Question',
    '',
    question,
    '',
    '## Answer',
    '',
    answer.content,
    '',
  ];

  if (metadata?.assumedLocation) {
    lines.push(
      `> This answer is for **${metadata.assumedLocation}**, not for a measured position.`,
      '',
    );
  }

  if (metadata?.details) {
    for (const { heading, lines: facts } of metadata.details.sections) {
      if (facts.length > 0)
        lines.push(`## ${heading}`, '', ...facts.map((fact) => `- ${fact}`), '');
    }
    if (metadata.details.limits.length > 0) {
      lines.push('## What is not known', '', ...metadata.details.limits.map((l) => `- ${l}`), '');
    }
  }

  if (metadata?.risk && metadata.risk.level !== 'unknown') {
    lines.push(
      '## Hazard assessment',
      '',
      `**Level:** ${metadata.risk.level}${metadata.risk.incomplete ? ' (incomplete — some inputs were missing)' : ''}`,
      '',
      ...metadata.risk.factors.map(
        (factor) =>
          `- **${factor.label}:** ${factor.observed} — rated ${factor.level} (threshold: ${factor.threshold})`,
      ),
      '',
      metadata.risk.advice,
      '',
    );
  }

  if (metadata?.layers?.route) {
    const route = metadata.layers.route;
    lines.push(
      '## Route',
      '',
      `${route.destinationName ? `To **${route.destinationName}**: ` : ''}${route.totalDistanceKm.toFixed(1)} km` +
        `${route.estimatedHours !== null ? `, about ${route.estimatedHours.toFixed(1)} h at ${route.assumedSpeedKmh} km/h` : ''}, ${route.risk} sea state.`,
      '',
      ...(route.avoided.length > 0 ? [`Avoided: ${route.avoided.join('; ')}.`, ''] : []),
      ...route.caveats.map((caveat) => `> ⚠ ${caveat}`),
      '',
    );
  }

  if (metadata && metadata.evidence.length > 0) {
    lines.push(
      '## Evidence',
      '',
      ...metadata.evidence.map((item) => `- **${item.label}:** ${item.value}`),
      '',
    );
  }

  if (metadata && metadata.sources.length > 0) {
    lines.push(
      '## Sources',
      '',
      ...metadata.sources.map((source) => {
        const age =
          source.ageSeconds !== null
            ? ` (retrieved ${Math.round(source.ageSeconds / 60)} min ago)`
            : '';
        return `- [${source.name}](${source.url}) — ${source.status}${age}${source.note && source.status !== 'unavailable' ? `: ${source.note}` : ''}`;
      }),
      '',
    );
  }

  if (metadata && metadata.trace.length > 0) {
    lines.push(
      '## Agents consulted',
      '',
      ...metadata.trace.map(
        (entry) =>
          `- **${AGENT_LABELS[entry.agent] ?? entry.agent}** — ${entry.status}: ${entry.summary}`,
      ),
      '',
    );
  }

  lines.push('---', '', `*${SAFETY_DISCLAIMER}*`);

  return lines.join('\n');
}

/** Triggers a browser download of the report with no server round-trip. */
export function downloadReport(question: string, answer: ChatMessage): void {
  const markdown = buildReportMarkdown(question, answer);
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  const stamp = new Date(answer.createdAt).toISOString().replace(/[:.]/g, '-');
  anchor.href = url;
  anchor.download = `saagardrishti-report-${stamp}.md`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
