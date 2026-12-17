'use client';

import {
  describeSafetyAlert,
  safetyAction,
  safetyLimitation,
  safetySentence,
  type AlertKind,
  type AlertSeverity,
  type CommunityReportCategory,
  type MonitoringState,
  type SafetyAlert,
  type SafetyHazardClass,
} from '@saagardrishti/shared';
import { useState } from 'react';

import { categoryKey } from './CommunityControls';
import { ALERT_COLORS } from './mapLayers';
import { KIND_TEXT, SEVERITY_TEXT, WarningIcon, type WatchControls } from './SafetyAlerts';
import { uiText, type Translate, type UiKey } from '@/lib/i18n';
import { isVoiceOutputSupported } from '@/lib/speech';

/**
 * The safety watch as the fisherman sees it: a bar that is always there, and
 * the details behind it. The bar says what the watch is really doing; it is
 * teal only while a recent position was checked against every critical source.
 */

const STATE_TEXT: Readonly<Record<MonitoringState, UiKey>> = {
  stopped: 'watchOff',
  starting: 'watchStarting',
  active: 'watchActive',
  paused: 'watchPaused',
  location_unavailable: 'watchNoLocation',
  location_inaccurate: 'watchInaccurate',
  offline: 'watchOffline',
  data_unavailable: 'watchNoData',
};

/** Who is speaking, said on every alert: a forecast is not a warning. */
const CLASS_TEXT: Readonly<Record<SafetyHazardClass, UiKey>> = {
  official_warning: 'classOfficial',
  cyclone_feed: 'classCyclone',
  forecast: 'classForecast',
  boundary: 'classBoundary',
  community: 'userReported',
  route: 'classRoute',
};

const ZONE_TITLE: Readonly<Record<string, UiKey>> = {
  eez: 'titleBoundary',
  international_boundary: 'titleBoundary',
  restricted_area: 'titleRestricted',
  marine_protected_area: 'titleProtected',
};

export function safetyAlertTitle(alert: SafetyAlert, t: Translate): string {
  switch (alert.code) {
    case 'official_warning':
      return t(KIND_TEXT[alert.params.kind as AlertKind] ?? 'kindOther');
    case 'cyclone_near':
      return t('kindCyclone');
    case 'waves_high':
      return t('kindHighWave');
    case 'swell_high':
      return t('titleSwell');
    case 'wind_high':
      return t('kindWind');
    case 'thunderstorm':
      return t('kindThunderstorm');
    case 'visibility_low':
      return t('titleVisibility');
    case 'community_hazard':
      return t(categoryKey(alert.params.category as CommunityReportCategory));
    case 'route_restricted':
      return t('titleRoute');
    default:
      return t(ZONE_TITLE[String(alert.params.zoneKind)] ?? 'titleBoundary');
  }
}

/** The whole alert as one spoken passage. */
export function spokenAlert(alert: SafetyAlert, locale: string): string {
  const t = uiText(locale);
  return [
    `${safetyAlertTitle(alert, t)}. ${t(SEVERITY_TEXT[alert.severity])}.`,
    `${t(CLASS_TEXT[alert.hazardClass])}.`,
    describeSafetyAlert(alert, locale),
    safetyAction(alert, locale),
  ].join(' ');
}

const isCritical = (severity: AlertSeverity): boolean =>
  severity === 'extreme' || severity === 'severe';

function clock(iso: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(`${locale}-IN`, {
    hour: '2-digit',
    minute: '2-digit',
    numberingSystem: 'latn',
  });
}

function day(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(`${locale}-IN`, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    numberingSystem: 'latn',
  });
}

const BUTTON = 'min-h-11 shrink-0 rounded-lg px-4 text-sm font-semibold transition';

export function SafetyWatchBar({
  controls,
  open,
  onOpenChange,
  locale,
}: {
  controls: WatchControls;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: string;
}) {
  const t = uiText(locale);
  const { watch } = controls;
  const { result, state } = watch;
  const worst = result?.alerts[0] ?? null;
  const critical = worst !== null && isCritical(worst.severity);
  const status = t(STATE_TEXT[state]);
  const checked = result ? t('watchLastCheck', { d: clock(result.checkedAt, locale) }) : null;

  const tone = !watch.running
    ? 'border-abyss-800 bg-abyss-900 text-foam-100'
    : critical
      ? 'border-signal-coral/50 bg-signal-coral text-abyss-950'
      : worst
        ? 'border-signal-amber/40 bg-signal-amber text-abyss-950'
        : state === 'active'
          ? 'border-signal-teal/40 bg-abyss-900 text-foam-100'
          : 'border-signal-amber/50 bg-abyss-900 text-foam-100';

  return (
    <div className={`flex items-center gap-2 border-b px-3 py-1.5 ${tone}`}>
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left text-sm"
      >
        {worst ? (
          <WarningIcon className="h-6 w-6 shrink-0" />
        ) : (
          <span
            aria-hidden
            className={`h-3 w-3 shrink-0 rounded-full ${
              !watch.running
                ? 'border-2 border-foam-300'
                : state === 'active'
                  ? 'bg-signal-teal'
                  : 'bg-signal-amber'
            }`}
          />
        )}
        {/* New and worse alerts are read out by a screen reader at once. */}
        <span
          className="min-w-0 flex-1"
          role="status"
          aria-live={critical ? 'assertive' : 'polite'}
        >
          {worst ? (
            <>
              <span className="font-bold">{safetyAlertTitle(worst, t)}</span>
              <span className="font-medium"> · {t(SEVERITY_TEXT[worst.severity])}</span>
              <span className="line-clamp-2 leading-snug">
                {describeSafetyAlert(worst, locale)}
              </span>
            </>
          ) : (
            <span className="font-medium">{status}</span>
          )}
          {watch.running ? (
            <span
              className={`block text-xs ${state === 'active' ? 'truncate opacity-85' : 'font-semibold'}`}
            >
              {[worst ? status : null, checked].filter(Boolean).join(' · ')}
            </span>
          ) : null}
        </span>
        {result && result.alerts.length > 1 ? (
          <span className="shrink-0 rounded-full bg-abyss-950/85 px-2 py-0.5 text-xs font-bold text-foam-100">
            {result.alerts.length}
          </span>
        ) : null}
        <span aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {watch.running ? (
        <button
          type="button"
          onClick={watch.stop}
          className={`${BUTTON} border border-current bg-transparent`}
        >
          {t('watchStop')}
        </button>
      ) : open ? null : (
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          className={`${BUTTON} bg-signal-teal text-abyss-950`}
        >
          {t('watchStart')}
        </button>
      )}
    </div>
  );
}

export function SafetyWatchDetails({
  controls,
  onClose,
  locale,
}: {
  controls: WatchControls;
  onClose: () => void;
  locale: string;
}) {
  const t = uiText(locale);
  const { watch, manualLabel } = controls;
  const { result, state } = watch;

  if (!watch.running) {
    // Nothing is measured until the user has read this and agreed.
    return (
      <section className="rounded-xl border border-signal-teal/40 bg-abyss-950/70 p-3">
        <h2 className="text-base font-semibold text-foam-100">{t('watchTitle')}</h2>
        <p className="mt-1 text-sm text-foam-100">
          {manualLabel ? t('watchManual', { name: manualLabel }) : t('watchConsent')}
        </p>
        <p className="mt-1 text-sm text-foam-300">{t('watchForeground')}</p>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => {
              watch.start();
              onClose();
            }}
            className={`${BUTTON} min-h-12 flex-1 bg-signal-teal text-abyss-950`}
          >
            {t('watchStart')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className={`${BUTTON} min-h-12 border border-abyss-600 text-foam-100`}
          >
            {t('watchNotNow')}
          </button>
        </div>
      </section>
    );
  }

  const offShore = result !== null && result.location.setting !== 'land' && !manualLabel;
  const problem = state === 'location_unavailable' ? controls.locationProblem : null;

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm">
          <h2 className="font-semibold text-foam-100">
            {t('watchTitle')}: {t(STATE_TEXT[state])}
          </h2>
          <p className="text-xs text-foam-300">
            {[
              result
                ? t('watchLastCheck', { d: clock(result.checkedAt, locale) })
                : t('watchNever'),
              controls.accuracyMetres === null
                ? null
                : t('watchAccuracy', { n: controls.accuracyMetres }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {isVoiceOutputSupported() ? (
          <button
            type="button"
            aria-pressed={controls.speaking}
            onClick={() => controls.onSpeakingChange(!controls.speaking)}
            className={`${BUTTON} border ${
              controls.speaking
                ? 'border-signal-teal bg-signal-teal/20 text-signal-teal'
                : 'border-abyss-600 text-foam-100'
            }`}
          >
            <span aria-hidden>{controls.speaking ? '🔇 ' : '🔊 '}</span>
            {controls.speaking ? t('watchSpeakOff') : t('watchSpeakOn')}
          </button>
        ) : null}
      </div>

      {problem ? (
        <p
          role="alert"
          className="mt-2 rounded-lg bg-signal-amber/15 p-2 text-sm text-signal-amber"
        >
          {t(problem)}
        </p>
      ) : null}
      {state !== 'active' && state !== 'starting' ? (
        <button
          type="button"
          onClick={watch.checkNow}
          disabled={watch.checking}
          className={`${BUTTON} mt-2 border border-signal-amber/60 text-signal-amber disabled:opacity-60`}
        >
          {watch.checking ? t('watchStarting') : t('tryAgain')}
        </button>
      ) : null}
      {manualLabel ? (
        <p className="mt-2 text-sm text-signal-amber">{t('watchManual', { name: manualLabel })}</p>
      ) : null}

      {result && result.alerts.length > 0 && offShore ? (
        <button
          type="button"
          onClick={() => {
            onClose();
            controls.onReturnToShore();
          }}
          className={`${BUTTON} mt-3 min-h-12 w-full bg-signal-teal text-base text-abyss-950`}
        >
          ⚓ {t('qaReturnShore')}
        </button>
      ) : null}

      {result && result.alerts.length > 0 ? (
        <ul className="mt-3 grid gap-2 md:grid-cols-2">
          {result.alerts.map((alert) => (
            <WatchAlertCard
              key={alert.id}
              alert={alert}
              locale={locale}
              onAcknowledge={() => watch.acknowledge(alert.id)}
              onAskWhy={() => {
                onClose();
                controls.onAskWhy();
              }}
            />
          ))}
        </ul>
      ) : result ? (
        // Never green and never "safe": it says what was checked, no more.
        <p className="mt-3 rounded-lg border border-abyss-700 p-3 text-sm text-foam-100">
          {safetySentence(
            locale,
            result.assessment.status === 'insufficient'
              ? 'assess_insufficient'
              : 'assess_none_found',
          )}
        </p>
      ) : null}

      {result && result.limitations.length > 0 ? (
        <div className="mt-3 rounded-lg border border-abyss-700 p-3 text-sm text-foam-300">
          <h3 className="font-semibold text-foam-100">{t('watchGaps')}</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {result.limitations.map((code) => (
              <li
                key={code}
                className={
                  result.assessment.missing.includes(code) ? 'font-medium text-signal-amber' : ''
                }
              >
                {safetyLimitation(code, locale)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="mt-2 text-xs text-foam-300">{t('watchForeground')}</p>
    </section>
  );
}

function WatchAlertCard({
  alert,
  locale,
  onAcknowledge,
  onAskWhy,
}: {
  alert: SafetyAlert;
  locale: string;
  onAcknowledge: () => void;
  onAskWhy: () => void;
}) {
  const t = uiText(locale);
  const [sent, setSent] = useState(false);
  const seen = alert.acknowledgedAt !== null;

  return (
    <li
      className="rounded-xl border border-abyss-700 border-l-4 bg-abyss-950/80 p-3"
      style={{ borderLeftColor: ALERT_COLORS[alert.severity] ?? ALERT_COLORS.unknown }}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <WarningIcon className="h-5 w-5 shrink-0 text-foam-100" />
        <span className="text-base font-semibold text-foam-100">{safetyAlertTitle(alert, t)}</span>
        <span
          className="rounded-full px-2 py-0.5 text-xs font-semibold text-abyss-950"
          style={{ backgroundColor: ALERT_COLORS[alert.severity] ?? ALERT_COLORS.unknown }}
        >
          {t(SEVERITY_TEXT[alert.severity])}
        </span>
        {alert.distanceKm !== null ? (
          <span className="text-xs text-foam-300">
            {t('distanceAway', { d: alert.distanceKm.toFixed(alert.distanceKm < 10 ? 1 : 0) })}
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 text-xs font-medium text-foam-300">{t(CLASS_TEXT[alert.hazardClass])}</p>
      <p className="mt-1.5 text-sm leading-snug text-foam-100">
        {describeSafetyAlert(alert, locale)}
      </p>
      <p className="mt-1.5 text-sm font-medium text-signal-amber">{safetyAction(alert, locale)}</p>

      <div className="mt-2 flex flex-wrap gap-2">
        {seen ? (
          <span className="flex min-h-11 items-center px-1 text-sm text-foam-300">
            ✓ {t('watchSeenDone')}
          </span>
        ) : (
          <button
            type="button"
            disabled={sent}
            onClick={() => {
              setSent(true);
              onAcknowledge();
              // If the server never hears of it the button comes back.
              window.setTimeout(() => setSent(false), 5_000);
            }}
            className={`${BUTTON} border border-abyss-600 text-foam-100 disabled:opacity-60`}
          >
            {t('watchSeen')}
          </button>
        )}
        <button
          type="button"
          onClick={onAskWhy}
          className={`${BUTTON} border border-abyss-600 text-foam-100`}
        >
          {t('watchWhy')}
        </button>
      </div>

      <details className="mt-1 text-xs text-foam-300">
        <summary className="flex min-h-9 cursor-pointer items-center">{t('watchDetails')}</summary>
        <dl className="space-y-1">
          <div>
            {alert.source.url ? (
              <a
                href={alert.source.url}
                target="_blank"
                rel="noreferrer"
                className="underline decoration-dotted underline-offset-2"
              >
                {t('alertSource')}: {alert.source.name}
              </a>
            ) : (
              <>
                {t('alertSource')}: {alert.source.name}
              </>
            )}
          </div>
          {alert.publishedAt ? (
            <div>{t('alertIssued', { d: day(alert.publishedAt, locale) })}</div>
          ) : null}
          {alert.validTo ? <div>{t('alertUntil', { d: day(alert.validTo, locale) })}</div> : null}
          <div>{t('watchLastCheck', { d: day(alert.lastCheckedAt, locale) })}</div>
          {alert.location.label && alert.code === 'official_warning' ? (
            <div>
              {t('alertAreas')}: {alert.location.label}
            </div>
          ) : null}
          {/* Evidence as recorded, in English like the Evidence tab. */}
          {alert.evidence.map((item) => (
            <div key={item.label} className="whitespace-pre-line">
              <dt className="inline text-foam-300/80">{item.label}: </dt>
              <dd className="inline">{item.value}</dd>
            </div>
          ))}
        </dl>
      </details>
    </li>
  );
}
