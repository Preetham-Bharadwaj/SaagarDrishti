import type { PfzAvailability } from './pfzValidity';
import type { AlertFeedReport, MarineAlert } from './alerts';
import type { ChatMessage } from './chat';
import type { CommunityFindings, CommunityLayer } from './community';
import type { CoastalFeature } from './geo';
import type { GeoPoint } from './geo';
import type {
  CycloneTrack,
  HighSeasReading,
  MarineBulletin,
  MarineForecast,
  OceanField,
  OceanComparison,
  OceanSnapshot,
  PfzAdvisory,
  SeaBasin,
  TideReading,
  TropicalOutlook,
  WeatherForecast,
} from './marine';
import type {
  AnswerClaim,
  Clarification,
  ExecutionReport,
  MapDirectives,
  QueryUnderstanding,
  SafetyReport,
} from './planning';
import type { OfficialBulletinLink, OfficialPage } from './officialLinks';
import type { GeofenceReport, RiskAssessment, RoutePlan } from './risk';
import type { DepartureChoice, RouteAssessment } from './routing';
import type { MonitoringEvidence } from './safety';
import type { AgentName, AgentTrace, Evidence, SourceRef } from './sources';
import type { TripAssessment } from './tripAssessment';

/** Everything the frontend needs to draw the answer on the map. */
export interface MapLayerPayload {
  focus: GeoPoint | null;
  pfz: PfzAdvisory[];
  /** Absent on answers that did not look for zones. */
  pfzAvailability?: PfzAvailability;
  alerts: MarineAlert[];
  cyclones: CycloneTrack[];
  route: RoutePlan | null;
  /** Every option compared for `route`. Absent in answers stored before it existed. */
  routeAssessment?: RouteAssessment | null;
  /** The marked areas near the place. Their outlines come from `/geo/zones`. */
  zones: Array<{ id: string; name: string; kind: string }>;
  /**
   * User-reported observations and approximate shared activity. Optional so
   * answers stored before Community Insights still read correctly.
   */
  community?: CommunityLayer | null;
}

/** Stored verbatim in `chat_messages.metadata` and rendered by the UI. */
/** The full findings behind a short answer, as headed lists. */
export interface AnswerDetails {
  sections: Array<{ heading: string; lines: string[] }>;
  /** What was assumed, missing or approximate. */
  limits: string[];
}

/** A harbour of the platform's list the user said they now leave from. */
export interface DepartureHarbour {
  id: string;
  name: string;
  state: string;
  point: GeoPoint;
}

export interface AssistantMetadata {
  phase: number;
  locale: string;
  /** BCP-47 tag detected from the user's text; null when detection was skipped. */
  detectedLanguage: string | null;
  plannedAgents: AgentName[];
  trace: AgentTrace[];
  evidence: Evidence[];
  sources: SourceRef[];
  risk: RiskAssessment | null;
  /**
   * Set when no device position was given and a place named in the question
   * was used instead, e.g. "Chennai Port, Tamil Nadu". The UI must show it.
   */
  assumedLocation: string | null;
  /** Set only when the user asked, in words, to leave from another harbour. */
  departure?: DepartureHarbour | null;
  layers: MapLayerPayload | null;
  /** Fixed rescue guidance, sent without any planning. */
  emergency?: boolean;
  /** Whether this phone's reading may be read out to the rescuers. */
  emergencyPlace?: 'phone' | 'unknown' | 'other_vessel';
  llm: {
    provider: 'gemini' | 'groq' | 'rule-based';
    model: string | null;
    /** Set when a model was configured but every call failed and rules took over. */
    fallbackReason?: string;
  };
  /** True when part of the answer had to be left in English. */
  partlyEnglish?: boolean;
  /** Everything behind the short answer, in English, for the Details view. */
  details?: AnswerDetails | null;
  /** True when any agent ran degraded, so the UI can flag partial answers. */
  partial: boolean;
  // --- Optional: absent on answers stored before multi-agent planning ---
  understanding?: QueryUnderstanding;
  clarification?: Clarification | null;
  execution?: ExecutionReport;
  safety?: SafetyReport;
  map?: MapDirectives;
  /** The official bulletin page for the answer's own coast, when it was not read for it. */
  officialBulletin?: OfficialBulletinLink;
  /** Official pages for what was asked about and could not be read. */
  officialPages?: OfficialPage[];
  /** The one judgement of the trip that every part of the screen reads. */
  trip?: TripAssessment | null;
  claims?: AnswerClaim[];
  /**
   * Set when the answer is about a whole sea, not a place: the map frames it, and
   * the trip and zones stay put away. `outlook` is the IMD outlook it was read from.
   */
  region?: RegionAnswer | null;
}

export interface RegionAnswer {
  seas: SeaBasin[];
  frame: { south: number; west: number; north: number; east: number };
  outlook: {
    issuedAt: string;
    /** The last hour IMD's table covers. */
    coversUntil: string | null;
    /** After this we stop using it (36 h from issue). */
    usableUntil: string;
  } | null;
}

/** One zone's place in SaagarDrishti's own ordering. INCOIS does not rank. */
export interface ZoneRankFact {
  id: string;
  rank: number;
  recommended: boolean;
  /** No listed zone with a known distance is closer. */
  nearest?: boolean;
  /** Forecast waves clearly lower than at every other zone whose waves were read. */
  lowerWaves?: boolean;
  /** Clearly fewer boats are shared near it than near another: `compareZoneActivity`. */
  fewerBoats?: boolean;
  /** How much farther than the nearest current zone, in whole km. */
  extraKm?: number | null;
  /** How much of the sea there was read: see `zoneCheck`. */
  check?: 'full' | 'partial' | 'none';
}

/** Structured results an agent can contribute to the shared graph state. */
export interface AgentFindings {
  marine?: MarineForecast;
  weather?: WeatherForecast;
  bulletins?: MarineBulletin[];
  /**
   * True only when IMD's coastal bulletin for this very coast was read and is
   * in force when the trip starts. A sea-area, port or high-seas bulletin, or
   * one for another coast, does not make it true.
   */
  bulletinsRead?: boolean;
  /** Where to read it, when `bulletinsRead` is not true. */
  officialBulletin?: OfficialBulletinLink;
  /** IMD's open-sea forecast here. May warn; never stands for the coastal bulletin. */
  highSeas?: HighSeasReading;
  /** True only when IMD's own list of port warnings was read for this answer. */
  portWarningsRead?: boolean;
  /**
   * Storms from every report that was read, merged. `[]` only when IMD or GDACS
   * was read: JTWC, NASA or the outlook having none never means "none".
   */
  cyclones?: CycloneTrack[];
  /**
   * Who `cyclones` is from: IMD's track, else IMD's storm bulletin in force, else
   * GDACS, else only supplementary reports (JTWC, NASA). Only IMD is official.
   */
  cycloneSource?: 'imd-cyclone' | 'imd-storm-bulletin' | 'gdacs-cyclone' | 'supplementary';
  /** IMD's tropical outlook, when one still in use was read. Never a coastal bulletin. */
  outlook?: TropicalOutlook;
  /** The outlook's wind warning, when it names this coast. An IMD warning, not a clearance. */
  outlookWarning?: string;
  /** The newest outlook that was read, when it was too old to use. Said, never used. */
  outlookStale?: { issuedAt: string };
  pfz?: PfzAdvisory[];
  /** What could be learned from INCOIS. Set on every PFZ run, zones or none. */
  pfzAvailability?: PfzAvailability;
  /** `pfz` in the order it is numbered, with the factors behind the order. */
  zoneRanking?: ZoneRankFact[];
  ocean?: OceanSnapshot;
  /** A spread of sampled points, for a "which regions/areas..." question. */
  oceanSurvey?: OceanField;
  tide?: TideReading;
  /** Now against the same weeks of earlier years, for "why has the catch fallen". */
  oceanHistory?: OceanComparison[];
  geofence?: GeofenceReport;
  alerts?: MarineAlert[];
  risk?: RiskAssessment;
  route?: RoutePlan;
  /** The calmer option, when the user asked to compare routes. */
  alternativeRoute?: RoutePlan;
  /** Every option compared, with what rules each in or out. */
  routeAssessment?: RouteAssessment;
  /** Why no route was planned, when the destination could not be settled. */
  routeProblem?: string;
  /** The trip as a whole: see `assessTrip`. Null when none was asked about. */
  trip?: TripAssessment | null;
  /** Set instead of a route when the user is inland and must pick a harbour. */
  departureChoices?: DepartureChoice[];
  /** Whether the official alert feed had actually been read recently. */
  alertFeed?: AlertFeedReport;
  /** Harbours near the user, for "where is the nearest shelter" questions. */
  nearbyHarbours?: CoastalFeature[];
  /** The last check of the user's running safety watch. Decided without a model. */
  monitoring?: MonitoringEvidence;
  /** User-reported, unverified; never an input to the hazard rating. */
  community?: CommunityFindings;
}

export interface ConversationTurn {
  role: ChatMessage['role'];
  content: string;
}
