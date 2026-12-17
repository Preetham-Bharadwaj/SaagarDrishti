import type { AssistantMetadata } from '@saagardrishti/shared';

const STATUS_STYLE: Record<string, string> = {
  ok: 'text-signal-lime',
  degraded: 'text-signal-amber',
  failed: 'text-signal-coral',
  skipped: 'text-foam-300/50',
  pending: 'text-foam-300/50',
};

/**
 * How one answer was produced: what was understood, which tools ran and what
 * the safety layer found.
 *
 * For whoever runs the platform, shown only with `?dev=1`, and in English for
 * the same reason the dashboard is. It shows recorded steps and results;
 * there is no model reasoning in the metadata to show.
 */
export function ExecutionView({ metadata }: { metadata: AssistantMetadata }) {
  const { understanding, execution, safety, claims, llm } = metadata;
  return (
    <div className="space-y-2 text-[11px] text-foam-300/80">
      {understanding ? (
        <p>
          <strong className="text-foam-100">{understanding.primary}</strong>
          {understanding.secondary.length > 0 ? ` + ${understanding.secondary.join(', ')}` : ''}
          {` · read by ${understanding.understoodBy} · ${understanding.language}`}
          {` · ${understanding.timeWindow.label}`}
          {` · place: ${understanding.place.source}`}
          {understanding.inherited.length > 0
            ? ` · from earlier turns: ${understanding.inherited.join(', ')}`
            : ''}
        </p>
      ) : null}

      <ol className="space-y-1">
        {(execution?.tasks ?? []).map((task) => (
          <li key={task.id}>
            <details>
              <summary className="cursor-pointer">
                <span className="font-medium text-foam-100">{task.tool}</span>{' '}
                <span className={STATUS_STYLE[task.status] ?? ''}>{task.status}</span>
                {task.durationMs !== null ? ` ${task.durationMs} ms` : ''}
                {task.attempts > 1 ? ` · ${task.attempts} attempts` : ''}
              </summary>
              <p className="pl-3">{task.note}</p>
              <p className="pl-3 break-all text-foam-300/60">
                args {JSON.stringify(task.args)} · after {task.dependsOn.join(', ') || 'nothing'} ·
                limit {task.timeoutMs / 1000} s
              </p>
            </details>
          </li>
        ))}
      </ol>

      {safety ? (
        <div>
          <p className="font-medium text-foam-100">
            Safety check · official warnings: {safety.officialWarnings}
            {safety.routeWithheld ? ' · route withheld' : ''}
          </p>
          <ul>
            {safety.issues.map((issue) => (
              <li key={`${issue.code}-${issue.message}`}>
                {issue.severity}: {issue.code}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {claims && claims.length > 0 ? (
        <ul>
          {claims.map((claim) => (
            <li key={claim.section}>
              {claim.section} ← {claim.evidenceIds.length} evidence item(s)
            </li>
          ))}
        </ul>
      ) : null}

      <p className="border-t border-abyss-700 pt-1.5 text-foam-300/60">
        Written by {llm.model ? `${llm.provider} (${llm.model})` : 'the deterministic writer'}
        {llm.fallbackReason ? ` — ${llm.fallbackReason}` : ''}
        {execution
          ? ` · ${execution.modelCalls} model call(s) · ${(execution.totalMs / 1000).toFixed(1)} s`
          : ''}
      </p>
    </div>
  );
}
