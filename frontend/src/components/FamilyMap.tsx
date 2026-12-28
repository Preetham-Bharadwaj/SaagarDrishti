'use client';

import 'leaflet/dist/leaflet.css';

import type { FamilyPlace, GeoPoint } from '@saagardrishti/shared';
import { useEffect, useRef } from 'react';
import { Circle, CircleMarker, MapContainer, TileLayer, useMap } from 'react-leaflet';

import { SUBDOMAINS, TILES } from './map/basemaps';
import { MAP_INK } from './map/mapInk';
import { OfflineCoast } from './map/OfflineCoast';

type LatLng = [number, number];
const at = ({ latitude, longitude }: GeoPoint): LatLng => [latitude, longitude];

/** Shows everything once, then only follows the phone: a map that jumps cannot be read. */
function Follow({ lat, lon, zone }: { lat: number; lon: number; zone: GeoPoint | null }) {
  const map = useMap();
  const shown = useRef('');
  useEffect(() => {
    const before = shown.current;
    shown.current = `${lat},${lon}`;
    // Read again at the same place: whoever has moved the map keeps their view.
    if (before === shown.current) return;
    if (before) {
      map.panTo([lat, lon]);
      return;
    }
    if (zone) map.fitBounds([[lat, lon], at(zone)], { padding: [36, 36], maxZoom: 12 });
    // Wide enough that a boat 50 km out is seen with the coast beside it.
    else map.setView([lat, lon], 9);
  }, [map, lat, lon, zone]);
  return null;
}

/** Where the phone last was, for the family. Grey once that is long ago. */
export default function FamilyMap({
  place,
  old,
  zone,
}: {
  place: FamilyPlace;
  old: boolean;
  zone: GeoPoint | null;
}) {
  const ink = old ? MAP_INK.unknown : MAP_INK.position;
  const { className, ...tiles } = TILES.standard;
  return (
    <MapContainer
      center={at(place.point)}
      zoom={9}
      scrollWheelZoom={false}
      className="marine-canvas h-full w-full"
    >
      <OfflineCoast />
      <TileLayer
        {...tiles}
        {...(className ? { className } : {})}
        {...(SUBDOMAINS ? { subdomains: SUBDOMAINS } : {})}
      />
      <Follow lat={place.point.latitude} lon={place.point.longitude} zone={zone} />
      {zone ? (
        <CircleMarker
          center={at(zone)}
          radius={9}
          pathOptions={{ color: MAP_INK.pfz, weight: 3, fillColor: '#ffffff', fillOpacity: 1 }}
        />
      ) : null}
      <Circle
        center={at(place.point)}
        radius={place.accuracyM}
        pathOptions={{ color: ink, weight: 1, fillOpacity: 0.12 }}
      />
      <CircleMarker
        center={at(place.point)}
        radius={9}
        pathOptions={{ color: '#ffffff', weight: 3, fillColor: ink, fillOpacity: 1 }}
      />
    </MapContainer>
  );
}
