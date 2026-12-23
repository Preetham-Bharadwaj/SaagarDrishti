'use client';

import { emergencyText, RESCUE_CONTACTS, type EmergencyPlace } from '@saagardrishti/shared';

import { uiText } from '@/lib/i18n';

/**
 * The rescue numbers, shown the moment a message sounds like an emergency and
 * before anything is sent. Works with no network: a phone can often still call.
 */
export function EmergencyBanner({
  place,
  locale,
  onClose,
}: {
  /** Only what may honestly be read out: a wrong position is worse than none here. */
  place: EmergencyPlace;
  locale: string;
  onClose: () => void;
}) {
  const t = uiText(locale);
  return (
    <div
      role="alert"
      className="relative z-[1600] shrink-0 border-b-2 border-signal-coral bg-[#7f1d1d] px-4 py-3 text-white"
    >
      <p className="text-base leading-snug font-medium">🆘 {emergencyText(locale, place)}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {[RESCUE_CONTACTS.coastGuard, RESCUE_CONTACTS.national].map((number) => (
          <a
            key={number}
            href={`tel:${number}`}
            className="flex min-h-12 items-center rounded-lg bg-white px-5 text-lg font-bold text-[#7f1d1d]"
          >
            📞 {t('emergencyCall', { n: number })}
          </a>
        ))}
        <button
          type="button"
          onClick={onClose}
          className="min-h-12 rounded-lg border border-white/60 px-4 text-sm"
        >
          {t('emergencyClose')}
        </button>
      </div>
    </div>
  );
}
