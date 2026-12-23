import type {
  AgentFindings,
  AgentTrace,
  ChatClientContext,
  Clarification,
  ConversationTurn,
  DepartureHarbour,
  Evidence,
  ExecutionTask,
  GeoPoint,
  QueryUnderstanding,
  SafetyReport,
  SourceRef,
} from '@saagardrishti/shared';
import { Annotation } from '@langchain/langgraph';

import type { TaskResult } from './executionPlan';
import type { ResponseBrief } from '../agents/responseAgent';
import type { QueryPlan } from '../llm/planner';
import {
  emptyContext,
  type ConversationContext,
  type ShownZone,
} from '../services/conversationContext';

/**
 * Later findings win per key. Tasks running at the same time never write the
 * same key, so a parallel step cannot lose one agent's result to another's.
 */
function mergeFindings(current: AgentFindings, incoming: AgentFindings): AgentFindings {
  return { ...current, ...incoming };
}

/** Parallel tasks each report under their own id, so none can erase another. */
function mergeResults(
  current: Record<string, TaskResult>,
  incoming: Record<string, TaskResult>,
): Record<string, TaskResult> {
  return { ...current, ...incoming };
}

function concat<T>(current: T[], incoming: T[]): T[] {
  return [...current, ...incoming];
}

export const GraphState = Annotation.Root({
  question: Annotation<string>(),
  location: Annotation<GeoPoint | null>({ reducer: (_c, n) => n, default: () => null }),
  /** Session locale; the user's explicit choice when they made one. */
  sessionLocale: Annotation<string>({ reducer: (_c, n) => n, default: () => 'en' }),
  /** Locale the answer is written in, after detection. */
  locale: Annotation<string>({ reducer: (_c, n) => n, default: () => 'en' }),
  detectedLanguage: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),
  /** True while the language is only a guess a better reading may replace. */
  languageOpen: Annotation<boolean>({ reducer: (_c, n) => n, default: () => false }),
  history: Annotation<ConversationTurn[]>({ reducer: (_c, n) => n, default: () => [] }),
  /** What the browser said about the asker: how fresh the position is, etc. */
  client: Annotation<ChatClientContext>({ reducer: (_c, n) => n, default: () => ({}) }),
  /** This conversation's memory, as it was before this question. */
  conversation: Annotation<ConversationContext>({
    reducer: (_c, n) => n,
    default: () => emptyContext(),
  }),
  /** Epoch ms after which no new work starts. */
  deadlineAt: Annotation<number>({
    reducer: (_c, n) => n,
    default: () => Number.POSITIVE_INFINITY,
  }),

  plan: Annotation<QueryPlan | null>({ reducer: (_c, n) => n, default: () => null }),

  /**
   * Set when no device position was supplied and a place named in the question
   * was used instead. The answer must say so: a hazard reading for somewhere
   * the user did not stand is only useful if they know where it is for.
   */
  assumedPlace: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),

  placeSource: Annotation<QueryUnderstanding['place']['source']>({
    reducer: (_c, n) => n,
    default: () => 'none',
  }),
  /** The port used because the user is inland, and how far from them it is. */
  /** The harbour they said they now leave from: "Leave from Malpe instead." */
  departure: Annotation<DepartureHarbour | null>({
    reducer: (previous, next) => (next === undefined ? previous : next),
    default: () => null,
  }),
  nearestPort: Annotation<{ label: string; km: number } | null>({
    reducer: (_c, n) => n,
    default: () => null,
  }),
  /** Said in the answer when the position is not a fresh fix. */
  locationNote: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),
  /** Context reused from earlier turns. */
  inherited: Annotation<string[]>({ reducer: concat<string>, default: () => [] }),
  /** Of those, what turned out to belong to a trip from another place. */
  letGo: Annotation<string[]>({ reducer: (_c, n) => n, default: () => [] }),
  /** They pointed at a zone that was shown for another place. */
  zoneElsewhere: Annotation<boolean>({ reducer: (_c, n) => n, default: () => false }),
  /**
   * The question is about a whole sea, not a place: no position is used, the
   * harbour is not asked for, and the stored place and trip are left alone.
   */
  seaWide: Annotation<boolean>({ reducer: (_c, n) => n, default: () => false }),
  shownZone: Annotation<ShownZone | null>({ reducer: (_c, n) => n, default: () => null }),
  /** The place given in reply to "which harbour?"; `question` is then the first one again. */
  replyPlace: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),
  /** They said they are at sea, although the phone is on land. */
  saysAtSea: Annotation<boolean>({ reducer: (_c, n) => n, default: () => false }),
  /** Kinds of answer that were missing and were put right before sending. */
  repaired: Annotation<string[]>({ reducer: (_c, n) => n, default: () => [] }),
  clarification: Annotation<Clarification | null>({ reducer: (_c, n) => n, default: () => null }),

  tasks: Annotation<ExecutionTask[]>({ reducer: (_c, n) => n, default: () => [] }),
  taskResults: Annotation<Record<string, TaskResult>>({
    reducer: mergeResults,
    default: () => ({}),
  }),
  safety: Annotation<SafetyReport | null>({ reducer: (_c, n) => n, default: () => null }),
  brief: Annotation<ResponseBrief | null>({ reducer: (_c, n) => n, default: () => null }),
  partlyEnglish: Annotation<boolean>({ reducer: (_c, n) => n, default: () => false }),
  modelCalls: Annotation<number>({ reducer: (c, n) => c + n, default: () => 0 }),

  /** Account asking, or null when anonymous. See `AgentContext.viewerId`. */
  viewerId: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),

  findings: Annotation<AgentFindings>({ reducer: mergeFindings, default: () => ({}) }),
  evidence: Annotation<Evidence[]>({ reducer: concat<Evidence>, default: () => [] }),
  sources: Annotation<SourceRef[]>({ reducer: concat<SourceRef>, default: () => [] }),
  trace: Annotation<AgentTrace[]>({ reducer: concat<AgentTrace>, default: () => [] }),

  answer: Annotation<string>({ reducer: (_c, n) => n, default: () => '' }),
  usedModel: Annotation<boolean>({ reducer: (_c, n) => n, default: () => false }),
  /** The provider and model that actually rendered the answer, when one did. */
  llmProvider: Annotation<'gemini' | 'groq' | null>({ reducer: (_c, n) => n, default: () => null }),
  llmModel: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),
  fallbackReason: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),
});

export type GraphStateType = typeof GraphState.State;
