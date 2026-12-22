import {
  assessTrip,
  decidesTrip,
  effectOf,
  tellsToStayAshore,
  wordsOf,
  type AgentFindings,
  type RiskLevel,
  type TripAssessment,
  type TripRoute,
  type TripZone,
} from '@saagardrishti/shared';

import { windowFor } from '../agents/types';
import type { QueryPlan } from '../llm/planner';

/**
 * Gathers what one answer found into the facts `assessTrip` judges. This is
 * the only place the backend makes that judgement; everything that speaks about
 * the trip reads the result.
 */

/** Whether an official warning tells fishermen to stay ashore. */
export const warnedAshore = (findings: AgentFindings): boolean =>
  [
    ...(findings.alerts ?? []).filter(decidesTrip).map(wordsOf),
    ...(findings.bulletins ?? []).map((bulletin) => bulletin.warning ?? ''),
  ].some(tellsToStayAshore);

const isRough = (level: RiskLevel | undefined): boolean => level === 'high' || level === 'severe';

/** The zone the answer is about, else the one to look at first. */
function zoneFacts(findings: AgentFindings, shownZoneId: string | null): TripZone | null {
  const ranking = findings.zoneRanking ?? [];
  const routed = findings.routeAssessment?.options[0]?.destination;
  const wanted = shownZoneId ?? (routed?.type === 'fishing_zone' ? routed.id : null);
  const fact =
    ranking.find(({ id }) => id === wanted) ??
    ranking.find(({ recommended }) => recommended) ??
    ranking.find(({ rank }) => rank === 1);
  const advisory = findings.pfz?.find(({ id }) => id === fact?.id);
  if (!fact || !advisory) return null;
  return {
    id: fact.id,
    rank: fact.rank,
    nearest: fact.nearest === true,
    check: fact.check ?? 'none',
    candidate: fact.recommended,
    against:
      advisory.geofenceWarning !== null ||
      Boolean(advisory.conditions?.officialWarning) ||
      isRough(advisory.conditions?.level),
  };
}

function routeFacts(findings: AgentFindings, zone: TripZone | null, withheld: boolean): TripRoute {
  if (withheld) return 'excluded';
  const { options = [], selectedId } = findings.routeAssessment ?? {};
  const ways = options.filter(({ destination }) => destination.id === zone?.id);
  return (ways.find(({ id }) => id === selectedId) ?? ways[0])?.status ?? 'not_checked';
}

/** Null when the answer is not about fishing zones or a trip to one. */
export function tripFrom(
  plan: Pick<QueryPlan, 'timeframe' | 'window' | 'agents' | 'fishingTrip'>,
  findings: AgentFindings,
  {
    shownZoneId = null,
    routeWithheld = false,
  }: { shownZoneId?: string | null; routeWithheld?: boolean } = {},
): TripAssessment | null {
  if (!plan.fishingTrip && !plan.agents.includes('pfz_agent')) return null;
  const zone = zoneFacts(findings, shownZoneId);
  return assessTrip(
    {
      advisory: findings.pfzAvailability?.state ?? (findings.pfz ? 'current' : 'unavailable'),
      zone,
      sea: findings.risk?.level ?? 'unknown',
      seaComplete:
        findings.risk?.incomplete === false &&
        findings.marine?.summary.maxWaveHeightM != null &&
        findings.weather?.summary.maxWindSpeedKmh != null,
      // A warning nobody could make sense of is not a warning checked.
      feedRead:
        findings.alertFeed?.status === 'checked' &&
        !(findings.alerts ?? []).some((alert) => effectOf(alert) === 'withholds'),
      bulletinRead: findings.bulletinsRead === true,
      stayAshore: warnedAshore(findings),
      route: routeFacts(findings, zone, routeWithheld),
    },
    windowFor(plan),
  );
}
