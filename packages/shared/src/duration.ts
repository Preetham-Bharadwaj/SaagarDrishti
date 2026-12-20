/** "6 hours 48 minutes" instead of "6.8 hours", in every supported language. */
type Units = readonly [hour: string, hours: string, minutes: string];
const EN: Units = ['hour', 'hours', 'minutes'];
const UNITS: Readonly<Record<string, Units>> = {
  hi: ['घंटा', 'घंटे', 'मिनट'],
  mr: ['तास', 'तास', 'मिनिटे'],
  bn: ['ঘণ্টা', 'ঘণ্টা', 'মিনিট'],
  ta: ['மணி நேரம்', 'மணி நேரம்', 'நிமிடம்'],
  te: ['గంట', 'గంటలు', 'నిమిషాలు'],
  ml: ['മണിക്കൂർ', 'മണിക്കൂർ', 'മിനിറ്റ്'],
  kn: ['ಗಂಟೆ', 'ಗಂಟೆ', 'ನಿಮಿಷ'],
  gu: ['કલાક', 'કલાક', 'મિનિટ'],
  or: ['ଘଣ୍ଟା', 'ଘଣ୍ଟା', 'ମିନିଟ୍'],
};

/** Minutes are kept, since a fisherman plans by the clock; seconds are noise. */
export function durationText(hours: number, locale: string): string {
  const [one, many, minute] = UNITS[locale] ?? EN;
  const total = Math.max(1, Math.round(hours * 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return [
    ...(h > 0 ? [`${h} ${h === 1 ? one : many}`] : []),
    ...(m > 0 ? [`${m} ${m === 1 && minute === 'minutes' ? 'minute' : minute}`] : []),
  ].join(' ');
}
