import { ACTIVITY_EN, ACTIVITY_TEXT } from '../../src/llm/activityText';

/** Sentences missing in a language, or with other figures in them than the English. */
export function activityText(locales: readonly string[]): string[] {
  const figures = (text: string): string => (text.match(/\{\w+\}/g) ?? []).sort().join();
  const english = ACTIVITY_EN as Record<string, string>;
  return locales
    .filter((locale) => locale !== 'en')
    .flatMap((locale) =>
      Object.entries(english).flatMap(([key, text]) => {
        const own = (ACTIVITY_TEXT as Record<string, Record<string, string>>)[locale]?.[key];
        return own && figures(own) === figures(text) && own !== text ? [] : [`${locale}.${key}`];
      }),
    );
}
