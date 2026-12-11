import type { MarineAlert } from './alerts';
import type { ChatMessage } from './chat';
import type { CoastalFeature } from './geo';
import type { GeoPoint } from './geo';
import type {
  CycloneTrack,
  MarineBulletin,
  MarineForecast,
  OceanField,
  OceanSnapshot,
  PfzAdvisory,
  TideReading,
  WeatherForecast,
} from './marine';
import type { GeofenceReport, RiskAssessment, RoutePlan } from './risk';
import type { AgentName, AgentTrace, Evidence, SourceRef } from './sources';

/** Everything the frontend needs to draw the answer on the map. */
export interface MapLayerPayload {
  focus: GeoPoint | null;
  pfz: PfzAdvisory[];
  alerts: MarineAlert[];
  cyclones: CycloneTrack[];
  route: RoutePlan | null;
  /** Zone boundaries relevant to the answer, as GeoJSON-ready rings. */
  zones: Array<{ id: string; name: string; kind: string; rings: number[][][] }>;
}

/** Stored verbatim in `chat_messages.metadata` and rendered by the UI. */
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
  layers: MapLayerPayload | null;
  llm: {
    provider: 'gemini' | 'rule-based';
    model: string | null;
    /** Set when Gemini was configured but the call failed and rules took over. */
    fallbackReason?: string;
  };
  /** True when any agent ran degraded, so the UI can flag partial answers. */
  partial: boolean;
}

/** Structured results an agent can contribute to the shared graph state. */
export interface AgentFindings {
  marine?: MarineForecast;
  weather?: WeatherForecast;
  bulletins?: MarineBulletin[];
  cyclones?: CycloneTrack[];
  pfz?: PfzAdvisory[];
  ocean?: OceanSnapshot;
  /** A spread of sampled points, for a "which regions/areas..." question. */
  oceanSurvey?: OceanField;
  tide?: TideReading;
  geofence?: GeofenceReport;
  alerts?: MarineAlert[];
  risk?: RiskAssessment;
  route?: RoutePlan;
  /** Harbours near the user, for "where is the nearest shelter" questions. */
  nearbyHarbours?: CoastalFeature[];
}

export interface ConversationTurn {
  role: ChatMessage['role'];
  content: string;
}
