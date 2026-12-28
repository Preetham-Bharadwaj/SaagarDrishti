'use client';

import { FAMILY_RULES, type GeoPoint } from '@saagardrishti/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { CARD_FIELD, CARD_MAIN, CARD_SMALL, fieldTime, inSixHours } from './FamilyTripCard';
import { uiText } from '@/lib/i18n';
import { drawPicture, pictureFile, readPicture } from '@/lib/tripPicture';

/**
 * The trip as one picture for a WhatsApp group. It holds no name, no position and no link
 * to the family's page: a group is not the family.
 */
export function TripPictureCard({
  harbour,
  backBy: agreed,
  locale,
}: {
  harbour: { name: string; point: GeoPoint } | null;
  /** The return time of the trip shared with the family, if there is one. */
  backBy: string | null;
  locale: string;
}) {
  const t = uiText(locale);
  const [open, setOpen] = useState(false);
  const [backBy, setBackBy] = useState('');
  const [badTime, setBadTime] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ address: string; file: File } | null>(null);
  const asked = useRef(0);

  // Another harbour, time or language: the picture is no longer the one it would be.
  const about = [harbour?.name, agreed, locale].join('|');
  useEffect(() => {
    asked.current += 1;
    setMade(null);
    setBusy(false);
    setOpen(false);
  }, [about]);

  const make = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!harbour) return;
    const at = new Date(backBy).getTime();
    const ahead = at - Date.now();
    const possible = ahead >= FAMILY_RULES.shortestMs && ahead <= FAMILY_RULES.longestMs;
    setBadTime(!possible);
    if (!possible) return;
    const mine = ++asked.current;
    setBusy(true);
    setFailed(false);
    try {
      const text = await readPicture(harbour, new Date(at).toISOString(), locale);
      const address = await drawPicture(text);
      if (mine === asked.current) setMade({ address, file: pictureFile(address) });
    } catch {
      if (mine === asked.current) setFailed(true);
    } finally {
      if (mine === asked.current) setBusy(false);
    }
  };
  const canSend =
    made !== null &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [made.file] });

  return (
    <section
      data-trip-picture
      className="space-y-3 rounded-2xl border border-line bg-surface p-3.5 shadow-soft"
    >
      <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
        <span aria-hidden>🖼️</span>
        {t('picTitle')}
      </h3>
      {!harbour ? (
        <p className="text-sm text-ink">{t('picHarbour')}</p>
      ) : made ? (
        <>
          <img
            src={made.address}
            alt={`${t('picTitle')}: ${harbour.name}`}
            className="w-full rounded-xl border border-line"
          />
          {canSend ? (
            <button
              type="button"
              // Closing the phone's own sheet is not a failure.
              onClick={() => void navigator.share({ files: [made.file] }).catch(() => undefined)}
              className={CARD_MAIN}
            >
              {t('picShare')}
            </button>
          ) : null}
          <a
            href={made.address}
            download={made.file.name}
            className={`${canSend ? `${CARD_SMALL} inline-flex items-center` : CARD_MAIN}`}
          >
            {t('picSave')}
          </a>
        </>
      ) : open ? (
        <form onSubmit={(event) => void make(event)} className="space-y-3">
          <p className="text-sm font-semibold text-ink">{harbour.name}</p>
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
          <button type="submit" disabled={busy} className={CARD_MAIN}>
            {t('picMake')}
          </button>
        </form>
      ) : (
        <>
          <p className="text-sm text-ink">{t('picIntro')}</p>
          <button
            type="button"
            onClick={() => {
              const at = agreed ? Date.parse(agreed) : 0;
              setBackBy(at > Date.now() ? fieldTime(at) : inSixHours());
              setOpen(true);
            }}
            className={CARD_MAIN}
          >
            {t('picMake')}
          </button>
        </>
      )}
      {failed ? (
        <p role="alert" className="text-sm font-semibold text-danger-ink">
          {t('famFailed')}
        </p>
      ) : null}
    </section>
  );
}
