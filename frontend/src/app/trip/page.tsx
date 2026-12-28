'use client';

import {
  FAMILY_RULES,
  familyState,
  RESCUE_CONTACTS,
  type FamilyState,
  type FamilyTrip,
  type GeoPoint,
} from '@saagardrishti/shared';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

import { useAuthLocale } from '@/components/auth/AuthShell';
import { LanguageSelect } from '@/components/LanguageSelect';
import * as api from '@/lib/api';
import { uiText, type UiKey } from '@/lib/i18n';
import { dayText } from '@/lib/tripContext';

const FamilyMap = dynamic(() => import('@/components/FamilyMap'), { ssr: false });

const READ_EVERY_MS = 30_000;
const LOOK: Record<FamilyState, { text: UiKey; box: string; icon: string }> = {
  home: { text: 'famIsHome', box: 'bg-success-soft text-success', icon: '✓' },
  ashore: { text: 'famShore', box: 'bg-ocean-soft text-ocean-dark', icon: '⚓' },
  out: { text: 'famOut', box: 'bg-ocean-soft text-ocean-dark', icon: '⛵' },
  due: { text: 'famDue', box: 'bg-caution-soft text-caution-ink', icon: '⏰' },
  late: { text: 'famLate', box: 'bg-danger-soft text-danger-ink', icon: '⚠' },
};

/** The numbers to read out on the phone, and the way to a map. */
function Spot({ at, label }: { at: GeoPoint; label: string }) {
  return (
    <span className="text-ink">
      {at.latitude.toFixed(4)}, {at.longitude.toFixed(4)}{' '}
      <a
        href={`https://www.google.com/maps?q=${at.latitude},${at.longitude}`}
        target="_blank"
        rel="noopener noreferrer"
        className="ml-1 inline-flex min-h-11 items-center font-semibold text-ocean-dark underline"
      >
        {label}
      </a>
    </span>
  );
}

/** The server's time when the trip was read, and this phone's clock at that moment. */
interface Read {
  trip: FamilyTrip;
  at: number;
}

/**
 * What the family sees, opened from the shared link. The key stays in the address
 * so that the page can be opened again. Late is only a time that has passed: nothing
 * here says that anything has happened, or that somebody is safe without his own word.
 */
export default function FamilyTripPage() {
  const [locale, setLocale] = useAuthLocale();
  const t = uiText(locale);
  const [read, setRead] = useState<Read | null>(null);
  const [trouble, setTrouble] = useState<'none' | 'unread' | 'ended'>('none');
  const [, tick] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    let ended = false;
    const look = (): void => {
      tick((count) => count + 1);
      const key = new URLSearchParams(window.location.hash.slice(1)).get('key');
      if (!key || ended) {
        ended = true;
        setTrouble('ended');
        return;
      }
      api
        .viewFamilyTrip(key, abort.signal)
        .then((trip) => {
          setRead({ trip, at: Date.now() });
          setTrouble('none');
        })
        .catch((error: unknown) => {
          if (abort.signal.aborted) return;
          ended = error instanceof api.ApiRequestError && error.status === 404;
          if (ended) setRead(null);
          setTrouble(ended ? 'ended' : 'unread');
        });
    };
    const onSeen = (): void => {
      if (document.visibilityState === 'visible') look();
    };
    look();
    const timer = window.setInterval(look, READ_EVERY_MS);
    document.addEventListener('visibilitychange', onSeen);
    window.addEventListener('online', look);
    return () => {
      abort.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onSeen);
      window.removeEventListener('online', look);
    };
  }, []);

  const trip = read?.trip ?? null;
  const state = read
    ? familyState(read.trip, Date.parse(read.trip.now) + (Date.now() - read.at))
    : null;
  const look = state ? LOOK[state] : null;
  const place = trip?.place ?? null;
  const placeOld =
    read !== null &&
    place !== null &&
    Date.parse(read.trip.now) + (Date.now() - read.at) - Date.parse(place.at) >
      FAMILY_RULES.placeOldMs;
  // The time the sentence is about: said, seen, or expected.
  const when =
    (state === 'home' ? trip?.homeAt : state === 'ashore' ? place?.at : trip?.backBy) ?? '';

  return (
    <div className="flex min-h-dvh flex-col bg-page">
      <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-1">
        <span className="font-semibold text-ink">SaagarDrishti</span>
        <LanguageSelect value={locale} onChange={setLocale} englishOnly={false} />
      </header>
      <main className="mx-auto w-full max-w-md flex-1 space-y-4 px-4 py-6">
        <h1 className="text-xl font-bold text-ink">
          {t('famPage')}
          {trip?.name ? ` · ${trip.name}` : ''}
        </h1>

        {trip && look ? (
          <>
            <p
              role="status"
              data-state={state}
              className={`rounded-2xl p-4 text-lg leading-snug font-semibold ${look.box}`}
            >
              <span aria-hidden>{look.icon} </span>
              {t(state === 'ashore' && place?.near ? 'famNear' : look.text, {
                place: place?.near ?? '',
                d: dayText(when, locale, true),
              })}
              {state === 'ashore' ? (
                <span className="mt-1 block text-base font-normal text-ink">{t('famNotSaid')}</span>
              ) : null}
            </p>
            {state === 'late' ? (
              <div className="space-y-3">
                <p className="text-base text-ink">{t('famLateDo')}</p>
                <div className="flex flex-wrap gap-2">
                  {[RESCUE_CONTACTS.coastGuard, RESCUE_CONTACTS.national].map((number) => (
                    <a
                      key={number}
                      href={`tel:${number}`}
                      className="flex min-h-12 items-center rounded-xl bg-danger-ink px-5 text-lg font-bold text-white"
                    >
                      📞 {t('emergencyCall', { n: number })}
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
            {place ? (
              <section className="overflow-hidden rounded-2xl border border-line bg-surface">
                <div className="h-72">
                  <FamilyMap place={place} old={placeOld} zone={trip.zone} />
                </div>
                <div className="space-y-1 p-4 text-sm">
                  <p className="font-semibold text-ink">
                    📍 {t('famLast', { d: dayText(place.at, locale, true) })}
                  </p>
                  {placeOld ? <p className="text-caution-ink">{t('famOld')}</p> : null}
                  <Spot at={place.point} label={t('famOpenMap')} />
                </div>
              </section>
            ) : null}
            <dl className="space-y-2 rounded-2xl border border-line bg-surface p-4 text-sm">
              <div>
                <dt className="text-muted">{t('famFrom')}</dt>
                <dd className="font-semibold text-ink">{trip.harbour}</dd>
              </div>
              {trip.zone ? (
                <div>
                  <dt className="text-muted">{t('famGoing')}</dt>
                  <dd className="font-semibold text-ink">
                    <Spot at={trip.zone} label={t('famOpenMap')} />
                  </dd>
                </div>
              ) : null}
            </dl>
            <p className="text-xs text-muted">
              {t('famChecked', { d: dayText(trip.now, locale, true) })}
            </p>
          </>
        ) : null}

        {trouble === 'none' ? null : (
          <p role="alert" className="rounded-2xl bg-caution-soft p-4 text-base text-ink">
            {t(trouble === 'ended' ? 'famEnded' : 'famUnread')}
          </p>
        )}
        <p className="text-sm text-muted">{t('famNotRescue')}</p>
      </main>
    </div>
  );
}
