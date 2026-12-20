'use client';

import {
  AGENT_LABELS,
  CAPABILITY_LABELS,
  INTEGRATION_LABELS,
  PROVIDER_STATUS_LABELS,
  VERIFICATION_LABELS,
  type DashboardSummary,
  type ProvidersResponse,
} from '@saagardrishti/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { ALERT_COLORS } from '@/components/mapLayers';
import { formatAge } from '@/components/SourceChip';
import * as api from '@/lib/api';

const STATUS_STYLE: Record<string, string> = {
  live: 'text-signal-lime',
  cached: 'text-signal-amber',
  unavailable: 'text-signal-coral',
};

/** What each provider may be used for. A fallback never covers more than is listed here. */
function ProviderTables({ data }: { data: ProvidersResponse }) {
  const nameOf = (id: string | null) =>
    data.providers.find((provider) => provider.id === id)?.name ?? '—';
  return (
    <>
      <Card title="Who answers for what">
        <ul className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
          {data.capabilities.map((item) => (
            <li key={item.capability} className="border-t border-abyss-800 pt-2">
              <p className="text-foam-100">{CAPABILITY_LABELS[item.capability]}</p>
              <p className={item.state === 'available' ? 'text-signal-lime' : 'text-signal-amber'}>
                {item.state === 'available'
                  ? `${nameOf(item.providerId)}${item.fallback ? ' (standing in)' : ''}`
                  : item.state === 'link'
                    ? `Official page only: ${nameOf(item.providerId)}`
                    : 'No source'}
              </p>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Providers">
        <div className="overflow-x-auto">
          <table className="w-full min-w-3xl text-left text-xs">
            <thead className="text-foam-300/50">
              <tr>
                {['Provider', 'How it is used', 'Now', 'Covers', 'Limits', 'Terms'].map((title) => (
                  <th key={title} className="pr-3 pb-2 font-medium">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="align-top text-foam-300/85">
              {data.providers.map((provider) => (
                <tr key={provider.id} className="border-t border-abyss-800">
                  <td className="py-2 pr-3 text-foam-100">
                    <a href={provider.url} target="_blank" rel="noopener noreferrer">
                      {provider.name}
                    </a>
                    <span className="block text-foam-300/60">{provider.authority}</span>
                  </td>
                  <td className="py-2 pr-3">{INTEGRATION_LABELS[provider.integration]}</td>
                  <td className="py-2 pr-3">
                    {PROVIDER_STATUS_LABELS[provider.status]}
                    <span className="block text-foam-300/60">
                      {VERIFICATION_LABELS[provider.verification]}
                    </span>
                  </td>
                  <td className="py-2 pr-3">{provider.coverage}</td>
                  <td className="py-2 pr-3">{provider.limits}</td>
                  <td className="py-2">
                    {provider.licence}
                    <span className="block text-foam-300/60">{provider.attribution}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-abyss-800 bg-abyss-900/40 p-4">
      <h2 className="mb-3 text-sm font-medium text-foam-100">{title}</h2>
      {children}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div>
      <p className="text-[11px] tracking-wide text-foam-300/60 uppercase">{label}</p>
      <p className="text-2xl font-semibold text-foam-100">{value}</p>
      {sub ? <p className="text-[11px] text-foam-300/50">{sub}</p> : null}
    </div>
  );
}

export default function DashboardPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [history, setHistory] = useState<api.HistoryEntry[]>([]);
  const [providers, setProviders] = useState<ProvidersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [dashboard, sessions, sources] = await Promise.all([
        api.getDashboard(),
        api.getHistory().catch(() => [] as api.HistoryEntry[]),
        api.getProviders().catch(() => null),
      ]);
      setSummary(dashboard);
      setHistory(sessions);
      setProviders(sources);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load the dashboard.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between gap-4 border-b border-abyss-800 bg-abyss-900/60 px-4 py-3 sm:px-6">
        <div>
          <h1 className="text-base font-semibold tracking-tight sm:text-lg">
            Saagar<span className="text-signal-teal">Drishti</span>{' '}
            <span className="font-normal text-foam-300/60">· Operations</span>
          </h1>
          <p className="text-xs text-foam-300/60">
            {summary ? `Generated ${new Date(summary.generatedAt).toLocaleString()}` : 'Loading…'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={isLoading}
            className="rounded-full border border-abyss-700 bg-abyss-900 px-2.5 py-1 text-xs text-foam-300 transition hover:border-signal-teal/50 hover:text-signal-teal disabled:opacity-50"
          >
            {isLoading ? 'Refreshing…' : 'Refresh'}
          </button>
          <Link
            href="/"
            className="rounded-full border border-abyss-700 bg-abyss-900 px-2.5 py-1 text-xs text-foam-300 transition hover:border-signal-teal/50 hover:text-signal-teal"
          >
            Back to chat
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
        {error ? (
          <div className="rounded-xl border border-signal-coral/30 bg-signal-coral/10 px-4 py-3 text-sm text-signal-coral">
            {error}
          </div>
        ) : null}

        {summary ? (
          <>
            <Card title="Activity">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Stat
                  label="Conversations"
                  value={summary.sessions.total}
                  sub={`${summary.sessions.last24h} in 24 h`}
                />
                <Stat
                  label="Messages"
                  value={summary.messages.total}
                  sub={`${summary.messages.last24h} in 24 h`}
                />
                <Stat label="Active alerts" value={summary.alerts.active} />
                <Stat label="Reference points" value={summary.coastalFeatures} />
              </div>

              {summary.alerts.active > 0 ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  {Object.entries(summary.alerts.bySeverity)
                    .filter(([, count]) => count > 0)
                    .map(([severity, count]) => (
                      <span
                        key={severity}
                        className="inline-flex items-center gap-1.5 rounded-full border border-abyss-700 px-2.5 py-0.5 text-[11px] text-foam-300"
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: ALERT_COLORS[severity] ?? '#94a3b8' }}
                          aria-hidden
                        />
                        {severity} · {count}
                      </span>
                    ))}
                </div>
              ) : null}
            </Card>

            <Card title="Data sources">
              {summary.sources.length === 0 ? (
                <p className="text-sm text-foam-300/60">
                  No source has been called yet. Ask a question and the agents will populate this.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-foam-300/50">
                      <tr>
                        <th className="pb-2 font-medium">Source</th>
                        <th className="pb-2 font-medium">Status</th>
                        <th className="pb-2 font-medium">Last success</th>
                        <th className="pb-2 font-medium">Success rate</th>
                        <th className="pb-2 font-medium">Last error</th>
                      </tr>
                    </thead>
                    <tbody className="text-foam-300/85">
                      {summary.sources.map((source) => (
                        <tr key={source.id} className="border-t border-abyss-800">
                          <td className="py-2 pr-3 text-foam-100">{source.name}</td>
                          <td className={`py-2 pr-3 ${STATUS_STYLE[source.status] ?? ''}`}>
                            {source.status}
                          </td>
                          <td className="py-2 pr-3">
                            {source.lastSuccessAt
                              ? formatAge(
                                  Math.round(
                                    (Date.now() - new Date(source.lastSuccessAt).getTime()) / 1000,
                                  ),
                                )
                              : 'never'}
                          </td>
                          <td className="py-2 pr-3">
                            {source.successRate === null
                              ? '—'
                              : `${Math.round(source.successRate * 100)}%`}
                          </td>
                          <td
                            className="max-w-xs truncate py-2 text-foam-300/50"
                            title={source.lastError ?? ''}
                          >
                            {source.lastError ?? '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {providers ? <ProviderTables data={providers} /> : null}

            <Card title="Agent activity (7 days)">
              {summary.agentUsage.length === 0 ? (
                <p className="text-sm text-foam-300/60">No agent has run yet.</p>
              ) : (
                <ul className="space-y-2">
                  {summary.agentUsage.map((agent) => {
                    const failureRate = agent.runs === 0 ? 0 : agent.failures / agent.runs;
                    return (
                      <li key={agent.agent} className="flex items-center gap-3 text-xs">
                        <span className="w-36 shrink-0 text-foam-100">
                          {AGENT_LABELS[agent.agent] ?? agent.agent}
                        </span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-abyss-800">
                          <div
                            className="h-full rounded-full bg-signal-teal"
                            style={{ width: `${Math.round((1 - failureRate) * 100)}%` }}
                          />
                        </div>
                        <span className="w-28 shrink-0 text-right text-foam-300/60">
                          {agent.runs} runs · {agent.p50DurationMs} ms
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <Card title="Recent conversations">
              {history.length === 0 ? (
                <p className="text-sm text-foam-300/60">No conversations yet.</p>
              ) : (
                <ul className="divide-y divide-abyss-800">
                  {history.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm text-foam-100">{entry.title}</p>
                        <p className="text-[11px] text-foam-300/50">
                          {new Date(entry.updatedAt).toLocaleString()} · {entry.locale} ·{' '}
                          {entry.messageCount} messages
                        </p>
                      </div>
                      <span
                        className={`shrink-0 text-[11px] ${
                          entry.failures > 0 ? 'text-signal-amber' : 'text-foam-300/50'
                        }`}
                      >
                        {entry.agentRuns} agent runs
                        {entry.failures > 0 ? ` · ${entry.failures} degraded` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        ) : null}
      </main>
    </div>
  );
}
