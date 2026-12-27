'use client';

import { SUPPORTED_LOCALES } from '@saagardrishti/shared';

import { uiText } from '@/lib/i18n';

interface LanguageSelectProps {
  value: string;
  onChange: (locale: string) => void;
  /** Open questions can only be answered in English just now. */
  englishOnly: boolean;
}

// "Language", not "Answer language": this selector now sets the whole
// interface, not only the language the answer is written in.
export function LanguageSelect({ value, onChange, englishOnly }: LanguageSelectProps) {
  const t = uiText(value);
  return (
    <label className="flex items-center gap-1.5" title={t('languageLabel')}>
      <span className="sr-only">{t('languageLabel')}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 max-w-22 rounded-full border border-line bg-surface px-2.5 text-sm text-ink transition max-lg:border-transparent max-lg:bg-transparent max-lg:px-1 max-lg:font-medium hover:border-ocean focus:border-ocean focus:outline-none sm:max-w-none"
      >
        {SUPPORTED_LOCALES.map((locale) => (
          <option key={locale.code} value={locale.code}>
            {locale.endonym}
          </option>
        ))}
      </select>
      {englishOnly ? (
        <span className="text-[10px] text-signal-amber/80 max-sm:sr-only">
          {t('languageEnOnly')}
        </span>
      ) : null}
    </label>
  );
}
