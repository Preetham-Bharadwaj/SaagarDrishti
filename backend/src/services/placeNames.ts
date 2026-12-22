/** How the name of a place is compared: pure text, with no list of places. */

/** Lower case, without accents on Latin letters. Indic vowel signs are kept. */
export const normaliseName = (text: string): string =>
  text
    .toLowerCase()
    // Joiners change how an Indic word is drawn, not which word it is.
    .replace(/[\u200c\u200d]/g, '')
    .normalize('NFD')
    .replace(/(?<=\p{Script=Latin})\p{M}+/gu, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

export const isLatin = (text: string): boolean => /^[\p{Script=Latin}\d ]+$/u.test(text);

/**
 * One key for the ways an Indian name is written in Latin letters: with or
 * without the h of an aspirate, doubled letters, w or v, oo or u, a final a.
 * "Danushkodi" and "Dhanushkodi" share one, and so do "Rameshwaram" and
 * "Rameswaram". A different vowel or consonant inside the word does not:
 * that is another spelling, which is offered and never taken.
 */
export function foldName(text: string): string {
  const name = normaliseName(text);
  if (!isLatin(name)) return name;
  return name
    .split(' ')
    .map((word) =>
      word
        .replace(/(?<=[bdgjkpst])h/g, '')
        .replace(/c(?!h)/g, 'k')
        .replace(/ee/g, 'i')
        .replace(/oo/g, 'u')
        .replace(/w/g, 'v')
        .replace(/(.)\1+/g, '$1')
        .replace(/(?<=..[^aeiou])a$/, ''),
    )
    .join(' ');
}
