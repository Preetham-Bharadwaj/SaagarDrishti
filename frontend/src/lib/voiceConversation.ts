import { readDanger, replyToDanger, soundsLikeEmergency } from '@saagardrishti/shared';

import { uiText, type UiKey } from '@/lib/i18n';
import {
  canListenOffline,
  heardInAnotherScript,
  isVoiceInputSupported,
  joinHeard,
  listen,
  PROBLEM_KEYS,
  type Heard,
  type ListenEnd,
  type Listening,
  type ListenProblem,
} from '@/lib/listening';
import {
  isSpeaking,
  pickVoice,
  say,
  silenceAll,
  SPEECH_PRIORITY,
  TALKING_RATE,
  wakeVoice,
  watchSpeaking,
  type Speaking,
  type SpeechOutcome,
  type SpeechRequest,
} from '@/lib/speech';
import { SpokenMemory, spokenParagraphs, spokenParts, type SpokenPart } from '@/lib/spokenText';
import { voiceCommandIn, type VoiceCommand } from '@/lib/voiceCommands';

/**
 * Talking with SaagarDrishti: listen, send what was said through the same question path
 * as typing, read the answer out, listen again. One object holds what is going on, so that
 * there is never a second microphone, a second question or a second voice.
 *
 * It decides nothing about the sea. It reads out the answer that is in the chat, and a
 * question is sent only once the browser says it is done with every word of it.
 *
 * The microphone and the voice take turns: it never listens while anything is read out, so
 * it cannot hear itself. Talking over an answer is done with a tap, not by voice: the
 * browser does not take its own voice out of what the microphone hears.
 */
export type VoiceState =
  | 'idle'
  | 'requesting_permission'
  | 'listening'
  | 'detecting_end_of_speech'
  | 'processing'
  | 'speaking'
  | 'paused'
  | 'interrupted'
  | 'offline'
  | 'error'
  | 'ended';

/** What became of a question, however it was asked. */
export type TurnResult =
  | {
      kind: 'answer';
      content: string;
      /** The language the answer is written in. */
      locale: string;
      /** What it is about, so that another place's warnings are read out in full. */
      place: string;
      emergency: boolean;
      /** It holds a danger or an official warning, which is said every time. */
      danger: boolean;
      /** The warnings, or the reasons, are what was asked for: nothing is shortened. */
      whole: boolean;
      /** Places offered with a question back. */
      options: string[];
    }
  | { kind: 'failed' }
  /** Taken back, or a newer question took its place. */
  | { kind: 'dropped' };

export type VoiceAnswer = Extract<TurnResult, { kind: 'answer' }>;

export interface VoicePorts {
  /** The one way a question is asked, typed or spoken. */
  send: (text: string) => Promise<TurnResult>;
  /** Lets go of the question in flight. */
  cancel: () => void;
  /** Shows the rescue numbers. */
  showEmergency: () => void;
  /** The two numbers in a sentence or two, and the question when it is not sure. */
  emergencyWords: (locale: string, said: string) => string;
  showMap: () => void;
}

export interface VoiceView {
  state: VoiceState;
  /** The words of this turn as they are heard, or the question being answered. */
  heard: string;
  /** The sentence being read out, as it is written in the chat. */
  saying: string;
  notice: UiKey | null;
  /** The language listened in. */
  locale: string;
  /** What was perhaps said, kept in view when it was not understood. */
  unsure: string;
  /** No voice of this language on the device: the answers are to be read. */
  noVoice: string | null;
  /** The last answer, for repeating it and for the places it offers. */
  answer: VoiceAnswer | null;
  /** The browser cannot hear this language at all. */
  cannotHear: boolean;
  slow: boolean;
}

/**
 * How long nothing new must be heard for a question to be over. Measured in Chrome: the
 * last word is read 0.1 to 0.5 s before the voice ends, so this is about a second and a
 * half of silence. Shorter cuts people off who stop to think.
 */
export const END_OF_SPEECH_MS = 1_500;
/** A sentence that ends in "from" or "और" is not over yet. */
const UNFINISHED_MS = 1_400;
const UNFINISHED =
  /(?:^|\s)(and|or|from|near|to|at|the|a|an|for|of|with|in|on|between|within|about|around|by|my|if|because|और|या|के|की|आणि|किंवा|च्या|আর|এবং|বা|மற்றும்|அல்லது|మరియు|లేదా|അല്ലെങ്കിൽ|പിന്നെ|ಮತ್ತು|ಅಥವಾ|અને|અથવા|ની|ଓ|କିମ୍ବା)$/iu;
/** "Repeat that" needs no thinking. */
const COMMAND_MS = 1_100;

export function silenceFor(base = END_OF_SPEECH_MS): (heard: Heard) => number {
  return ({ final, interim }) => {
    const said = joinHeard(final, interim).replace(/[.?!,।]+$/, '');
    if (voiceCommandIn(said)) return Math.min(base, COMMAND_MS);
    return UNFINISHED.test(said) ? base + UNFINISHED_MS : base;
  };
}

/** Shown as "finishing" once no word has come for this long. */
const FINISHING_MS = 700;
/** The longest question. */
const MAX_TURN_MS = 45_000;
/** With nobody talking the microphone closes. */
export const NOBODY_TALKS_MS = 45_000;
/** Between the end of a voice and the microphone: a loudspeaker rings on a little. */
const AFTER_VOICE_MS = 300;
/** An answer that takes longer is worth one spoken "one moment". */
const STILL_CHECKING_MS = 4_500;
/** The same words again this soon are the recogniser's echo and not a question. */
const ECHO_MS = 2_500;
/** Back within this the conversation simply goes on; later the user taps. */
const SHORT_LOSS_MS = 60_000;
/** Not understood, or the recogniser failed, this many times in a row. */
const MAX_MISSES = 3;
const SLOW_RATE = 0.75;
const KEPT_ANSWERS = 6;

const OPEN: ReadonlySet<VoiceState> = new Set([
  'requesting_permission',
  'listening',
  'detecting_end_of_speech',
]);

const START: Omit<VoiceView, 'locale'> = {
  state: 'idle',
  heard: '',
  saying: '',
  notice: null,
  unsure: '',
  noVoice: null,
  answer: null,
  cannotHear: false,
  slow: false,
};

const letters = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

export class VoiceConversation {
  private current: VoiceView;
  private readonly watchers = new Set<() => void>();
  /** Raised by whatever makes the thing under way out of date. */
  private turn = 0;
  private active = false;
  private online = true;
  /** Paused by hand while something was being read: do not listen after it. */
  private held = false;
  private session: Listening | null = null;
  private voice: Speaking | null = null;
  /** "One moment", said beside what is going on. */
  private line: Speaking | null = null;
  private onDevice = false;
  private answers: VoiceAnswer[] = [];
  /** Which of them was read last, for "the previous answer". */
  private at = 0;
  private readonly memory = new SpokenMemory();
  private misses = 0;
  /** What perhaps was a call for help, until "is someone in danger?" is answered. */
  private doubted: string | null = null;
  private lostAt = 0;
  private heardOnce = false;
  private last = { text: '', at: 0 };
  private timers: Record<string, ReturnType<typeof setTimeout>> = {};
  private unwatch: (() => void) | null = null;
  private marks: Record<string, number> = {};

  constructor(
    private readonly ports: VoicePorts,
    locale: string,
    private readonly endOfSpeechMs = END_OF_SPEECH_MS,
  ) {
    this.current = { ...START, locale };
  }

  // --- For the screen ----------------------------------------------------------

  readonly view = (): VoiceView => this.current;
  readonly subscribe = (watcher: () => void): (() => void) => {
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  };
  readonly isActive = (): boolean => this.active;

  private set(change: Partial<VoiceView>): void {
    this.current = { ...this.current, ...change };
    for (const watcher of [...this.watchers]) watcher();
  }
  private after(name: string, ms: number, run: () => void): void {
    clearTimeout(this.timers[name]);
    this.timers[name] = setTimeout(run, ms);
  }
  private drop(...names: string[]): void {
    for (const name of names) clearTimeout(this.timers[name]);
  }
  /** Times only: no word of what was said is in them. */
  private mark(name: string): void {
    this.marks[name] = performance.now();
  }
  private measure(name: string, from: string): void {
    const start = this.marks[from];
    if (start === undefined) return;
    delete this.marks[from];
    try {
      performance.measure(`voice:${name}`, { start, end: performance.now() });
    } catch {
      // An old browser: the conversation does not depend on it.
    }
  }

  // --- What the user can do ------------------------------------------------------

  /**
   * Begins the conversation, or goes on with it. Only ever from a tap. A question typed
   * just before is waited for, and its answer is the first to be read out.
   */
  readonly start = (asked: Promise<TurnResult> | null = null): void => {
    const { state } = this.current;
    if (this.active && state !== 'paused' && state !== 'error' && state !== 'offline') return;
    if (!isVoiceInputSupported()) {
      this.set({ state: 'error', notice: 'voiceUnsupported' });
      return;
    }
    const goesOn = this.active;
    this.active = true;
    this.held = false;
    this.misses = 0;
    if (!goesOn) {
      this.answers = [];
      this.memory.forget();
      this.heardOnce = false;
      this.unwatch = watchSpeaking(this.onVoice);
      this.set({ ...START, slow: this.current.slow });
      this.askOnDevice();
    }
    wakeVoice();
    if (asked) this.waitFor(asked);
    else this.openMic();
  };

  /** Closes the microphone. An answer being read is read to its end. */
  readonly pause = (): void => {
    if (!this.active) return;
    this.held = true;
    if (OPEN.has(this.current.state) || this.current.state === 'interrupted') {
      this.rest('voicePaused');
    } else {
      this.set({ notice: 'voicePaused' });
    }
  };

  /** Silence now, and the microphone stays closed. */
  readonly stopSpeaking = (): void => {
    if (!this.active) return;
    this.turn += 1;
    silenceAll();
    this.rest(null);
  };

  /** Stops the answer, or lets go of the question, and listens again. */
  readonly interrupt = (): void => {
    if (!this.active) return;
    const { state } = this.current;
    if (state !== 'speaking' && state !== 'processing') return;
    this.turn += 1;
    this.held = false;
    this.drop('checking', 'listen');
    this.voice = null;
    if (state === 'processing') this.ports.cancel();
    silenceAll();
    this.set({ state: 'interrupted', heard: '', saying: '', notice: null });
    this.listenSoon();
  };

  readonly repeat = (): void => this.read(this.answers.length - 1);
  readonly previous = (): void => this.read(this.at - 1);

  readonly end = (): void => {
    const was = this.active;
    this.turn += 1;
    this.active = false;
    this.closeMic();
    this.voice?.stop();
    this.voice = null;
    this.line?.stop();
    this.unwatch?.();
    this.unwatch = null;
    this.drop(...Object.keys(this.timers));
    this.memory.forget();
    this.set({ ...START, slow: this.current.slow, ...(was ? { state: 'ended' as const } : {}) });
  };

  /** The words "conversation ended" were seen. */
  readonly dismiss = (): void => {
    if (!this.active) this.set({ ...START, slow: this.current.slow });
  };

  // --- What happens around it ------------------------------------------------------

  /** A question asked by typing or with a tap while the conversation is open. */
  readonly follow = (turn: Promise<TurnResult>): void => {
    if (!this.active) return;
    this.held = false;
    this.set({ heard: '' });
    this.waitFor(turn);
  };

  readonly setLocale = (locale: string): void => {
    if (locale === this.current.locale) return;
    const { state } = this.current;
    this.set({ locale, noVoice: null, cannotHear: false });
    if (!this.active) return;
    this.askOnDevice();
    // Half a sentence in one language and half in another is no question.
    if (OPEN.has(state) || state === 'error') this.openMic();
    else if (state === 'speaking' && this.voice) this.interrupt();
  };

  readonly setOnline = (online: boolean): void => {
    if (online === this.online) return;
    this.online = online;
    if (!this.active) return;
    if (!online) {
      this.lostAt = Date.now();
      // An answer that has arrived is still read out; one on its way fails by itself.
      if (OPEN.has(this.current.state) && !this.onDevice) this.goOffline();
      return;
    }
    if (this.current.state !== 'offline') return;
    // What was being said when the connection went is gone, and is never sent later.
    if (Date.now() - this.lostAt < SHORT_LOSS_MS && !this.held) this.openMic();
    else this.rest('voiceTapAgain');
  };

  /** The page went to the background: no microphone and no voice there. */
  readonly hide = (): void => {
    if (!this.active || this.current.state === 'paused') return;
    this.turn += 1;
    this.voice?.stop();
    this.line?.stop();
    this.rest('voiceHidden');
  };

  /** Loud enough to be somebody talking (`micLevel.ts`). */
  readonly soundNow = (): void => this.session?.soundNow();

  readonly progress = (): void => this.measure('question-to-progress', 'asked-first');

  /** Whether this language can be heard here without a connection. Rare, and never assumed. */
  private askOnDevice(): void {
    this.onDevice = false;
    const { locale } = this.current;
    void canListenOffline(locale).then((can) => {
      if (!can || locale !== this.current.locale) return;
      this.onDevice = true;
      if (this.active && this.current.state === 'offline') this.openMic();
    });
  }

  // --- Listening --------------------------------------------------------------------

  private closeMic(): void {
    this.drop('finishing');
    this.session?.cancel();
    this.session = null;
  }

  private rest(notice: UiKey | null): void {
    this.turn += 1;
    this.closeMic();
    this.voice = null;
    this.drop('checking', 'listen');
    this.set({ state: 'paused', saying: '', notice });
  }

  private goOffline(): void {
    this.turn += 1;
    this.closeMic();
    this.set({ state: 'offline', heard: '', saying: '', notice: 'voiceOffline' });
  }

  private listenSoon(): void {
    const mine = this.turn;
    this.after('listen', AFTER_VOICE_MS, () => {
      if (mine === this.turn) this.openMic();
    });
  }

  private openMic(): void {
    if (!this.active) return;
    this.turn += 1;
    const mine = this.turn;
    this.closeMic();
    this.drop('checking', 'listen');
    if (this.held) {
      this.rest('voicePaused');
      return;
    }
    if (typeof document !== 'undefined' && document.hidden) {
      this.rest('voiceHidden');
      return;
    }
    if (!this.online && !this.onDevice) {
      this.goOffline();
      return;
    }
    // Never while anything is read out: `onVoice` opens it afterwards.
    if (isSpeaking()) {
      this.set({ state: 'speaking' });
      return;
    }
    if (!this.heardOnce) this.set({ state: 'requesting_permission', heard: '', saying: '' });
    let done = false;
    const session = listen({
      locale: this.current.locale,
      silenceMs: silenceFor(this.endOfSpeechMs),
      maxMs: MAX_TURN_MS,
      patienceMs: NOBODY_TALKS_MS,
      onDevice: this.onDevice && !this.online,
      onStart: () => {
        if (mine !== this.turn) return;
        this.measure('voice-to-listening', 'voice-ended');
        this.heardOnce = true;
        this.set({ state: 'listening', heard: '', saying: '' });
      },
      onHeard: (heard) => {
        if (mine === this.turn) this.onWords(heard);
      },
      onDone: (end, heard) => {
        done = true;
        if (mine === this.turn) this.onListened(end, heard);
      },
    });
    if (!done && mine === this.turn) this.session = session;
  }

  private onWords({ final, interim }: Heard): void {
    const heard = joinHeard(final, interim);
    if (letters(heard) !== letters(this.current.heard)) this.mark('last-word');
    // One or two Latin words, a name or "OK", are common in every language.
    const other = final.split(' ').length > 2 && heardInAnotherScript(this.current.locale, final);
    this.set({ state: 'listening', heard, notice: other ? 'voiceScriptMismatch' : null });
    // Help does not wait for the end of the sentence. Where it is not sure, the numbers are
    // shown all the same and the rest of the sentence is heard.
    const danger = readDanger(heard);
    if (danger === 'active' || danger === 'suspected') this.ports.showEmergency();
    if (danger === 'active') {
      this.session?.stop();
      return;
    }
    this.after('finishing', FINISHING_MS, () => {
      if (this.current.state === 'listening') this.set({ state: 'detecting_end_of_speech' });
    });
  }

  private onListened(end: ListenEnd, { final, interim, lost }: Heard): void {
    this.session = null;
    this.drop('finishing');
    const heard = joinHeard(final, interim);
    if (heard) this.set({ unsure: '' });
    if (soundsLikeEmergency(heard)) {
      this.rescue(heard, readDanger(heard) === 'active');
      return;
    }
    if (this.doubted !== null && heard) {
      const reply = replyToDanger(heard);
      if (reply === 'yes') {
        this.rescue(heard, true);
        return;
      }
      if (reply === 'no') this.doubted = null;
    }
    if (end === 'quiet') {
      this.rest('voiceQuiet');
      return;
    }
    if (end !== 'silence' && end !== 'stopped' && end !== 'limit') {
      this.trouble(end);
      return;
    }
    // Cut off in the middle, or a guess: not what the user said.
    if (final.trim() === '' || interim !== '' || lost || end === 'limit') {
      this.notCaught(heard);
      return;
    }
    this.misses = 0;
    this.hear(final.trim());
  }

  /** Part of the sentence never became certain. A guess at it is not asked. */
  private notCaught(heard: string): void {
    this.misses += 1;
    this.set({ unsure: heard });
    if (this.misses >= MAX_MISSES) {
      this.rest('voiceNotCaught');
      return;
    }
    this.set({ heard: '', notice: 'voiceNotCaught' });
    this.tell('voiceNotCaught');
  }

  private trouble(problem: ListenProblem): void {
    if (problem === 'network' && !this.online) {
      this.goOffline();
      return;
    }
    // Some phones open the microphone only inside a tap, and allowed it a moment ago.
    if (problem === 'denied' && this.heardOnce && this.answers.length > 0) {
      this.rest('voiceTapAgain');
      return;
    }
    if (problem === 'network' || problem === 'failed') {
      this.misses += 1;
      if (this.misses < MAX_MISSES) {
        const mine = this.turn;
        this.after('listen', 800 * this.misses, () => {
          if (mine === this.turn) this.openMic();
        });
        return;
      }
    }
    this.turn += 1;
    this.set({
      state: 'error',
      heard: '',
      notice: PROBLEM_KEYS[problem],
      cannotHear: problem === 'language',
    });
    if (problem === 'no_mic') void this.nameMicProblem(this.turn);
  }

  /** "No microphone" and "another app has it" are the same error, and different advice. */
  private async nameMicProblem(mine: number): Promise<void> {
    const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
    if (mine === this.turn && devices?.some(({ kind }) => kind === 'audioinput')) {
      this.set({ notice: 'voiceMicBusy' });
    }
  }

  // --- What was said ------------------------------------------------------------------

  private hear(text: string): void {
    const now = Date.now();
    if (letters(text) === letters(this.last.text) && now - this.last.at < ECHO_MS) {
      this.openMic();
      return;
    }
    const command = voiceCommandIn(text);
    if (command) {
      this.obey(command);
      return;
    }
    this.last = { text, at: now };
    this.measure('words-to-question', 'last-word');
    this.set({ heard: text });
    this.waitFor(this.ports.send(text));
  }

  private obey(command: VoiceCommand): void {
    switch (command) {
      case 'repeat':
        this.repeat();
        break;
      case 'previous':
        this.previous();
        break;
      case 'slower':
      case 'normal':
        this.set({ slow: command === 'slower' });
        this.tell(command === 'slower' ? 'voiceSlowOn' : 'voiceSlowOff');
        break;
      case 'pause':
        this.held = true;
        this.rest('voicePaused');
        break;
      case 'end':
        this.end();
        break;
      case 'map':
        this.ports.showMap();
        this.tell('voiceMapShown');
    }
  }

  private waitFor(turn: Promise<TurnResult>): void {
    this.turn += 1;
    this.doubted = null;
    const mine = this.turn;
    this.closeMic();
    this.voice = null;
    this.drop('listen');
    this.mark('asked');
    this.mark('asked-first');
    this.set({ state: 'processing', saying: '', notice: null, unsure: '' });
    this.after('checking', STILL_CHECKING_MS, () => {
      if (mine === this.turn) this.speakLine('voiceStillChecking', SPEECH_PRIORITY.notice);
    });
    void turn.then(
      (result) => {
        // Kept for "say it again" even when it came while the page was hidden.
        if (result.kind === 'answer' && this.active) {
          this.answers = [...this.answers, result].slice(-KEPT_ANSWERS);
          this.at = this.answers.length - 1;
          this.set({ answer: result });
        }
        if (mine !== this.turn) return;
        this.drop('checking');
        if (result.kind === 'answer') {
          this.measure('question-to-answer', 'asked');
          this.mark('answered');
          this.readAnswer(result, false);
        } else if (result.kind === 'dropped') {
          this.openMic();
        } else if (!this.online) {
          this.goOffline();
        } else {
          this.set({ notice: 'voiceNoAnswer' });
          this.tell('voiceNoAnswer');
        }
      },
      () => {
        if (mine === this.turn) this.tell('voiceNoAnswer');
      },
    );
  }

  // --- Speaking -----------------------------------------------------------------------

  /** Whatever the app reads out, its own answers or a warning, the microphone is closed. */
  private readonly onVoice = (speaking: boolean): void => {
    if (!this.active || this.voice) return;
    if (speaking && (OPEN.has(this.current.state) || this.current.state === 'interrupted')) {
      this.turn += 1;
      this.closeMic();
      this.set({ state: 'speaking', heard: '', saying: '' });
    } else if (!speaking && this.current.state === 'speaking') {
      this.listenSoon();
    }
  };

  private speak(
    parts: readonly SpokenPart[],
    locale: string,
    priority: SpeechRequest['priority'],
    onDone: (outcome: SpeechOutcome, heard: boolean) => void,
  ): void {
    this.turn += 1;
    const mine = this.turn;
    this.closeMic();
    this.drop('checking', 'listen');
    this.set({ state: 'speaking', saying: parts[0]?.shown ?? '' });
    let over = false;
    const voice = say({
      parts,
      locale,
      priority,
      // Somebody writing down a rescue number is not hurried.
      rate: this.current.slow
        ? SLOW_RATE
        : priority === SPEECH_PRIORITY.emergency
          ? 1
          : TALKING_RATE,
      onStart: () => this.measure('answer-to-voice', 'answered'),
      onPart: (index) => {
        if (mine === this.turn) this.set({ saying: parts[index]?.shown ?? '' });
      },
      onDone: (outcome, heard) => {
        over = true;
        if (mine !== this.turn) return;
        this.voice = null;
        if (outcome === 'finished') this.mark('voice-ended');
        onDone(outcome, heard);
      },
    });
    if (!over && mine === this.turn) this.voice = voice;
  }

  private readAnswer(answer: VoiceAnswer, again: boolean): void {
    const { locale, place } = answer;
    const asksDanger = answer.emergency && answer.options.length > 0;
    if (asksDanger) this.doubted = this.current.heard;
    const line = (key: UiKey): SpokenPart[] => spokenParts(uiText(locale)(key), locale);
    // Of a rescue instruction the numbers are said; the rest is on the screen, and is read
    // out when it is asked for again.
    const content =
      answer.emergency && !asksDanger && !again
        ? this.ports.emergencyWords(locale, '')
        : answer.content;
    const paragraphs = spokenParagraphs(content, locale, answer.emergency);
    const { parts, said, leftOut } =
      again || answer.whole || answer.emergency
        ? { parts: paragraphs.flatMap((one) => one.parts), said: paragraphs, leftOut: false }
        : this.memory.toSay(
            paragraphs,
            place,
            answer.danger ? { notice: line('voiceSameNotice'), care: line('voiceCareSame') } : null,
          );
    const words = leftOut ? [...parts, ...line('voiceRestSame')] : parts;
    this.speak(
      words,
      locale,
      answer.emergency ? SPEECH_PRIORITY.emergency : SPEECH_PRIORITY.answer,
      (outcome, heard) => {
        // A warning broke in. The decision was perhaps not heard yet: said again after it.
        if (outcome === 'cut_off') {
          this.readAnswer(answer, again);
          return;
        }
        if (outcome === 'finished') {
          if (heard) this.memory.remember(said, place);
          this.set({ noVoice: null });
        }
        if (outcome === 'no_voice') {
          const missing = words.find((part) => pickVoice(part.locale) === null);
          this.set({ noVoice: missing?.locale ?? locale });
        }
        if (outcome === 'failed' || outcome === 'unsupported') {
          this.set({ notice: 'voiceSpeechFailed' });
        }
        // Someone calling for help needs the phone, not another question.
        if (answer.emergency && !asksDanger) this.rest('voicePaused');
        else this.listenSoon();
      },
    );
  }

  private read(index: number): void {
    if (!this.active) return;
    const answer = this.answers[index];
    if (!answer) {
      this.tell('voiceNoEarlier');
      return;
    }
    this.at = index;
    this.voice = null;
    this.readAnswer(answer, true);
  }

  /** A line of the interface, beside what is going on. */
  private speakLine(key: UiKey, priority: SpeechRequest['priority']): void {
    const { locale, slow } = this.current;
    this.line = say({
      parts: spokenParts(uiText(locale)(key), locale),
      locale,
      priority,
      rate: slow ? SLOW_RATE : TALKING_RATE,
    });
  }

  /** Says a line, shows it, and listens again. */
  private tell(key: UiKey): void {
    const { locale } = this.current;
    this.speak(spokenParts(uiText(locale)(key), locale), locale, SPEECH_PRIORITY.notice, () => {
      this.set({ notice: key });
      this.listenSoon();
    });
  }

  /** The rescue numbers are read out from this phone, without waiting for any answer. */
  private rescue(text: string, sure: boolean): void {
    this.ports.showEmergency();
    this.misses = 0;
    this.doubted = sure ? null : text;
    const { locale } = this.current;
    const tellIn = (language: string, otherwise: (() => void) | null): void =>
      this.speak(
        spokenParts(this.ports.emergencyWords(language, text), language, true),
        language,
        SPEECH_PRIORITY.emergency,
        (outcome) => {
          if (outcome === 'no_voice') this.set({ noVoice: language });
          // One that never came is no better than none: Google's Hindi voice did that once.
          if ((outcome === 'no_voice' || outcome === 'failed') && otherwise) otherwise();
          // "Is someone in danger right now?" waits for its answer.
          else if (!sure) this.listenSoon();
          else this.rest('voicePaused');
        },
      );
    // Better said in English than not said at all; the screen has it in their language.
    tellIn(locale, locale === 'en' ? null : () => tellIn('en', null));
    this.set({ heard: text });
    // Into the chat as well, where the same instruction stands in writing.
    void this.ports.send(text).then(
      (result) => {
        if (result.kind === 'answer' && this.active) {
          this.answers = [...this.answers, result].slice(-KEPT_ANSWERS);
          this.at = this.answers.length - 1;
          this.set({ answer: result });
        }
      },
      () => undefined,
    );
  }
}
