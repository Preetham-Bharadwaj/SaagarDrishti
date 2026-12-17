import {
  isActiveAlert,
  SEVERITY_RANK,
  type AlertSeverity,
  type SafetyAlert,
} from '@saagardrishti/shared';

import type { Hazard, HazardFamily } from './safetyHazard';

/**
 * One hazard over time: new, unchanged, worse, seen, gone.
 *
 * Pure. The rule that matters: an alert ends only when its source was read
 * again and no longer says so, or when its own validity ran out. A source
 * that went quiet ends nothing; the alert stays, marked as not re-checked.
 */

/** Alerts as kept between checks. The extra fields never leave the server. */
export interface StoredAlert extends SafetyAlert {
  family: HazardFamily;
  materialKey: string;
  endedAt: string | null;
  /** Severity the user was last told about, and when. */
  notifiedSeverity: AlertSeverity;
  notifiedAt: string;
}

/** A hazard that ends and comes straight back is the same news. */
const REAPPEAR_QUIET_MS = 30 * 60_000;
/** A change of wording alone is announced at most this often. */
const MATERIAL_COOLDOWN_MS = 5 * 60_000;

function firstSeen(hazard: Hazard, now: string): StoredAlert {
  return {
    ...hazard,
    lastCheckedAt: now,
    verified: true,
    status: 'new',
    revision: 1,
    firstSeenAt: now,
    acknowledgedAt: null,
    endedAt: null,
    notifiedSeverity: hazard.severity,
    notifiedAt: now,
  };
}

function seenAgain(hazard: Hazard, before: StoredAlert, now: string): StoredAlert {
  const rank = SEVERITY_RANK[hazard.severity];
  const sinceTold = Date.parse(now) - Date.parse(before.notifiedAt);
  const quietOver = sinceTold >= REAPPEAR_QUIET_MS;
  const returned = !isActiveAlert(before) && quietOver;
  const reworded = hazard.materialKey !== before.materialKey;

  const announce =
    // Worse than the user was ever told: always, at once.
    rank > SEVERITY_RANK[before.notifiedSeverity] ||
    // Eased and climbed again: only once the earlier notice is old.
    (rank > SEVERITY_RANK[before.severity] && quietOver) ||
    (reworded && rank >= SEVERITY_RANK[before.severity] && sinceTold >= MATERIAL_COOLDOWN_MS) ||
    returned;
  // Something new to say about a hazard is something not yet acknowledged.
  const acknowledgedAt = announce ? null : before.acknowledgedAt;

  return {
    ...firstSeen(hazard, now),
    // Not told yet: keep the old key, so it is announced once the wait is over.
    materialKey: announce ? hazard.materialKey : before.materialKey,
    firstSeenAt: returned ? now : before.firstSeenAt,
    revision: before.revision + (announce ? 1 : 0),
    notifiedAt: announce ? now : before.notifiedAt,
    notifiedSeverity: announce ? hazard.severity : before.notifiedSeverity,
    acknowledgedAt,
    status: acknowledgedAt
      ? 'acknowledged'
      : returned
        ? 'new'
        : announce || reworded || hazard.severity !== before.severity
          ? 'updated'
          : 'active',
  };
}

export interface Reconciled {
  /** Everything to remember, including alerts that ended recently. */
  stored: StoredAlert[];
  /** Ended in this very check. */
  ended: Array<{ id: string; status: 'expired' | 'resolved' }>;
}

export function reconcileAlerts(
  previous: readonly StoredAlert[],
  hazards: readonly Hazard[],
  evaluated: ReadonlySet<HazardFamily>,
  now: Date,
): Reconciled {
  const at = now.toISOString();
  const known = new Map(previous.map((alert) => [alert.id, alert]));
  const current = new Map<string, StoredAlert>();
  for (const hazard of hazards) {
    const before = known.get(hazard.id);
    const alert = before ? seenAgain(hazard, before, at) : firstSeen(hazard, at);
    // Still listed, but from a feed that has not been read lately.
    current.set(hazard.id, { ...alert, verified: evaluated.has(hazard.family) });
  }

  const stored = [...current.values()];
  const ended: Reconciled['ended'] = [];
  for (const alert of previous) {
    if (current.has(alert.id)) continue;
    if (!isActiveAlert(alert)) {
      // Remembered only so that it can come back without a second alarm.
      if (alert.endedAt && now.getTime() - Date.parse(alert.endedAt) < REAPPEAR_QUIET_MS) {
        stored.push(alert);
      }
      continue;
    }
    const expired = alert.validTo !== null && Date.parse(alert.validTo) <= now.getTime();
    if (expired || evaluated.has(alert.family)) {
      const status = expired ? 'expired' : 'resolved';
      stored.push({ ...alert, status, endedAt: at });
      ended.push({ id: alert.id, status });
    } else {
      stored.push({ ...alert, verified: false });
    }
  }
  return { stored, ended };
}

/** Marks one as seen. It stays active, on the list and on the map. */
export function acknowledgeAlert(
  alerts: readonly StoredAlert[],
  id: string,
  now: Date,
): { alerts: StoredAlert[]; alert: StoredAlert } | null {
  const target = alerts.find((alert) => alert.id === id && isActiveAlert(alert));
  if (!target) return null;
  const alert: StoredAlert = {
    ...target,
    status: 'acknowledged',
    acknowledgedAt: target.acknowledgedAt ?? now.toISOString(),
  };
  return { alerts: alerts.map((item) => (item.id === id ? alert : item)), alert };
}

export function publicAlert(stored: StoredAlert): SafetyAlert {
  const { family, materialKey, endedAt, notifiedSeverity, notifiedAt, ...alert } = stored;
  void [family, materialKey, endedAt, notifiedSeverity, notifiedAt];
  return alert;
}

/** The public view of what is active: worst first, then nearest. */
export function publicAlerts(stored: readonly StoredAlert[]): SafetyAlert[] {
  return stored
    .filter(isActiveAlert)
    .sort(
      (a, b) =>
        SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
        (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
        a.id.localeCompare(b.id),
    )
    .map(publicAlert);
}
