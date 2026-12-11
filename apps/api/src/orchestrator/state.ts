import type {
  AgentFindings,
  AgentTrace,
  ConversationTurn,
  Evidence,
  GeoPoint,
  SourceRef,
} from '@saagardrishti/shared';
import { Annotation } from '@langchain/langgraph';

import type { QueryPlan } from '../llm/planner';

/** Later findings win per key; agents never write the same key twice. */
function mergeFindings(current: AgentFindings, incoming: AgentFindings): AgentFindings {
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
  history: Annotation<ConversationTurn[]>({ reducer: (_c, n) => n, default: () => [] }),

  plan: Annotation<QueryPlan | null>({ reducer: (_c, n) => n, default: () => null }),

  /**
   * Set when no device position was supplied and a place named in the question
   * was used instead. The answer must say so: a hazard reading for somewhere
   * the user did not stand is only useful if they know where it is for.
   */
  assumedPlace: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),

  findings: Annotation<AgentFindings>({ reducer: mergeFindings, default: () => ({}) }),
  evidence: Annotation<Evidence[]>({ reducer: concat<Evidence>, default: () => [] }),
  sources: Annotation<SourceRef[]>({ reducer: concat<SourceRef>, default: () => [] }),
  trace: Annotation<AgentTrace[]>({ reducer: concat<AgentTrace>, default: () => [] }),

  answer: Annotation<string>({ reducer: (_c, n) => n, default: () => '' }),
  usedModel: Annotation<boolean>({ reducer: (_c, n) => n, default: () => false }),
  fallbackReason: Annotation<string | null>({ reducer: (_c, n) => n, default: () => null }),
});

export type GraphStateType = typeof GraphState.State;
