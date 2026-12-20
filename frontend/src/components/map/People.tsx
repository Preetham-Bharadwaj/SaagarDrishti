'use client';

import type { CommunityLayer, GeoPoint } from '@saagardrishti/shared';
import { memo } from 'react';
import { Circle, CircleMarker, Marker, Popup } from 'react-leaflet';

import { activitySign, MAP_INK, reportSign, wordSign } from './mapInk';
import { CATEGORY_ICON, categoryKey } from '../CommunityControls';
import type { Translate } from '@/lib/i18n';

const HAZARDS = new Set(['ROUGH_SEA', 'FLOATING_OBSTACLE', 'LOCAL_HAZARD']);

/**
 * What fishermen chose to share: counts of boats in a wide square and reports
 * placed to about a kilometre. The exact places never reach this page.
 */
export const People = memo(function People({
  community,
  onWithdraw,
  locale,
  t,
}: {
  community: CommunityLayer;
  onWithdraw?: (id: string) => void;
  locale: string;
  t: Translate;
}) {
  const clock = new Intl.DateTimeFormat(locale === 'en' ? 'en-IN' : `${locale}-IN`, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <>
      {community.activity.map((cell) => (
        <Marker
          key={`boats-${cell.position.latitude}-${cell.position.longitude}`}
          position={[cell.position.latitude, cell.position.longitude]}
          icon={activitySign(cell.participatingVessels)}
          title={t('activityVessels', { n: cell.participatingVessels })}
        >
          <Popup>
            <div className="space-y-1 text-sm">
              <strong>{t('activityVessels', { n: cell.participatingVessels })}</strong>
              <p className="text-xs font-semibold text-fuchsia-800">{t('userReported')}</p>
              <p className="text-xs">{t('activityNote')}</p>
              <p className="text-xs">{t('approxKm', { n: cell.cellSizeKm })}</p>
            </div>
          </Popup>
        </Marker>
      ))}
      {community.reports.map((report) => (
        <Marker
          key={report.id}
          position={[report.position.latitude, report.position.longitude]}
          icon={reportSign(CATEGORY_ICON[report.category], HAZARDS.has(report.category))}
          title={t(categoryKey(report.category))}
        >
          <Popup>
            <div className="space-y-1 text-sm">
              <strong>
                {CATEGORY_ICON[report.category]} {t(categoryKey(report.category))}
              </strong>
              <p className="text-xs font-semibold text-fuchsia-800">{t('userReported')}</p>
              <p className="text-xs">
                {t('reportedAt', { d: clock.format(new Date(report.createdAt)) })}
              </p>
              <p className="text-xs">{t('approxKm', { n: report.positionPrecisionKm })}</p>
              {/* The author's own words: rendered as text, never interpreted. */}
              {report.description ? <p className="italic">“{report.description}”</p> : null}
              {report.mine && onWithdraw ? (
                <button
                  type="button"
                  onClick={() => onWithdraw(report.id)}
                  className="mt-1 min-h-11 rounded border border-slate-400 px-3 text-sm"
                >
                  {t('withdrawReport')}
                </button>
              ) : null}
            </div>
          </Popup>
        </Marker>
      ))}
    </>
  );
});

/**
 * Where the boat is, as measured: a blue dot, and a circle for how far off the
 * GPS may be. A place only read from the question is amber and carries its
 * name. A harbour picked from the list is drawn as that harbour instead.
 */
export const You = memo(function You({
  position,
  accuracyM,
  assumedName,
  t,
}: {
  position: GeoPoint;
  accuracyM: number | null;
  /** Set when the place was named, not measured. */
  assumedName: string | null;
  t: Translate;
}) {
  const center: [number, number] = [position.latitude, position.longitude];
  const color = assumedName === null ? MAP_INK.position : MAP_INK.positionAssumed;
  return (
    <>
      {accuracyM !== null ? (
        <Circle
          center={center}
          radius={accuracyM}
          interactive={false}
          pathOptions={{ color, weight: 1, opacity: 0.6, fillColor: color, fillOpacity: 0.14 }}
        />
      ) : null}
      {assumedName === null ? (
        <CircleMarker
          center={center}
          radius={18}
          className="map-user-halo"
          interactive={false}
          pathOptions={{
            stroke: false,
            fillColor: color,
            fillOpacity: 0.3,
          }}
        />
      ) : (
        <Marker
          position={center}
          icon={wordSign(assumedName, 'right', true)}
          interactive={false}
          keyboard={false}
        />
      )}
      <CircleMarker
        center={center}
        radius={8}
        pathOptions={{ color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }}
      >
        <Popup>
          <strong>{assumedName ?? t('myLocation')}</strong>
        </Popup>
      </CircleMarker>
    </>
  );
});
