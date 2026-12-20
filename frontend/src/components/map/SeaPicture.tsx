'use client';

import type { OceanField, OceanFieldPoint, WindField } from '@saagardrishti/shared';
import L from 'leaflet';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { CircleMarker, Pane, Rectangle, TileLayer, useMap } from 'react-leaflet';

import { flowSign, valueSign } from './mapInk';
import type { SeaMark } from './MapMarks';
import { CHL_LAYER, chlorophyllDate, SEA_SCALE, seaColor, type SampledLayer } from './seaScale';
import type { MapLayerId } from '../mapLayers';
import type { Translate } from '@/lib/i18n';
import { windAt, windVector } from '@/lib/mapDetail';

const valueOf = (layer: SampledLayer, point: OceanFieldPoint): number | null =>
  layer === 'sst' ? point.sstC : layer === 'waves' ? point.waveHeightM : point.currentKmh;

/** The sampled layer that is on, if any. Only one ever is (`withLayers`). */
export const sampledLayer = (visible: readonly MapLayerId[]): SampledLayer | null =>
  (['wind', 'waves', 'sst', 'currents'] as const).find((layer) => visible.includes(layer)) ?? null;

/** The figures and arrows of the layer that is on. A point not read says so. */
export function seaMarks(
  layer: SampledLayer | null,
  field: OceanField | null,
  wind: WindField | null,
  t: Translate,
): SeaMark[] {
  if (layer === 'wind') {
    return (wind?.cells ?? []).map((cell, index) => {
      const { south, west, stepDeg, cols } = wind as WindField;
      const point = {
        latitude: south + Math.floor(index / cols) * stepDeg,
        longitude: west + (index % cols) * stepDeg,
      };
      const id = `wind-${index}`;
      if (!cell) return { id, point, icon: valueSign(null, ''), title: t('layerNoData') };
      const { east, north, speedKmh } = windVector(cell);
      const speed = speedKmh.toFixed(0);
      return {
        id,
        point,
        icon: flowSign(
          (Math.atan2(east, north) * 180) / Math.PI,
          speed,
          seaColor('wind', speedKmh),
        ),
        title: `${t('cmpWind')} ${speed} km/h`,
      };
    });
  }
  if (!layer || !field) return [];
  const name = t(layer === 'sst' ? 'layerSst' : layer === 'waves' ? 'layerWaves' : 'layerCurrents');
  const { unit } = SEA_SCALE[layer];
  const read = field.points.map((sample, index): SeaMark => {
    const value = valueOf(layer, sample);
    const id = `${layer}-${index}`;
    const { point } = sample;
    if (value === null) return { id, point, icon: valueSign(null, ''), title: t('layerNoData') };
    const text = value.toFixed(1);
    const color = seaColor(layer, value);
    const heading = sample.currentDirectionDeg;
    return {
      id,
      point,
      // A current is given by where it flows to, unlike wind.
      icon:
        layer === 'currents' && heading !== null
          ? flowSign(heading, text, color)
          : valueSign(layer === 'sst' ? `${text}°` : text, color),
      title: `${name} ${text} ${unit}`,
    };
  });
  const gaps = (field.unread ?? []).map((point, index) => ({
    id: `${layer}-gap-${index}`,
    point,
    icon: valueSign(null, ''),
    title: t('layerNoData'),
  }));
  return [...read, ...gaps];
}

/**
 * Colour behind each figure. The same size on the screen at every zoom: it
 * marks where the sea was read, and claims nothing about the water around it.
 */
const SampleRounds = memo(function SampleRounds({
  layer,
  field,
}: {
  layer: SampledLayer;
  field: OceanField;
}) {
  return (
    <>
      {field.points.map((sample, index) => {
        const value = valueOf(layer, sample);
        return value === null ? null : (
          <CircleMarker
            key={index}
            center={[sample.point.latitude, sample.point.longitude]}
            radius={20}
            interactive={false}
            pathOptions={{ stroke: false, fillColor: seaColor(layer, value), fillOpacity: 0.3 }}
          />
        );
      })}
    </>
  );
});

const reducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Seconds of a particle's journey drawn for each real second, as hours of wind. */
const HOURS_PER_SECOND = 0.35;
const FRAME_MS = 1000 / 30;

/**
 * Specks carried by the forecast wind: each moves the way the wind goes, at a
 * speed in proportion, and only inside the grid of points that were read. The
 * arrows beneath say the same, with figures, for whoever turns motion off.
 */
function WindParticles({ field }: { field: WindField }) {
  const map = useMap();
  useEffect(() => {
    const canvas = L.DomUtil.create('canvas', 'wind-particles');
    const pen = canvas.getContext('2d');
    if (!pen) return;
    map.getPanes().overlayPane.appendChild(canvas);

    type Speck = { column: number; row: number; age: number };
    let specks: Speck[] = [];
    let place = { left: 0, top: 0, width: 1, height: 1 };
    let frame = 0;
    let last = 0;

    const born = (): Speck => ({
      column: Math.random() * (field.cols - 1),
      row: Math.random() * (field.rows - 1),
      age: Math.random() * 90,
    });
    const settle = (): void => {
      const size = map.getSize();
      // Sharp enough on a phone without four times the work.
      const ratio = Math.min(1.5, window.devicePixelRatio || 1);
      canvas.width = size.x * ratio;
      canvas.height = size.y * ratio;
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
      const north = field.south + (field.rows - 1) * field.stepDeg;
      const east = field.west + (field.cols - 1) * field.stepDeg;
      const a = map.latLngToContainerPoint([north, field.west]);
      const b = map.latLngToContainerPoint([field.south, east]);
      place = { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
      const shown =
        Math.max(0, Math.min(size.x, b.x) - Math.max(0, a.x)) *
        Math.max(0, Math.min(size.y, b.y) - Math.max(0, a.y));
      const whole = Math.max(1, place.width * place.height);
      // As many in view at any zoom; those out of view are cheap.
      const count = Math.min(1_400, Math.round(((shown / 1_500) * whole) / Math.max(1, shown)));
      specks = Array.from({ length: shown > 0 ? count : 0 }, born);
    };
    const hide = (): void => pen.clearRect(0, 0, canvas.width, canvas.height);

    const draw = (now: number): void => {
      frame = requestAnimationFrame(draw);
      if (document.hidden || now - last < FRAME_MS) return;
      const seconds = Math.min(0.1, (now - last) / 1000);
      last = now;
      // Older marks fade, which is what makes a speck look like a streak.
      pen.globalCompositeOperation = 'destination-in';
      pen.fillStyle = 'rgb(0 0 0 / 0.9)';
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.globalCompositeOperation = 'source-over';
      pen.lineWidth = 1.6;
      pen.lineCap = 'round';
      const kmPerStep = field.stepDeg * 111;
      specks.forEach((speck, index) => {
        const wind = windAt(field, speck.column, speck.row);
        speck.age += 1;
        if (!wind || speck.age > 100) {
          specks[index] = { ...born(), age: 0 };
          return;
        }
        const x = (column: number): number =>
          place.left + (column / (field.cols - 1)) * place.width;
        const y = (row: number): number => place.top + (1 - row / (field.rows - 1)) * place.height;
        const fromX = x(speck.column);
        const fromY = y(speck.row);
        const hours = seconds * HOURS_PER_SECOND;
        speck.column += (wind.east * hours) / kmPerStep;
        speck.row += (wind.north * hours) / kmPerStep;
        pen.strokeStyle = seaColor('wind', wind.speedKmh);
        pen.beginPath();
        pen.moveTo(fromX, fromY);
        pen.lineTo(x(speck.column), y(speck.row));
        pen.stroke();
      });
    };

    settle();
    map.on('moveend resize', settle);
    map.on('zoomstart', hide);
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      map.off('moveend resize', settle);
      map.off('zoomstart', hide);
      canvas.remove();
    };
  }, [map, field]);
  return null;
}

/**
 * The satellite picture. A picture that did not arrive looks just like cloud,
 * so a failure has to be told to whoever writes the key beside the map.
 */
function Chlorophyll({ onRead }: { onRead: (read: boolean) => void }) {
  // Close in, one or two pictures cover the whole map: none of a set arriving
  // is what counts, not how many failed.
  const set = useRef({ arrived: 0, failed: 0 });
  return (
    <Pane name="chlorophyll-pane" style={{ zIndex: 250 }}>
      <TileLayer
        url={`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${CHL_LAYER}/default/${chlorophyllDate()}/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png`}
        attribution="Chlorophyll: NASA EOSDIS GIBS"
        maxNativeZoom={7}
        // Clouds leave gaps in the picture; they are never filled in.
        opacity={0.8}
        eventHandlers={{
          loading: () => {
            set.current = { arrived: 0, failed: 0 };
          },
          tileload: () => {
            set.current.arrived += 1;
            onRead(true);
          },
          tileerror: () => {
            set.current.failed += 1;
          },
          load: () => {
            if (set.current.failed > 0 && set.current.arrived === 0) onRead(false);
          },
        }}
      />
    </Pane>
  );
}

/** Whichever picture of the sea or the air is on, and how far it reaches. */
export const SeaPicture = memo(function SeaPicture({
  layer,
  chlorophyll,
  onChlorophyll,
  field,
  wind,
  moving,
}: {
  layer: SampledLayer | null;
  chlorophyll: boolean;
  /** Whether its pictures arrive. */
  onChlorophyll: (read: boolean) => void;
  field: OceanField | null;
  wind: WindField | null;
  /** The fisherman may stop the motion and keep the arrows. */
  moving: boolean;
}) {
  // Read after mounting: the setting does not exist on the server.
  const [still, setStill] = useState(true);
  useEffect(() => setStill(reducedMotion()), []);
  const edge = useMemo(
    (): L.LatLngBoundsExpression | null =>
      wind && [
        [wind.south, wind.west],
        [wind.south + (wind.rows - 1) * wind.stepDeg, wind.west + (wind.cols - 1) * wind.stepDeg],
      ],
    [wind],
  );
  return (
    <>
      {chlorophyll ? <Chlorophyll onRead={onChlorophyll} /> : null}
      {layer && layer !== 'wind' && field ? <SampleRounds layer={layer} field={field} /> : null}
      {layer === 'wind' && wind && edge ? (
        <>
          <Rectangle
            bounds={edge}
            interactive={false}
            pathOptions={{
              color: '#0e7490',
              weight: 1,
              opacity: 0.45,
              dashArray: '2 6',
              fill: false,
            }}
          />
          {moving && !still ? <WindParticles field={wind} /> : null}
        </>
      ) : null}
    </>
  );
});
