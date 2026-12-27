'use client';

import { asksHarbour, bearsOnTrip, decidesTrip } from '@saagardrishti/shared';
import type {
  MarineAlert,
  MonitoringState,
  RiskAssessment,
  SafetyAlert,
  SafetyReport,
  TripAssessment,
} from '@saagardrishti/shared';

import type { AlertFeedStatus } from './SafetyAlerts';
import { WarningIcon } from './SafetyAlerts';
import { STATE_TEXT as WATCH_TEXT } from './SafetyWatchPanel';
import { uiText, type UiKey } from '@/lib/i18n';
import { dayText } from '@/lib/tripContext';

export type SeaState = 'good' | 'care' | 'danger' | 'partial' | 'unread' | 'checking' | 'ask';

const isSevere = (severity: string) => severity === 'severe' || severity === 'extreme';

/**
 * The one-word sea reading shown above the chat. Every state comes from a
 * deterministic reading already made elsewhere — the answer's hazard
 * assessment (written by code, never a model), the official feed's own
 * report of what it read, and the safety watch — and nothing here judges the
 * sea itself.
 *
 * "good" needs all four: the hazard reading is low, it says nothing was
 * missing, the warnings feed was read in full, and the answer read the
 * official sea bulletin too. Otherwise a green chip would stand over an answer
 * that says the bulletin could not be read. An unread feed is never "good",
 * and never shown as "no warnings".
 */
export function seaState(input: {
  risk: RiskAssessment | null;
  feed: AlertFeedStatus;
  /** What the answer itself could read of the official warnings. */
  official: SafetyReport['officialWarnings'] | null;
  /** Official warnings that apply where the user is, as placed by the API. */
  nearbyAlerts: MarineAlert[];
  watchAlerts: SafetyAlert[] | null;
  checking: boolean;
}): SeaState {
  const { risk, feed, official, nearbyAlerts, watchAlerts, checking } = input;
  const severeHere =
    nearbyAlerts.some((alert) => decidesTrip(alert) && isSevere(alert.severity)) ||
    (watchAlerts ?? []).some((alert) => isSevere(alert.severity));
  if (severeHere || risk?.level === 'high' || risk?.level === 'severe') return 'danger';
  if (checking) return 'checking';
  if (
    risk?.level === 'moderate' ||
    nearbyAlerts.some(bearsOnTrip) ||
    (watchAlerts?.length ?? 0) > 0
  ) {
    return 'care';
  }
  if (!risk) return feed === 'unavailable' ? 'unread' : 'ask';
  if (risk.level === 'low' && !risk.incomplete && feed === 'ok' && official === 'checked') {
    return 'good';
  }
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
  /** The day the reading is for, when that is not today. */
  day?: string | null;
  /** The trip answered for. What was decided about it is said instead of "take care". */
  trip?: TripAssessment | null;
  /** The decision on screen is being worked out again. */
  updating?: boolean;
  /** Opens the Safety panel. */
  onOpenSafety: () => void;
  /** The safety watch, which may be on and yet unable to check anything. */
  watch: MonitoringState;
}

/** A compact chip: the sea in a few words, and the watch when it is on. */
export function SeaStatus({
  state,
  locale,
  day = null,
  trip = null,
  updating = false,
  onOpenSafety,
  watch,
}: SeaStatusProps) {
  const t = uiText(locale);
  // A warning in force is said above any decision about one trip.
  const decision: UiKey | null =
    state === 'danger' || state === 'checking' || state === 'unread'
      ? null
      : trip?.verdict === 'not_advised'
        ? 'tagNotSuggested'
        : trip?.verdict === 'not_verified'
          ? // The words of the calm-day answer below it. Anything known against it wins.
            state === 'partial' && asksHarbour(trip)
            ? 'tagAskHarbour'
            : 'tagNotYet'
          : null;
  const style = STATE_STYLE[decision ? 'care' : state];
  // Nothing read yet: "Can I go fishing today?" below is the way to ask, and a
  // second button for it here would only be in the way.
  // And while an answer is being made, the chat's own line says what is being read.
  const read = (state !== 'ask' || decision !== null) && state !== 'checking';
  const watching = watch !== 'stopped';
  const working = watch === 'active' || watch === 'starting';
  const pending = updating && state !== 'danger';
  if (!read && !watching && !pending) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {pending ? (
        <p
          role="status"
          className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold ${STATE_STYLE.checking.box}`}
        >
          <span aria-hidden>⟳</span>
          {t('tripUpdating')}
        </p>
      ) : read ? (
        <button
          type="button"
          onClick={onOpenSafety}
          role={state === 'danger' ? 'alert' : undefined}
          className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold ${style.box}`}
        >
          <span aria-hidden className="text-base leading-none">
            {style.sign}
          </span>
          {/* Danger is a warning in force, so it is never put off to another day. */}
          {day && state !== 'danger' && state !== 'unread'
            ? `${t(decision ?? (state === 'care' ? 'seaCareOn' : STATE_TEXT[state]))} · ${dayText(day, locale)}`
            : t(decision ?? STATE_TEXT[state])}
        </button>
      ) : null}
      {watching ? (
        <button
          type="button"
          onClick={onOpenSafety}
          className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-left text-sm font-medium ${
            working
              ? 'border-ocean/30 bg-surface text-ocean-dark'
              : 'border-caution/40 bg-caution-soft text-caution-ink'
          }`}
        >
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${working ? 'animate-pulse bg-ocean' : 'bg-caution'}`}
            aria-hidden
          />
          {working ? t('safetyWatchOn') : t(WATCH_TEXT[watch])}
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
