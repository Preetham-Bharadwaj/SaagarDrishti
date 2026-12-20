'use client';

import {
  describeSafetyAlert,
  type CycloneTrack,
  type MarineAlert,
  type SafetyAlert,
  type SafetyMapFeature,
} from '@saagardrishti/shared';
import { Fragment, memo } from 'react';
import { CircleMarker, Marker, Pane, Polygon, Polyline, Popup, Tooltip } from 'react-leaflet';

import { ALERT_INK, KEEP_OUT, MAP_INK, safetySign, ZONE_INK } from './mapInk';
import { safetyAlertTitle } from '../SafetyWatchPanel';
import type { ZoneGeometry } from '@/lib/api';
import type { Translate } from '@/lib/i18n';

const flip = (ring: ReadonlyArray<readonly number[]>): Array<[number, number]> =>
  ring.map(([lon, lat]) => [lat as number, lon as number]);

/**
 * Limits and warned areas, in a pane of their own under the fishing zones:
 * above them, a limit that covers half the sea would take every tap.
 * Only areas somebody drew are drawn: a warning without one gets its sign at
 * the place it names, never a circle of our own.
 */
export const Limits = memo(function Limits({
  zones,
  alerts,
  cyclones,
  locale = 'en',
  t,
}: {
  zones: ZoneGeometry[];
  alerts: MarineAlert[];
  cyclones: CycloneTrack[];
  locale?: string;
  t: Translate;
}) {
  return (
    // Popups are put back in Leaflet's own pane: inside this one they would lie under the marks.
    <Pane name="limits-pane" style={{ zIndex: 390 }}>
      {zones.map((zone) =>
        zone.rings.map((ring, index) => {
          const color = ZONE_INK[zone.kind] ?? ZONE_INK.eez;
          const filled = KEEP_OUT.has(zone.kind);
          return (
            <Polygon
              key={`${zone.id}-${index}`}
              positions={flip(ring)}
              pathOptions={{
                color,
                weight: filled ? 2 : 1.5,
                opacity: 0.8,
                fill: filled,
                fillOpacity: 0.12,
                // Broken: worked out by us or from a public outline, not the legal line.
                dashArray: zone.official ? undefined : '6 6',
              }}
            >
              <Popup pane="popupPane">
                <strong>{zone.name}</strong>
                {zone.official ? null : (
                  <>
                    <br />
                    <span className="text-xs">{t('mapApproxLine')}</span>
                  </>
                )}
              </Popup>
            </Polygon>
          );
        }),
      )}

      {alerts.map((alert) =>
        alert.polygon && alert.polygon.length >= 3 ? (
          <Polygon
            key={alert.id}
            positions={(alert.polygons ?? [alert.polygon]).map((ring) => [flip(ring)])}
            pathOptions={{
              color: ALERT_INK[alert.severity] ?? MAP_INK.unknown,
              weight: 2,
              opacity: 0.9,
              fillOpacity: 0.14,
            }}
          >
            <Popup pane="popupPane">
              <strong>{alert.headline}</strong>
              <br />
              <span className="text-xs">{alert.issuedBy}</span>
            </Popup>
          </Polygon>
        ) : null,
      )}

      {cyclones.map((track) => {
        const line = (fixes: CycloneTrack['observed']): Array<[number, number]> =>
          fixes.map(({ position }) => [position.latitude, position.longitude]);
        const seen = line(track.observed);
        const ahead = [...seen.slice(-1), ...line(track.forecast)];
        return (
          <Fragment key={track.name}>
            {/* Where it has been is solid; where it may go is broken. */}
            {seen.length > 1 ? (
              <Polyline positions={seen} pathOptions={{ color: MAP_INK.cyclone, weight: 3.5 }} />
            ) : null}
            {ahead.length > 1 ? (
              <Polyline
                positions={ahead}
                pathOptions={{ color: MAP_INK.cyclone, weight: 3.5, dashArray: '7 6' }}
              />
            ) : null}
            {seen.length > 0 ? (
              <CircleMarker
                center={seen[seen.length - 1] as [number, number]}
                radius={9}
                pathOptions={{
                  color: '#fff',
                  weight: 2.5,
                  fillColor: MAP_INK.cyclone,
                  fillOpacity: 1,
                }}
              >
                <Tooltip permanent direction="top" offset={[0, -8]}>
                  🌀 {track.name}
                </Tooltip>
                {/* Kept clear of the layer pill and the buttons down the right side. */}
                <Popup
                  pane="popupPane"
                  maxWidth={240}
                  autoPanPaddingTopLeft={[12, 72]}
                  autoPanPaddingBottomRight={[72, 12]}
                >
                  <CycloneFacts track={track} locale={locale} t={t} />
                </Popup>
              </CircleMarker>
            ) : null}
          </Fragment>
        );
      })}
    </Pane>
  );
});

/** Who first issued a report, as the popup names it. */
const ISSUER: Readonly<Record<string, string>> = {
  'imd-cyclone': 'IMD',
  'imd-storm-bulletin': 'IMD',
  'jtwc-warning': 'JTWC (US)',
  'gdacs-cyclone': 'GDACS',
  'nasa-eonet': 'NASA EONET',
};

/**
 * What is known about a storm, each figure as its issuer gave it: a 1-minute
 * wind is not turned into a 3-minute one, and no circle of our own is drawn
 * for the stated accuracy.
 */
function CycloneFacts({ track, locale, t }: { track: CycloneTrack; locale: string; t: Translate }) {
  const latest = track.observed.at(-1) ?? track.forecast[0];
  const when = latest?.observedAt
    ? new Intl.DateTimeFormat(`${locale}-IN-u-nu-latn`, {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(latest.observedAt))
    : null;
  const reporters = [
    ...new Set(
      (track.reportedBy ?? [{ sourceId: track.sourceId ?? '' }]).map(
        (report) => ISSUER[report.sourceId] ?? report.sourceId,
      ),
    ),
  ];
  const wind = latest?.wind;
  const official = track.sourceId === 'imd-cyclone' || track.sourceId === 'imd-storm-bulletin';
  return (
    <div className="space-y-0.5 text-xs">
      <strong className="text-sm">🌀 {track.name}</strong>
      {latest?.category ? <p>{latest.category}</p> : null}
      {when ? <p>{t('cycUpdated', { t: when })}</p> : null}
      <p>{t('cycFrom', { name: reporters.join(', ') })}</p>
      {official ? null : <p className="font-semibold">{t('cycNotOfficial')}</p>}
      {wind ? (
        <p>
          {wind.averagingMinutes
            ? t('cycWind', {
                w: `${wind.value}${wind.upTo ? `-${wind.upTo}` : ''} ${wind.unit}`,
                m: wind.averagingMinutes,
              })
            : `${wind.value}${wind.upTo ? `-${wind.upTo}` : ''} ${wind.unit}`}
        </p>
      ) : null}
      {track.movement ? (
        <p>
          {t('cycMoving', {
            deg: track.movement.towardDeg,
            n: track.movement.speed,
            unit: track.movement.unit,
          })}
        </p>
      ) : null}
      {track.positionAccuracyKm ? <p>{t('cycAccuracy', { d: track.positionAccuracyKm })}</p> : null}
      {track.forecast.length > 0 ? <p>{t('cycAhead')}</p> : null}
    </div>
  );
}

/**
 * What the safety watch found. No layer switch and no "seen" button takes
 * these away: they go when the danger does.
 */
export const WatchFindings = memo(function WatchFindings({
  alerts,
  features,
  locale,
  t,
}: {
  alerts: SafetyAlert[];
  features: SafetyMapFeature[];
  locale: string;
  t: Translate;
}) {
  const alertById = new Map(alerts.map((alert) => [alert.id, alert]));
  return (
    <>
      {features.map((feature) => {
        const alert = alertById.get(feature.alertId);
        if (!alert) return null;
        const color = ALERT_INK[feature.severity] ?? MAP_INK.unknown;
        const title = safetyAlertTitle(alert, t);
        return (
          <Fragment key={`${feature.alertId}-${feature.kind}`}>
            {feature.ring && feature.ring.length >= 3 ? (
              <Polygon
                positions={flip(feature.ring)}
                interactive={false}
                pathOptions={{ color, weight: 3, opacity: 0.9, fillOpacity: 0.1 }}
              />
            ) : null}
            {feature.point ? (
              <Marker
                position={[feature.point.latitude, feature.point.longitude]}
                icon={safetySign(feature.kind, color)}
                title={title}
                zIndexOffset={700}
              >
                <Popup>
                  <strong>{title}</strong>
                  <p className="text-xs">{describeSafetyAlert(alert, locale)}</p>
                  <p className="text-xs">
                    {t('alertSource')}: {alert.source.name}
                  </p>
                </Popup>
              </Marker>
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
});
