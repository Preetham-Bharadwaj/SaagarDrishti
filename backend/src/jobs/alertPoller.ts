import {
  cachePrune,
  fetchGdacsCyclones,
  fetchHighSeasForecast,
  fetchMoreStorms,
  fetchPfzAdvisories,
  readHarbourWinds,
} from '../datasources';
import { env } from '../config/env';
import { listActiveAlerts, refreshAlerts } from '../services/alertService';
import { listFeatures } from '../services/geoService';
import { purgeExpiredMonitors } from '../services/safetyMonitor';
import { purgeFamilyTrips } from '../services/familyService';
import { clearOldChats, purgeExpiredCredentials } from '../services/visitorService';
import { logger } from '../utils/logger';

/**
 * Background refresh of the official alert feed.
 *
 * Runs in-process because the platform targets free hosting tiers where a
 * separate worker is not available. It is deliberately forgiving: a failed
 * poll logs and waits for the next tick rather than crashing the API, and the
 * stored alerts simply age until the feed returns.
 */

let timer: NodeJS.Timeout | null = null;
let running = false;

/** After a read that failed: soon, and once. The next regular one comes as usual. */
const RETRY_MS = 60_000;
let retry: NodeJS.Timeout | null = null;

function tryAgainSoon(): void {
  if (retry || !timer) return;
  retry = setTimeout(() => {
    void tick().finally(() => {
      retry = null;
    });
  }, RETRY_MS);
  retry.unref();
}

async function tick(): Promise<void> {
  // Never let two polls overlap if one is slow.
  if (running) {
    logger.debug('Alert poll skipped: the previous run is still in flight');
    return;
  }
  running = true;

  try {
    // Costs a request only when the three-hour copy has run out. It means an
    // answer rarely has to wait for INCOIS, and has a recent copy when it fails.
    // Beside the alerts, not after them: storing those takes over a minute on a
    // hosted database, and the first question after a start came before it.
    const zones = fetchPfzAdvisories(null, { background: true });
    const storms = fetchGdacsCyclones(null, { background: true });
    const openSea = fetchHighSeasForecast({ background: true });
    // IMD's outlook and storm bulletin, JTWC and NASA: kept warm, so that a
    // cyclone question finds them read instead of waiting for four servers.
    const moreStorms = fetchMoreStorms(null, { background: true });
    // The wind at every harbour, for the hours when Open-Meteo refuses.
    const winds = listFeatures({ limit: 500 })
      .then((found) =>
        readHarbourWinds(
          found.flatMap(({ geometry }) => {
            const [longitude, latitude] = geometry.coordinates;
            return longitude === undefined || latitude === undefined
              ? []
              : [{ latitude, longitude }];
          }),
        ),
      )
      .catch((error: unknown) => logger.warn({ err: error }, 'Harbour winds were not read'));
    const result = await refreshAlerts();
    const log = result.status === 'failed' ? logger.warn.bind(logger) : logger.info.bind(logger);
    log({ fetched: result.fetched, stored: result.stored, status: result.status }, result.message);
    if (result.status === 'failed') tryAgainSoon();
    // Read back once here, so that nobody's page waits for the new outlines.
    await listActiveAlerts();

    await Promise.all([zones, storms, openSea, moreStorms, winds]);

    await purgeExpiredMonitors();
    await purgeExpiredCredentials();
    await purgeFamilyTrips();
    const pruned = await cachePrune();
    if (pruned > 0) {
      logger.debug({ pruned }, 'Pruned expired cache entries');
    }
    // By itself: housekeeping that fails must not have the warnings read again.
    await clearOldChats().catch((error: unknown) =>
      logger.warn({ err: error }, 'Old chats were not looked through'),
    );
  } catch (error) {
    logger.error({ err: error }, 'Alert poll failed');
    // One lost connection must not leave the warnings unread for a quarter of an hour.
    tryAgainSoon();
  } finally {
    running = false;
  }
}

export function startAlertPoller(): void {
  if (env.alerts.pollIntervalSeconds === 0) {
    logger.info('Alert poller disabled (ALERT_POLL_INTERVAL_SECONDS=0)');
    return;
  }
  if (timer) {
    return;
  }

  const intervalMs = env.alerts.pollIntervalSeconds * 1000;
  logger.info({ intervalSeconds: env.alerts.pollIntervalSeconds }, 'Starting alert poller');

  // First run is delayed so startup is not blocked on a slow upstream.
  setTimeout(() => void tick(), 5_000).unref();
  timer = setInterval(() => void tick(), intervalMs);
  // Does not hold the process open on shutdown.
  timer.unref();
}

export function stopAlertPoller(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
    if (retry) clearTimeout(retry);
    retry = null;
  }
}

export { tick as runAlertPollOnce };
