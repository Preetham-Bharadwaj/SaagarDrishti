/**
 * Talking with the app, with a pretend microphone and a pretend voice. What the real
 * browser does is measured apart from this; here it is the rules of the conversation.
 */
import {
  dangerAsked,
  emergencySpoken,
  readDanger,
  SAFETY_DISCLAIMER,
  SAFETY_DISCLAIMER_TEXT,
  SUPPORTED_LOCALES,
} from '@saagardrishti/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uiText } from '@/lib/i18n';
import { VOICE_EN, VOICE_KEYS, VOICE_TRANSLATIONS } from '@/lib/i18nVoice';
import { isSpeaking, pickVoice, silenceAll, speakText, SPEECH_PRIORITY } from '@/lib/speech';
import { asSpoken, SpokenMemory, spokenParagraphs, spokenParts } from '@/lib/spokenText';
import { voiceCommandIn } from '@/lib/voiceCommands';
import {
  END_OF_SPEECH_MS,
  NOBODY_TALKS_MS,
  silenceFor,
  VoiceConversation,
  type TurnResult,
  type VoiceAnswer,
  type VoicePorts,
} from '@/lib/voiceConversation';
import { FakeRecognition, pretendVoice, SENTENCE_MS, type FakeSpeech } from './voiceMocks';

let speech: FakeSpeech;
let talk: VoiceConversation;
let sent: string[];
let reply: (text: string) => Promise<TurnResult>;
const ports = {
  cancel: vi.fn(),
  showEmergency: vi.fn(),
  showMap: vi.fn(),
};

const answer = (content: string, more: Partial<VoiceAnswer> = {}): VoiceAnswer => ({
  kind: 'answer',
  content,
  locale: 'en',
  place: 'Malpe',
  emergency: false,
  danger: false,
  whole: false,
  options: [],
  ...more,
});
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const begin = async (locale = 'en'): Promise<void> => {
  const all: VoicePorts = {
    ...ports,
    send: (text) => {
      sent.push(text);
      return reply(text);
    },
    emergencyWords: (language, said) =>
      readDanger(said) === 'suspected' ? dangerAsked(language).text : emergencySpoken(language),
  };
  talk = new VoiceConversation(all, locale);
  talk.start();
  await wait(10);
};
/** Says a sentence word by word, as the recogniser hands it over. */
const speak = async (text: string): Promise<void> => {
  const words = text.split(' ');
  for (let i = 1; i <= words.length; i += 1) {
    FakeRecognition.now.interim(words.slice(0, i).join(' '));
    await wait(250);
  }
  await wait(350);
  FakeRecognition.now.final(text);
};
const ask = async (text: string): Promise<void> => {
  await speak(text);
  await wait(END_OF_SPEECH_MS);
};
const state = () => talk.view().state;

beforeEach(() => {
  vi.useFakeTimers();
  speech = pretendVoice();
  sent = [];
  reply = (text) => Promise.resolve(answer(`About ${text.toLowerCase()}`));
  for (const port of Object.values(ports)) port.mockReset();
});
afterEach(() => {
  talk.end();
  silenceAll();
  vi.useRealTimers();
});

describe('a conversation without touching the phone', () => {
  it('listens, sends the question once, reads the answer and listens again', async () => {
    await begin();
    expect(state()).toBe('listening');
    expect(FakeRecognition.now).toMatchObject({ lang: 'en-IN', continuous: true });

    await speak('How strong is the wind');
    expect(talk.view().heard).toBe('How strong is the wind');
    expect(sent).toEqual([]);
    await wait(800);
    expect(state()).toBe('detecting_end_of_speech');
    await wait(END_OF_SPEECH_MS - 800);
    expect(sent).toEqual(['How strong is the wind']);
    await wait(100);
    expect(state()).toBe('speaking');
    expect(FakeRecognition.running).toHaveLength(0);
    expect(speech.words).toBe('About how strong is the wind');
    await wait(SENTENCE_MS + 500);
    expect(state()).toBe('listening');
  });

  it('goes on for ten turns with one microphone, one question and one answer each', async () => {
    await begin();
    for (let turn = 1; turn <= 10; turn += 1) {
      await ask(`Question number ${turn}`);
      await wait(SENTENCE_MS + 600);
      expect(state()).toBe('listening');
    }
    expect(sent).toHaveLength(10);
    expect(speech.said).toHaveLength(10);
    expect(speech.said.every(({ whole }) => whole)).toBe(true);
    expect(FakeRecognition.most).toBe(1);
    expect(speech).toMatchObject({ overlapped: false, heardItself: false });
  });

  it('waits through a pause for thought, and longer after an unfinished sentence', async () => {
    await begin();
    await speak('Where can I fish');
    await wait(END_OF_SPEECH_MS - 700);
    expect(sent).toEqual([]);
    FakeRecognition.now.interim('Where can I fish near Malpe');
    await wait(300);
    FakeRecognition.now.final('near Malpe');
    await wait(END_OF_SPEECH_MS);
    expect(sent).toHaveLength(1);

    const quiet = silenceFor();
    const window = (final: string) => quiet({ final, interim: '' });
    expect(window('the waves near Malpe')).toBe(END_OF_SPEECH_MS);
    expect(window('Can I go from')).toBeGreaterThan(END_OF_SPEECH_MS + 1_000);
    expect(window('कल सुबह और')).toBeGreaterThan(END_OF_SPEECH_MS + 1_000);
    expect(window('Repeat that')).toBeLessThan(END_OF_SPEECH_MS);
    expect(silenceFor(1_500)({ final: 'the waves', interim: '' })).toBe(1_500);
  });

  it('hears the same words once, however the browser hands them over', async () => {
    await begin();
    // Android sends every result again with all that was said before it.
    FakeRecognition.now.final('take me');
    FakeRecognition.now.final('take me back');
    FakeRecognition.now.final('take me back to shore');
    FakeRecognition.now.final('take me back to shore');
    await wait(END_OF_SPEECH_MS + 100);
    expect(sent).toEqual(['take me back to shore']);
  });

  it('never sends a guess, nothing at all, or half of a sentence', async () => {
    await begin();
    // Only a guess, and the browser never makes up its mind.
    FakeRecognition.now.stop = () => undefined;
    FakeRecognition.now.interim('is it save');
    await wait(END_OF_SPEECH_MS + 1_700);
    expect(sent).toEqual([]);
    expect(speech.words).toMatch(/didn’t catch that/i);
    await wait(2 * SENTENCE_MS + 600);
    expect(state()).toBe('listening');
    // The browser ends in the middle of a sentence and takes the rest with it.
    FakeRecognition.now.final('Can I go');
    FakeRecognition.now.interim('Can I go to the');
    FakeRecognition.now.close();
    await wait(END_OF_SPEECH_MS + 2_000);
    expect(sent).toEqual([]);
    // Nothing but a breath.
    await wait(4 * SENTENCE_MS);
    FakeRecognition.now.final('  ');
    await wait(END_OF_SPEECH_MS + 500);
    expect(sent).toEqual([]);
  });

  it('listens on when the browser stops by itself, and rests when nobody talks', async () => {
    await begin();
    await wait(5_000);
    FakeRecognition.now.fail('no-speech');
    await wait(100);
    expect(FakeRecognition.running).toHaveLength(1);
    expect(state()).toBe('listening');
    // The browser gives up every few seconds.
    for (let at = 0; at < NOBODY_TALKS_MS; at += 6_000) {
      await wait(6_000);
      if (FakeRecognition.running.length) FakeRecognition.now.fail('no-speech');
    }
    await wait(500);
    expect(state()).toBe('paused');
    expect(talk.view().notice).toBe('voiceQuiet');
    expect(FakeRecognition.running).toHaveLength(0);
    talk.start();
    await wait(10);
    expect(state()).toBe('listening');
  });

  it('gives up on a recogniser that ends at once, instead of asking for ever', async () => {
    await begin();
    for (let i = 0; i < 40 && state() !== 'error'; i += 1) {
      if (FakeRecognition.running.length) FakeRecognition.now.close();
      await wait(400);
    }
    expect(state()).toBe('error');
    expect(FakeRecognition.all.length).toBeLessThan(20);
  });
});

describe('one microphone, one question, one voice', () => {
  it('ignores rapid taps', async () => {
    await begin();
    for (let i = 0; i < 6; i += 1) talk.start();
    await wait(50);
    expect(FakeRecognition.running).toHaveLength(1);
    expect(FakeRecognition.most).toBe(1);
    talk.pause();
    talk.start();
    talk.pause();
    talk.start();
    await wait(50);
    expect(FakeRecognition.running).toHaveLength(1);
    expect(state()).toBe('listening');
  });

  it('stops reading at once when it is interrupted, and listens', async () => {
    reply = () => Promise.resolve(answer('One. Two. Three.'));
    await begin();
    await ask('How are the waves');
    await wait(SENTENCE_MS + 100);
    expect(talk.view().saying).toBe('Two.');
    talk.interrupt();
    expect(speech.talking).toBe(false);
    expect(state()).toBe('interrupted');
    await wait(400);
    expect(state()).toBe('listening');
    await wait(5_000);
    expect(speech.words).toBe('One. Two.');
  });

  it('stays quiet and closed after "stop speaking"', async () => {
    reply = () => Promise.resolve(answer('One. Two. Three.'));
    await begin();
    await ask('How are the waves');
    talk.stopSpeaking();
    await wait(3_000);
    expect(speech.talking).toBe(false);
    expect(state()).toBe('paused');
    expect(FakeRecognition.running).toHaveLength(0);
  });

  it('lets go of a question that is taken back, and never reads its late answer', async () => {
    let arrive: (result: TurnResult) => void = () => undefined;
    reply = () => new Promise((resolve) => (arrive = resolve));
    await begin();
    await ask('How are the waves');
    expect(state()).toBe('processing');
    talk.interrupt();
    expect(ports.cancel).toHaveBeenCalledOnce();
    await wait(400);
    expect(state()).toBe('listening');
    arrive(answer('The old answer.'));
    await wait(2_000);
    expect(speech.words).toBe('');
    expect(state()).toBe('listening');
  });

  it('closes everything at the end, and an answer after it stays unread', async () => {
    let arrive: (result: TurnResult) => void = () => undefined;
    reply = () => new Promise((resolve) => (arrive = resolve));
    await begin();
    await ask('How are the waves');
    talk.end();
    expect(state()).toBe('ended');
    expect(talk.isActive()).toBe(false);
    arrive(answer('Too late.'));
    await wait(20_000);
    expect(speech.said).toEqual([]);
    expect(FakeRecognition.running).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('closes the microphone while anything else is read out, and opens it after', async () => {
    await begin();
    speakText('A line somebody tapped to hear.', 'en');
    await wait(50);
    expect(FakeRecognition.running).toHaveLength(0);
    expect(state()).toBe('speaking');
    await wait(SENTENCE_MS + 500);
    expect(state()).toBe('listening');
    expect(speech.heardItself).toBe(false);
  });

  it('keeps the microphone closed after it was paused during an answer', async () => {
    await begin();
    await ask('How are the waves');
    expect(state()).toBe('speaking');
    talk.pause();
    expect(speech.talking).toBe(true);
    await wait(SENTENCE_MS + 1_000);
    expect(state()).toBe('paused');
    expect(FakeRecognition.running).toHaveLength(0);
  });

  it('stops when the page is hidden, and starts again only with a tap', async () => {
    await begin();
    talk.hide();
    expect(FakeRecognition.running).toHaveLength(0);
    expect(talk.view()).toMatchObject({ state: 'paused', notice: 'voiceHidden' });
    await wait(60_000);
    expect(FakeRecognition.running).toHaveLength(0);
    talk.start();
    await wait(10);
    await ask('How are the waves');
    expect(speech.talking).toBe(true);
    talk.hide();
    expect(speech.talking).toBe(false);
  });
});

describe('typing and talking in one conversation', () => {
  it('reads the answer to a typed question, then listens', async () => {
    await begin();
    talk.pause();
    talk.follow(Promise.resolve(answer('The waves are low.')));
    await wait(50);
    expect(speech.words).toBe('The waves are low.');
    await wait(SENTENCE_MS + 500);
    expect(state()).toBe('listening');
    expect(sent).toEqual([]);
  });

  it('begun while a typed question is on its way, reads that answer first', async () => {
    talk = new VoiceConversation(
      { ...ports, send: () => reply(''), emergencyWords: () => '' },
      'en',
    );
    talk.start(Promise.resolve(answer('Typed before.')));
    expect(state()).toBe('processing');
    await wait(50);
    expect(speech.words).toBe('Typed before.');
    await wait(SENTENCE_MS + 500);
    expect(state()).toBe('listening');
  });
});

describe('a voice that sounds like a person', () => {
  const heera = { name: 'Microsoft Heera', lang: 'en-IN', localService: true };
  const us = { name: 'Google US English', lang: 'en-US', localService: false };
  const uk = { name: 'Google UK English Female', lang: 'en-GB', localService: false };
  const neerja = { name: 'Microsoft Neerja Online (Natural)', lang: 'en-IN', localService: false };

  it('takes the most natural voice there is, and the device’s own without a connection', () => {
    speech.voices = [heera, us, uk];
    expect(pickVoice('en')?.name).toBe(uk.name);
    speech.voices = [heera, us, uk, neerja];
    expect(pickVoice('en')?.name).toBe(neerja.name);
    expect(pickVoice('en', true)?.name).toBe(heera.name);
    // Never one of another language.
    expect(pickVoice('kn')).toBeNull();
  });

  it('calls for help in the device’s own voice, one sentence at a time', async () => {
    speech.voices = [heera, uk];
    speakText('Call 1554. Then call 112.', 'en', undefined, SPEECH_PRIORITY.emergency);
    await wait(2 * SENTENCE_MS + 100);
    expect(speech.asked).toEqual(['Call 1 5 5 4.', 'Then call 1 1 2.']);
    expect(speech.said.every(({ voice }) => voice === heera.name)).toBe(true);
  });

  it('gives sentences to the voice together, and shows each as it is said', async () => {
    reply = () => Promise.resolve(answer('The sea is calm. The wind is low. Ask your harbour.'));
    await begin();
    await ask('How is the sea');
    await wait(50);
    expect(speech.asked).toEqual(['The sea is calm. The wind is low. Ask your harbour.']);
    expect(talk.view().saying).toBe('The sea is calm.');
    await wait(SENTENCE_MS);
    expect(talk.view().saying).toBe('The wind is low.');
    expect(speech.said.every(({ rate }) => rate > 1 && rate <= 1.2)).toBe(true);
  });

  it('goes on with the device’s own voice when the one from the internet does not come', async () => {
    speech.voices = [heera, uk];
    speech.unreachable = [uk.name];
    await begin();
    await ask('How is the sea');
    await wait(4_000);
    expect(speech.said).toMatchObject([{ text: 'About how is the sea', voice: heera.name }]);
    await wait(SENTENCE_MS + 600);
    // The next answer does not wait for it again.
    await ask('And the wind');
    await wait(50);
    expect(speech.said.at(-1)).toMatchObject({ text: 'About and the wind', voice: heera.name });
    // A language this device has only from the internet is not left without a voice meanwhile.
    const sapna = { name: 'Microsoft Sapna Online (Natural)', lang: 'kn-IN', localService: false };
    speech.voices = [heera, uk, sapna];
    expect(pickVoice('en')?.name).toBe(heera.name);
    expect(pickVoice('kn')?.name).toBe(sapna.name);
  });
});

describe('what is read out', () => {
  it('says "one moment" once while it waits, and nothing about the sea', async () => {
    let arrive: (result: TurnResult) => void = () => undefined;
    reply = () => new Promise((resolve) => (arrive = resolve));
    await begin();
    await ask('How are the waves');
    await wait(30_000);
    expect(speech.said.map(({ text }) => text)).toEqual(['I’m still checking.', 'One moment.']);
    arrive(answer('The waves are low.'));
    await wait(100);
    expect(speech.said.at(-1)?.text).toBe('The waves are low.');
  });

  it('does not keep the answer waiting for a "one moment" nobody has heard yet', async () => {
    let arrive: (result: TurnResult) => void = () => undefined;
    reply = () => new Promise((resolve) => (arrive = resolve));
    speech.voices = [{ name: 'Google', lang: 'en-GB', localService: false }];
    await begin();
    await ask('How are the waves');
    speech.unreachable = ['Google'];
    await wait(4_800);
    expect(speech.asked).toEqual(['I’m still checking. One moment.']);
    speech.unreachable = [];
    arrive(answer('The waves are low.'));
    await wait(100);
    expect(speech.said.map(({ text }) => text)).toEqual(['The waves are low.']);
  });

  it('lets a "one moment" that has begun end before the answer', async () => {
    let arrive: (result: TurnResult) => void = () => undefined;
    reply = () => new Promise((resolve) => (arrive = resolve));
    await begin();
    await ask('How are the waves');
    await wait(4_600);
    arrive(answer('The waves are low.'));
    await wait(100);
    expect(speech.words).not.toContain('low');
    await wait(3 * SENTENCE_MS);
    expect(speech.said.map(({ text }) => text)).toEqual([
      'I’m still checking.',
      'One moment.',
      'The waves are low.',
    ]);
  });

  it('does not repeat the same missing checks after every question', async () => {
    const GAP = 'I couldn’t read the official sea bulletin.';
    reply = (text) => Promise.resolve(answer(`${text}.\n\n${GAP}`));
    await begin();
    await ask('Waves');
    await wait(2 * SENTENCE_MS + 600);
    await ask('Wind');
    await wait(2 * SENTENCE_MS + 600);
    const said = speech.said.map(({ text }) => text);
    expect(said).toEqual(['Waves.', GAP, 'Wind.', 'The rest is the same as I told you before.']);
    // Asked to repeat, it says all of it.
    await ask('Repeat that');
    await wait(2 * SENTENCE_MS + 600);
    expect(speech.said.slice(-2).map(({ text }) => text)).toEqual(['Wind.', GAP]);
    expect(sent).toHaveLength(2);
  });

  it('reads an official warning once word for word, then says that it is the same', async () => {
    const COUNT = 'Official warnings active for this area: 1. Please follow them.';
    const NOTICE = 'INCOIS: “High waves are likely along the coast of Karnataka” (Karnataka)';
    // With a full stop of its own where another sentence follows, for the pause.
    const read = 'INCOIS: High waves are likely along the coast of Karnataka (Karnataka).';
    const NOTE = `⚠ ${SAFETY_DISCLAIMER}`;
    let more: Partial<VoiceAnswer> = { danger: true };
    let notices = [NOTICE];
    reply = (text) =>
      Promise.resolve(
        answer(
          // As the server writes it: the notices on lines of their own in the first paragraph.
          [[COUNT, ...notices].join('\n'), `${text}.`, 'Be careful.', NOTE].join('\n\n'),
          more,
        ),
      );
    await begin();
    const asked = async (text: string): Promise<string[]> => {
      const before = speech.said.length;
      await ask(text);
      await wait(12 * SENTENCE_MS);
      return speech.said.slice(before).map((one) => one.text);
    };
    const count = ['There is 1 official warning for this area.', 'Please follow it.'];
    const first = await asked('Waves');
    expect(first.slice(0, 5)).toEqual([...count, read, 'Waves.', 'Be careful.']);
    expect(first.length).toBeGreaterThan(5);

    // The danger and what to do about it are said each time; the wording is not.
    const same = ['The same official warning still stands.', 'Please follow it.'];
    const care = ['Be careful.', 'The rest is the same as I told you before.'];
    expect(await asked('Wind')).toEqual([...same, 'Wind.', ...care]);
    // A new warning beside it: both are read.
    notices = [NOTICE, 'IMD: “Fishermen are advised not to venture into the sea”'];
    // The first is now the last thing given to the voice together, so no stop is added to it.
    const both = [...count, read.slice(0, -1)];
    expect(await asked('Rain')).toEqual([
      ...both,
      'IMD: Fishermen are advised not to venture into the sea.',
      'Rain.',
      'Be careful.',
    ]);
    // Asked for the warnings themselves, or to repeat: all of it.
    more = { danger: true, whole: true };
    expect((await asked('Any warnings')).slice(0, 3)).toEqual(both);
    expect((await asked('Repeat that')).slice(0, 3)).toEqual(both);
    // Another place: its warnings are read out, whatever was read for the last one.
    more = { danger: true, place: 'Kochi' };
    expect((await asked('Tide')).slice(0, 3)).toEqual(both);
  });

  it('reads the official warning again after ten minutes, however often it asked between', () => {
    const memory = new SpokenMemory();
    const paragraphs = spokenParagraphs('Waves.\n\nIMD: “Do not go to sea tomorrow”', 'en');
    const same = { notice: spokenParts('The same.', 'en'), care: spokenParts('Careful.', 'en') };
    const minutes = (n: number): number => 1_000_000 + n * 60_000;
    const said = (at: number): string[] => {
      const now = memory.toSay(paragraphs, 'Kochi', same, minutes(at));
      memory.remember(now.said, 'Kochi', minutes(at));
      return now.parts.map(({ text }) => text);
    };
    expect(said(0)).toEqual(['Waves.', 'IMD: Do not go to sea tomorrow']);
    expect(said(4)).toEqual(['Waves.', 'The same.']);
    expect(said(9)).toEqual(['Waves.', 'The same.']);
    expect(said(11)).toEqual(['Waves.', 'IMD: Do not go to sea tomorrow']);
  });

  it('never turns a warning it could not place into one that stands here', () => {
    const memory = new SpokenMemory();
    const paragraphs = spokenParagraphs(
      "Take care today.\n\nI couldn't confirm whether this official warning affects your harbour: NDMA: “Squally weather is likely today” (Kerala)\n\nThe wind is new.",
      'en',
    );
    memory.remember(paragraphs.slice(0, 2), 'Kochi');
    const same = { notice: spokenParts('The same.', 'en'), care: spokenParts('Careful.', 'en') };
    const said = memory.toSay(paragraphs, 'Kochi', same).parts.map(({ text }) => text);
    expect(said).not.toContain('The same.');
    expect(said.join(' ')).toContain("couldn't confirm");
  });

  it('leaves an English notice on the screen where no voice speaks English', async () => {
    const NOTICE = 'IMD: “Fishermen are advised not to venture into the sea”';
    speech.voices = [{ name: 'Kannada', lang: 'kn-IN', localService: true }];
    reply = () => Promise.resolve(answer(`ಇಂದು ಹೋಗಬೇಡಿ.\n\n${NOTICE}\n\nಎಚ್ಚರ.`, { locale: 'kn' }));
    await begin('kn');
    await ask('ಹೋಗಬಹುದಾ');
    await wait(4 * SENTENCE_MS);
    expect(speech.words).toContain('ಇಂದು ಹೋಗಬೇಡಿ');
    expect(speech.words).toContain('ಎಚ್ಚರ');
    expect(speech.words).not.toContain('Fishermen');
    expect(talk.view().noVoice).toBe('en');
  });

  it('never shortens the decision, or a sentence that stands beside a notice', () => {
    const memory = new SpokenMemory();
    const paragraphs = spokenParagraphs(
      'Do not go fishing today. Please follow the warning. \nIMD (open sea): “Do not go to sea tomorrow” (Kerala) A cyclone is 300 km away.\n\nBe careful.',
      'en',
    );
    memory.remember(paragraphs, 'Kochi');
    const same = { notice: spokenParts('The same.', 'en'), care: spokenParts('Careful.', 'en') };
    const { parts } = memory.toSay(paragraphs, 'Kochi', same);
    expect(parts.map(({ text }) => text)).toEqual([
      'Do not go fishing today.',
      'Please follow the warning.',
      'The same.',
      'A cyclone is three hundred kilometres away.',
      'Be careful.',
    ]);
    // Heard before, and before something new: the decision is said again in full.
    const next = spokenParagraphs(
      'Do not go fishing today.\nWarnings: 1. Follow them.\nIMD: “Do not go to sea tomorrow”\n\nStay ashore.\n\nThe wind is new.\n\nBe careful.',
      'en',
    );
    memory.remember(
      next.filter((_, n) => n !== 3),
      'Kochi',
    );
    expect(memory.toSay(next, 'Kochi', same).parts.map(({ text }) => text)).toEqual([
      'Do not go fishing today.',
      'The same.',
      'Stay ashore.',
      'The wind is new.',
      'Careful.',
    ]);
    // A place name in quotes is no notice.
    expect(spokenParagraphs('“Vizhinjam Harbour” is not on the coast.', 'en')).toHaveLength(1);
  });

  it('says a date in full, and leaves words alone that only look like one', () => {
    expect(asSpoken('No storm is expected up to Tue, 29 Dec, 8:30 am.', 'en')).toBe(
      'No storm is expected up to Tuesday, 29 December, eight thirty in the morning.',
    );
    expect(asSpoken('You may go. May is hot, 12 May was calm.', 'en')).toBe(
      'You may go. May is hot, 12 May was calm.',
    );
    const at = Date.UTC(2026, 11, 29, 6);
    for (const { code } of SUPPORTED_LOCALES) {
      const date = (length: 'short' | 'long'): string =>
        new Intl.DateTimeFormat(`${code}-IN`, {
          weekday: length,
          day: 'numeric',
          month: length,
          timeZone: 'Asia/Kolkata',
        }).format(at);
      expect(asSpoken(`${date('short')}.`, code), code).toBe(`${date('long')}.`);
    }
    // A short name with a full stop in it does not end the sentence.
    const day = (code: string, form: 'short' | 'long'): string =>
      new Intl.DateTimeFormat(`${code}-IN`, { weekday: form, timeZone: 'Asia/Kolkata' }).format(at);
    for (const { code } of SUPPORTED_LOCALES) {
      const said = spokenParts(`${day(code, 'short')} 9 am.`, code);
      expect(said, code).toHaveLength(1);
      // The same word: Malayalam has an unseen joiner in it when it stands alone.
      const seen = (text = ''): string => text.replace(/\u200c/g, '');
      expect(seen(said[0]?.text), code).toContain(seen(day(code, 'long')));
    }
    // "मंगल" is Tuesday, and the beginning of Mangaluru.
    expect(asSpoken('मंगल गीत, मंगलौर 12 किमी', 'hi')).toBe('मंगल गीत, मंगलौर 12 किमी');
  });

  it('knows an official notice in every language, quoted in English', () => {
    for (const { code } of SUPPORTED_LOCALES) {
      const [count, notice, note] = spokenParagraphs(
        `1.\n\nIMD: “Do not go to sea tomorrow” (Kerala)\n\n⚠ ${SAFETY_DISCLAIMER_TEXT[code]}`,
        code,
      );
      expect([count?.kind, notice?.kind, note?.kind], code).toEqual([null, 'notice', 'standing']);
    }
  });

  it('always reads a danger, and the missing checks of another place, in full', async () => {
    const GAP = 'I couldn’t read the official sea bulletin.';
    let more: Partial<VoiceAnswer> = { danger: true };
    reply = (text) => Promise.resolve(answer(`${text}.\n\n${GAP}`, more));
    await begin();
    await ask('Waves');
    await wait(2 * SENTENCE_MS + 600);
    await ask('Wind');
    await wait(2 * SENTENCE_MS + 600);
    expect(speech.said.filter(({ text }) => text === GAP)).toHaveLength(2);
    more = { place: 'Kochi' };
    await ask('Rain');
    await wait(2 * SENTENCE_MS + 600);
    expect(speech.said.filter(({ text }) => text === GAP)).toHaveLength(3);
  });

  it('says so when a question fails, and listens for it again', async () => {
    reply = () => Promise.resolve({ kind: 'failed' });
    await begin();
    await ask('How are the waves');
    await wait(100);
    expect(speech.words).toMatch(/couldn’t get an answer/);
    await wait(2 * SENTENCE_MS + 600);
    expect(state()).toBe('listening');
    expect(sent).toHaveLength(1);
  });

  it('shows the answer when the device has no voice for it, and never uses another', async () => {
    speech = pretendVoice(['en-US']);
    reply = () => Promise.resolve(answer('ಅಲೆಗಳು ಕಡಿಮೆ.', { locale: 'kn' }));
    await begin('kn');
    expect(FakeRecognition.now.lang).toBe('kn-IN');
    await ask('ಅಲೆಗಳು ಹೇಗಿವೆ');
    await wait(600);
    expect(speech.said).toEqual([]);
    expect(talk.view()).toMatchObject({ noVoice: 'kn', state: 'listening' });
    expect(talk.view().answer?.content).toBe('ಅಲೆಗಳು ಕಡಿಮೆ.');
  });

  it('goes on listening when the voice itself fails', async () => {
    speech.broken = true;
    await begin();
    await ask('How are the waves');
    await wait(600);
    expect(talk.view()).toMatchObject({ state: 'listening', notice: 'voiceSpeechFailed' });
  });
});

describe('another language', () => {
  it('while listening, starts anew in the new language and sends nothing', async () => {
    await begin();
    FakeRecognition.now.interim('how are');
    talk.setLocale('ta');
    await wait(100);
    expect(FakeRecognition.running).toHaveLength(1);
    expect(FakeRecognition.now.lang).toBe('ta-IN');
    expect(talk.view().heard).toBe('');
    await wait(5_000);
    expect(sent).toEqual([]);
  });

  it('while speaking, stops and listens in the new language', async () => {
    reply = () => Promise.resolve(answer('One. Two. Three.'));
    await begin();
    await ask('How are the waves');
    talk.setLocale('kn');
    expect(speech.talking).toBe(false);
    await wait(400);
    expect(FakeRecognition.now.lang).toBe('kn-IN');
    expect(talk.view().answer?.content).toBe('One. Two. Three.');
  });

  it('says when a language cannot be heard, or something else was heard', async () => {
    FakeRecognition.refuse = 'language-not-supported';
    await begin('or');
    expect(talk.view()).toMatchObject({
      state: 'error',
      notice: 'voiceCannotHear',
      cannotHear: true,
    });
    FakeRecognition.refuse = null;
    talk.setLocale('kn');
    await wait(20);
    expect(state()).toBe('listening');
    FakeRecognition.now.final('are no a key who go');
    expect(talk.view().notice).toBe('voiceScriptMismatch');
  });
});

describe('no microphone, no permission, no network', () => {
  it.each([
    ['not-allowed', 'voiceDenied'],
    ['network', 'voiceNetwork'],
    ['audio-capture', 'voiceNoMic'],
  ])('%s is said in plain words, with a way to try again', async (error, notice) => {
    FakeRecognition.refuse = error;
    await begin();
    await wait(5_000);
    expect(talk.view()).toMatchObject({ state: 'error', notice });
    FakeRecognition.refuse = null;
    talk.start();
    await wait(10);
    expect(state()).toBe('listening');
  });

  it('tells a busy microphone from a missing one', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: { enumerateDevices: () => Promise.resolve([{ kind: 'audioinput' }]) },
    });
    FakeRecognition.refuse = 'audio-capture';
    await begin();
    await wait(10);
    expect(talk.view().notice).toBe('voiceMicBusy');
  });

  it('says so in a browser that cannot listen, and opens nothing', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    await begin();
    expect(talk.isActive()).toBe(false);
    expect(talk.view()).toMatchObject({ state: 'error', notice: 'voiceUnsupported' });
  });

  it('drops a question cut off by a lost connection and never sends it later', async () => {
    await begin();
    FakeRecognition.now.interim('Is it safe to');
    talk.setOnline(false);
    expect(state()).toBe('offline');
    expect(FakeRecognition.running).toHaveLength(0);
    await wait(5_000);
    talk.setOnline(true);
    await wait(100);
    // A short loss: it listens again, with nothing left of the old question.
    expect(state()).toBe('listening');
    expect(talk.view().heard).toBe('');
    talk.setOnline(false);
    await wait(120_000);
    talk.setOnline(true);
    await wait(5_000);
    // After a long one the microphone waits for a tap.
    expect(state()).toBe('paused');
    expect(sent).toEqual([]);
  });

  it('finishes an answer that had arrived when the connection went', async () => {
    reply = () => Promise.resolve(answer('One. Two.'));
    await begin();
    await ask('How are the waves');
    talk.setOnline(false);
    await wait(2 * SENTENCE_MS + 600);
    expect(speech.words).toBe('One. Two.');
    expect(state()).toBe('offline');
  });

  it('listens without a connection only where the browser says it can', async () => {
    FakeRecognition.offline = ['en-IN'];
    await begin();
    talk.setOnline(false);
    await wait(100);
    expect(state()).toBe('listening');
    talk.setLocale('kn');
    await wait(100);
    expect(state()).toBe('offline');
  });
});

describe('danger comes first', () => {
  it('shows the rescue numbers before the sentence is over, and reads them out at once', async () => {
    let arrive: (result: TurnResult) => void = () => undefined;
    reply = () => new Promise((resolve) => (arrive = resolve));
    await begin();
    FakeRecognition.now.interim('my boat is sinking');
    expect(ports.showEmergency).toHaveBeenCalled();
    await wait(200);
    expect(speech.words).toMatch(/1 5 5 4/);
    expect(sent).toEqual(['my boat is sinking']);
    // The chat's own answer is not a second voice over the first.
    arrive(answer('Call 1554.', { emergency: true }));
    await wait(30_000);
    expect(speech.words).toMatch(/1 1 2/);
    expect(speech.overlapped).toBe(false);
    expect(speech.words).not.toMatch(/Call 1554/);
    // The phone is needed for the call.
    expect(state()).toBe('paused');
    expect(FakeRecognition.running).toHaveLength(0);
  });

  it('reads the numbers in English where the language has no voice', async () => {
    speech = pretendVoice(['en-IN']);
    reply = () => new Promise(() => undefined);
    await begin('ml');
    FakeRecognition.now.final('help my boat is sinking');
    await wait(END_OF_SPEECH_MS + 200);
    expect(speech.said[0]?.lang).toBe('en-IN');
    expect(speech.words).toMatch(/1 5 5 4/);
  });

  it('says only the two numbers, and all of it when asked again', async () => {
    reply = () =>
      Promise.resolve(answer('Call 1554 or 112. Your phone shows a place.', { emergency: true }));
    await begin();
    FakeRecognition.now.interim('water is coming into the boat');
    await wait(12_000);
    expect(speech.words).toMatch(/1 5 5 4.*1 1 2/);
    expect(speech.words).not.toMatch(/MAYDAY|phone shows/);
    talk.repeat();
    await wait(12_000);
    expect(speech.words).toContain('Your phone shows a place.');
    expect(speech.overlapped).toBe(false);
  });

  it('asks when it may have misheard, and listens for the answer', async () => {
    const { text: content, options } = dangerAsked('en');
    reply = () => Promise.resolve(answer(content, { emergency: true, options }));
    await begin();
    FakeRecognition.now.interim('my boat is thinking');
    // The numbers are there at once; the rest of the sentence is still listened to.
    expect(ports.showEmergency).toHaveBeenCalledTimes(1);
    expect(FakeRecognition.running).toHaveLength(1);
    FakeRecognition.now.final('my boat is thinking');
    await wait(END_OF_SPEECH_MS + 200);
    expect(speech.words).toMatch(/1 5 5 4/);
    await wait(20_000);
    expect(speech.words).toMatch(/Is someone in danger right now\?$/);
    expect(state()).toBe('listening');

    FakeRecognition.now.final('yes');
    await wait(END_OF_SPEECH_MS + 15_000);
    expect(sent).toEqual(['my boat is thinking', 'yes']);
    expect(state()).toBe('paused');
    expect(speech).toMatchObject({ overlapped: false, heardItself: false });
  });

  it('goes on talking after "no, everyone is safe"', async () => {
    const { text: content, options } = dangerAsked('en');
    reply = () => Promise.resolve(answer(content, { emergency: true, options }));
    await begin();
    await ask('my boat is thinking');
    await wait(20_000);
    reply = () => Promise.resolve(answer('What would you like to know?'));
    await ask('no everyone is safe');
    await wait(SENTENCE_MS + 1_000);
    expect(state()).toBe('listening');
    reply = () => Promise.resolve(answer('Calm.'));
    await ask('yes');
    expect(ports.showEmergency.mock.calls.length).toBeLessThanOrEqual(5);
    expect(speech.said.at(-1)?.text).toBe('Calm.');
  });

  it('does not take "what if it sinks" for a call', async () => {
    await begin();
    await ask('What should I do if a boat sinks');
    expect(ports.showEmergency).not.toHaveBeenCalled();
    expect(sent).toEqual(['What should I do if a boat sinks']);
  });

  it('interrupts an ordinary answer for a call typed or tapped meanwhile', async () => {
    reply = () => Promise.resolve(answer('One. Two. Three. Four.'));
    await begin();
    await ask('How are the waves');
    expect(state()).toBe('speaking');
    talk.follow(Promise.resolve(answer('Call. Long text.', { emergency: true })));
    await wait(200);
    expect(speech.said.at(-1)?.text).toMatch(/1 5 5 4/);
    await wait(15_000);
    expect(speech.words).not.toContain('Four.');
    expect(speech.overlapped).toBe(false);
    expect(state()).toBe('paused');
  });

  it.each([
    ['is on its way and never comes', true],
    ['was swallowed', false],
  ])('says it in English when the voice for the language %s', async (_, pending) => {
    const sapna = { name: 'Microsoft Sapna Online (Natural)', lang: 'kn-IN', localService: false };
    const heera = { name: 'Microsoft Heera', lang: 'en-IN', localService: true };
    speech.voices = [heera, sapna];
    speech.unreachable = [sapna.name];
    Object.assign(speech, { pending });
    await begin('kn');
    FakeRecognition.now.interim('ದೋಣಿಯೊಳಗೆ ನೀರು ಬರುತ್ತಿದೆ');
    await wait(7_000);
    expect(ports.showEmergency).toHaveBeenCalled();
    expect(speech.said[0]).toMatchObject({ lang: 'en-IN', voice: heera.name });
    await wait(5 * SENTENCE_MS);
    expect(speech.words).toContain('1 5 5 4');
    expect(talk.view().state).toBe('paused');
  });

  it('says so when the language has no voice, and speaks English meanwhile', async () => {
    speech = pretendVoice(['en-IN']);
    reply = () => Promise.resolve(answer('തുറന്ന വാക്കുകൾ', { emergency: true, locale: 'ml' }));
    await begin('ml');
    FakeRecognition.now.final('വള്ളം മുങ്ങുന്നു');
    await wait(END_OF_SPEECH_MS + 15_000);
    expect(talk.view()).toMatchObject({ noVoice: 'ml', state: 'paused' });
    expect(talk.view().answer?.content).toContain('തുറന്ന');
    expect(speech.said.every(({ lang }) => lang === 'en-IN')).toBe(true);
  });

  it('keeps in view what it could not make out', async () => {
    await begin();
    const mic = FakeRecognition.now;
    // It ends without ever being certain of a word.
    mic.stop = () => mic.close();
    mic.interim('mudonga bully jokes');
    await wait(END_OF_SPEECH_MS + 400);
    expect(sent).toEqual([]);
    expect(talk.view().unsure).toBe('mudonga bully jokes');
  });

  it('lets a critical warning interrupt an ordinary answer, never the other way', async () => {
    reply = () => Promise.resolve(answer('One. Two. Three.'));
    await begin();
    await ask('How are the waves');
    speakText('Squall near your boat.', 'en', undefined, SPEECH_PRIORITY.critical);
    await wait(50);
    expect(speech.said.at(-1)?.text).toBe('Squall near your boat.');
    speakText('A line for later.', 'en');
    await wait(50);
    expect(speech.said.at(-1)?.text).toBe('Squall near your boat.');
    await wait(2 * SENTENCE_MS + 1_000);
    expect(speech.said.at(-1)?.text).toBe('A line for later.');
    expect(speech.said.find(({ text }) => text === 'Squall near your boat.')?.whole).toBe(true);
    await wait(SENTENCE_MS);
    expect(state()).toBe('listening');
    expect(speech).toMatchObject({ overlapped: false, heardItself: false });
  });

  it('says the answer again after a warning that broke into it', async () => {
    reply = () => Promise.resolve(answer('Do not go fishing today. The wind is strong.'));
    await begin();
    await ask('Can I go');
    await wait(100);
    speakText('Squall near your boat.', 'en', undefined, SPEECH_PRIORITY.critical);
    await wait(4 * SENTENCE_MS);
    expect(speech.said.map(({ text }) => text)).toEqual([
      'Do not go fishing today.',
      'Squall near your boat.',
      'Do not go fishing today.',
      'The wind is strong.',
    ]);
    expect(speech.overlapped || speech.heardItself).toBe(false);
    await wait(600);
    expect(state()).toBe('listening');
  });

  it('reads every warning, however soon the next one comes', async () => {
    const { critical, safety } = SPEECH_PRIORITY;
    speakText('Squall near your boat.', 'en', undefined, critical);
    await wait(100);
    speakText('High waves ahead.', 'en', undefined, safety);
    speakText('Strong wind ahead.', 'en', undefined, safety);
    speakText('Cyclone warning.', 'en', undefined, critical);
    await wait(5 * SENTENCE_MS);
    expect(speech.said.filter(({ whole }) => whole).map(({ text }) => text)).toEqual([
      'Squall near your boat.',
      'Cyclone warning.',
      'High waves ahead.',
      'Strong wind ahead.',
    ]);
  });

  it('says nothing once the conversation is over, however late the voice', async () => {
    reply = () => new Promise(() => undefined);
    speech.voices = [{ name: 'Google', lang: 'en-GB', localService: false }];
    await begin();
    await ask('How are the waves');
    speech.unreachable = ['Google'];
    await wait(4_800);
    talk.end();
    speech.unreachable = [];
    await wait(20_000);
    expect(speech.said).toEqual([]);
    expect(isSpeaking()).toBe(false);
  });

  it('does not cut off a rescue instruction for a warning', async () => {
    speakText('Call now.', 'en', undefined, SPEECH_PRIORITY.emergency);
    speakText('Squall.', 'en', undefined, SPEECH_PRIORITY.critical);
    await wait(2 * SENTENCE_MS + 200);
    expect(speech.said.map(({ text, whole }) => [text, whole])).toEqual([
      ['Call now.', true],
      ['Squall.', true],
    ]);
    expect(isSpeaking()).toBe(false);
    talk = new VoiceConversation({ ...ports, send: reply, emergencyWords: () => '' }, 'en');
  });
});

describe('said to the conversation itself', () => {
  it('repeats, goes back, slows down, shows the map, rests and ends without a request', async () => {
    await begin();
    await ask('First');
    await wait(SENTENCE_MS + 600);
    await ask('Second');
    await wait(SENTENCE_MS + 600);
    const last = () => speech.said.at(-1);

    await ask('Say it again');
    expect(last()?.text).toBe('About second');
    await wait(SENTENCE_MS + 600);
    await ask('Go back to the previous answer');
    expect(last()?.text).toBe('About first');
    await wait(SENTENCE_MS + 600);
    await ask('Speak slowly');
    await wait(2 * SENTENCE_MS + 600);
    await ask('Repeat that');
    expect(last()).toMatchObject({ text: 'About second' });
    expect(last()?.rate).toBeLessThan(1);
    await wait(SENTENCE_MS + 600);
    await ask('Show the map');
    expect(ports.showMap).toHaveBeenCalledOnce();
    await wait(SENTENCE_MS);
    expect(state()).toBe('listening');
    await ask('Stop listening');
    expect(state()).toBe('paused');
    talk.start();
    await wait(10);
    await ask('End conversation');
    expect(state()).toBe('ended');
    expect(sent).toEqual(['First', 'Second']);
  });

  it.each([
    ['repeat', ['Repeat that', 'फिर से बोलो', 'மறுபடியும் சொல்லுங்க', 'ಮತ್ತೆ ಹೇಳಿ', 'വീണ്ടും പറയൂ']],
    ['repeat', ['మళ్ళీ చెప్పండి', 'আবার বলুন', 'पुन्हा सांगा', 'ફરીથી બોલો', 'ପୁଣି କୁହନ୍ତୁ']],
    ['slower', ['Speak slowly', 'धीरे बोलो', 'மெதுவா பேசு', 'ನಿಧಾನವಾಗಿ ಹೇಳಿ', 'ધીમે બોલો']],
    ['pause', ['Stop listening', 'माइक बंद करो', 'மைக்கை நிறுத்து', 'ಮೈಕ್ ಆಫ್ ಮಾಡಿ', 'మైక్ ఆపు']],
    ['end', ['End conversation', 'बातचीत खत्म करो', 'உரையாடலை முடி', 'ಸಂಭಾಷಣೆ ಮುಗಿಸಿ']],
    ['map', ['Show the map', 'नक्शा दिखाओ', 'வரைபடத்தைக் காட்டு', 'ನಕ್ಷೆ ತೋರಿಸಿ', 'মানচিত্র দেখাও']],
    ['previous', ['Go back to the previous answer', 'पिछला जवाब', 'ಹಿಂದಿನ ಉತ್ತರ ಹೇಳಿ']],
  ])('knows "%s" in many languages', (command, sayings) => {
    for (const said of sayings) expect([said, voiceCommandIn(said)]).toEqual([said, command]);
  });

  it('takes no question about the sea for a command', () => {
    for (const question of [
      'Show me the second one',
      'Take me back to shore',
      'How are the waves again tomorrow',
      'Show the fishing zones near Malpe on the map',
      'Read the warnings again',
      'नक्शे पर मालपे दिखाओ',
      'ಮತ್ತೆ ನಾಳೆ ಗಾಳಿ ಹೇಗಿದೆ',
      'yes',
      'Malpe',
    ]) {
      expect([question, voiceCommandIn(question)]).toEqual([question, null]);
    }
  });
});

describe('the words of the panel', () => {
  it.each(SUPPORTED_LOCALES.map(({ code }) => code))('%s has every one', (code) => {
    for (const key of VOICE_KEYS) {
      const text = code === 'en' ? VOICE_EN[key] : VOICE_TRANSLATIONS[code]?.[key];
      expect([key, text?.trim()]).not.toEqual([key, undefined]);
      expect(uiText(code)(key, { lang: 'X' })).not.toMatch(/\{/);
      expect(/\{lang\}/.test(text ?? '')).toBe(/\{lang\}/.test(VOICE_EN[key]));
    }
  });
});
