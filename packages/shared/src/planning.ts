import type { GeoPoint } from './geo';
import type { RouteDestinationType } from './routing';
import type { SourceStatus } from './sources';

/**
 * What a fisherman can ask for. A question may need several at once. This is
 * an allowlist: the language model may only choose from it, and anything else
 * it names is discarded.
 */
export const CAPABILITIES = [
  'FIND_PFZ',
  'COMPARE_PFZ',
  'FIND_LESS_CROWDED_PFZ',
  /** "Which fishing zones should I stay away from?" */
  'FIND_ZONES_TO_AVOID',
  'CHECK_FISHING_CONDITIONS',
  'CHECK_WEATHER',
  'CHECK_WAVES',
  'CHECK_TIDES',
  'CHECK_CYCLONE',
  'CHECK_LIGHTNING',
  'CHECK_OFFICIAL_WARNINGS',
  'ANALYZE_SST',
  'ANALYZE_CHLOROPHYLL',
  'ANALYZE_FISH_PRODUCTIVITY',
  'FIND_NEARBY_FISHERMEN',
  'GET_COMMUNITY_REPORTS',
  'CHECK_BOUNDARY',
  'PLAN_FISHING_ROUTE',
  'RETURN_TO_SHORE',
  'COMPARE_ROUTES',
  /** "Why this route?", "has the weather changed along it?" */
  'EXPLAIN_ROUTE',
  'EXPLAIN_PREVIOUS_RESULT',
  /** "Why did I receive this warning?" */
  'EXPLAIN_ALERT',
  /** "When should I go?", "morning or evening?", "when will the wind ease?" */
  'COMPARE_TIMES',
  /** "When should I come back?", "can I stay until evening?" */
  'PLAN_RETURN_TIME',
  /** "How long will it take to get there?" */
  'TRAVEL_TIME',
  /** "Why?", "why can't I go?": the reasons behind the decision about a trip. */
  'EXPLAIN_DECISION',
  /** "How do you know?" */
  'EXPLAIN_SOURCES',
  /** Understood, but nothing here can answer it: fuel cost, a sure catch. */
  'EXPLAIN_LIMIT',
  'GENERAL_MARINE_QUERY',
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/** The kind of answer a question wants, whatever it is about. */
export const QUESTION_KINDS = [
  'WHERE',
  'WHEN',
  'HOW_LONG',
  'HOW_FAR',
  'HOW_MUCH',
  'WHY',
  'WHICH',
  'CAN_I',
  'WHAT_IF',
  'COMPARE',
  'EXPLAIN',
  'FOLLOW_UP',
  'EMERGENCY',
  /** "How are the waves?": how things are. */
  'STATE',
] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** The one thing about the weather or the sea that was asked for by name. */
export const ASPECTS = [
  'waves',
  'swell',
  'current',
  'wind',
  'gusts',
  'windDirection',
  'rain',
  'visibility',
] as const;
export type Aspect = (typeof ASPECTS)[number];

/** Things people ask that this app has no data for. */
export const LIMIT_TOPICS = [
  'fuel',
  'species',
  'guarantee',
  'permission',
  'boatSize',
  'windUp',
] as const;
export type LimitTopic = (typeof LIMIT_TOPICS)[number];

export type TripModeName = 'shore' | 'sea';

/** What the browser knows about the asker, sent with each question. */
export interface ChatClientContext {
  /** `gps` was measured; `manual` is a harbour the user picked. */
  locationSource?: 'gps' | 'manual';
  /** ISO time the position was measured. An old fix is not "where I am now". */
  locatedAt?: string;
  accuracyM?: number;
  harbourName?: string;
  /**
   * The user tapped back to their own harbour or position: the place the
   * conversation was about is let go.
   */
  ownPlace?: boolean;
  mode?: TripModeName;
  /** IANA name, e.g. "Asia/Kolkata". */
  timezone?: string;
  /** Advisory the user has open on the map. Checked against what was shown. */
  selectedPfzId?: string;
  /** The registry id of a place tapped in the search list; never a position. */
  placeId?: string;
  /** The safety watch running on this phone, if any. Access is checked again. */
  monitorId?: string;
  /** The app's language was picked in the menu. A question in another one still decides. */
  languageChosen?: boolean;
  /** Harbour this boat left from, as remembered on the phone. */
  homeHarbourId?: string;
  /** The boat's usual speed, when the user has set it. */
  speedKmh?: number;
  /** The route on the map, so that "my route" means that one. */
  route?: ClientRoute;
}

/**
 * The route a question may be about. Only ids and figures the phone was given
 * by this API; used to find the same trip again and to say what changed.
 */
export interface ClientRoute {
  destinationType: RouteDestinationType;
  destinationId: string | null;
  destination: GeoPoint;
  /** Where it starts, so that it is not taken for a trip from somewhere else. */
  origin?: GeoPoint;
  mode: 'outbound' | 'return';
  assessedAt: string;
  waveM: number | null;
  windKmh: number | null;
}

/** A position among the zones the previous answer showed, or a pointer to one. */
export type ZoneReference =
  { kind: 'rank'; rank: number } | { kind: 'selected' } | { kind: 'another' };

export interface QueryUnderstanding {
  language: string;
  primary: Capability;
  secondary: Capability[];
  /** Absolute window the answer covers. */
  timeWindow: { fromIso: string; toIso: string; label: string };
  /** Where the answer is for, and how that was decided. */
  place: {
    /** 'nearest_port': the user is inland, and the answer says which port was used. */
    source: 'gps' | 'manual' | 'named' | 'previous' | 'nearest_port' | 'none';
    label: string | null;
  };
  zoneReference: ZoneReference | null;
  /** Context reused from earlier turns, for the developer view. */
  inherited: string[];
  understoodBy: 'rules' | 'model';
  /** What kind of answer was wanted, and what was asked about by name. */
  kind?: QuestionKind;
  aspect?: Aspect | null;
  /** The times compared, for "morning or evening?". */
  options?: Array<{ fromIso: string; toIso: string; label: string }>;
  /** Kinds of answer that were missing and had to be put right before sending. */
  repaired?: string[];
}

export interface Clarification {
  /**
   * `sea`: "the other sea" with no sea talked about before. `position`: the way
   * back needs to know where the boat is, and the phone is on land. `danger`: what
   * was said may be a call for help that the phone misheard.
   */
  missing: 'location' | 'zone' | 'sea' | 'position' | 'danger';
  question: string;
  /** Places to choose from. Each is a real one from the place list. */
  options?: string[];
  /** What the phone can offer to do about it. Nothing is ever started by itself. */
  actions?: Array<'locate' | 'choosePlace'>;
}

// --- Execution --------------------------------------------------------------

/** Everything the planner may run. Nothing else exists to the graph. */
export const TOOL_NAMES = [
  'weather_agent',
  'pfz_agent',
  'ocean_data_agent',
  'community_agent',
  'gis_risk_agent',
  'zone_comparison',
  'route_agent',
  'safety_validation',
  'response_agent',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export type TaskStatus = 'pending' | 'ok' | 'degraded' | 'skipped' | 'failed';

export interface ExecutionTask {
  id: string;
  tool: ToolName;
  args: Record<string, string | number | boolean | null>;
  /** Tasks whose output this one reads. */
  dependsOn: string[];
  /** The subset of `dependsOn` it cannot run without. */
  requires: string[];
  timeoutMs: number;
  /** Findings this task has to produce for the answer to rest on it. */
  evidence: string[];
  status: TaskStatus;
  attempts: number;
  durationMs: number | null;
  note: string | null;
}

export interface SafetyIssue {
  code:
    | 'official_warning_in_force'
    | 'warnings_unverified'
    | 'warnings_partly_verified'
    | 'cyclone_unverified'
    | 'advisory_expired'
    | 'advisory_stored'
    | 'advisory_partial'
    | 'forecast_stale'
    | 'forecast_missing'
    | 'position_stale'
    | 'conflicting_evidence'
    | 'zone_restricted'
    | 'zone_rough'
    | 'route_unverified'
    | 'route_crosses_restricted';
  severity: 'critical' | 'caution';
  message: string;
  /** The areas it is about, for a message written in another language. */
  names?: string;
}

export interface SafetyReport {
  /** Whether official warnings were actually read. Never "all clear". */
  officialWarnings: 'checked' | 'partial' | 'unavailable' | 'not_requested';
  issues: SafetyIssue[];
  /** Set when a planned route was withheld because it failed a check. */
  routeWithheld: boolean;
}

/**
 * What the map should do with an answer. Ids and coordinates come only from
 * features the agents retrieved; the language model never contributes here.
 */
export interface MapDirectives {
  highlightPfzIds: string[];
  /** The one the answer is about; the card to open. */
  selectedPfzId: string | null;
  /** Layers worth switching on. Never a request to switch one off. */
  layers: string[];
  focus: GeoPoint | null;
  /**
   * The boundary line a question was about, and the spot of it that is nearest.
   * The map frames that stretch; it is no place to go to.
   */
  boundary?: { neighbour: string; nearest: GeoPoint } | null;
}

/** Which evidence each spoken part of the answer rests on. */
export interface AnswerClaim {
  section: string;
  evidenceIds: string[];
}

export interface ExecutionReport {
  tasks: ExecutionTask[];
  totalMs: number;
  modelCalls: number;
}

/** Plain steps shown while an answer is prepared. */
export type ProgressStep =
  | 'understanding'
  | 'zones'
  | 'weather'
  | 'ocean'
  | 'community'
  | 'warnings'
  | 'compare'
  | 'route'
  | 'answer';

/**
 * The forecast, sent on as soon as it is read and before the warnings are.
 * Figures only: what they mean for a trip is not said until all is checked.
 */
export interface SeaReading {
  maxWaveM: number | null;
  maxWindKmh: number | null;
}

/**
 * What has been settled so far, sent on before the answer is ready. Facts only:
 * none of these says whether a trip is wise, and none is to be worded so.
 */
export type TurnFinding =
  | {
      kind: 'place';
      /** The harbour or place answered for; null for the user's own position. */
      label: string | null;
      /** To about a kilometre. */
      point: GeoPoint | null;
      /** Start of the time asked about. */
      from: string;
      /** The trip this answer will plan or judge again, if it does. */
      trip: 'outbound' | 'return' | null;
    }
  /** Zones that are current for that time. A null count means they could not be read. */
  | { kind: 'zones'; count: number | null; nearestKm: number | null }
  /** `complete` is false when part of the official warnings could not be read. */
  | { kind: 'warnings'; count: number; complete: boolean };

/** One line of the streamed reply to `POST /chat/messages`. */
export type ChatStreamEvent<TResult> =
  | { type: 'progress'; step: ProgressStep }
  | { type: 'reading'; reading: SeaReading }
  | { type: 'found'; found: TurnFinding }
  | { type: 'result'; result: TResult }
  | { type: 'error'; error: { code: string; message: string } };

/** Freshness and reach of one fact. Null means the source did not say. */
export interface EvidenceProvenance {
  provider: string | null;
  availability: SourceStatus | null;
  retrievedAt: string | null;
  ageSeconds: number | null;
  validFrom: string | null;
  validTo: string | null;
  /** Where the fact applies, to ~1 km. */
  coverage: GeoPoint | null;
  limitation: string | null;
}
