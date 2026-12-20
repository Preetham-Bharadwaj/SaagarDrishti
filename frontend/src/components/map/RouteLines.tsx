'use client';

import { routeStatusLabel, type Position, type RouteOption } from '@saagardrishti/shared';
import { Fragment, memo } from 'react';
import { CircleMarker, Marker, Polyline, Tooltip } from 'react-leaflet';

import { destinationSign, MAP_INK, routeArrowSign } from './mapInk';
import { optionName, ROUTE_STATUS_STYLE } from '../RouteCards';
import type { Translate } from '@/lib/i18n';
import { pointsAlong } from '@/lib/mapDetail';

const toLatLon = (path: Position[]): Array<[number, number]> =>
  path.map(([lon, lat]) => [lat, lon]);

/** Out of date, or with too little known about the sea on it. */
export const isDoubtful = (option: RouteOption, outdated: boolean): boolean =>
  outdated || option.status === 'insufficient_evidence';

/**
 * What the line says about itself: how far, and anything that speaks against
 * relying on it. Only a route with nothing against it shows the distance alone.
 */
export function routeLabel(
  option: RouteOption,
  outdated: boolean,
  t: Translate,
  locale: string,
): string {
  const distance = `${option.plan?.totalDistanceKm.toFixed(0) ?? '?'} km`;
  if (outdated) return `${distance} · ⟳ ${t('routeOutdated')}`;
  if (option.status === 'candidate_for_comparison') return distance;
  return `${distance} · ${ROUTE_STATUS_STYLE[option.status].sign} ${routeStatusLabel(option.status, locale)}`;
}

/**
 * The compared routes. The line is drawn exactly as it was checked against
 * land and closed areas: rounding a corner for looks could cross either.
 */
export const RouteLines = memo(function RouteLines({
  options,
  chosen,
  outdated,
  updating = false,
  onChoose,
  onOpen,
  locale,
  t,
}: {
  options: RouteOption[];
  chosen: RouteOption | null;
  outdated: boolean;
  /** Being worked out again: faint, so it is not taken for the new one. */
  updating?: boolean;
  onChoose: (id: string) => void;
  onOpen: () => void;
  locale: string;
  t: Translate;
}) {
  const others = options.filter((option) => option.plan && option.id !== chosen?.id);
  const path = chosen?.plan?.path ?? [];
  const start = path[0];
  const doubtful = chosen !== null && isDoubtful(chosen, outdated);
  return (
    <>
      {others.map((option) => (
        // Keyed by its pattern: Leaflet keeps an old dash.
        <Fragment key={`${option.id}:${isDoubtful(option, outdated)}`}>
          <Polyline
            positions={toLatLon(option.plan?.path ?? [])}
            interactive={false}
            pathOptions={{ color: MAP_INK.casing, weight: 6, opacity: updating ? 0.25 : 0.7 }}
          />
          <Polyline
            className="route-other"
            positions={toLatLon(option.plan?.path ?? [])}
            pathOptions={{
              color: MAP_INK.routeOther,
              weight: 3.5,
              opacity: updating ? 0.3 : 0.95,
              ...(isDoubtful(option, outdated) ? { dashArray: '4 8' } : {}),
            }}
            eventHandlers={{ click: () => onChoose(option.id) }}
          >
            <Tooltip sticky>
              {optionName(option, t)} · {routeLabel(option, outdated, t, locale)}
            </Tooltip>
          </Polyline>
        </Fragment>
      ))}

      {chosen?.plan && start ? (
        <Fragment key={`${chosen.id}:${doubtful}:${path.length}`}>
          <Polyline
            positions={toLatLon(path)}
            interactive={false}
            pathOptions={{ color: MAP_INK.casing, weight: 10, opacity: updating ? 0.3 : 0.95 }}
          />
          <Polyline
            className="route-chosen"
            positions={toLatLon(path)}
            pathOptions={{
              color: MAP_INK.route,
              weight: 5.5,
              opacity: updating ? 0.4 : 1,
              ...(doubtful ? { dashArray: '2 11' } : {}),
            }}
            eventHandlers={{ click: onOpen }}
          />
          {/* An arrow on a broken line reads as noise. */}
          {doubtful
            ? null
            : pointsAlong(path, [0.2, 0.8]).map(({ point, bearingDeg }) => (
                <Marker
                  key={`${point.latitude}:${point.longitude}`}
                  position={[point.latitude, point.longitude]}
                  icon={routeArrowSign(bearingDeg)}
                  interactive={false}
                  keyboard={false}
                />
              ))}
          <CircleMarker
            center={[start[1], start[0]]}
            radius={6}
            interactive={false}
            pathOptions={{ color: MAP_INK.route, weight: 3.5, fillColor: '#fff', fillOpacity: 1 }}
          />
          {/* A fishing zone is marked by its own number. */}
          {chosen.destination.type === 'fishing_zone' ? null : (
            <Marker
              position={[chosen.destination.point.latitude, chosen.destination.point.longitude]}
              icon={destinationSign()}
              title={optionName(chosen, t)}
              zIndexOffset={550}
              eventHandlers={{ click: onOpen }}
            />
          )}
        </Fragment>
      ) : null}
    </>
  );
});
