'use client';

import type { MarineAlert, RiskAssessment, SafetyAlert } from '@saagardrishti/shared';

import type { AlertFeedStatus } from './SafetyAlerts';
import { WarningIcon } from './SafetyAlerts';
import { uiText, type UiKey } from '@/lib/i18n';

export type SeaState = 'good' | 'care' | 'danger' | 'partial' | 'unread' | 'checking' | 'ask';

const isSevere = (severity: string) => severity === 'severe' || severity === 'extreme';

/**
 * The one-word sea reading shown above the chat. Every state comes from a
 * deterministic reading already made elsewhere — the answer's hazard
 * assessment (written by code, never a model), the official feed's own
 * report of what it read, and the safety watch — and nothing here judges the
 * sea itself.
 *
 * "good" needs all three: the hazard reading is low, it says nothing was
 * missing, and the warnings feed was read in full. An unread feed is never
 * "good", and never shown as "no warnings".
 */
export function seaState(input: {
  risk: RiskAssessment | null;
  feed: AlertFeedStatus;
  /** Official warnings that apply where the user is, as placed by the API. */
  nearbyAlerts: MarineAlert[];
  watchAlerts: SafetyAlert[] | null;
  checking: boolean;
}): SeaState {
  const { risk, feed, nearbyAlerts, watchAlerts, checking } = input;
  const severeHere =
    nearbyAlerts.some((alert) => isSevere(alert.severity)) ||
    (watchAlerts ?? []).some((alert) => isSevere(alert.severity));
  if (severeHere || risk?.level === 'high' || risk?.level === 'severe') return 'danger';
  if (checking) return 'checking';
  if (risk?.level === 'moderate' || nearbyAlerts.length > 0 || (watchAlerts?.length ?? 0) > 0) {
    return 'care';
  }
  if (!risk) return feed === 'unavailable' ? 'unread' : 'ask';
  if (risk.level === 'low' && !risk.incomplete && feed === 'ok') return 'good';
  return 'partial';
}

const STATE_TEXT: Record<SeaState, UiKey> = {
  good: 'seaGood',
  care: 'seaCare',
  danger: 'seaDanger',
  partial: 'seaPartial',
  unread: 'seaFeedUnread',
  checking: 'seaChecking',
  ask: 'seaAsk',
};

/** Colour plus a sign, so the state never depends on colour alone. */
const STATE_STYLE: Record<SeaState, { box: string; sign: string }> = {
  good: { box: 'bg-success-soft text-success border-success/30', sign: '✓' },
  care: { box: 'bg-caution-soft text-caution-ink border-caution/40', sign: '!' },
  danger: { box: 'bg-danger-ink text-white border-danger-ink', sign: '⚠' },
  partial: { box: 'bg-surface-2 text-ink border-line', sign: '?' },
  unread: { box: 'bg-caution-soft text-caution-ink border-caution/40', sign: '?' },
  checking: { box: 'bg-surface-2 text-muted border-line', sign: '…' },
  ask: { box: 'bg-ocean-soft text-ocean-dark border-ocean/30', sign: '🌊' },
};

interface SeaStatusProps {
  state: SeaState;
  locale: string;
  /** "Check today's sea": puts the question to the assistant. */
  onAsk: () => void;
  /** Everything else opens the Safety panel. */
  onOpenSafety: () => void;
  watching: boolean;
}

/** A compact chip: the sea in a few words, and the watch when it is on. */
export function SeaStatus({ state, locale, onAsk, onOpenSafety, watching }: SeaStatusProps) {
  const t = uiText(locale);
  const style = STATE_STYLE[state];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={state === 'ask' ? onAsk : onOpenSafety}
        disabled={state === 'checking'}
        role={state === 'danger' ? 'alert' : undefined}
        className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold ${style.box}`}
      >
        <span aria-hidden className="text-base leading-none">
          {style.sign}
        </span>
        {t(STATE_TEXT[state])}
      </button>
      {watching ? (
        <button
          type="button"
          onClick={onOpenSafety}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-ocean/30 bg-surface px-3 text-sm font-medium text-ocean-dark"
        >
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-ocean" aria-hidden />
          {t('safetyWatchOn')}
        </button>
      ) : null}
    </div>
  );
}

/**
 * A severe or extreme official warning that applies here, in full view and
 * never behind a fold. Only warnings the API placed near the user (or that
 * the answer itself named) count: with no position the feed is all-India,
 * and a fog warning for an inland city is not a reason to stay ashore.
 */
export function SevereAlert({
  alert,
  count,
  locale,
  onMore,
}: {
  alert: MarineAlert;
  count: number;
  locale: string;
  onMore: () => void;
}) {
  const t = uiText(locale);
  return (
    <div
      role="alert"
      className="flex shrink-0 flex-wrap items-center gap-3 bg-danger-ink px-4 py-2.5 text-white"
    >
      <WarningIcon className="h-6 w-6 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold">{t('seaSevereTitle')}</p>
        {/* The issuer's own words. */}
        <p className="text-sm leading-snug">{alert.headline}</p>
        <p className="text-sm font-semibold">{t('seaSevereAction', { name: alert.issuedBy })}</p>
      </div>
      <button
        type="button"
        onClick={onMore}
        className="min-h-11 shrink-0 rounded-full border border-white/70 px-4 text-sm font-semibold hover:bg-white/15"
      >
        {t('seaSevereMore')}
        {count > 1 ? ` (${count})` : ''}
      </button>
    </div>
  );
}
