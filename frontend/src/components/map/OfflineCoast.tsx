'use client';

import type { PfzAdvisory } from '@saagardrishti/shared';
import { useEffect, useState } from 'react';
import { Pane, Polygon, Polyline, Popup } from 'react-leaflet';

import { MAP_INK } from './mapInk';
import type { Translate } from '@/lib/i18n';
import { zoneStillCurrent } from '@/lib/offlineTrip';
import { dayText } from '@/lib/tripContext';

type Ring = Array<[number, number]>;

/**
 * The shape of the land, for when the map's pictures cannot be fetched. Their owners do
 * not allow them to be stored, so this is Natural Earth's outline instead. It lies under
 * the pictures: those that the browser still has are seen on top of it.
 */
export function OfflineCoast() {
  const [land, setLand] = useState<Ring[][]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/offline/coast.json', { signal: controller.signal })
      .then((response) => response.json())
      .then(({ land: shapes }: { land: Ring[][] }) =>
        setLand(
          shapes.map((rings) =>
            rings.map((ring) => ring.map(([lon, lat]): [number, number] => [lat, lon])),
          ),
        ),
      )
      // Without it the sea is plain blue, and the notice says that pictures are missing.
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return (
    <Pane name="offline-coast" style={{ zIndex: 150 }}>
      {land.map((rings, index) => (
        <Polygon
          key={index}
          positions={rings}
          interactive={false}
          attribution="Natural Earth"
          pathOptions={{
            color: MAP_INK.unknown,
            weight: 1,
            fillColor: '#f1ead9',
            fillOpacity: 1,
          }}
        />
      ))}
    </Pane>
  );
}

/** The saved fishing zone, when the list it came from is not here. It gets no number. */
export function SavedZoneLine({
  zone,
  locale,
  t,
}: {
  zone: PfzAdvisory;
  locale: string;
  t: Translate;
}) {
  const current = zoneStillCurrent(zone);
  return (
    <Polyline
      positions={zone.lines.map((line) => line.map(([lon, lat]): [number, number] => [lat, lon]))}
      pathOptions={{
        color: current ? MAP_INK.pfz : MAP_INK.pfzOld,
        weight: 4,
        // Broken either way: it is not today's list.
        dashArray: '8 6',
      }}
    >
      <Popup>
        <strong>{t('routeSavedTrip')}</strong>
        <br />
        {zone.advisoryDate ? t('offZoneDated', { d: dayText(zone.advisoryDate, locale) }) : null}
        {current ? null : (
          <>
            <br />
            {t('offZoneOld')}
          </>
        )}
      </Popup>
    </Polyline>
  );
}
