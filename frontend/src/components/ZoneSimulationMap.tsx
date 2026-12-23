'use client';

import 'leaflet/dist/leaflet.css';

import type { Position, ZoneSimulationFrame } from '@saagardrishti/shared';
import { divIcon } from 'leaflet';
import { useEffect, useMemo } from 'react';
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Rectangle,
  TileLayer,
  useMap,
} from 'react-leaflet';

import { TILES } from './map/basemaps';
import { MAP_INK } from './map/mapInk';

const flip = (path: readonly Position[]): Array<[number, number]> =>
  path.map(([lon, lat]) => [lat, lon]);

function FitScene({ points }: { points: Array<[number, number]> }) {
  const map = useMap();
  useEffect(() => {
    if (points.length > 0) map.fitBounds(points, { padding: [36, 36], maxZoom: 11 });
  }, [map, points]);
  return null;
}

/** Digits only ever: the number of a zone, or how many boats a square holds. */
const sign = (text: string, style: string, left = 14) =>
  divIcon({
    className: '',
    html: `<span style="display:flex;align-items:center;justify-content:center;border-radius:999px;font:700 13px system-ui;${style}">${text}</span>`,
    iconSize: [28, 28],
    iconAnchor: [left, 14],
  });

/** A map of its own: invented zones and boats must never be drawn on the live one. */
export default function ZoneSimulationMap({
  frame,
  selectedId,
}: {
  frame: ZoneSimulationFrame;
  selectedId: string | null;
}) {
  const { zones, origin, cells, route } = frame;
  const scene = useMemo(
    () => [
      [origin.latitude, origin.longitude] as [number, number],
      ...zones.flatMap(({ lines }) => lines.flatMap(flip)),
    ],
    [zones, origin],
  );
  return (
    <MapContainer center={[13, 75]} zoom={8} className="marine-canvas h-full w-full">
      <TileLayer {...TILES.standard} />
      <FitScene points={scene} />
      {/* Published squares with a count, never a boat. */}
      {cells.map(({ position: { latitude, longitude }, participatingVessels }) => (
        <Rectangle
          key={`${latitude},${longitude}`}
          bounds={[
            [latitude - 0.025, longitude - 0.025],
            [latitude + 0.025, longitude + 0.025],
          ]}
          pathOptions={{ color: MAP_INK.position, weight: 1, fillOpacity: 0.18 }}
        >
          <Marker
            interactive={false}
            position={[latitude, longitude]}
            icon={sign(
              String(participatingVessels),
              'width:26px;height:22px;background:#fff;color:#123E50;border:1px solid #123E50',
              // Beside the zone's own number at every zoom.
              52,
            )}
          />
        </Rectangle>
      ))}
      {route ? (
        <Polyline positions={flip(route.path)} pathOptions={{ color: MAP_INK.route, weight: 4 }} />
      ) : null}
      {zones.map(({ id, lines, nearestPoint, shownAs }) => (
        <ZoneOnMap
          key={id}
          lines={lines}
          at={nearestPoint}
          number={shownAs ?? 0}
          selected={id === selectedId}
        />
      ))}
      <CircleMarker
        center={[origin.latitude, origin.longitude]}
        radius={8}
        pathOptions={{
          color: '#ffffff',
          weight: 3,
          fillColor: MAP_INK.position,
          fillOpacity: 1,
        }}
      />
    </MapContainer>
  );
}

function ZoneOnMap({
  lines,
  at,
  number,
  selected,
}: {
  lines: Position[][];
  at: { latitude: number; longitude: number } | null;
  number: number;
  selected: boolean;
}) {
  return (
    <>
      <Polyline
        positions={lines.map(flip)}
        pathOptions={{ color: MAP_INK.pfz, weight: selected ? 8 : 4 }}
      />
      {at ? (
        <Marker
          interactive={false}
          position={[at.latitude, at.longitude]}
          icon={sign(
            String(number),
            `width:28px;height:28px;color:#fff;background:#005f56;border:${selected ? 3 : 1}px solid #fff;box-shadow:0 0 0 ${selected ? 2 : 0}px #005f56`,
          )}
        />
      ) : null}
    </>
  );
}
