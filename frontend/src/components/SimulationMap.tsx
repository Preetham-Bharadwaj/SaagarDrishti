'use client';

import 'leaflet/dist/leaflet.css';

import type { GeofenceSimulation, Position } from '@saagardrishti/shared';
import { useEffect, useMemo } from 'react';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Polygon,
  Polyline,
  TileLayer,
  useMap,
} from 'react-leaflet';

import { TILES } from './map/basemaps';
import { BOUNDARY_INK, MAP_INK } from './map/mapInk';

const flip = (path: readonly Position[]): Array<[number, number]> =>
  path.map(([lon, lat]) => [lat, lon]);

/** The whole scene once, when a scenario is opened: not at every step. */
function FitScene({ points }: { points: Array<[number, number]> }) {
  const map = useMap();
  useEffect(() => {
    if (points.length > 0) map.fitBounds(points, { padding: [40, 40], maxZoom: 12 });
  }, [map, points]);
  return null;
}

/** A map of its own: a simulated boat must never be drawn on the live one. */
export default function SimulationMap({
  simulation,
  step,
}: {
  simulation: GeofenceSimulation;
  step: number;
}) {
  const { shapes, frames, zones, route } = simulation;
  const boat = frames[step];
  // Where the boat goes. A real boundary may be hundreds of kilometres long.
  const scene = useMemo(
    () => [
      ...frames.map(({ position }): [number, number] => [position.latitude, position.longitude]),
      ...zones.flatMap(({ line }) => flip(line)),
      ...(route
        ? [route.origin, route.destination].map(({ latitude, longitude }): [number, number] => [
            latitude,
            longitude,
          ])
        : []),
      ...flip(route?.path ?? []),
      ...shapes.filter(({ simulated }) => simulated).flatMap(({ rings }) => rings.flatMap(flip)),
    ],
    [frames, zones, route, shapes],
  );
  return (
    <MapContainer center={[12, 78]} zoom={6} className="marine-canvas h-full w-full">
      <TileLayer {...TILES.standard} />
      <FitScene points={scene} />
      {shapes.map((shape) => (
        <ShapeOnMap key={shape.name} shape={shape} />
      ))}
      {zones.map(({ name, line, restriction }) => (
        <Polyline
          key={name}
          positions={flip(line)}
          pathOptions={{
            color: restriction ? BOUNDARY_INK.closed : MAP_INK.pfz,
            weight: 5,
            ...(restriction ? { dashArray: '2 8' } : {}),
          }}
        />
      ))}
      {route ? (
        <>
          {route.path ? (
            <Polyline
              positions={flip(route.path)}
              pathOptions={{ color: MAP_INK.route, weight: 4 }}
            />
          ) : null}
          {/* Where the boat may be at the start: the line is exact, the boat is not. */}
          <Circle
            center={[route.origin.latitude, route.origin.longitude]}
            radius={route.gpsAccuracyM}
            interactive={false}
            pathOptions={{ color: MAP_INK.position, weight: 1, fillOpacity: 0.12 }}
          />
          {[route.origin, route.destination].map(({ latitude, longitude }, index) => (
            <CircleMarker
              key={index}
              center={[latitude, longitude]}
              radius={6}
              pathOptions={{ color: '#ffffff', fillColor: MAP_INK.route, fillOpacity: 1 }}
            />
          ))}
        </>
      ) : null}
      {boat ? (
        <>
          <Polyline
            positions={frames
              .slice(0, step + 1)
              .map(({ position }): [number, number] => [position.latitude, position.longitude])}
            pathOptions={{ color: MAP_INK.position, weight: 2, dashArray: '3 6' }}
          />
          <Circle
            center={[boat.position.latitude, boat.position.longitude]}
            radius={boat.accuracyM}
            pathOptions={{ color: MAP_INK.position, weight: 1, fillOpacity: 0.12 }}
          />
          <CircleMarker
            center={[boat.position.latitude, boat.position.longitude]}
            radius={8}
            pathOptions={{
              color: '#ffffff',
              weight: 3,
              fillColor: MAP_INK.position,
              fillOpacity: 1,
            }}
          />
        </>
      ) : null}
    </MapContainer>
  );
}

function ShapeOnMap({ shape }: { shape: GeofenceSimulation['shapes'][number] }) {
  const closed = shape.fishing === 'prohibited' || shape.transit === 'prohibited';
  const color =
    shape.rings.length === 0
      ? BOUNDARY_INK.approximate
      : closed
        ? BOUNDARY_INK.closed
        : BOUNDARY_INK.caution;
  return (
    <>
      {/* The demonstration margin: a thin broken line, never filled, so it is
          not taken for part of the area. */}
      {shape.margin.map((ring, index) => (
        <Polygon
          key={`margin-${index}`}
          positions={flip(ring)}
          interactive={false}
          pathOptions={{ color: BOUNDARY_INK.closed, weight: 1.5, dashArray: '3 5', fill: false }}
        />
      ))}
      {shape.rings.length > 0 ? (
        <Polygon
          positions={shape.rings.map(flip)}
          pathOptions={{ color, weight: 2, fillOpacity: 0.2 }}
        />
      ) : null}
      {shape.paths.map((path, index) => (
        <Polyline
          key={index}
          positions={flip(path)}
          pathOptions={{ color, weight: 3, dashArray: '7 6' }}
        />
      ))}
    </>
  );
}
