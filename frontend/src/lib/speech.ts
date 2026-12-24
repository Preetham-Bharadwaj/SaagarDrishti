'use client';

import { spokenAnswer, spokenParts, type SpokenPart } from '@/lib/spokenText';

/**
 * Reading aloud with the voices the browser already has: no other service, nothing sent
 * by this app and no cost. Everything the app ever says goes through here, so there is one
 * voice at a time and the more important words win.
 */

export { spokenAnswer };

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

// --- Which voice ------------------------------------------------------------------

/**
 * The better voices are made on their maker's server. With a weak signal they come late or
 * not at all, and for this long after that the device's own voice is used.
 */
const WEAK_MS = 60_000;
let weakUntil = 0;

const languageOf = (voice: SpeechSynthesisVoice): string =>
  voice.lang.toLowerCase().split(/[-_]/)[0] ?? '';

/**
 * The best voice this device has for a language, or null. A voice of another language is
 * never used in its place: an English voice does not read Kannada, it makes noises.
 */
export function pickVoice(locale: string, onDeviceOnly = false): SpeechSynthesisVoice | null {
  if (!isVoiceOutputSupported()) return null;
  const offline = onDeviceOnly || (typeof navigator !== 'undefined' && navigator.onLine === false);
  // Sounding like a person counts for more than the accent: the Indian English voice that
  // comes with Windows (Heera) is an old one, and was chosen over Google's in Chrome.
  const score = (voice: SpeechSynthesisVoice): number =>
    (/natural|neural/i.test(voice.name) ? 16 : 0) +
    (/google/i.test(voice.name) ? 8 : 0) +
    (/[-_]in$/i.test(voice.lang) ? 4 : /[-_]gb$/i.test(voice.lang) ? 2 : 0) +
    (voice.default ? 1 : 0);
  const voices = window.speechSynthesis
    .getVoices()
    // Some voices are made on a server, and say nothing without a connection.
    .filter((voice) => languageOf(voice) === locale && (!offline || voice.localService))
    .sort((a, b) => score(b) - score(a));
  // On a weak signal the device's own comes first. Where it has none, a late one is still
  // better than silence: most devices have Kannada only from the internet.
  const own = Date.now() < weakUntil ? voices.find((voice) => voice.localService) : undefined;
  return own ?? voices[0] ?? null;
}

/** Browsers fill the list of voices a moment after the page asks for it. */
const VOICES_WAIT_MS = 1_500;

/** Resolves once the list is there, or once it is plain that it will not be. */
export function voicesReady(): Promise<void> {
  if (!isVoiceOutputSupported()) return Promise.resolve();
  const speech = window.speechSynthesis;
  if (speech.getVoices().length > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      speech.removeEventListener?.('voiceschanged', done);
      resolve();
    };
    const timer = setTimeout(done, VOICES_WAIT_MS);
    speech.addEventListener?.('voiceschanged', done);
  });
}

// --- One voice at a time ------------------------------------------------------------

/** Lower goes first. A more important one interrupts; a less important one waits. */
export const SPEECH_PRIORITY = {
  emergency: 1,
  critical: 2,
  safety: 3,
  answer: 4,
  notice: 5,
} as const;

export type SpeechOutcome =
  | 'finished'
  /** By the user, or by whoever asked for it. */
  | 'stopped'
  /** Something at least as important was said instead. */
  | 'outranked'
  /** A warning broke into it. What it had to say still has to be said. */
  | 'cut_off'
  | 'failed'
  /** No voice for the language on this device. */
  | 'no_voice'
  | 'unsupported';

export interface SpeechRequest {
  parts: readonly SpokenPart[];
  /** The language it is in. A part may be in another: an official notice in English. */
  locale: string;
  priority: (typeof SPEECH_PRIORITY)[keyof typeof SPEECH_PRIORITY];
  rate?: number;
  onStart?: () => void;
  /** Each part as it is begun, so that the words can be shown while they are said. */
  onPart?: (index: number) => void;
  /** `heard` is false when a voice went quiet and nobody can tell how much of it was said. */
  onDone?: (outcome: SpeechOutcome, heard: boolean) => void;
}

export interface Speaking {
  stop: () => void;
}

interface Item extends SpeechRequest {
  /** Whether any of it has been heard. */
  begun?: boolean;
  /** A voice went quiet without saying that it was done. */
  stalled?: boolean;
  /** A part was left out: no voice here speaks its language. */
  leftOut?: boolean;
  over: boolean;
}

let current: Item | null = null;
let waiting: Item[] = [];
/** Held on to: a browser may forget an utterance nobody refers to, and never end it. */
let utterance: SpeechSynthesisUtterance | null = null;
let watchdog: ReturnType<typeof setTimeout> | null = null;
let followers: Array<ReturnType<typeof setTimeout>> = [];
const watchers = new Set<(speaking: boolean) => void>();

export const isSpeaking = (): boolean => current !== null;

/** Tells when the app begins and stops talking, whoever asked for it. */
export function watchSpeaking(watcher: (speaking: boolean) => void): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}

function setCurrent(next: Item | null): void {
  const was = current !== null;
  current = next;
  if (was !== (next !== null)) for (const watcher of [...watchers]) watcher(next !== null);
}

function silence(): void {
  if (watchdog) clearTimeout(watchdog);
  watchdog = null;
  for (const timer of followers) clearTimeout(timer);
  followers = [];
  if (utterance) {
    utterance.onstart = utterance.onend = utterance.onerror = utterance.onboundary = null;
  }
  utterance = null;
  if (isVoiceOutputSupported()) window.speechSynthesis.cancel();
}

function finish(item: Item, outcome: SpeechOutcome): void {
  if (item.over) return;
  item.over = true;
  waiting = waiting.filter((other) => other !== item);
  if (current === item) {
    silence();
    // The next one takes over at once, so that nobody takes the pause for silence.
    const [next] = waiting.sort((a, b) => a.priority - b.priority);
    waiting = waiting.filter((other) => other !== next);
    setCurrent(next ?? null);
    item.onDone?.(outcome, !item.stalled);
    if (next && current === next) void begin(next);
    return;
  }
  item.onDone?.(outcome, !item.stalled);
}

/** A little quicker than a browser reads by itself, which is slower than people talk. */
export const TALKING_RATE = 1.1;
/** Sentences are given to the voice together, up to this many letters: each one asked for by
 * itself began with a pause of about half a second. Longer, and Chrome's voices stop midway. */
const TOGETHER = 180;
/** About how long a letter takes, to follow a voice that does not tell where it is. */
const MS_FOR_LETTER = 62;

interface Stretch {
  text: string;
  locale: string;
  /** Which parts are in it, and the letter each begins at. */
  parts: Array<{ index: number; at: number }>;
}

/** What is said in one breath. The words are those of the parts, in the same order. */
function stretchesOf({ parts, priority }: SpeechRequest): Stretch[] {
  const all: Stretch[] = [];
  parts.forEach((part, index) => {
    const last = all.at(-1);
    // Numbers to ring are said one sentence at a time.
    if (
      last &&
      priority !== SPEECH_PRIORITY.emergency &&
      last.locale === part.locale &&
      last.text.length + part.text.length < TOGETHER
    ) {
      const before = /[\p{L}\p{N})]$/u.test(last.text) ? `${last.text}.` : last.text;
      last.parts.push({ index, at: before.length + 1 });
      last.text = `${before} ${part.text}`;
    } else all.push({ text: part.text, locale: part.locale, parts: [{ index, at: 0 }] });
  });
  return all;
}

/** Browsers now and then swallow a voice asked for just after another was cut off. */
const SWALLOWED_MS = 1_200;
/** One that was not swallowed, only late: from the internet, over a weak signal. */
const LATE_MS = 3_500;
/** A slow phone needs longer, and says that the voice is on its way. Not for ever, though. */
const START_MS = 9_000;
/** Help is not kept waiting that long: whoever asked for it says it in another voice. */
const HELP_MS = 6_000;
/** The slowest voices need about this long for a letter. */
const MS_PER_LETTER = 170;

async function begin(item: Item): Promise<void> {
  if (!isVoiceOutputSupported()) {
    finish(item, 'unsupported');
    return;
  }
  // Without the wait when the list is there: some phones speak only inside the tap.
  if (window.speechSynthesis.getVoices().length === 0) await voicesReady();
  if (item.over || current !== item) return;
  const own = pickVoice(item.locale);
  const listed = window.speechSynthesis.getVoices().length > 0;
  // A device that lists no voices at all may still speak English. Nothing more is assumed.
  if (!own && (listed || item.locale !== 'en')) {
    finish(item, 'no_voice');
    return;
  }

  const stretches = stretchesOf(item);
  const rate = item.rate ?? TALKING_RATE;
  const sayPart = (index: number, again: boolean): void => {
    if (item.over || current !== item) return;
    const part = stretches[index];
    if (!part) {
      finish(item, item.leftOut ? 'no_voice' : 'finished');
      return;
    }
    // Asked for each time: the signal may have gone since the last sentence.
    // Help is asked for with the device's own voice where it has one: that needs no signal.
    const voice =
      (item.priority === SPEECH_PRIORITY.emergency ? pickVoice(part.locale, true) : null) ??
      pickVoice(part.locale) ??
      (part.locale === item.locale ? own : null);
    // A notice in English is not read by a Kannada voice. It is on the screen, and that is said.
    if (!voice && listed) {
      item.leftOut = true;
      sayPart(index + 1, false);
      return;
    }
    const next = new SpeechSynthesisUtterance(part.text);
    next.lang = voice?.lang.replace('_', '-') ?? toSpeechLang(part.locale);
    if (voice) next.voice = voice;
    next.rate = rate;
    const guard = (ms: number, run: () => void): void => {
      if (watchdog) clearTimeout(watchdog);
      watchdog = setTimeout(run, ms);
    };
    let ended = false;
    const end = (): void => {
      if (ended || utterance !== next) return;
      ended = true;
      sayPart(index + 1, false);
    };
    next.onstart = () => {
      if (utterance !== next) return;
      if (!item.begun) item.onStart?.();
      item.begun = true;
      // Shown sentence by sentence, though said together.
      const show = (at: number): void => {
        const now = part.parts.filter((one) => one.at <= at).at(-1);
        if (now && now.index !== shown) {
          shown = now.index;
          item.onPart?.(now.index);
        }
      };
      let shown = -1;
      show(0);
      followers = part.parts
        .slice(1)
        .map(({ at }) => setTimeout(() => show(at), (at * MS_FOR_LETTER) / rate));
      next.onboundary = ({ charIndex }) => {
        for (const timer of followers) clearTimeout(timer);
        followers = [];
        show(charIndex);
      };
      // Some browsers forget to say that they are done.
      guard(4_000 + (part.text.length * MS_PER_LETTER) / rate, () => {
        item.stalled = true;
        end();
      });
    };
    next.onend = end;
    /** A voice from the internet that does not come gives way to the one on the device. */
    const fallBackToOwnVoice = (): boolean => {
      if (!voice || voice.localService || !pickVoice(part.locale, true)) return false;
      weakUntil = Date.now() + WEAK_MS;
      utterance = null;
      window.speechSynthesis.cancel();
      sayPart(index, true);
      return true;
    };
    next.onerror = () => {
      if (utterance === next && !fallBackToOwnVoice()) finish(item, 'failed');
    };
    for (const timer of followers) clearTimeout(timer);
    followers = [];
    utterance = next;
    const askAgain = (): void => {
      if (utterance !== next) return;
      window.speechSynthesis.cancel();
      if (again) finish(item, 'failed');
      else sayPart(index, true);
    };
    // Asking again while it is only late would say the sentence from its beginning.
    const onItsWay = (): boolean =>
      window.speechSynthesis.pending || window.speechSynthesis.speaking;
    const late = (): void => {
      if (fallBackToOwnVoice()) return;
      if (!onItsWay()) askAgain();
      else if (item.priority === SPEECH_PRIORITY.emergency) {
        guard(HELP_MS - LATE_MS, () => finish(item, 'failed'));
      } else guard(START_MS - LATE_MS, askAgain);
    };
    guard(SWALLOWED_MS, () => {
      if (onItsWay()) guard(LATE_MS - SWALLOWED_MS, late);
      else if (!again) askAgain();
      else if (!fallBackToOwnVoice()) guard(LATE_MS - SWALLOWED_MS, late);
    });
    window.speechSynthesis.speak(next);
  };
  sayPart(0, false);
}

const isWarning = ({ priority }: Item): boolean =>
  priority === SPEECH_PRIORITY.critical || priority === SPEECH_PRIORITY.safety;

/** Says it now, or once something more important has been said. */
export function say(request: SpeechRequest): Speaking {
  const item: Item = { ...request, over: false };
  const handle: Speaking = { stop: () => finish(item, 'stopped') };
  if (item.parts.length === 0) {
    finish(item, 'finished');
    return handle;
  }
  const busy = current;
  if (!busy) {
    setCurrent(item);
    void begin(item);
  } else if (
    busy.begun &&
    busy.priority === SPEECH_PRIORITY.notice &&
    item.priority === SPEECH_PRIORITY.answer
  ) {
    // "One moment" is two words more: nobody breaks off in the middle of that. One that has
    // not been heard yet is dropped, so that the answer does not wait for it.
    waiting.push(item);
  } else if (
    item.priority < busy.priority ||
    // Two warnings are both read, one after the other. Of the rest the newest is wanted.
    (item.priority === busy.priority && !isWarning(item))
  ) {
    waiting.push(item);
    finish(busy, isWarning(item) ? 'cut_off' : 'outranked');
  } else if (item.priority === SPEECH_PRIORITY.notice) {
    // "One moment" is not worth saying later.
    finish(item, 'outranked');
  } else {
    // Of one kind only the newest is still true.
    if (!isWarning(item)) {
      for (const other of waiting.filter(({ priority }) => priority === item.priority)) {
        finish(other, 'outranked');
      }
    }
    waiting.push(item);
  }
  return handle;
}

/** Reads an answer or a notice aloud in the language it is written in. */
export function speakText(
  text: string,
  locale: string,
  onDone?: (outcome: SpeechOutcome) => void,
  priority: SpeechRequest['priority'] = SPEECH_PRIORITY.answer,
): Speaking {
  return say({
    parts: spokenParts(text, locale),
    locale,
    priority,
    ...(onDone ? { onDone } : {}),
  });
}

/**
 * Stops the answer being read, for "stop reading" and a new question. A rescue
 * instruction or an official warning is not cut off by either.
 */
export function stopSpeaking(): void {
  for (const item of [...waiting, ...(current ? [current] : [])]) {
    if (item.priority >= SPEECH_PRIORITY.answer) finish(item, 'stopped');
  }
}

/** Silence, whatever was being said: the page is hidden, or the user asked for it. */
export function silenceAll(): void {
  for (const item of [...waiting, ...(current ? [current] : [])]) finish(item, 'stopped');
}

/** Some phones speak later only if they were asked to speak once inside a tap. */
export function wakeVoice(): void {
  if (!isVoiceOutputSupported() || current) return;
  const nothing = new SpeechSynthesisUtterance('');
  nothing.volume = 0;
  window.speechSynthesis.speak(nothing);
}
