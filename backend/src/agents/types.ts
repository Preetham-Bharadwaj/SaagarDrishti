import type {
  ChatClientContext,
  AgentFindings,
  AgentName,
  AgentStatus,
  ConversationTurn,
  DepartureHarbour,
  Evidence,
  GeoPoint,
  SafetyReport,
  SourceRef,
} from '@saagardrishti/shared';

import type { ShownZone } from '../services/conversationContext';
import type { QueryPlan, Timeframe } from '../llm/planner';
import type { TimeWindow } from '../llm/timeExpressions';

export type { TimeWindow } from '../llm/timeExpressions';

export interface AgentContext {
  question: string;
  location: GeoPoint | null;
  locale: string;
  plan: QueryPlan;
  history: ConversationTurn[];
  /** Findings contributed by agents that already ran, for dependent agents. */
  findings: AgentFindings;
  /** Place name standing in for a device position, when one was resolved. */
  assumedPlace: string | null;
  /**
   * Signed-in account asking, so the Community Agent can leave them out of
   * "other fishermen". Never put in a finding, a prompt or a log.
   */
  viewerId?: string | null;
  /**
   * The zone a follow-up points at ("the first one"), already resolved against
   * what this conversation was shown. Null when it points at none.
   */
  shownZone?: ShownZone | null;
  /** How far the zones shown before lie, so that "any reports?" looks as far as they do. */
  zonesReachKm?: number;
  /** They pointed at a zone that was shown for another harbour or coast. */
  zoneElsewhere?: boolean;
  /** Set when the position is not a fresh fix of the user's own. */
  locationNote?: string | null;
  /** True when the answer is for a place named over the user's real position. */
  placeIsNamed?: boolean;
  /** Set when the user is inland and the nearest port stands in for them. */
  /** The harbour they have just said they leave from now. */
  departure?: DepartureHarbour | null;
  nearestPort?: { label: string; km: number } | null;
  /** What the safety layer found, for the writer. */
  safety?: SafetyReport | null;
  /** Hints from the phone. Never trusted for anything but this user's own answer. */
  client?: ChatClientContext;
}

export interface AgentOutput {
  findings: AgentFindings;
  evidence: Evidence[];
  sources: SourceRef[];
  status: AgentStatus;
  /** One line explaining what happened, shown in the agent trace. */
  summary: string;
}

export interface Agent {
  name: AgentName;
  run(context: AgentContext): Promise<AgentOutput>;
}

export function emptyOutput(summary: string, status: AgentStatus = 'skipped'): AgentOutput {
  return { findings: {}, evidence: [], sources: [], status, summary };
}

/** India Standard Time offset in minutes; all user-facing times are IST. */
export const IST_OFFSET_MINUTES = 330;

/** The Indian calendar day of an instant, YYYY-MM-DD. */
export const istDay = (iso: string): string =>
  new Date(Date.parse(iso) + IST_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);

/**
 * Resolves a timeframe into an absolute window in IST.
 *
 * Fishermen ask about "tomorrow" meaning the IST calendar day, not the next
 * 24 hours, so the boundaries are computed on the IST clock and converted back
 * to UTC instants.
 */
export function resolveWindow(timeframe: Timeframe, now = new Date()): TimeWindow {
  const istNow = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);

  const istMidnight = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate());
  const toUtc = (istMillis: number): string =>
    new Date(istMillis - IST_OFFSET_MINUTES * 60_000).toISOString();

  const DAY = 86_400_000;

  switch (timeframe) {
    case 'today':
      return { fromIso: toUtc(istMidnight), toIso: toUtc(istMidnight + DAY), label: 'today' };
    case 'tomorrow':
      return {
        fromIso: toUtc(istMidnight + DAY),
        toIso: toUtc(istMidnight + 2 * DAY),
        label: 'tomorrow',
      };
    case 'coming_days':
      return {
        fromIso: toUtc(istMidnight),
        toIso: toUtc(istMidnight + 3 * DAY),
        label: 'the next three days',
      };
    case 'now':
    default:
      return {
        fromIso: now.toISOString(),
        toIso: new Date(now.getTime() + 12 * 3_600_000).toISOString(),
        label: 'the next 12 hours',
      };
  }
}

/** The window an answer covers: the part of a day named, or the whole timeframe. */
export function windowFor(
  plan: Pick<QueryPlan, 'timeframe' | 'window'>,
  now = new Date(),
): TimeWindow {
  if (plan.window) {
    return plan.window;
  }
  const window = resolveWindow(plan.timeframe, now);
  // Asked at three in the afternoon, "today" is the rest of today: last
  // night's waves are no reason to stay ashore. The current hour still counts.
  const thisHour = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
  return Date.parse(window.fromIso) < thisHour
    ? { ...window, fromIso: new Date(thisHour).toISOString() }
    : window;
}

/** Days of forecast needed to reach the end of a window. */
export function forecastDaysFor(window: TimeWindow, now = new Date()): number {
  const days = Math.ceil((Date.parse(window.toIso) - now.getTime()) / 86_400_000) + 1;
  return Math.min(7, Math.max(3, Number.isNaN(days) ? 3 : days));
}

/** Formats an ISO instant as an IST clock time, e.g. "Mon 06:00 IST". */
export function formatIst(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return iso;
  }
  const ist = new Date(parsed + IST_OFFSET_MINUTES * 60_000);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][ist.getUTCDay()] ?? '';
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${day} ${hh}:${mm} IST`;
}

let evidenceCounter = 0;

export function makeEvidence(label: string, value: string, sourceId: string): Evidence {
  evidenceCounter += 1;
  return { id: `ev-${evidenceCounter}`, label, value, sourceId };
}
