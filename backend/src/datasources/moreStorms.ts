import type { CycloneTrack, GeoPoint, TropicalOutlook } from '@saagardrishti/shared';

import { fetchEonetStorms } from './eonet';
import { fetchStormBulletin, type StormBulletin } from './highSeas';
import type { FetchOutcome } from './httpClient';
import { fetchTropicalOutlook } from './imdOutlook';
import { fetchJtwcWarnings, type JtwcReading } from './jtwc';

/**
 * The cyclone reports beyond IMD's track and GDACS: IMD's outlook and storm
 * bulletin, JTWC and NASA EONET. Read side by side, each with a short wait, so
 * none of them can hold an answer up; the alert poller keeps them warm.
 */
export interface MoreStorms {
  outlook: FetchOutcome<TropicalOutlook>;
  bulletin: FetchOutcome<StormBulletin>;
  jtwc: JtwcReading;
  eonet: FetchOutcome<CycloneTrack[]>;
}

export async function fetchMoreStorms(
  near: GeoPoint | null,
  { background = false }: { background?: boolean } = {},
): Promise<MoreStorms> {
  const [outlook, bulletin, jtwc, eonet] = await Promise.all([
    fetchTropicalOutlook({ background }),
    fetchStormBulletin({ background }),
    fetchJtwcWarnings(near, { background }),
    fetchEonetStorms(near, { background }),
  ]);
  return { outlook, bulletin, jtwc, eonet };
}
