'use client';

import { SUPPORTED_LOCALES } from '@saagardrishti/shared';

import { uiText } from '@/lib/i18n';

interface LanguageSelectProps {
  value: string;
  onChange: (locale: string) => void;
  /** Shown when no language model is configured to translate. */
  disabledReason: string | null;
}

// "Language", not "Answer language": this selector now sets the whole
// interface, not only the language the answer is written in.
export function LanguageSelect({ value, onChange, disabledReason }: LanguageSelectProps) {
  const t = uiText(value);
  return (
    <label className="flex items-center gap-1.5" title={disabledReason ?? t('languageLabel')}>
      <span className="sr-only">{t('languageLabel')}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 max-w-26 rounded-full border border-abyss-700 bg-abyss-900 px-2.5 text-xs sm:max-w-none text-foam-300 transition hover:border-signal-teal/50 focus:border-signal-teal/60 focus:outline-none"
      >
        {SUPPORTED_LOCALES.map((locale) => (
          <option key={locale.code} value={locale.code} className="bg-abyss-900">
            {locale.endonym}
          </option>
        ))}
      </select>
      {disabledReason ? (
        <span className="text-[10px] text-signal-amber/80" title={disabledReason}>
          {t('languageEnOnly')}
        </span>
      ) : null}
    </label>
  );
}
