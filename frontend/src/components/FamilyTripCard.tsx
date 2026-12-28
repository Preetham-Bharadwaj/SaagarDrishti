'use client';

import { FAMILY_RULES, SEA_ANSWERS, type GeoPoint, type SeaAnswer } from '@saagardrishti/shared';
import { useState, type FormEvent } from 'react';

import { ForecastRecordNote } from './ForecastRecordNote';
import type { FamilyKit } from '@/hooks/useFamilyTrip';
import { uiText, type UiKey } from '@/lib/i18n';
import { dayText } from '@/lib/tripContext';

const HOUR = 3_600_000;
export const CARD_MAIN =
  'flex min-h-11 w-full items-center justify-center rounded-xl bg-ocean px-4 text-sm font-semibold text-white hover:bg-ocean-dark disabled:opacity-60';
export const CARD_SMALL =
  'min-h-11 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink hover:border-ocean disabled:opacity-60';
export const CARD_FIELD =
  'mt-1 block min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-base text-ink focus:border-ocean focus:outline-none';

/** The value a time field wants: the phone's own clock, without a zone. */
export function fieldTime(at: number): string {
  return new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Six hours from now, on the hour: a day trip, to be changed. */
export const inSixHours = (): string => fieldTime(Math.ceil((Date.now() + 6 * HOUR) / HOUR) * HOUR);

const SEA_TEXT: Record<SeaAnswer, UiKey> = {
  calmer: 'recCalmer',
  same: 'recSame',
  rougher: 'recRougher',
};

/** The key is after the #, so it never reaches a server's log with the address. */
export const familyLink = (viewKey: string, locale: string): string =>
  `${window.location.origin}/trip?lang=${encodeURIComponent(locale)}#key=${viewKey}`;

/** "Tell my family": shares this trip by link, and later says that the boat is back. */
export function FamilyTripCard({
  kit,
  harbour,
  zone,
  locale,
}: {
  kit: FamilyKit;
  /** The harbour known now, offered and not insisted on. */
  harbour: string | null;
  zone: GeoPoint | null;
  locale: string;
}) {
  const t = uiText(locale);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [typed, setTyped] = useState<string | null>(null);
  const [backBy, setBackBy] = useState('');
  const [withZone, setWithZone] = useState(true);
  const [withPlace, setWithPlace] = useState(false);
  const [badTime, setBadTime] = useState(false);
  const [sure, setSure] = useState(false);
  const [copied, setCopied] = useState(false);
  const [asked, setAsked] = useState(false);

  const { trip, viewKey, state } = kit;
  if (!trip && !kit.available) return null;

  const openForm = (): void => {
    setBackBy(inSixHours());
    setOpen(true);
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const at = new Date(backBy).getTime();
    const ahead = at - Date.now();
    if (!(ahead >= FAMILY_RULES.shortestMs && ahead <= FAMILY_RULES.longestMs)) {
      setBadTime(true);
      return;
    }
    setBadTime(false);
    void kit
      .share({
        name: name.trim() || null,
        harbour: (typed ?? harbour ?? '').trim(),
        zone: withZone ? zone : null,
        backBy: new Date(at).toISOString(),
        showing: withPlace && kit.placeAvailable,
      })
      .then(() => {
        setOpen(false);
        setCopied(false);
        setSure(false);
        setAsked(false);
      });
  };

  const shared = (): string =>
    trip && viewKey
      ? t('famMessage', {
          harbour: trip.harbour,
          d: dayText(trip.backBy, locale, true),
          link: familyLink(viewKey, locale),
        })
      : '';

  return (
    <section
      data-family={state ?? 'none'}
      className="space-y-3 rounded-2xl border border-line bg-surface p-3.5 shadow-soft"
    >
      <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
        <span aria-hidden>👪</span>
        {t('famTitle')}
      </h3>

      {trip && state ? (
        <>
          {state === 'home' ? (
            <p role="status" className="text-sm font-semibold text-success">
              {kit.homeWaiting
                ? t('famWaiting')
                : t('famIsHome', { d: dayText(trip.homeAt ?? trip.now, locale, true) })}
            </p>
          ) : (
            <p
              role="status"
              className={`text-sm ${state === 'out' ? 'text-ink' : 'font-semibold text-caution-ink'}`}
            >
              {trip.harbour} · {t('famBack')}: {dayText(trip.backBy, locale, true)}
              {state === 'out' ? null : (
                <span className="block">{t(state === 'ashore' ? 'famAskShore' : 'famAsk')}</span>
              )}
            </p>
          )}

          {state === 'home' && !kit.homeWaiting && trip.ask ? (
            <div className="space-y-2 rounded-xl bg-ocean-soft p-3" data-ask>
              <p className="text-sm font-semibold text-ink">
                {t('recAsk', {
                  w: trip.ask.waveM.toFixed(1),
                  k: Math.round(trip.ask.windKmh),
                })}
              </p>
              <div className="flex flex-wrap gap-2">
                {SEA_ANSWERS.map((sea) => (
                  <button
                    key={sea}
                    type="button"
                    disabled={kit.busy}
                    onClick={() => {
                      setAsked(true);
                      kit.answer(sea);
                    }}
                    className={CARD_SMALL}
                  >
                    {t(SEA_TEXT[sea])}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {state === 'home' && asked && !trip.ask ? (
            <>
              <p role="status" className="text-sm text-ink">
                {t('recThanks')}
              </p>
              <ForecastRecordNote harbour={trip.harbour} t={t} />
            </>
          ) : null}

          {state === 'out' ? (
            <a
              href={`https://wa.me/?text=${encodeURIComponent(shared())}`}
              target="_blank"
              rel="noopener noreferrer"
              className={CARD_MAIN}
            >
              {t('famWhatsapp')}
            </a>
          ) : null}

          {state === 'home' ? null : sure ? (
            <div className="space-y-2 rounded-xl bg-surface-2 p-3">
              <p className="text-sm font-semibold text-ink">{t('famSure')}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSure(false);
                    kit.sayHome();
                  }}
                  className="min-h-11 rounded-xl bg-success px-4 text-sm font-semibold text-white"
                >
                  {t('famYes')}
                </button>
                <button type="button" onClick={() => setSure(false)} className={CARD_SMALL}>
                  {t('famNo')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSure(true)}
              className={`${CARD_MAIN} bg-success hover:bg-success hover:brightness-110`}
            >
              ✓ {t('famHome')}
            </button>
          )}

          {state === 'home' || !kit.placeAvailable ? null : kit.showing ? (
            <div className="space-y-2 rounded-xl bg-ocean-soft p-3 text-sm text-ink">
              <p className="font-semibold">📍 {t('famShowOn')}</p>
              <p>
                {kit.placeProblem
                  ? t('famShowNone')
                  : trip.place
                    ? t('famShowSent', { d: dayText(trip.place.at, locale, true) })
                    : null}
              </p>
              <p className="text-xs text-muted">{t('famShowHow')}</p>
              <button
                type="button"
                disabled={kit.busy}
                onClick={() => kit.show(false)}
                className={CARD_SMALL}
              >
                {t('famShowOff')}
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => kit.show(true)} className={CARD_SMALL}>
              📍 {t('famShow')}
            </button>
          )}

          <div className="flex flex-wrap gap-2">
            {state === 'home' ? null : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(shared())
                      .then(() => setCopied(true))
                      .catch(() => setCopied(false))
                  }
                  className={CARD_SMALL}
                >
                  {copied ? t('famCopied') : t('famCopy')}
                </button>
                <button
                  type="button"
                  disabled={kit.busy}
                  onClick={() => kit.later(2)}
                  className={CARD_SMALL}
                >
                  {t('famLater', { n: 2 })}
                </button>
              </>
            )}
            {kit.homeWaiting ? null : (
              <button type="button" disabled={kit.busy} onClick={kit.stop} className={CARD_SMALL}>
                {t('famStop')}
              </button>
            )}
          </div>
        </>
      ) : open ? (
        <form onSubmit={submit} className="space-y-3">
          <label className="block text-sm font-medium text-ink">
            {t('famFrom')}
            <input
              required
              maxLength={FAMILY_RULES.harbourMax}
              value={typed ?? harbour ?? ''}
              onChange={(event) => setTyped(event.target.value)}
              className={CARD_FIELD}
            />
          </label>
          <label className="block text-sm font-medium text-ink">
            {t('famBack')}
            <input
              required
              type="datetime-local"
              value={backBy}
              onChange={(event) => setBackBy(event.target.value)}
              className={CARD_FIELD}
            />
          </label>
          {badTime ? (
            <p role="alert" className="text-sm font-semibold text-danger-ink">
              {t('famBadTime')}
            </p>
          ) : null}
          <label className="block text-sm font-medium text-ink">
            {t('famName')}
            <input
              maxLength={FAMILY_RULES.nameMax}
              autoComplete="given-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={CARD_FIELD}
            />
          </label>
          {zone ? (
            <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={withZone}
                onChange={(event) => setWithZone(event.target.checked)}
                className="h-5 w-5 accent-ocean"
              />
              {t('famZone')}
            </label>
          ) : null}
          {kit.placeAvailable ? (
            <div>
              <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={withPlace}
                  onChange={(event) => setWithPlace(event.target.checked)}
                  className="h-5 w-5 accent-ocean"
                />
                {t('famShow')}
              </label>
              {withPlace ? <p className="text-xs text-muted">{t('famShowHow')}</p> : null}
            </div>
          ) : null}
          <p className="text-xs text-muted">{t('famSeen')}</p>
          <button type="submit" disabled={kit.busy} className={CARD_MAIN}>
            {t('famStart')}
          </button>
        </form>
      ) : (
        <>
          <p className="text-sm text-ink">{t('famIntro')}</p>
          {kit.recordAvailable && harbour ? <ForecastRecordNote harbour={harbour} t={t} /> : null}
          <button type="button" onClick={openForm} className={CARD_MAIN}>
            {t('famStart')}
          </button>
        </>
      )}

      {kit.failed ? (
        <p role="alert" className="text-sm font-semibold text-danger-ink">
          {t('famFailed')}
        </p>
      ) : null}
      <p className="text-xs text-muted">{t('famNotRescue')}</p>
    </section>
  );
}
