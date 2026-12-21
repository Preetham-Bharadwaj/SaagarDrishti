import { BOUNDARY_DASH, BOUNDARY_INK, BOUNDARY_PATTERN } from './boundaryInk';
import type { ZoneGeometry } from '@/lib/api';
import { lookOf, type BoundaryLook } from '@/lib/boundaryLook';
import type { Translate } from '@/lib/i18n';

const KEY_TEXT = {
  treaty: 'bndKeyTreaty',
  approximate: 'bndKeyResearch',
  closed: 'bndKeyClosed',
  caution: 'bndKeyCaution',
  protected: 'bndKeyProtected',
} as const satisfies Record<BoundaryLook, string>;

/** What each way of drawing means: only for what is on the map now. */
export function BoundaryKeyList({ zones, t }: { zones: ZoneGeometry[]; t: Translate }) {
  const present = new Set(zones.map(lookOf));
  return (
    <ul className="space-y-1 text-xs text-muted">
      {(Object.keys(KEY_TEXT) as BoundaryLook[])
        .filter((look) => present.has(look))
        .map((look) => (
          <li key={look} className="flex items-center gap-2">
            <svg width="26" height="12" aria-hidden className="shrink-0">
              {BOUNDARY_PATTERN[look] ? (
                <rect
                  x="1"
                  y="1"
                  width="24"
                  height="10"
                  fill={BOUNDARY_INK[look]}
                  fillOpacity="0.3"
                  stroke={BOUNDARY_INK[look]}
                  strokeDasharray={BOUNDARY_DASH[look]}
                />
              ) : (
                <line
                  x1="0"
                  y1="6"
                  x2="26"
                  y2="6"
                  stroke={BOUNDARY_INK[look]}
                  strokeWidth={look === 'treaty' ? 3 : 2}
                  strokeDasharray={BOUNDARY_DASH[look]}
                />
              )}
            </svg>
            {t(KEY_TEXT[look])}
          </li>
        ))}
    </ul>
  );
}
