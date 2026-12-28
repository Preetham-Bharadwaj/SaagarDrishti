'use client';

import {
  bearsOnTrip,
  type AlertFeedReport,
  type AlertKind,
  type AlertSeverity,
  type MarineAlert,
} from '@saagardrishti/shared';

import { SafetyWatchBar, SafetyWatchDetails } from './SafetyWatchPanel';
import type { SafetyWatch } from '@/hooks/useSafetyMonitor';
import { uiText, type Translate, type UiKey } from '@/lib/i18n';
import { warningEnded } from '@/lib/offlineTrip';

/**
 * `unavailable` is NOT the same as "no warnings": the feed could not be read,
 * so the sea may still be under a warning nobody here can see. The two states
 * look and read differently on purpose.
 *
 * `partial` and `stale` sit between them: what is listed is real, but the list
 * may not be all of it, and it has to say so even when it is not empty.
 */
export type AlertFeedStatus = 'loading' | 'ok' | 'partial' | 'stale' | 'unavailable';

/** What the feed's own report, with how many warnings are held, means here. */
export function alertFeedState(
  feed: AlertFeedReport,
  held: number,
): Exclude<AlertFeedStatus, 'loading'> {
  if (feed.status === 'checked') return 'ok';
  if (feed.status === 'partial') return 'partial';
  return feed.status === 'stale' && held > 0 ? 'stale' : 'unavailable';
}

/**
 * Severity chips carry white text on a light page, so they use darker steps
 * than the map legend's `ALERT_COLORS` (those sit on navy).
 */
const CHIP_COLORS: Record<AlertSeverity, string> = {
  extreme: '#a61b1b',
  severe: '#c93636',
  moderate: '#9a5b00',
  minor: '#3f6475',
  unknown: '#475569',
};

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  extreme: 3,
  severe: 2,
  moderate: 1,
  minor: 0,
  unknown: -1,
};

export const SEVERITY_TEXT: Record<AlertSeverity, UiKey> = {
  extreme: 'severityExtreme',
  severe: 'severitySevere',
  moderate: 'severityModerate',
  minor: 'severityMinor',
  unknown: 'severityUnknown',
};

export const KIND_TEXT: Record<AlertKind, UiKey> = {
  cyclone: 'kindCyclone',
  high_wave: 'kindHighWave',
  wind: 'kindWind',
  rain: 'kindRain',
  thunderstorm: 'kindThunderstorm',
  tsunami: 'kindTsunami',
  other: 'kindOther',
};

interface GroupedAlert {
  /** The most severe of them, then the nearest: it stands for the rest in one line. */
  alert: MarineAlert;
  /** Every warning issued under this headline, each with its own area, issuer and times. */
  notices: MarineAlert[];
  severity: AlertSeverity;
  nearestKm: number | undefined;
}

const worseThenNearer = (a: MarineAlert, b: MarineAlert): number =>
  SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] ||
  (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
  0;

/**
 * SACHET issues the same headline once per affected state. They share a card, so
 * that one sentence is not repeated a dozen times, and each keeps its own area,
 * issuer, link and times inside it: Uttarakhand's warning was once shown as
 * Himachal's because the first of them spoke for all.
 */
function groupAlerts(alerts: readonly MarineAlert[]): GroupedAlert[] {
  const byHeadline = new Map<string, MarineAlert[]>();
  for (const alert of alerts) {
    byHeadline.set(alert.headline, [...(byHeadline.get(alert.headline) ?? []), alert]);
  }
  return [...byHeadline.values()]
    .map((same) => {
      const notices = [...same].sort(worseThenNearer);
      const alert = notices[0] as MarineAlert;
      const distances = notices.flatMap(({ distanceKm }) => distanceKm ?? []);
      return {
        alert,
        notices,
        severity: alert.severity,
        nearestKm: distances.length > 0 ? Math.min(...distances) : undefined,
      };
    })
    .sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);
}

/** Whose warnings a list holds: one place's (unnamed: the reader's own), or all of India's. */
export type WarningsAbout = { name: string | null } | 'india';

/** Further than this from the place, a warning is listed apart. Ours, and only for order. */
const CLOSE_KM = 100;

/** For the sea or the shore here, and not a land warning or one drawn far away. */
export const isClose = (alert: MarineAlert): boolean =>
  bearsOnTrip(alert) && (alert.distanceKm ?? 0) <= CLOSE_KM;

function formatWhen(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(`${locale}-IN`, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function WarningIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden
    >
      <path d="M12 3 2 20h20L12 3Z" strokeLinejoin="round" />
      <path d="M12 10v4M12 17.5v.01" strokeLinecap="round" />
    </svg>
  );
}

/** Areas named in one warning before the rest are counted. */
const AREAS_SHOWN = 6;

/** One warning as its issuer sent it: for where, since when, until when, and from whom. */
function Notice({
  alert,
  locale,
  severity,
}: {
  alert: MarineAlert;
  locale: string;
  /** Said here when the warnings of one card differ in it. */
  severity: boolean;
}) {
  const t = uiText(locale);
  const until = formatWhen(alert.expiresAt, locale);
  // Only a list kept without a connection can hold one that is over: it stays, marked.
  const ended = warningEnded(alert);
  const issued = formatWhen(alert.issuedAt ?? alert.effectiveFrom, locale);
  const more = alert.areas.length - AREAS_SHOWN;
  const placed = alert.areas.length > 0 || alert.polygon !== null || alert.centroid !== null;

  return (
    <div>
      <dl className="grid gap-1 text-xs text-foam-300">
        {alert.areas.length > 0 ? (
          <div className="flex gap-1.5">
            <dt className="shrink-0 text-foam-300/70">{t('alertAreas')}:</dt>
            <dd>
              {alert.areas.slice(0, AREAS_SHOWN).join(', ')}
              {more > 0 ? ` ${t('alertsMore', { n: more })}` : null}
            </dd>
          </div>
        ) : placed ? null : (
          <dd className="font-medium">{t('warnNoArea')}</dd>
        )}
        {until || issued || severity ? (
          <div className="flex flex-wrap gap-x-3">
            {severity ? <dd className="font-medium">{t(SEVERITY_TEXT[alert.severity])}</dd> : null}
            {issued ? <dd>{t('alertIssued', { d: issued })}</dd> : null}
            {until ? (
              <dd className="font-medium">
                {t(ended ? 'offWarnEnded' : 'alertUntil', { d: until })}
              </dd>
            ) : null}
          </div>
        ) : null}
        <div className="flex gap-1.5">
          <dt className="shrink-0 text-foam-300/70">{t('alertSource')}:</dt>
          <dd>
            {alert.sourceUrl ? (
              <a
                href={alert.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="underline decoration-dotted underline-offset-2 hover:text-signal-teal"
              >
                {alert.issuedBy}
              </a>
            ) : (
              alert.issuedBy
            )}
          </dd>
        </div>
      </dl>
      {alert.description ? (
        <details className="mt-2 text-xs text-foam-300">
          <summary className="flex min-h-11 cursor-pointer items-center text-foam-300/80">
            {t('alertSays')}
          </summary>
          <p className="mt-1 whitespace-pre-line">{alert.description}</p>
        </details>
      ) : null}
    </div>
  );
}

function AlertCard({ group, locale }: { group: GroupedAlert; locale: string }) {
  const t = uiText(locale);
  const { alert, notices } = group;
  const [first, ...others] = notices as [MarineAlert, ...MarineAlert[]];
  const mixed = notices.some(({ severity }) => severity !== first.severity);
  const issuers = [...new Set(notices.map(({ issuedBy }) => issuedBy))];

  return (
    <li className="rounded-2xl border border-line bg-surface p-3 shadow-soft">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-foam-100">{t(KIND_TEXT[alert.kind])}</span>
        <span
          className="rounded-full px-2 py-0.5 text-xs font-semibold text-white"
          style={{ backgroundColor: CHIP_COLORS[group.severity] }}
        >
          {t(SEVERITY_TEXT[group.severity])}
        </span>
        {group.nearestKm !== undefined ? (
          <span className="text-xs text-foam-300/80">
            {t('distanceAway', { d: group.nearestKm.toFixed(0) })}
          </span>
        ) : null}
      </div>
      {/* The headline is the issuer's own wording, shown as issued. */}
      <p className="mt-1.5 mb-2 text-sm leading-snug text-foam-100">{alert.headline}</p>
      {others.length > 0 ? (
        <p className="mb-1 text-xs font-medium text-ink">
          {t('warnSeparate', { n: notices.length })}
        </p>
      ) : null}
      <Notice alert={first} locale={locale} severity={mixed} />
      {others.length > 0 ? (
        <details className="mt-1 text-xs">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-ocean">
            {t('alertsMore', { n: others.length })}
          </summary>
          <ul className="grid gap-2">
            {others.map((notice) => (
              <li key={notice.id} className="border-t border-line pt-2">
                <Notice alert={notice} locale={locale} severity={mixed} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {/* The only action stated is to follow the issuer: the feeds carry no
          structured instruction, and we do not invent one. */}
      <p className="mt-2 text-sm font-medium text-caution-ink">
        {t('alertAction', {
          name:
            issuers.length > 3
              ? `${issuers.slice(0, 2).join(', ')} ${t('alertsMore', { n: issuers.length - 2 })}`
              : issuers.join(', '),
        })}
      </p>
    </li>
  );
}

function AlertList({ groups, locale }: { groups: GroupedAlert[]; locale: string }) {
  return (
    <ul className="grid gap-2">
      {groups.map((group) => (
        <AlertCard key={group.alert.headline} group={group} locale={locale} />
      ))}
    </ul>
  );
}

/** No position, no harbour and no place asked about: nothing here is "your" warning. */
function PlacePrompt({
  onChoosePlace,
  onUseGps,
  t,
}: {
  onChoosePlace: () => void;
  onUseGps: () => void;
  t: Translate;
}) {
  const button =
    'min-h-11 rounded-full border border-ocean/40 bg-surface px-3.5 text-sm font-medium text-ocean-dark hover:border-ocean';
  return (
    <div className="space-y-2 rounded-2xl bg-ocean-soft px-3 py-2.5">
      <p className="text-sm font-medium text-ink">{t('warnNoPlace')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onChoosePlace} className={button}>
          <span aria-hidden>⚓ </span>
          {t('chooseHarbour')}
        </button>
        <button type="button" onClick={onUseGps} className={button}>
          {t('useMyLocation')}
        </button>
      </div>
    </div>
  );
}

/** Read, and nothing for the sea here in it. Never green, and never "safe". */
function NothingClose({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm text-ink">
      <span className="h-2 w-2 shrink-0 rounded-full bg-foam-300" aria-hidden />
      {text}
    </p>
  );
}

/** What the safety watch section needs besides the watch itself. */
export interface WatchControls {
  watch: SafetyWatch;
  /** The harbour being watched when the user picked one instead of using GPS. */
  manualLabel: string | null;
  accuracyMetres: number | null;
  /** Why the position cannot be read, in the reader's language. */
  locationProblem: UiKey | null;
  speaking: boolean;
  onSpeakingChange: (on: boolean) => void;
  /** Puts "why did I get this warning?" to the assistant. */
  onAskWhy: () => void;
  onReturnToShore: () => void;
}

interface SafetyAlertsProps {
  alerts: MarineAlert[];
  status: AlertFeedStatus;
  /** When the feed was last read, for the line that says it is out of date. */
  checkedAt?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRetry: () => void;
  locale?: string;
  controls: WatchControls;
  /**
   * `banner` (default): one line across the top that opens a list. `panel`:
   * everything laid out in the Safety panel, nothing behind a fold.
   */
  variant?: 'banner' | 'panel';
  /** The place the warnings were read for. The panel says it, and orders them by it. */
  about?: WarningsAbout;
  onChoosePlace?: () => void;
  onUseGps?: () => void;
}

/**
 * The always-visible safety banner. A severe warning is red and names itself
 * in one line; tapping opens the full, de-duplicated list with validity,
 * areas and source for each.
 */
export function SafetyAlerts({
  alerts,
  status,
  checkedAt = null,
  open,
  onOpenChange,
  onRetry,
  locale = 'en',
  controls,
  variant = 'banner',
  about = { name: null },
  onChoosePlace = () => undefined,
  onUseGps = () => undefined,
}: SafetyAlertsProps) {
  const t = uiText(locale);
  const { watch } = controls;
  const grouped = groupAlerts(alerts);
  // A running watch reads the same feed for the same place and says what it
  // could not read, so the official line would only repeat it.
  const watchSpeaks = watch.running && watch.result !== null;
  const listed = new Set<string>(
    (watch.running ? (watch.result?.alerts ?? []) : [])
      .filter((alert) => alert.code === 'official_warning')
      .map((alert) => alert.description),
  );
  const others = grouped.filter((group) => !listed.has(group.alert.headline));

  const incomplete =
    status === 'partial'
      ? t('alertsPartial')
      : status === 'stale'
        ? t('alertsStale', { d: formatWhen(checkedAt, locale) ?? '—' })
        : null;

  if (variant === 'panel') {
    const india = about === 'india';
    const read = status !== 'loading' && status !== 'unavailable';
    const unlisted = (alert: MarineAlert): boolean => !listed.has(alert.headline);
    // All of India's: what reaches the coast, then what does not. A place's own: what is
    // for the sea close by, then the rest. The same headline may be issued for both.
    const near = groupAlerts(
      alerts.filter((a) => unlisted(a) && (india ? bearsOnTrip : isClose)(a)),
    );
    const rest = groupAlerts(
      alerts.filter((a) => unlisted(a) && !(india ? bearsOnTrip : isClose)(a)),
    );
    const heading = india
      ? t('safetyWarnings')
      : about.name
        ? t('warnFor', { name: about.name })
        : t('warnNear');
    return (
      <div className="space-y-4">
        <section className="space-y-2">
          <SafetyWatchBar
            controls={controls}
            open={open}
            onOpenChange={onOpenChange}
            locale={locale}
          />
          {open || watch.running ? (
            <SafetyWatchDetails
              controls={controls}
              onClose={() => onOpenChange(false)}
              locale={locale}
            />
          ) : null}
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-semibold text-ink">{heading}</h2>
          {india ? <PlacePrompt onChoosePlace={onChoosePlace} onUseGps={onUseGps} t={t} /> : null}
          {!read || (!india && others.length === 0) ? (
            <OfficialBanner
              grouped={grouped}
              status={status}
              open={open}
              onOpenChange={onOpenChange}
              onRetry={onRetry}
              t={t}
            />
          ) : null}
          {incomplete ? (
            <p
              role="status"
              className="flex items-center gap-2 rounded-xl bg-caution-soft px-3 py-2 text-sm text-caution-ink"
            >
              <WarningIcon className="h-5 w-5 shrink-0" />
              {incomplete}
            </p>
          ) : null}
          {read && india ? (
            <>
              <h3 className="pt-1 text-sm font-semibold text-ink">{t('warnIndia')}</h3>
              <p className="text-sm text-muted">{t('warnIndiaWhy')}</p>
            </>
          ) : null}
          {read && near.length > 0 ? <AlertList groups={near} locale={locale} /> : null}
          {/* Said only of a list read in full; one read in part has said so above. */}
          {status === 'ok' && near.length === 0 && (india || rest.length > 0) ? (
            <NothingClose text={t(india ? 'warnIndiaNone' : 'warnCloseNone')} />
          ) : null}
          {read && rest.length > 0 ? (
            india ? (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink">
                  {t('warnInland', { n: rest.length })}
                </summary>
                <AlertList groups={rest} locale={locale} />
              </details>
            ) : (
              <>
                <h3 className="pt-1 text-sm font-semibold text-ink">{t('warnFar')}</h3>
                <AlertList groups={rest} locale={locale} />
              </>
            )
          ) : null}
        </section>
      </div>
    );
  }

  return (
    <div className="relative z-[1500] shrink-0">
      {watchSpeaks ? null : (
        <OfficialBanner
          grouped={grouped}
          status={status}
          open={open}
          onOpenChange={onOpenChange}
          onRetry={onRetry}
          t={t}
        />
      )}
      {incomplete && !watchSpeaks ? (
        <p
          role="status"
          className="flex items-center gap-2 border-b border-signal-amber/40 bg-signal-amber/15 px-4 py-2 text-sm text-signal-amber"
        >
          <WarningIcon className="h-5 w-5 shrink-0" />
          {incomplete}
        </p>
      ) : null}
      <SafetyWatchBar controls={controls} open={open} onOpenChange={onOpenChange} locale={locale} />

      {open ? (
        <div className="absolute inset-x-0 top-full max-h-[65vh] overflow-y-auto border-b border-abyss-700 bg-abyss-900/98 p-3 shadow-2xl backdrop-blur">
          <SafetyWatchDetails
            controls={controls}
            onClose={() => onOpenChange(false)}
            locale={locale}
          />
          {others.length > 0 ? (
            <section className="mt-4">
              <h2 className="mb-2 text-sm font-semibold text-foam-100">
                {t('alertsTitle')} ({others.length})
              </h2>
              <ul className="grid gap-2 md:grid-cols-2">
                {others.map((group) => (
                  <AlertCard key={group.alert.headline} group={group} locale={locale} />
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** One line on the official feed: loading, unread, empty, or the worst warning. */
function OfficialBanner({
  grouped,
  status,
  open,
  onOpenChange,
  onRetry,
  t,
}: {
  grouped: GroupedAlert[];
  status: AlertFeedStatus;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRetry: () => void;
  t: Translate;
}) {
  if (status === 'loading') {
    return (
      <p className="shrink-0 border-b border-abyss-800 bg-abyss-900/60 px-4 py-2 text-sm text-foam-300">
        {t('alertsLoading')}
      </p>
    );
  }

  if (status === 'unavailable') {
    return (
      <div
        role="alert"
        className="flex shrink-0 items-center gap-3 border-b border-signal-amber/40 bg-signal-amber/15 px-4 py-2.5 text-sm text-signal-amber"
      >
        <WarningIcon className="h-5 w-5 shrink-0" />
        <span className="flex-1">{t('alertsUnavailable')}</span>
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 shrink-0 rounded-lg border border-signal-amber/60 px-3 text-sm font-medium hover:bg-signal-amber/20"
        >
          {t('tryAgain')}
        </button>
      </div>
    );
  }

  const worst = grouped[0];
  if (!worst && status !== 'ok') {
    return null; // The line below it says the list is incomplete.
  }
  if (!worst) {
    // Not green: an empty list is not a statement that the sea is safe.
    return (
      <p className="flex shrink-0 items-center gap-2 border-b border-abyss-800 bg-abyss-900/60 px-4 py-2 text-sm text-foam-300">
        <span className="h-2 w-2 shrink-0 rounded-full bg-foam-300" aria-hidden />
        {t('alertsNone')}
      </p>
    );
  }

  const critical = worst.severity === 'extreme' || worst.severity === 'severe';

  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => onOpenChange(!open)}
      className={`flex min-h-12 w-full items-center gap-3 border-b px-4 py-2 text-left text-sm ${
        critical
          ? 'border-signal-coral/50 bg-signal-coral text-abyss-950'
          : 'border-signal-amber/40 bg-signal-amber/90 text-abyss-950'
      }`}
    >
      <WarningIcon className="h-6 w-6 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="font-bold">{t(KIND_TEXT[worst.alert.kind])}</span>
        <span className="font-medium"> · {t(SEVERITY_TEXT[worst.severity])}</span>
        <span className="block truncate">{worst.alert.headline}</span>
      </span>
      <span className="shrink-0 rounded-full bg-abyss-950/85 px-2.5 py-1 text-xs font-semibold text-foam-100">
        {grouped.length === 1 ? t('alertsCountOne') : t('alertsCount', { n: grouped.length })}
        {' · '}
        {open ? t('alertsCollapse') : t('alertsShow')}
      </span>
    </button>
  );
}
