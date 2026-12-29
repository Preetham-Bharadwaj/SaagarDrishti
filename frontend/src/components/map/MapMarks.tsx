'use client';

import type {
  AlertSeverity,
  CoastalFeature,
  GeoPoint,
  MarineAlert,
  RouteSample,
} from '@saagardrishti/shared';
import L from 'leaflet';
import { Fragment, memo, useEffect, useMemo, useState } from 'react';
import { Marker, Popup, useMap } from 'react-leaflet';

import {
  ALERT_INK,
  alertSign,
  askedSign,
  harbourSign,
  MAP_INK,
  routeLabelSign,
  valueSign,
  wordSign,
  zoneGroupSign,
  zoneSign,
} from './mapInk';
import type { Translate } from '@/lib/i18n';
import {
  boxAround,
  clearOf,
  detailFor,
  GROUP_RADIUS,
  groupPlaced,
  labelsWithRoom,
  type Box,
  type Placed,
} from '@/lib/mapDetail';
import type { RankedPfz } from '@/lib/pfzRanking';
import { spotLabel } from '@/lib/spotText';

/** A figure or an arrow of the sea picture that is on. */
export interface SeaMark {
  id: string;
  point: GeoPoint;
  icon: L.DivIcon;
  title: string;
}

export interface MapMarksProps {
  /** Current zones only; an old advisory gets no number. */
  zones: RankedPfz[];
  selectedId: string | null;
  /** The zone of a trip that was checked through and through, if there is one. */
  pickedId?: string | null;
  onSelectZone: (id: string, point: GeoPoint) => void;
  harbours: CoastalFeature[];
  /** The harbour left from, headed for or chosen: always drawn, with its name. */
  keyHarbourIds: ReadonlySet<string>;
  alerts: MarineAlert[];
  position: GeoPoint | null;
  /** The place a question was about, when it is not where the user is or leaves from. */
  asked?: { point: GeoPoint; name: string } | null;
  route: {
    label: string;
    doubtful: boolean;
    /** Places along the line the label may stand, best first. */
    spots: GeoPoint[];
    /** The line itself, for keeping names off it. */
    along: GeoPoint[];
    samples: RouteSample[];
    onOpen: () => void;
  } | null;
  seaMarks: SeaMark[];
  t: Translate;
}

const SEVERITY: readonly AlertSeverity[] = ['unknown', 'minor', 'moderate', 'severe', 'extreme'];

/** Zoom and what is in view, read once a movement has ended and never during it. */
function useView(map: L.Map): { zoom: number; seen: L.LatLngBounds } {
  const read = () => ({ zoom: map.getZoom(), seen: map.getBounds().pad(0.25) });
  const [view, setView] = useState(read);
  useEffect(() => {
    const update = () => setView(read());
    map.on('moveend resize', update);
    // The map may have moved between the first drawing and this line.
    update();
    return () => {
      map.off('moveend resize', update);
    };
    // `read` only closes over the map.
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps
  return view;
}

/**
 * Every mark and every word on the map, placed together.
 *
 * Each kind once looked after its own labels, so the pills of sixteen zones
 * sat on one another, on the harbours and on the figures along the route. Here
 * the marks take their places first, in order of what matters, and a word is
 * drawn only where it touches nothing already there.
 */
export const MapMarks = memo(function MapMarks({
  zones,
  selectedId,
  pickedId = null,
  onSelectZone,
  harbours,
  keyHarbourIds,
  alerts,
  position,
  asked = null,
  route,
  seaMarks,
  t,
}: MapMarksProps) {
  const map = useMap();
  const { zoom, seen } = useView(map);
  const detail = detailFor(zoom);

  // Measured in world pixels, which a pan does not change: only a zoom or new
  // data groups anything again.
  const layout = useMemo(() => {
    const at = (point: GeoPoint): L.Point => map.project([point.latitude, point.longitude], zoom);
    const taken: Box[] = [];
    const take = (point: GeoPoint, size: number): void => {
      const { x, y } = at(point);
      taken.push(boxAround(x, y, size));
    };
    if (position) take(position, 24);
    // Its name is worth a place of its own before any other word.
    if (asked) {
      const { x, y } = at(asked.point);
      taken.push(boxAround(x, y - 12, 34), wordBox(at(asked.point), asked.name, 'below', 13));
    }

    const zoneItems = zones
      .map((zone) => ({ id: zone.advisory.id, zone, ...xy(at(zone.point)) }))
      .sort(
        (a, b) =>
          Number(b.id === selectedId) - Number(a.id === selectedId) ||
          Number(b.zone.recommended) - Number(a.zone.recommended) ||
          a.zone.rank - b.zone.rank,
      );
    const zoneGroups = groupPlaced(zoneItems, GROUP_RADIUS[detail]);
    const alertGroups = groupPlaced(
      alerts
        .flatMap((alert) =>
          alert.centroid ? [{ id: alert.id, alert, ...xy(at(alert.centroid)) }] : [],
        )
        .sort((a, b) => SEVERITY.indexOf(b.alert.severity) - SEVERITY.indexOf(a.alert.severity)),
      detail === 'country' ? 60 : 38,
    );
    // The harbour being left from, the boat and a warning are never under a number,
    // nor a number under them: the number moves aside.
    const fixed = [
      ...harbours
        .filter(({ properties }) => keyHarbourIds.has(properties.id))
        .map(({ geometry: { coordinates } }) =>
          at({ latitude: coordinates[1], longitude: coordinates[0] }),
        ),
      ...(position ? [at(position)] : []),
      ...(asked ? [at(asked.point)] : []),
      ...alertGroups.map(({ lead }) => ({ x: lead.x, y: lead.y })),
    ];
    const zonePlaces = new Map<string, [number, number]>();
    for (const { lead, members } of zoneGroups) {
      const size = lead.id === selectedId ? 40 : members.length === 1 ? 30 : 46;
      const moved = clearOf(lead, fixed, size / 2 + 17);
      if (moved.x !== lead.x || moved.y !== lead.y) {
        const { lat, lng } = map.unproject([moved.x, moved.y], zoom);
        zonePlaces.set(lead.id, [lat, lng]);
        lead.x = moved.x;
        lead.y = moved.y;
      }
      const alone = members.length === 1 || lead.id === selectedId;
      taken.push(boxAround(lead.x, lead.y, lead.id === selectedId ? 40 : alone ? 30 : 46));
    }

    for (const { lead } of alertGroups) taken.push(boxAround(lead.x, lead.y, 32));

    const harbourItems = harbours
      .map((harbour) => {
        const [longitude, latitude] = harbour.geometry.coordinates;
        const point = { latitude, longitude };
        const { id, kind, name } = harbour.properties;
        return {
          id,
          name,
          harbour,
          point,
          key: keyHarbourIds.has(id),
          major: kind === 'major_port',
          ...xy(at(point)),
        };
      })
      .sort((a, b) => Number(b.key) - Number(a.key) || Number(b.major) - Number(a.major));
    const harbourGroups = groupPlaced(harbourItems, detail === 'local' ? 14 : 20)
      .map(({ lead }) => lead)
      .filter((item) => item.key || !taken.some((box) => hits(box, boxAround(item.x, item.y, 12))));
    for (const item of harbourGroups) {
      taken.push(boxAround(item.x, item.y, item.key ? 30 : detail === 'country' ? 8 : 22));
    }

    // The route's own label: the first place along it that is free.
    const label =
      route?.spots
        .map((point) => ({ point, box: wordBox(at(point), route.label, 'centre', 13) }))
        .find(({ box }) => !taken.some((other) => hits(box, other))) ?? null;
    if (label) taken.push(label.box);

    // Rough water first, then in order along the way.
    const samples = [...(route?.samples ?? [])].sort(
      (a, b) => Number(isRough(b)) - Number(isRough(a)) || a.alongKm - b.alongKm,
    );
    const sampleIds = labelsWithRoom(
      samples.map((sample) => ({
        id: String(sample.alongKm),
        box: boxAround(at(sample.point).x, at(sample.point).y, 44),
      })),
      taken,
    );
    for (const sample of samples) if (sampleIds.has(String(sample.alongKm))) take(sample.point, 44);

    const words = new Map<string, 'left' | 'right' | 'below'>();
    // A whole country on a phone has no room for names beside the buttons.
    const narrow = detail === 'country' && map.getSize().x < 600;
    const named = harbourGroups.filter(
      (item) => item.key || (!narrow && (item.major || detail === 'local')),
    );
    // A name printed across the way there is hard to read, and so is the way.
    const onRoute = (route?.along ?? []).map((point) => boxAround(at(point).x, at(point).y, 14));
    for (const side of ['right', 'below', 'left'] as const) {
      for (const item of named) {
        if (words.has(item.id)) continue;
        const box = wordBox(item, item.name, side, 12);
        // The name of the harbour being left from is worth an overlap.
        if (!item.key && taken.some((other) => hits(box, other))) continue;
        if (side !== 'left' && onRoute.some((other) => hits(box, other))) continue;
        taken.push(box);
        words.set(item.id, side);
      }
    }

    const far = detail === 'local' ? zoneGroups : [];
    const distances = labelsWithRoom(
      far.flatMap(({ lead, members }) =>
        (members.length === 1 || lead.id === selectedId) && lead.zone.distanceKm !== null
          ? [{ id: lead.id, box: wordBox(lead, distanceOf(lead.zone), 'below', 12) }]
          : [],
      ),
      taken,
    );

    const seaIds = labelsWithRoom(
      seaMarks.map((mark) => ({
        id: mark.id,
        box: boxAround(at(mark.point).x, at(mark.point).y, 36),
      })),
      taken,
    );
    return {
      zoneGroups,
      zonePlaces,
      alertGroups,
      harbourGroups,
      label,
      samples: samples.filter((sample) => sampleIds.has(String(sample.alongKm))),
      words,
      distances,
      sea: seaMarks.filter((mark) => seaIds.has(mark.id)),
    };
  }, [
    map,
    zoom,
    detail,
    zones,
    selectedId,
    harbours,
    keyHarbourIds,
    alerts,
    position,
    asked,
    route,
    seaMarks,
  ]);

  const inView = (point: GeoPoint): boolean => seen.contains([point.latitude, point.longitude]);

  return (
    <>
      {layout.sea.map((mark) =>
        inView(mark.point) ? (
          <Marker
            key={mark.id}
            position={[mark.point.latitude, mark.point.longitude]}
            icon={mark.icon}
            title={mark.title}
            keyboard={false}
            zIndexOffset={-1000}
          />
        ) : null,
      )}

      {asked && inView(asked.point) ? (
        <>
          <Marker
            // Leaflet keeps the title a marker was made with.
            key={t('mapAsked', { name: asked.name })}
            position={[asked.point.latitude, asked.point.longitude]}
            icon={askedSign()}
            title={t('mapAsked', { name: asked.name })}
            zIndexOffset={400}
          >
            <Popup>{t('mapAsked', { name: asked.name })}</Popup>
          </Marker>
          <Marker
            position={[asked.point.latitude, asked.point.longitude]}
            icon={wordSign(asked.name, 'below', true)}
            interactive={false}
            keyboard={false}
          />
        </>
      ) : null}

      {layout.harbourGroups.map(({ id, point, name, key, harbour }) => {
        if (!inView(point)) return null;
        const side = layout.words.get(id);
        const where: [number, number] = [point.latitude, point.longitude];
        return (
          <Fragment key={`h-${id}`}>
            <Marker
              position={where}
              icon={harbourSign(key, detail === 'country' && !key)}
              title={name}
              zIndexOffset={key ? 300 : 0}
            >
              <Popup>
                <strong>⚓ {name}</strong>
                <br />
                <span className="text-xs">
                  {harbour.properties.state}
                  {harbour.properties.distanceKm === undefined
                    ? ''
                    : ` · ${t('distanceAway', { d: harbour.properties.distanceKm.toFixed(0) })}`}
                </span>
              </Popup>
            </Marker>
            {side ? (
              <Marker
                position={where}
                icon={wordSign(name, side, key)}
                interactive={false}
                keyboard={false}
              />
            ) : null}
          </Fragment>
        );
      })}

      {layout.zoneGroups.map(({ lead, members }) => {
        const selected = lead.id === selectedId;
        const dim = selectedId !== null && !selected;
        if (members.length > 1 && !selected) {
          const place = members.find(({ zone }) => inView(zone.point));
          if (!place) return null;
          return (
            <Marker
              key={`g-${lead.id}`}
              position={
                layout.zonePlaces.get(lead.id) ?? [
                  lead.zone.point.latitude,
                  lead.zone.point.longitude,
                ]
              }
              icon={zoneGroupSign(members.length, dim)}
              title={t('mapGroupZones', { n: members.length })}
              eventHandlers={{
                click: () => {
                  const bounds = L.latLngBounds(
                    members.map(({ zone }) => [zone.point.latitude, zone.point.longitude]),
                  );
                  map.fitBounds(bounds, {
                    padding: [60, 60],
                    // Always a step closer, or the same group is drawn again.
                    maxZoom: Math.max(9, zoom + 2),
                  });
                  if (map.getBoundsZoom(bounds) <= zoom) map.setView(bounds.getCenter(), zoom + 2);
                },
              }}
            />
          );
        }
        const { zone } = lead;
        if (!selected && !inView(zone.point)) return null;
        const where = layout.zonePlaces.get(lead.id) ?? [zone.point.latitude, zone.point.longitude];
        return (
          <Fragment key={`z-${lead.id}`}>
            <Marker
              position={where}
              icon={zoneSign({
                // With no place to measure from there is no order to number by.
                rank: zone.distanceKm === null ? null : zone.rank,
                selected,
                recommended: zone.advisory.id === pickedId,
                avoid: zone.advisory.geofenceWarning !== null,
                dim,
              })}
              title={zone.distanceKm === null ? t('layerPfz') : spotLabel(zone, t)}
              zIndexOffset={selected ? 600 : zone.advisory.id === pickedId ? 400 : 200}
              eventHandlers={{ click: () => onSelectZone(lead.id, zone.point) }}
            />
            {layout.distances.has(lead.id) ? (
              <Marker
                position={where}
                icon={wordSign(distanceOf(zone), 'below', selected)}
                interactive={false}
                keyboard={false}
              />
            ) : null}
          </Fragment>
        );
      })}

      {layout.samples.map((sample) => (
        <Marker
          key={`${sample.alongKm}:${sample.at}`}
          position={[sample.point.latitude, sample.point.longitude]}
          icon={valueSign(
            sample.waveM === null
              ? null
              : `${isRough(sample) ? '⚠ ' : ''}${sample.waveM.toFixed(1)} m`,
            isRough(sample)
              ? MAP_INK.rough
              : sample.level === 'moderate'
                ? MAP_INK.moderate
                : MAP_INK.low,
          )}
          interactive={false}
          keyboard={false}
        />
      ))}

      {route && layout.label ? (
        <Marker
          position={[layout.label.point.latitude, layout.label.point.longitude]}
          icon={routeLabelSign(route.label, route.doubtful)}
          title={route.label}
          zIndexOffset={500}
          eventHandlers={{ click: route.onOpen }}
        />
      ) : null}

      {layout.alertGroups.map(({ lead, members }) => {
        const { centroid } = lead.alert;
        if (!centroid || !members.some(({ alert }) => alert.centroid && inView(alert.centroid))) {
          return null;
        }
        return (
          <Marker
            key={`a-${lead.id}`}
            position={[centroid.latitude, centroid.longitude]}
            icon={alertSign(ALERT_INK[lead.alert.severity] ?? MAP_INK.unknown, members.length)}
            title={
              members.length > 1
                ? t('mapGroupAlerts', { n: members.length })
                : `${t('layerAlerts')}: ${lead.alert.headline}`
            }
            zIndexOffset={450}
          >
            <Popup>
              {members.slice(0, 4).map(({ alert }) => (
                <p key={alert.id} className="text-sm">
                  <strong>{alert.headline}</strong>
                  <br />
                  <span className="text-xs">
                    {alert.issuedBy}
                    {alert.areas.length > 0 ? ` · ${alert.areas.slice(0, 3).join(', ')}` : ''}
                  </span>
                </p>
              ))}
              {members.length > 4 ? (
                <p className="text-xs">{t('alertsMore', { n: members.length - 4 })}</p>
              ) : null}
            </Popup>
          </Marker>
        );
      })}
    </>
  );
});

const xy = ({ x, y }: L.Point): Pick<Placed, 'x' | 'y'> => ({ x, y });
const isRough = ({ level }: RouteSample): boolean => level === 'high' || level === 'severe';
const distanceOf = (zone: RankedPfz): string => `${zone.distanceKm?.toFixed(0) ?? '?'} km`;
const hits = (a: Box, b: Box): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Room a word needs, at about 0.6 of the text size a letter. */
function wordBox(
  { x, y }: { x: number; y: number },
  text: string,
  side: 'left' | 'right' | 'below' | 'centre',
  size: number,
): Box {
  const w = text.length * size * 0.6 + 8;
  const h = size + 6;
  if (side === 'below') return { x: x - w / 2, y: y + 15, w, h };
  if (side === 'centre') return { x: x - w / 2 - 10, y: y - h / 2 - 4, w: w + 20, h: h + 8 };
  return { x: side === 'right' ? x + 13 : x - 13 - w, y: y - h / 2, w, h };
}
