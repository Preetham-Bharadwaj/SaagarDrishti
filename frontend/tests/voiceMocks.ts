/**
 * A pretend recogniser and a pretend voice, for the tests of talking with the app. They
 * behave as Chrome was measured to: guesses that change, a final result about half a
 * second after the voice, an end of its own after a silence. No sound is heard or made.
 */
import { vi } from 'vitest';

type Result = { isFinal: boolean; 0: { transcript: string } };

export class FakeRecognition {
  static all: FakeRecognition[] = [];
  /** The most that were ever listening at one time. */
  static most = 0;
  /** The error the browser gives instead of listening. */
  static refuse: string | null = null;
  /** Languages it can hear without a connection. */
  static offline: string[] = [];
  static available = ({ langs }: { langs: string[] }): Promise<string> =>
    Promise.resolve(
      langs.every((lang) => FakeRecognition.offline.includes(lang)) ? 'available' : 'unavailable',
    );
  static get running(): FakeRecognition[] {
    return FakeRecognition.all.filter((one) => one.open);
  }
  /** The one that is listening now. */
  static get now(): FakeRecognition {
    const [one] = FakeRecognition.running;
    if (!one) throw new Error('nobody is listening');
    return one;
  }
  static reset(): void {
    FakeRecognition.all = [];
    FakeRecognition.most = 0;
    FakeRecognition.refuse = null;
    FakeRecognition.offline = [];
  }

  lang = '';
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onresult: ((event: { resultIndex: number; results: Result[] }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  open = false;
  results: Result[] = [];

  constructor() {
    FakeRecognition.all.push(this);
  }
  start(): void {
    if (this.open) throw new DOMException('already started', 'InvalidStateError');
    this.open = true;
    FakeRecognition.most = Math.max(FakeRecognition.most, FakeRecognition.running.length);
    const refused = FakeRecognition.refuse;
    setTimeout(() => {
      if (refused) this.fail(refused);
      else this.onstart?.();
    }, 0);
  }
  stop(): void {
    setTimeout(() => {
      const last = this.results.at(-1);
      if (last && !last.isFinal) this.final(last[0].transcript);
      this.close();
    }, 50);
  }
  abort(): void {
    this.open = false;
  }

  /** A guess at what is being said; the next guess takes its place. */
  interim(transcript: string): void {
    this.put(transcript, false);
  }
  final(transcript: string): void {
    this.put(transcript, true);
  }
  fail(error: string): void {
    this.onerror?.({ error });
    this.close();
  }
  /** The browser ends by itself. */
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.onend?.();
  }
  private put(transcript: string, isFinal: boolean): void {
    const guess = this.results.at(-1);
    if (guess && !guess.isFinal) this.results.pop();
    this.results.push({ isFinal, 0: { transcript } });
    this.onresult?.({ resultIndex: this.results.length - 1, results: this.results });
  }
}

export interface Said {
  text: string;
  lang: string;
  rate: number;
  voice: string;
  /** Heard to its end, and not cut off. */
  whole: boolean;
}

/** How long the pretend voice takes for a sentence. */
export const SENTENCE_MS = 1_000;

class FakeUtterance {
  lang = '';
  rate = 1;
  volume = 1;
  voice: unknown = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onboundary: ((event: { charIndex: number }) => void) | null = null;
  constructor(readonly text: string) {}
}

export class FakeSpeech {
  said: Said[] = [];
  /** What was given to the voice, one entry for each time it was asked. */
  asked: string[] = [];
  /** True if a second sentence was ever begun over the first. */
  overlapped = false;
  /** True if the microphone was ever open while something was said. */
  heardItself = false;
  broken = false;
  private playing: { line: Said; timer: ReturnType<typeof setTimeout> } | null = null;

  /** Voices to offer instead of a plain one for each language. */
  voices: Array<{ name: string; lang: string; localService: boolean }> | null = null;
  /** The names of voices that never come: their server cannot be reached. */
  unreachable: string[] = [];

  constructor(readonly languages: string[]) {}
  getVoices = (): unknown[] =>
    this.voices ??
    this.languages.map((lang) => ({
      lang,
      name: `Voice ${lang}`,
      default: false,
      localService: true,
    }));
  addEventListener = (): void => undefined;
  removeEventListener = (): void => undefined;
  get talking(): boolean {
    return this.playing !== null;
  }
  speak = (utterance: FakeUtterance): void => {
    if (!utterance.text) return;
    if (this.broken) {
      setTimeout(() => utterance.onerror?.(), 10);
      return;
    }
    if (this.playing) this.overlapped = true;
    if (FakeRecognition.running.length > 0) this.heardItself = true;
    const voice = (utterance.voice as { name?: string } | null)?.name ?? '';
    this.asked.push(utterance.text);
    if (this.unreachable.includes(voice)) return;
    // Sentence after sentence, telling where it is as browsers do. Kept apart here, so that
    // the tests see how much of what it was given was heard.
    const sentences = utterance.text.split(/(?<=[.!?।])\s+/u);
    const next = (index: number, at: number): void => {
      const text = sentences[index];
      if (text === undefined) {
        this.playing = null;
        utterance.onend?.();
        return;
      }
      const line: Said = { text, lang: utterance.lang, rate: utterance.rate, voice, whole: false };
      this.said.push(line);
      if (index > 0) utterance.onboundary?.({ charIndex: at });
      const timer = setTimeout(() => {
        line.whole = true;
        next(index + 1, at + text.length + 1);
      }, SENTENCE_MS);
      this.playing = { line, timer };
    };
    setTimeout(() => utterance.onstart?.(), 0);
    next(0, 0);
  };
  cancel = (): void => {
    if (this.playing) clearTimeout(this.playing.timer);
    this.playing = null;
  };
  get words(): string {
    return this.said.map(({ text }) => text).join(' ');
  }
}

/** Puts both in the browser's place. */
export function pretendVoice(languages = ['en-IN', 'hi-IN', 'kn-IN', 'ta-IN']): FakeSpeech {
  FakeRecognition.reset();
  const speech = new FakeSpeech(languages);
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  vi.stubGlobal('speechSynthesis', speech);
  return speech;
}
