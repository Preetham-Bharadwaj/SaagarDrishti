'use client';

import { memo, useEffect, useRef } from 'react';
import { TileLayer, useMap } from 'react-leaflet';

import { SUBDOMAINS, TILES, type BasemapId } from './basemaps';

/** This many tiles failing in a row, with none arriving, means the server is out of reach. */
const GIVE_UP_AFTER = 6;

export const Basemap = memo(function Basemap({
  view,
  attempt = 0,
  onUnreachable,
}: {
  view: BasemapId;
  /** Counts the times the connection came back: the missing pictures are asked for again. */
  attempt?: number;
  /** The pictures cannot be fetched from here: another view may still work. */
  onUnreachable: (view: BasemapId) => void;
}) {
  const map = useMap();
  const failed = useRef(0);
  const { className, ...tiles } = TILES[view];
  useEffect(() => {
    failed.current = 0;
    map.getContainer().dataset.view = view;
  }, [map, view, attempt]);
  return (
    <TileLayer
      key={`${view}-${attempt}`}
      {...tiles}
      {...(className ? { className } : {})}
      {...(view === 'standard' && SUBDOMAINS ? { subdomains: SUBDOMAINS } : {})}
      eventHandlers={{
        tileload: () => {
          failed.current = 0;
        },
        tileerror: () => {
          failed.current += 1;
          if (failed.current === GIVE_UP_AFTER) onUnreachable(view);
        },
      }}
    />
  );
});
