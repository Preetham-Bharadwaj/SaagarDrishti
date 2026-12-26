import type {
  AgentFindings,
  AgentName,
  SafetyIssue,
  SafetyReport,
  SourceRef,
} from '@saagardrishti/shared';
import { decidesTrip, levelAsRead, pfzUsable } from '@saagardrishti/shared';

import { windowFor } from '../agents/types';
import { isForecastSource } from '../datasources/sourceRegistry';

import type { QueryPlan } from '../llm/planner';

/**
 * The independent safety layer.
 *
 * Runs after every agent and before any wording. Pure and deterministic: it
 * reads what was retrieved, never asks a model, and its verdicts are attached
 * to the answer as fixed caveats the writer cannot drop. It can withhold a
 * route; it can never upgrade anything to "safe".
 */

/** INCOIS issues PFZ advisories for a few days at most. */
/** A cached forecast older than this no longer describes the coming hours. */
const FORECAST_MAX_AGE_SECONDS = 6 * 3600;

export interface SafetyInput {
  plan: QueryPlan;
  findings: AgentFindings;
  sources: SourceRef[];
  /** Agents that actually ran, whatever came of it. */
  ran: ReadonlySet<AgentName>;
  /** Set when the position is an old fix; the text to show. */
  locationNote: string | null;
  /** Names of restricted areas the planned route passes through, or null when not checked. */
  routeCrossings: string[] | null;
  now?: Date;
}

/** Sources whose word on warnings is official. */
function officialWarningStatus(input: SafetyInput): SafetyReport['officialWarnings'] {
  if (!input.ran.has('gis_risk_agent') && !input.ran.has('weather_agent')) {
    return 'not_requested';
  }
  const read = (id: string): boolean =>
    input.sources.some((source) => source.id === id && source.status === 'live');
  const alerts = input.findings.alertFeed?.status === 'checked';
  // The coast's own bulletin, in force for the trip: not a sea-area one, not the
  // open-sea forecast, and not one that was read for another coast.
  const bulletins = read('imd-marine-bulletin') && input.findings.bulletinsRead === true;
  if (alerts && bulletins) return 'checked';
  const some = input.findings.alertFeed?.status === 'partial';
  return alerts || bulletins || some ? 'partial' : 'unavailable';
}

/** True when the question is one a warning would change the answer to. */
export function isSafetyRelevant(plan: QueryPlan): boolean {
  return plan.agents.includes('gis_risk_agent');
}

export function validateSafety(input: SafetyInput): SafetyReport {
  const { findings, plan, sources } = input;
  const now = input.now ?? new Date();
  const issues: SafetyIssue[] = [];
  const add = (
    code: SafetyIssue['code'],
    severity: SafetyIssue['severity'],
    message: string,
    names?: string,
  ): void => {
    issues.push({ code, severity, message, ...(names ? { names } : {}) });
  };

  // --- Were official warnings read at all? ---------------------------------
  const officialWarnings = officialWarningStatus(input);
  if (isSafetyRelevant(plan)) {
    if (officialWarnings === 'unavailable') {
      add(
        'warnings_unverified',
        'critical',
        'Official warnings could not be checked right now. This does NOT mean there are none.',
      );
    } else if (officialWarnings === 'partial') {
      add(
        'warnings_partly_verified',
        'caution',
        findings.alertFeed?.status === 'partial'
          ? 'Only part of the official warnings could be read. One that is not shown here may be in force.'
          : findings.alertFeed?.status === 'checked'
            ? 'The IMD coastal bulletin for this coast and time could not be read. Only the NDMA SACHET alert feed was checked for warnings.'
            : 'The NDMA SACHET alert feed could not be read. Only IMD sea bulletins were checked for warnings.',
      );
    }
  }
  if (plan.capabilities.includes('CHECK_CYCLONE') && findings.cyclones === undefined) {
    add(
      'cyclone_unverified',
      'critical',
      'No cyclone feed could be read, so this answer cannot say whether a cyclone is active.',
    );
  }

  const inForce =
    (findings.alerts ?? []).filter(decidesTrip).length +
    (findings.bulletins ?? []).filter((bulletin) => bulletin.warning?.trim()).length +
    (findings.highSeas?.stormWarning ? 1 : 0);
  if (inForce > 0) {
    add(
      'official_warning_in_force',
      'critical',
      'An official warning is in force. It comes before everything else in this answer.',
    );
    if (levelAsRead(findings.risk) === 'low') {
      add(
        'conflicting_evidence',
        'caution',
        'The forecast looks calm but an official warning is in force. Follow the warning.',
      );
    }
  }

  // --- Is the forecast there, and recent? -----------------------------------
  if (input.ran.has('weather_agent')) {
    if (!findings.marine && !findings.weather) {
      add(
        'forecast_missing',
        'critical',
        'No wave or wind forecast could be read for that time, so conditions are unknown.',
      );
    } else if (!findings.marine || !findings.weather) {
      add(
        'forecast_missing',
        'caution',
        findings.marine
          ? 'The wind forecast could not be read. Only waves were checked.'
          : 'The wave forecast could not be read. Only wind was checked.',
      );
    }
    const stale = sources.some(
      (source) =>
        isForecastSource(source.id) && (source.ageSeconds ?? 0) > FORECAST_MAX_AGE_SECONDS,
    );
    if (stale) {
      add(
        'forecast_stale',
        'caution',
        'The forecast used here is more than 6 hours old. Check a newer one before sailing.',
      );
    }
  }

  if (input.locationNote) {
    add('position_stale', 'caution', input.locationNote);
  }

  // --- Fishing zones ---------------------------------------------------------
  const pfz = findings.pfz ?? [];
  const window = windowFor(input.plan, now);
  const trip = { from: new Date(window.fromIso), to: new Date(window.toIso) };
  const old = pfz.filter((advisory) => !pfzUsable(advisory, trip));
  if (old.length > 0) {
    const dated = old.map((advisory) => advisory.advisoryDate).find((date) => date !== null);
    add(
      'advisory_expired',
      'caution',
      `${old.length === pfz.length ? 'The' : 'A'} fishing-zone advisory shown ${dated ? `is dated ${dated}` : 'has no date'} and does not cover ${window.label}. It is shown as an old one and is not recommended.`,
    );
  }
  if (findings.pfzAvailability?.state === 'cached') {
    add(
      'advisory_stored',
      'caution',
      'INCOIS could not be reached, so these fishing zones come from the last stored advisory.',
    );
  }
  if (findings.pfzAvailability?.state === 'partial') {
    add(
      'advisory_partial',
      'caution',
      'Part of the INCOIS fishing-zone list could not be read. Some zones may be missing.',
    );
  }
  if (pfz.some((advisory) => advisory.geofenceWarning !== null)) {
    add(
      'zone_restricted',
      'caution',
      'At least one of these fishing zones is in or near restricted water. It is marked to avoid.',
    );
  }
  if (
    pfz.some(
      ({ conditions }) =>
        conditions !== undefined &&
        (conditions.level === 'high' ||
          conditions.level === 'severe' ||
          conditions.officialWarning !== null),
    )
  ) {
    add(
      'zone_rough',
      'caution',
      'Poor conditions are expected at one or more of these fishing zones.',
    );
  }

  // --- The route, checked again after planning ---------------------------------
  let routeWithheld = false;
  if (findings.route) {
    if (input.routeCrossings === null) {
      add(
        'route_unverified',
        'caution',
        'The route could not be re-checked against restricted areas.',
      );
    } else if (input.routeCrossings.length > 0) {
      const names = input.routeCrossings.join(', ');
      // Someone trying to get home keeps the route, with the warning on it:
      // taking it away would leave them with nothing.
      routeWithheld = !plan.capabilities.includes('RETURN_TO_SHORE');
      add(
        'route_crosses_restricted',
        'critical',
        routeWithheld
          ? `The route found would cross ${names}, so it is not shown.`
          : `This way back crosses ${names}. Do not fish there, and ask your harbour or the Coast Guard if unsure.`,
        names,
      );
    }
    if (findings.route.avoided.length === 0) {
      add('route_unverified', 'caution', 'The route has not been checked against the coastline.');
    }
  }

  return { officialWarnings, issues, routeWithheld };
}
