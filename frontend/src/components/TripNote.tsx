import type { TripAssessment } from '@saagardrishti/shared';

import type { Translate } from '@/lib/i18n';
import { GAP_TEXT } from '@/lib/tripContext';

/**
 * Why a trip is not put forward, in a line or two. Says nothing when there is
 * nothing against it: silence here is never worded as "all is well".
 */
export function TripNote({ trip, t }: { trip: TripAssessment | null; t: Translate }) {
  if (trip?.verdict !== 'not_verified' && trip?.verdict !== 'not_advised') return null;
  // Being looked at now is not a thing that is missing.
  const gaps = trip.route === 'checking' ? trip.gaps.slice(0, -1) : trip.gaps;
  return (
    <p className="rounded-xl bg-caution-soft px-3 py-2 text-sm text-caution-ink">
      <strong>{t(trip.verdict === 'not_advised' ? 'tripAgainst' : 'tripCannot')}</strong>
      {gaps.length > 0 ? ` ${gaps.map((gap) => t(GAP_TEXT[gap])).join(' ')}` : null}
    </p>
  );
}
