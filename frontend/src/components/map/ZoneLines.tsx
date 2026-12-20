'use client';

import type { GeoPoint } from '@saagardrishti/shared';
import { memo, useEffect, useState } from 'react';
import { Polyline, Popup, useMap } from 'react-leaflet';

import { MAP_INK } from './mapInk';
import type { Translate } from '@/lib/i18n';
import { detailFor, type Detail } from '@/lib/mapDetail';
import type { RankedPfz } from '@/lib/pfzRanking';

const WIDTH: Readonly<Record<Detail, number>> = { country: 2, region: 3.5, local: 4.5 };
/** Widest finger-sized strip around a line that still answers a tap. */
const TOUCH_WIDTH = 24;

/**
 * Fishing zones as INCOIS draws them: lines. No area is filled and no width is
 * implied, because INCOIS gives neither. Leaflet drops points closer than a
 * pixel while drawing; the advisory itself keeps every one.
 */
export const ZoneLines = memo(function ZoneLines({
  zones,
  selectedId,
  onSelect,
  t,
}: {
  zones: RankedPfz[];
  selectedId: string | null;
  onSelect: (id: string, point: GeoPoint) => void;
  t: Translate;
}) {
  const map = useMap();
  const [detail, setDetail] = useState(() => detailFor(map.getZoom()));
  useEffect(() => {
    const update = () => setDetail(detailFor(map.getZoom()));
    map.on('zoomend', update);
    update();
    return () => {
      map.off('zoomend', update);
    };
  }, [map]);

  // The selected line last, so that it lies over the others.
  const ordered = [...zones].sort(
    (a, b) => Number(a.advisory.id === selectedId) - Number(b.advisory.id === selectedId),
  );
  return (
    <>
      {ordered.map((zone) => {
        const { id, lines, advisoryDate } = zone.advisory;
        const positions = lines.map((line) =>
          line.map(([longitude, latitude]): [number, number] => [latitude, longitude]),
        );
        if (positions.length === 0) return null;
        const selected = id === selectedId;
        const opacity = selectedId !== null && !selected ? 0.4 : 1;
        // Old ones are faint and broken, so that a line from last week is not
        // taken for a place to fish today.
        if (!zone.usable) {
          return (
            <Polyline
              key={id}
              positions={positions}
              pathOptions={{
                color: MAP_INK.pfzOld,
                weight: 2,
                opacity: 0.75 * opacity,
                dashArray: '4 6',
              }}
            >
              <Popup>
                <strong>{t('pfzOldBadge')}</strong>
                <br />
                <span className="text-xs">INCOIS{advisoryDate ? ` · ${advisoryDate}` : ''}</span>
              </Popup>
            </Polyline>
          );
        }
        const width = WIDTH[detail] + (selected ? 2.5 : 0);
        const avoid = zone.advisory.geofenceWarning !== null;
        return [
          <Polyline
            key={`${id}-casing`}
            positions={positions}
            interactive={false}
            smoothFactor={1.5}
            pathOptions={{
              color: selected ? MAP_INK.pfzSelected : MAP_INK.casing,
              weight: width + (selected ? 7 : 2.5),
              opacity: (selected ? 0.3 : 0.85) * opacity,
            }}
          />,
          ...(selected
            ? [
                <Polyline
                  key={`${id}-edge`}
                  positions={positions}
                  interactive={false}
                  smoothFactor={1.5}
                  pathOptions={{ color: MAP_INK.casing, weight: width + 3, opacity: 1 }}
                />,
              ]
            : []),
          <Polyline
            // A new selection is a new order, and Leaflet keeps the old one.
            key={`${id}-line-${selected}`}
            className={`pfz-line${selected ? ' pfz-line--selected' : ''}`}
            positions={positions}
            interactive={false}
            smoothFactor={1.5}
            pathOptions={{
              color: avoid ? MAP_INK.rough : selected ? MAP_INK.pfzSelected : MAP_INK.pfz,
              weight: width,
              opacity,
              ...(avoid ? { dashArray: '9 6' } : {}),
            }}
          />,
          <Polyline
            key={`${id}-touch-${selected}`}
            positions={positions}
            smoothFactor={2}
            pathOptions={{ color: '#000', weight: TOUCH_WIDTH, opacity: 0 }}
            eventHandlers={{ click: () => onSelect(id, zone.point) }}
          />,
        ];
      })}
    </>
  );
});
