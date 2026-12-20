'use client';

/**
 * Indian-language codes need a regional tag for the browser to pick a sane
 * voice/recognition model ("hi" alone is often ignored); English stays
 * India-flavoured too since that's this platform's whole audience.
 */
export function toSpeechLang(localeCode: string): string {
  const base = localeCode.split('-')[0] ?? 'en';
  return `${base}-IN`;
}

export function isVoiceOutputSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * Reads an answer aloud with the browser's own voice for the locale it was
 * actually rendered in — never a separate TTS service, no new dependency or
 * cost. A browser lacking a voice for that language falls back to whatever it
 * has; that is the browser's own degradation, not something this app hides.
 */
/**
 * What "Listen" reads: the answer and its safety lines. A block of English details
 * (a paragraph that opens with a heading such as "Full details in English:") and
 * any web address are for reading on screen, not for hearing.
 */
export function spokenAnswer(content: string): string {
  return content
    .split(/\n{2,}/)
    .filter((paragraph) => !/:\s*$/.test(paragraph.split('\n')[0] ?? ''))
    .map((paragraph) =>
      paragraph
        .replace(/https?:\/\/\S+/g, '')
        // A voice says "warning sign" for it, or nothing at all.
        .replace(/⚠\uFE0F?/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n\n');
}

export function speakText(text: string, localeCode: string, onEnd?: () => void): void {
  if (!isVoiceOutputSupported()) {
    onEnd?.();
    return;
  }
  window.speechSynthesis.cancel(); // one answer read aloud at a time
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = toSpeechLang(localeCode);
  // Cancelling fires `error` in some browsers and `end` in others.
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  if (isVoiceOutputSupported()) {
    window.speechSynthesis.cancel();
  }
}
