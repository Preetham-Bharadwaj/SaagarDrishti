import { SAFETY_DISCLAIMER, SAFETY_DISCLAIMER_TEXT } from '@saagardrishti/shared';

/** The app shows the standing safety note itself, always, by the message box. */
const STANDING_NOTES: ReadonlySet<string> = new Set([
  SAFETY_DISCLAIMER,
  ...Object.values(SAFETY_DISCLAIMER_TEXT),
]);

export const isStandingNote = (line: string): boolean => STANDING_NOTES.has(line.trim());
