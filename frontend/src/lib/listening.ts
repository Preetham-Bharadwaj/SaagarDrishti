import type { UiKey } from '@/lib/i18n';
import { toSpeechLang } from '@/lib/speech';

/**
 * One turn of listening with the browser's own speech recogniser. The mic button beside
 * the message box (`useVoiceInput`) and the voice conversation (`voiceConversation.ts`)
 * both listen through this, so the microphone has one owner and the browsers' oddities
 * are handled once.
 *
 * No sound is recorded, kept or sent by this app: the browser hands back words. Most
 * browsers use their own online service to make them, which the user is told.
 */

/** The part of `SpeechRecognition` used here; it is not in the DOM types yet. */
interface RecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEventLike {
  /** The first result that changed; absent on older browsers. */
  resultIndex?: number;
  results: ArrayLike<RecognitionResultLike>;
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface RecognitionConstructor {
  new (): RecognitionLike;
  available?: (options: { langs: string[]; processLocally?: boolean }) => Promise<string>;
}

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const { SpeechRecognition, webkitSpeechRecognition } = window as unknown as Record<
    string,
    RecognitionConstructor | undefined
  >;
  return SpeechRecognition ?? webkitSpeechRecognition ?? null;
}

export function isVoiceInputSupported(): boolean {
  return recognitionConstructor() !== null;
}

/**
 * Whether this browser can hear the language without a network. Asked, never assumed,
 * and nothing is downloaded: a language pack is the user's own choice to install.
 */
export async function canListenOffline(locale: string): Promise<boolean> {
  try {
    const answer = await recognitionConstructor()?.available?.({
      langs: [toSpeechLang(locale)],
      processLocally: true,
    });
    return answer === 'available';
  } catch {
    return false;
  }
}

/**
 * The script each language is written in. Some browsers with no recogniser for a language
 * listen in their default one instead and say nothing: Kannada words that come back with
 * no Kannada letter in them did not go through a Kannada recogniser.
 */
const LOCALE_SCRIPTS: Readonly<Record<string, RegExp>> = {
  hi: /[ऀ-ॿ]/,
  mr: /[ऀ-ॿ]/,
  bn: /[ঀ-৿]/,
  gu: /[઀-૿]/,
  or: /[଀-୿]/,
  ta: /[஀-௿]/,
  te: /[ఀ-౿]/,
  kn: /[ಀ-೿]/,
  ml: /[ഀ-ൿ]/,
};

export const heardInAnotherScript = (locale: string, text: string): boolean =>
  text.trim() !== '' && LOCALE_SCRIPTS[locale]?.test(text) === false;

const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

/**
 * Adds newly heard words to the ones before. Some phones send every result with all that
 * was said before it, or the same one twice; adding those up repeats the sentence.
 */
export function joinHeard(before: string, next: string): string {
  const [left, right] = [before.trim(), next.trim()];
  if (!left || !right) return left || right;
  const [said, more] = [plain(left), plain(right)];
  if (more === said || more.startsWith(`${said} `)) return right;
  if (more.includes(' ') && said.endsWith(` ${more}`)) return left;
  return `${left} ${right}`;
}

export interface Heard {
  /** Words the recogniser is sure it is done with. */
  final: string;
  /** Its guess at what is being said now, which may still change. */
  interim: string;
  /** The browser ended in mid-sentence and took some words with it: what is left is not all. */
  lost?: true;
}

export type ListenProblem =
  'unsupported' | 'denied' | 'blocked' | 'no_mic' | 'network' | 'language' | 'failed';
export type ListenEnd = 'silence' | 'stopped' | 'limit' | 'quiet' | ListenProblem;

const PROBLEMS: Readonly<Record<string, ListenProblem>> = {
  'not-allowed': 'denied',
  'permission-denied': 'denied',
  'service-not-allowed': 'blocked',
  'audio-capture': 'no_mic',
  network: 'network',
  'language-not-supported': 'language',
};

/** What to say about it, in the words of the interface. */
export const PROBLEM_KEYS: Readonly<Record<ListenProblem, UiKey>> = {
  unsupported: 'voiceUnsupported',
  denied: 'voiceDenied',
  blocked: 'voiceDenied',
  no_mic: 'voiceNoMic',
  network: 'voiceNetwork',
  language: 'voiceCannotHear',
  failed: 'voiceFailed',
};

export interface ListenOptions {
  locale: string;
  /** Finished once nothing new has been heard for this long after the last word. */
  silenceMs: (heard: Heard) => number;
  /** The longest one turn may take from its first word, however much is said. */
  maxMs: number;
  /**
   * How long to wait for the first word. The browser gives up after some seconds of its
   * own; until this is over it is asked again. 0: no longer than the browser does.
   */
  patienceMs: number;
  onDevice?: boolean;
  /** The microphone is open. */
  onStart?: () => void;
  onHeard: (heard: Heard) => void;
  /**
   * Said once, and the microphone is closed. Words left in `interim` never became final:
   * they are only what it sounded like so far, not what the user said.
   */
  onDone: (end: ListenEnd, heard: Heard) => void;
}

export interface Listening {
  /** Finishes with what was heard. */
  stop: () => void;
  /** Closes the microphone and says nothing more. */
  cancel: () => void;
  /** Sound was measured: somebody may still be speaking, before any word is read. */
  soundNow: () => void;
}

/** After asking for the last words, how long to wait for them. */
const LAST_WORDS_MS = 1_500;
/** Sound with no new word (an engine, the wind) keeps a turn open this much longer at most. */
const SOUND_ONLY_MS = 1_500;
/** A session the browser ends sooner than this did not listen at all. */
const TOO_SHORT_MS = 400;
const MAX_SHORT_SESSIONS = 3;

/** The one that has the microphone. */
let owner: Listening | null = null;

export function listen(options: ListenOptions): Listening {
  owner?.cancel();

  let over = false;
  let recognition: RecognitionLike | null = null;
  let timers: Array<ReturnType<typeof setTimeout>> = [];
  let silence: ReturnType<typeof setTimeout> | null = null;
  /** Finished in earlier sessions of this turn: the browser may end one in mid-sentence. */
  let earlier = '';
  /** This session's results by their number: a list that shrinks is read as it stands. */
  let results: Array<{ final: boolean; text: string }> = [];
  let heard: Heard = { final: '', interim: '' };
  /** Set once the turn is ending and only the last words are waited for. */
  let ending: ListenEnd | null = null;
  let lastWordAt = 0;
  let lastSoundAt = 0;
  let shortSessions = 0;
  let started = false;
  const openedAt = Date.now();

  const later = (run: () => void, ms: number): void => {
    timers.push(setTimeout(run, ms));
  };
  const release = (): void => {
    for (const timer of timers) clearTimeout(timer);
    timers = [];
    if (silence) clearTimeout(silence);
    silence = null;
    if (recognition) {
      recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        // Not started yet, which is as good as stopped.
      }
      recognition = null;
    }
    if (owner === self) owner = null;
  };
  const finish = (end: ListenEnd): void => {
    if (over) return;
    over = true;
    release();
    options.onDone(end, heard);
  };
  /** Asks for what is still being worked out, and gives it a moment. */
  const wrapUp = (end: ListenEnd): void => {
    if (over || ending) return;
    if (heard.interim === '') {
      finish(end);
      return;
    }
    ending = end;
    later(() => finish(end), LAST_WORDS_MS);
    try {
      recognition?.stop();
    } catch {
      finish(end);
    }
  };

  const waitForSilence = (): void => {
    if (silence) clearTimeout(silence);
    const wait = options.silenceMs(heard);
    const check = (): void => {
      const now = Date.now();
      if (now - lastSoundAt < 400 && now - lastWordAt < wait + SOUND_ONLY_MS) {
        silence = setTimeout(check, 250);
        return;
      }
      wrapUp('silence');
    };
    silence = setTimeout(check, wait);
  };

  const open = (): void => {
    const Constructor = recognitionConstructor();
    if (!Constructor) {
      finish('unsupported');
      return;
    }
    const session = new Constructor();
    recognition = session;
    results = [];
    session.lang = toSpeechLang(options.locale);
    // Through the pauses of a spoken sentence: with `false` it stopped at the first breath.
    session.continuous = true;
    session.interimResults = true;
    if (options.onDevice) session.processLocally = true;
    const sessionAt = Date.now();
    let quietError = false;

    session.onstart = () => {
      if (started) return;
      started = true;
      options.onStart?.();
    };
    session.onresult = (event) => {
      if (over) return;
      // From the first that changed; everything before it stands as it was read.
      for (let i = event.resultIndex ?? 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        results[i] = { final: result?.isFinal === true, text: result?.[0]?.transcript ?? '' };
      }
      results.length = event.results.length;
      const next: Heard = {
        final: results.filter(({ final }) => final).reduce((a, b) => joinHeard(a, b.text), earlier),
        interim: results.filter(({ final }) => !final).reduce((a, b) => joinHeard(a, b.text), ''),
        ...(heard.lost ? { lost: true as const } : {}),
      };
      const said = ({ final, interim }: Heard): string => plain(joinHeard(final, interim));
      // The same words turned final are nothing new: the silence began before them.
      const news = said(next) !== said(heard);
      const settled = next.final !== heard.final || next.interim !== heard.interim;
      heard = next;
      if (settled) options.onHeard(heard);
      if (over) return;
      if (ending) {
        if (heard.interim === '') finish(ending);
        return;
      }
      if (news) {
        if (lastWordAt === 0) later(() => wrapUp('limit'), options.maxMs);
        lastWordAt = Date.now();
        waitForSilence();
      }
    };
    session.onerror = ({ error }) => {
      if (over) return;
      if (error === 'no-speech') {
        quietError = true;
        return;
      }
      // What a deliberate stop looks like.
      if (error === 'aborted') return;
      finish(PROBLEMS[error] ?? 'failed');
    };
    session.onend = () => {
      if (over) return;
      recognition = null;
      if (ending) {
        finish(ending);
        return;
      }
      earlier = heard.final;
      if (heard.interim !== '') {
        heard = { final: heard.final, interim: '', lost: true };
        options.onHeard(heard);
      }
      if (heard.final === '' && Date.now() - openedAt >= options.patienceMs) {
        finish('quiet');
        return;
      }
      shortSessions = !quietError && Date.now() - sessionAt < TOO_SHORT_MS ? shortSessions + 1 : 0;
      if (shortSessions >= MAX_SHORT_SESSIONS) {
        finish('failed');
        return;
      }
      later(open, shortSessions * 300);
    };
    try {
      session.start();
    } catch {
      finish('failed');
    }
  };

  const self: Listening = {
    stop: () => wrapUp('stopped'),
    cancel: () => {
      if (over) return;
      over = true;
      release();
    },
    soundNow: () => {
      lastSoundAt = Date.now();
    },
  };
  owner = self;
  // Some browsers never give up by themselves, and a microphone is not left open.
  if (options.patienceMs > 0) {
    later(() => {
      if (lastWordAt === 0) finish('quiet');
    }, options.patienceMs);
  }
  open();
  return self;
}
