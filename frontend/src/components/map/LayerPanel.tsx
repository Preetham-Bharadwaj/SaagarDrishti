'use client';

import type { OceanField, WindField } from '@saagardrishti/shared';
import type { ReactNode } from 'react';

import { BoundaryKeyList } from './BoundaryKey';
import { BASEMAPS, type BasemapId } from './basemaps';
import { CHL_LEGEND, chlorophyllDate, SEA_SCALE, type SampledLayer } from './seaScale';
import { MAP_LAYERS, SEA_LAYERS, type MapLayerId } from '../mapLayers';
import type { AlertFeedStatus } from '../SafetyAlerts';
import type { ZoneGeometry } from '@/lib/api';
import { uiText, type Translate, type UiKey } from '@/lib/i18n';
import { dayText, forThatHour } from '@/lib/tripContext';

/** How reading a layer went. `none` is only ever said of something that was read. */
export type Reading = 'ready' | 'loading' | 'failed' | 'partial' | 'none' | 'needs_place' | 'off';

export interface LayerReading {
  reading: Reading;
  count?: number;
}

/** Whether a picture of the sea was asked for, and how that went. */
export type FetchState = 'idle' | 'loading' | 'ready' | 'failed';

/**
 * What can honestly be said about each layer: how many things it holds, or why
 * it holds none. Not read, partly read and empty are three different answers.
 */
export function layerReadings(found: {
  harbours: number;
  zones: number;
  pfzUnread: boolean;
  alerts: number;
  alertStatus: AlertFeedStatus;
  limits: number;
  cyclones: number;
  routes: number;
  /** Null until read. */
  community: number | null;
  communityFailed: boolean;
  hasPlace: boolean;
  fieldState: FetchState;
  field: OceanField | null;
  windState: FetchState;
  wind: WindField | null;
  /** False when its satellite pictures do not arrive. */
  chlorophyllRead: boolean;
}): Record<MapLayerId, LayerReading> {
  const counted = (count: number): LayerReading => ({
    reading: count > 0 ? 'ready' : 'none',
    count,
  });
  /** What was read, with what may be missing said next to it. */
  const doubted = (count: number): LayerReading =>
    count > 0 ? { reading: 'partial', count } : { reading: 'failed' };
  const sea = (state: FetchState, values: number): LayerReading => {
    if (!found.hasPlace) return { reading: 'needs_place' };
    if (state === 'idle') return { reading: 'off' };
    if (state === 'loading') return { reading: 'loading' };
    return { reading: state === 'failed' || values === 0 ? 'failed' : 'ready' };
  };
  const points = found.field?.points ?? [];
  return {
    features: found.harbours > 0 ? counted(found.harbours) : { reading: 'failed' },
    pfz: found.pfzUnread ? doubted(found.zones) : counted(found.zones),
    alerts:
      found.alertStatus === 'loading'
        ? { reading: 'loading' }
        : found.alertStatus === 'ok'
          ? counted(found.alerts)
          : found.alertStatus === 'unavailable'
            ? doubted(found.alerts)
            : { reading: 'partial', count: found.alerts },
    // The platform always holds some: none means that they did not arrive.
    zones: found.limits > 0 ? counted(found.limits) : { reading: 'failed' },
    cyclones: counted(found.cyclones),
    route: counted(found.routes),
    wind: sea(found.windState, (found.wind?.cells ?? []).filter(Boolean).length),
    sst: sea(found.fieldState, points.filter(({ sstC }) => sstC !== null).length),
    waves: sea(found.fieldState, points.filter(({ waveHeightM }) => waveHeightM !== null).length),
    currents: sea(found.fieldState, points.filter(({ currentKmh }) => currentKmh !== null).length),
    chlorophyll: { reading: found.chlorophyllRead ? 'ready' : 'failed' },
    community: found.communityFailed
      ? { reading: 'failed' }
      : !found.hasPlace
        ? { reading: 'needs_place' }
        : found.community === null
          ? { reading: 'off' }
          : counted(found.community),
  };
}

export const READING_TEXT: Readonly<Partial<Record<Reading, UiKey>>> = {
  loading: 'layerLoading',
  failed: 'layerUnread',
  partial: 'layerPart',
  none: 'layerNone',
  needs_place: 'layerNeedsPlace',
};

const VIEW_TEXT: Readonly<Record<BasemapId, UiKey>> = {
  marine: 'viewMarine',
  standard: 'viewStandard',
  satellite: 'viewSatellite',
};

/** The order people look for things in; the sea pictures have a list of their own. */
const THINGS: readonly MapLayerId[] = [
  'pfz',
  'route',
  'features',
  'alerts',
  'cyclones',
  'community',
  'zones',
];
/** Only listed when there is one: an empty row would say nothing useful. */
const ONLY_WHEN_FOUND = new Set<MapLayerId>(['route', 'cyclones']);

const tagOf = (locale: string): string => (locale === 'en' ? 'en-IN' : `${locale}-IN`);

/**
 * The key to the picture that is on: colours, unit, whose figures they are,
 * the hour they are for, how far they reach and how a gap looks.
 */
export function SeaKey({
  layer,
  field,
  wind,
  locale,
  t,
  hour: wanted = null,
  brief = false,
}: {
  layer: MapLayerId;
  field: OceanField | null;
  wind: WindField | null;
  locale: string;
  t: Translate;
  /** The hour that was asked about. Null is now. */
  hour?: string | null;
  /** On the map itself: the colours and the hour. The panel says the rest. */
  brief?: boolean;
}) {
  if (layer === 'chlorophyll') {
    const day = new Date(`${chlorophyllDate()}T00:00:00`).toLocaleDateString(tagOf(locale), {
      day: 'numeric',
      month: 'short',
    });
    return (
      <div className="space-y-1 text-xs text-muted">
        {CHL_LEGEND ? (
          // NASA's own scale, so that the colours are theirs and not our guess.
          <img src={CHL_LEGEND} alt="mg/m³" className="w-full max-w-[15rem]" />
        ) : null}
        <p>{t('legendImageOf', { d: day })}</p>
        {wanted ? (
          <p className="font-medium text-caution-ink">
            {t('layerNoForecast', { d: dayText(wanted, locale) })}
          </p>
        ) : null}
        {brief ? null : <p>{t('legendSource', { name: 'NASA EOSDIS GIBS, VIIRS/NOAA-20' })}</p>}
      </div>
    );
  }
  if (!(layer in SEA_SCALE)) return null;
  const { unit, stops, colors } = SEA_SCALE[layer as SampledLayer];
  const windy = layer === 'wind';
  const hour = windy ? wind?.forecastFor : field?.forecastFor;
  const across = windy
    ? wind
      ? (wind.cols - 1) * wind.stepDeg * 111
      : 0
    : (field?.radiusKm ?? 0) * 2;
  const points = windy ? (wind?.cells ?? []).filter(Boolean).length : (field?.points.length ?? 0);
  return (
    <div className="space-y-1 text-xs text-muted">
      <div className="flex gap-0.5">
        {stops.map((stop, index) => (
          <span key={stop} className="flex-1">
            <span
              className="block h-2 rounded-full"
              style={{ backgroundColor: colors[index] }}
              aria-hidden
            />
            <span className="font-medium whitespace-nowrap text-ink">
              {stop}
              {index === stops.length - 1 ? `+ ${unit}` : ''}
            </span>
          </span>
        ))}
      </div>
      {hour ? (
        <p>
          {t('legendForecastAt', {
            d: dayText(hour, locale, true),
          })}
        </p>
      ) : null}
      {wanted && hour && !forThatHour(wanted, hour) ? (
        <p className="font-medium text-caution-ink">
          {t('layerNotAsked', { d: dayText(wanted, locale, true) })}
        </p>
      ) : null}
      {brief ? null : (
        <>
          {points > 0 ? (
            <p>{t('legendCover', { k: points, n: Math.round(across / 10) * 10 })}</p>
          ) : null}
          <p>{t('legendGap')}</p>
          <p>{t('legendSource', { name: 'Open-Meteo' })}</p>
        </>
      )}
    </div>
  );
}

function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${on ? 'bg-ocean' : 'bg-[#8fa6b0]'}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-4' : ''}`}
      />
    </span>
  );
}

interface LayerPanelProps {
  basemap: BasemapId;
  onBasemap: (view: BasemapId) => void;
  /** Views whose pictures could not be fetched just now. */
  unreachable: readonly BasemapId[];
  visible: readonly MapLayerId[];
  readings: Record<MapLayerId, LayerReading>;
  onToggle: (layer: MapLayerId) => void;
  field: OceanField | null;
  wind: WindField | null;
  /** The hour that was asked about. Null is now. */
  hour?: string | null;
  /** Zones close enough to go to; the rest of the list is elsewhere in India. */
  zonesNear?: number;
  /** The boundaries held, for the key to how they are drawn. */
  limits?: ZoneGeometry[];
  /** What they do not cover here, in words. */
  boundaryGap?: string | null;
  windMoving: boolean;
  onWindMoving: (moving: boolean) => void;
  onClose: () => void;
  locale: string;
}

/** What is on the map, and what its colours mean. Folded until wanted. */
export function LayerPanel({
  basemap,
  onBasemap,
  unreachable,
  visible,
  readings,
  onToggle,
  field,
  wind,
  hour = null,
  zonesNear = 0,
  limits = [],
  boundaryGap = null,
  windMoving,
  onWindMoving,
  onClose,
  locale,
}: LayerPanelProps) {
  const t = uiText(locale);

  const keyFor = (id: MapLayerId): ReactNode => {
    if (id === 'pfz') return <p className="text-xs text-muted">{t('mapZoneNote')}</p>;
    if (id === 'zones') {
      return (
        <div className="space-y-1.5">
          <BoundaryKeyList zones={limits} t={t} />
          <p className="text-xs text-muted">{t('mapApproxLine')}</p>
          {boundaryGap ? (
            <p className="text-xs font-medium text-caution-ink">{boundaryGap}</p>
          ) : null}
        </div>
      );
    }
    if (id === 'community') return <p className="text-xs text-muted">{t('activityNote')}</p>;
    if (id === 'route') return <p className="text-xs text-muted">{t('routeUnsure')}</p>;
    if (!SEA_LAYERS.includes(id)) return null;
    return (
      <>
        <SeaKey layer={id} field={field} wind={wind} locale={locale} t={t} hour={hour} />
        {id === 'wind' ? (
          <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={windMoving}
              onChange={(event) => onWindMoving(event.target.checked)}
              className="h-5 w-5 accent-[#087f98]"
            />
            {t('windMotion')}
          </label>
        ) : null}
      </>
    );
  };

  const row = (id: MapLayerId) => {
    const layer = MAP_LAYERS.find((entry) => entry.id === id);
    if (!layer) return null;
    const { reading, count } = readings[id];
    if (ONLY_WHEN_FOUND.has(id) && reading === 'none') return null;
    const on = visible.includes(id);
    const told = READING_TEXT[reading];
    const key = on ? keyFor(id) : null;
    return (
      <li key={id}>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => onToggle(id)}
          className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left hover:bg-surface-2"
        >
          <span
            aria-hidden
            className="h-3 w-3 shrink-0 rounded-full"
            style={{ backgroundColor: layer.color }}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-ink">
              {t(layer.textKey)}
              {count ? (
                <span className="font-normal text-muted">
                  {/* A count for the whole country is never put as if it were near. */} ·{' '}
                  {id !== 'pfz'
                    ? count
                    : zonesNear > 0
                      ? t('spotsNear', { n: zonesNear })
                      : t('spotsIndia', { n: count })}
                </span>
              ) : null}
            </span>
            {told ? (
              <span
                className={`block text-xs ${reading === 'failed' || reading === 'partial' ? 'text-caution-ink' : 'text-muted'}`}
              >
                {t(told)}
              </span>
            ) : null}
          </span>
          <Switch on={on} />
        </button>
        {key ? <div className="pt-0.5 pr-2 pb-2 pl-8">{key}</div> : null}
      </li>
    );
  };

  return (
    <div
      role="dialog"
      data-map-cover
      aria-label={t('mapLayers')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      className="absolute top-3 right-3 z-[1002] flex max-h-[calc(100%-1.5rem)] w-[20rem] max-lg:max-h-[calc(100%-2.75rem)] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl bg-surface shadow-float"
    >
      <div className="flex shrink-0 items-center justify-between pr-1 pl-4">
        <h2 className="text-base font-semibold text-ink">{t('mapLayers')}</h2>
        <button
          type="button"
          // The panel opened over the button that opened it.
          autoFocus
          onClick={onClose}
          aria-label={t('closeLabel')}
          className="flex h-12 w-12 items-center justify-center rounded-full text-xl text-muted hover:text-ink"
        >
          ✕
        </button>
      </div>
      <div className="min-h-0 overflow-y-auto px-2 pb-3">
        <div role="radiogroup" aria-label={t('viewTitle')} className="flex gap-1.5 px-2 pb-1">
          {BASEMAPS.map((view) => (
            <button
              key={view}
              type="button"
              role="radio"
              aria-checked={basemap === view}
              onClick={() => onBasemap(view)}
              className={`min-h-16 flex-1 rounded-xl border-2 p-1 text-xs font-semibold ${
                basemap === view ? 'border-ocean text-ocean-dark' : 'border-line text-muted'
              }`}
            >
              <span className={`view-sample view-sample--${view}`} aria-hidden />
              {t(VIEW_TEXT[view])}
            </button>
          ))}
        </div>
        {unreachable.length > 0 ? (
          <p role="status" className="px-2 text-xs text-caution-ink">
            {t('viewUnreachable', {
              name: unreachable.map((view) => t(VIEW_TEXT[view])).join(', '),
            })}
          </p>
        ) : null}
        <p className="px-2 pb-1 text-xs text-muted">
          {basemap === 'satellite' ? `${t('viewSatelliteNote')} ` : ''}
          {t('viewNote')}
        </p>

        <h3 className="px-2 pt-2 text-xs font-semibold text-muted">{t('layersShow')}</h3>
        <ul>{THINGS.map(row)}</ul>
        <h3 className="px-2 pt-2 text-xs font-semibold text-muted">{t('layersSea')}</h3>
        <ul>{SEA_LAYERS.map(row)}</ul>
      </div>
    </div>
  );
}
