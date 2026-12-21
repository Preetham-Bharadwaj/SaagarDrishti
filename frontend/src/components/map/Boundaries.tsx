'use client';

import type { GeoPoint } from '@saagardrishti/shared';
import { Fragment, memo } from 'react';
import { CircleMarker, Polygon, Polyline, Popup } from 'react-leaflet';

import { BOUNDARY_DASH, BOUNDARY_INK, BOUNDARY_PATTERN } from './boundaryInk';
import type { ZoneGeometry } from '@/lib/api';
import {
  boundaryTitle,
  distanceTo,
  lookOf,
  sourceLink,
  statusKey,
  type BoundaryLook,
} from '@/lib/boundaryLook';
import type { Translate } from '@/lib/i18n';

const flip = (ring: ReadonlyArray<readonly number[]>): Array<[number, number]> =>
  ring.map(([lon, lat]) => [lat as number, lon as number]);

const DASH = BOUNDARY_DASH;
const PATTERN = BOUNDARY_PATTERN;

/** Where a distance is measured from. A harbour is named: it is not where somebody is. */
export interface MeasuredFrom {
  point: GeoPoint;
  /** Null for a measured position of the user's own. */
  name: string | null;
}

interface BoundariesProps {
  zones: ZoneGeometry[];
  from: MeasuredFrom | null;
  /** The line a question was about: drawn stronger, with its nearest spot marked. */
  asked: { neighbour: string; nearest: GeoPoint } | null;
  locale: string;
  t: Translate;
}

/**
 * Boundary lines and areas with rules. A line stays a line, exactly as it was
 * published; an area is filled lightly, so that the sea and the fishing zones
 * under it can still be read.
 */
export const Boundaries = memo(function Boundaries({
  zones,
  from,
  asked,
  locale,
  t,
}: BoundariesProps) {
  return (
    <>
      <PatternDefs />
      {zones.map((zone) => {
        const look = lookOf(zone);
        const area = PATTERN[look];
        const color = BOUNDARY_INK[look];
        const wanted = asked !== null && asked.neighbour === zone.neighbour;
        const card = (
          <Popup pane="popupPane" maxWidth={260} autoPanPaddingTopLeft={[12, 72]}>
            <BoundaryCard zone={zone} from={from} locale={locale} t={t} />
          </Popup>
        );
        const dash = DASH[look];
        const line = {
          color,
          // The sea floor's line is not the border on the water: thinner.
          weight: wanted ? 4.5 : look === 'treaty' && zone.kind !== 'seabed_boundary' ? 3 : 2,
          opacity: 0.9,
          ...(dash ? { dashArray: dash } : {}),
        };
        return (
          <Fragment key={zone.id}>
            {area
              ? // All rings in one shape, so that a hole in an area stays open water.
                zone.rings.length > 0 && (
                  <Polygon
                    positions={zone.rings.map(flip)}
                    className={area}
                    pathOptions={{ ...line, weight: 2, fill: true, fillOpacity: 0.55 }}
                  >
                    {card}
                  </Polygon>
                )
              : zone.rings.map((ring, index) => (
                  <Polygon
                    key={index}
                    positions={flip(ring)}
                    pathOptions={{ ...line, fill: false }}
                  >
                    {card}
                  </Polygon>
                ))}
            {zone.paths.map((path, index) => (
              <Fragment key={index}>
                {/* Always there, so that it stays under its line: added only once a
                    question asked about the line, it was drawn over it and hid it. */}
                <Polyline
                  positions={flip(path)}
                  interactive={false}
                  pathOptions={{ color: '#ffffff', weight: 9, opacity: wanted ? 0.9 : 0 }}
                />
                <Polyline positions={flip(path)} pathOptions={line}>
                  {card}
                </Polyline>
                {/* Easier to tap than a line three pixels wide. */}
                <Polyline positions={flip(path)} pathOptions={{ weight: 22, opacity: 0 }}>
                  {card}
                </Polyline>
              </Fragment>
            ))}
          </Fragment>
        );
      })}
      {asked ? (
        <CircleMarker
          center={[asked.nearest.latitude, asked.nearest.longitude]}
          radius={7}
          interactive={false}
          className="boundary-nearest"
          pathOptions={{
            color: '#ffffff',
            weight: 2.5,
            fillColor: BOUNDARY_INK.treaty,
            fillOpacity: 1,
          }}
        />
      ) : null}
    </>
  );
});

/** The hatching the fills in globals.css refer to. One copy for the page. */
function PatternDefs() {
  const hatch = (id: BoundaryLook, color: string, angle: number, width: number) => (
    <pattern
      id={`zone-${id}`}
      width="9"
      height="9"
      patternUnits="userSpaceOnUse"
      patternTransform={`rotate(${angle})`}
    >
      <rect width="9" height="9" fill={color} fillOpacity="0.22" />
      <line x1="0" y1="0" x2="0" y2="9" stroke={color} strokeWidth={width} strokeOpacity="0.75" />
    </pattern>
  );
  return (
    <svg width="0" height="0" aria-hidden style={{ position: 'absolute' }}>
      <defs>
        {hatch('closed', BOUNDARY_INK.closed, 45, 4)}
        {hatch('caution', BOUNDARY_INK.caution, -45, 2)}
        {hatch('protected', BOUNDARY_INK.protected, 90, 1.5)}
      </defs>
    </svg>
  );
}

const day = (iso: string, locale: string): string =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(`${locale}-IN-u-nu-latn`, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

/**
 * What is known about a boundary or an area that was tapped. The status comes
 * from the dataset's entry in the register; nothing is said to be official, or
 * allowed, because it was drawn.
 */
export function BoundaryCard({
  zone,
  from,
  locale,
  t,
}: {
  zone: ZoneGeometry;
  from: MeasuredFrom | null;
  locale: string;
  t: Translate;
}) {
  const look = lookOf(zone);
  const area = PATTERN[look] !== undefined;
  // A band's outline (12 nm, 24 nm) runs along the shore on its landward side as
  // well, so its nearest point is often the coast itself: no distance to it.
  const band = !area && zone.paths.length === 0 && zone.rings.length > 0;
  const away = from && !band ? distanceTo(zone, from.point) : null;
  // A circle round a park's published centre: where it roughly is, no distance, no inside.
  const circle = area && zone.dataClass === 'derived_approximation';
  const where = circle
    ? t('bndApproxArea')
    : !from || !away || !Number.isFinite(away.km)
      ? null
      : area && away.inside
        ? from.name
          ? t(zone.official ? 'bndInsidePlace' : 'bndMaybeInsidePlace', { name: from.name })
          : t('bndInsideYou')
        : t(from.name ? 'bndFromPlace' : 'bndFromYou', {
            d: away.km < 10 ? away.km.toFixed(1) : away.km.toFixed(0),
            name: from.name ?? '',
          });
  const rules = [
    look === 'closed' && zone.transit === 'prohibited' ? t('bndNoEntry') : null,
    look === 'closed' && zone.fishing === 'prohibited' ? t('bndNoFishing') : null,
  ].filter(Boolean);
  const link = sourceLink(zone);
  const source = zone.authority ?? zone.source;
  const ended = zone.validTo && Date.parse(`${zone.validTo}T23:59:59+05:30`) < Date.now();
  return (
    <div className="space-y-1 text-xs">
      <strong className="block text-sm">{boundaryTitle(zone, t, locale)}</strong>
      {where ? <p className="text-sm">{where}</p> : null}
      {rules.length > 0 ? (
        <p className="text-sm font-semibold text-danger-ink">{rules.join('. ')}</p>
      ) : area ? (
        <p>{t('bndAskRules')}</p>
      ) : null}
      <p className="font-medium text-caution-ink">{t(statusKey(zone))}</p>
      {area ? null : <p>{t('bndUnsure')}</p>}
      {ended ? (
        <p>{t('bndEnded', { d: day(zone.validTo as string, locale) })}</p>
      ) : zone.validTo ? (
        <p>{t('alertUntil', { d: day(zone.validTo, locale) })}</p>
      ) : zone.validFrom ? (
        <p>{t('bndSince', { d: day(zone.validFrom, locale) })}</p>
      ) : null}
      {source ? (
        <p className="text-muted">
          {t('alertSource')}: {source}
          {link ? (
            <>
              {' · '}
              <a href={link} target="_blank" rel="noreferrer" className="underline">
                {t('bndOpenSource')}
              </a>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
