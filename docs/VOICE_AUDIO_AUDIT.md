# Voice and audio audit (Phase 8V.2)

Done on 24 December 2026 on one Windows 11 PC (Intel i5-12500H), with Chrome 159 and Edge 159. Nothing in the
app was changed, and no voice was added or replaced.

**Nobody has listened yet.** Every figure here was measured by a program. How human a voice sounds, and whether a
word is said properly, is decided by a person on the [listening page](audio-audit/index.html).

## In short

- **Edge has a natural voice for nine of our ten languages.** Only Odia is missing. Chrome has English and Hindi.
- **Mithi Tiny covers all ten**, is free and works without internet. It is worth hearing for Odia. It is not ready
  to go into the app: it cannot say the letter ಳ / ள / ళ / ള / ळ, and needs Python and nearly 1 GB of memory.
- **Listening works better in Edge than in Chrome**, and only Edge can write Odia.
- **One safety gap was found**, and mostly closed in Phase 8V.2.1: some spoken calls for help did not bring up the
  rescue numbers. Some still do not, above all in noise and in Odia. See [Calls for help](#calls-for-help).

## Comparison

"Machine check" is how much of Mithi's speech a browser's recogniser wrote down again (Charvi / Satvik, letters in
common). It shows that the words can be made out, not that they sound good. Browser voices cannot be recorded by a
page, so they have no such figure.

| Language  | Chrome voice | Edge voice                | Mithi Tiny | First sound, browser     | Mithi machine check | Works offline | What remains                                                     |
| --------- | ------------ | ------------------------- | ---------- | ------------------------ | ------------------- | ------------- | ---------------------------------------------------------------- |
| English   | Google UK    | Neerja (natural)          | yes        | Chrome 0.3 s, Edge 0.2 s | 86% / 86%           | Windows voice | Google's voice sometimes loads late                              |
| Hindi     | Google हिन्दी | Swara, Madhur (natural)   | yes        | Chrome 0.5 s, Edge 0.2 s | 91% / 93%           | no            | no offline voice                                                 |
| Kannada   | **none**     | Sapna, Gagan (natural)    | yes        | Edge 0.3 s               | 91% / 93%           | no            | Mithi says ಳ as ಲ                                                |
| Tamil     | **none**     | Pallavi, Valluvar         | yes        | Edge 0.4 s               | 93% / 94%           | no            | Mithi says ள as ல                                                |
| Telugu    | **none**     | Shruti, Mohan (natural)   | yes        | Edge 0.2 s               | 92% / 90%           | no            | Mithi says ళ as ల                                                |
| Malayalam | **none**     | Sobhana, Midhun (natural) | yes        | Edge 0.4 s               | 89% / 90%           | no            | Mithi says ള as ല, and may break a word at ഴ                     |
| Marathi   | **none**     | Aarohi, Manohar (natural) | yes        | Edge 0.3 s               | 94% / 93%           | no            | Mithi says ळ as ल                                                |
| Gujarati  | **none**     | Dhwani, Niranjan          | yes        | Edge 0.2 s               | 93% / 93%           | no            | Edge's voice is the slowest speaker; Mithi may break a word at ળ |
| Bengali   | **none**     | Tanishaa, Bashkar         | yes        | Edge 0.3 s               | 87% / 88%           | no            | Mithi may break a word at ড়                                      |
| Odia      | **none**     | **none**                  | yes        | nothing to play          | 92% / 88% (Edge)    | no            | no browser voice at all; Mithi says ଳ as ଲ                       |

**Pronunciation and naturalness are left blank on purpose** until the listening marks are in. "Natural" in Edge's
voice names is Microsoft's own word.

## Recommendation for each language

| Language                                                      | Now                                         | After listening                                              |
| ------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------ |
| English, Hindi                                                | keep the browser voices (Chrome and Edge)   | nothing to add                                               |
| Kannada, Tamil, Telugu, Malayalam, Marathi, Gujarati, Bengali | keep Edge's voices; tell people to use Edge | Mithi only for browsers without a voice, if it sounds right  |
| Odia                                                          | text only, as now                           | the one language where Mithi fills a real gap: hear it first |

## The engines in use

| Job       | Engine                                                                                        | Code                                       |
| --------- | --------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Listening | the browser's `SpeechRecognition`. Chrome uses Google's online service, Edge uses Microsoft's | `frontend/src/lib/listening.ts`            |
| Speaking  | the browser's `speechSynthesis`. "Natural" first, then Google's, then the device's own voice  | `frontend/src/lib/speech.ts` (`pickVoice`) |
| Wording   | our own code, no model: markdown out, units and times into words                              | `frontend/src/lib/spokenText.ts`           |

`hooks/useVoiceInput.ts` (dictation) is still in the code, but no screen uses it.

## Browser voices

Chrome lists 27 voices and Edge 329. Only 8 are on the device, and all of those are English. Six identical
sentences were played in each language at normal speed and volume 0.

| Browser, language | First sound: middle / longest | Six sentences take | Mithi (Charvi / Satvik) |
| ----------------- | ----------------------------- | ------------------ | ----------------------- |
| Chrome English    | 0.31 / 0.73 s                 | 34.6 s             | 37.0 / 34.9 s           |
| Chrome Hindi      | 0.47 / 1.32 s                 | 38.1 s             | 40.8 / 38.5 s           |
| Edge English      | 0.22 / 0.86 s                 | 45.2 s             | 37.0 / 34.9 s           |
| Edge Hindi        | 0.22 / 0.78 s                 | 52.3 s             | 40.8 / 38.5 s           |
| Edge Kannada      | 0.29 / 0.33 s                 | 47.8 s             | 46.0 / 44.3 s           |
| Edge Tamil        | 0.43 / 0.94 s                 | 45.4 s             | 43.2 / 41.7 s           |
| Edge Telugu       | 0.20 / 0.80 s                 | 49.0 s             | 47.4 / 44.4 s           |
| Edge Malayalam    | 0.45 / 0.47 s                 | 45.4 s             | 45.7 / 43.1 s           |
| Edge Marathi      | 0.33 / 0.95 s                 | 54.4 s             | 44.1 / 42.0 s           |
| Edge Gujarati     | 0.18 / 0.72 s                 | 60.0 s             | 42.7 / 40.7 s           |
| Edge Bengali      | 0.35 / 0.47 s                 | 48.0 s             | 43.9 / 41.1 s           |

The app speaks at 1.1 times normal speed. Google's voices sometimes appear in Chrome only after several seconds, so
a first answer can be read by the older Windows voice.

## Mithi Tiny

Model: <https://huggingface.co/Oomni/mithi-tiny>. It was run in a folder of its own outside the project.

| Question      | Answer                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| Size          | 9.9 MB of weights, about 25 MB for the whole download; the Python packages around it are far larger          |
| Licence       | Apache-2.0. It needs eSpeak NG (GPL-3.0) and phonemizer-fork (GPL-3.0), to be looked at before it is shipped |
| Languages     | 11, all ten of ours among them; two voices, Charvi and Satvik                                                |
| Needs         | Python 3.10 or later, PyTorch, transformers, spaCy, eSpeak NG. No graphics card                              |
| Offline       | yes; it never tried to reach the network                                                                     |
| Start         | 13 to 19 s to load the packages, 0.5 to 1.4 s for the model                                                  |
| Memory        | about 445 MB once loaded, 770 to 985 MB at most                                                              |
| Speed         | with 4 processor threads, half as long as the speech lasts; with 1 thread, longer than the speech itself     |
| First sound   | only when the whole sentence is made: about 1.5 to 3.2 s for a sentence, against 0.2 to 0.5 s for a browser  |
| Its own notes | the author gives no listening scores, and says that the tone is flatter and some names are said wrongly      |

What its code and output show:

- **A missing letter.** It has no sound for ಳ, ள, ళ, ള, ळ and ଳ, and says a plain "l". ಗಾಳಿ (wind) becomes ಗಾಲಿ
  (wheel), and ಮಂಗಳೂರು becomes ಮಂಗಲೂರು. In our Kannada sentences this happens 11 times.
- **Numbers are right**: 0.8, 35, 5:30, and 1554 and 112 digit by digit.
- **INCOIS** is said as one word, "in-koyz".
- **A name in English letters inside an Indian sentence** is said with an American accent. Chrome heard
  "Mangaluru" in the Kannada sentence as ಬೆಂಗಳೂರು.
- **Odia** can be made out well: Edge wrote back nearly every word, with 1554 and 112.

To use it, the app would need a Python service, which the project has avoided so far, on a machine with about 1 GB
free. Its page also has a version that runs in the browser; that was not tested.

## Listening

23 questions, spoken by Mithi, were given to each browser's real recogniser. The question counts as understood when
the app's own rules read the same topic and day from what was heard as from the typed words. The background noise is
computer-made. It is not a boat.

| How it was said         | Chrome | Edge  |
| ----------------------- | ------ | ----- |
| Normal                  | 17/23  | 20/23 |
| Fast (1.4 times)        | 10/23  | –     |
| One-second pause inside | 18/23  | –     |
| Two-second pause inside | 17/23  | –     |
| Light noise (10 dB)     | 11/23  | –     |
| Strong noise (5 dB)     | 11/23  | 17/23 |
| Noise as loud as speech | 11/23  | –     |

"–" was not run. The last words arrive about 1.2 s after the voice stops in Chrome and 0.9 s in Edge. In Edge, 11 of
80 clips needed a second try, with four windows open at once.

What goes wrong:

- **Place names.** Chrome wrote Mangaluru as "Bengaluru", Kavaratti as "Kerala tea" and shore as "sure". Edge wrote
  "Mangalore" and "Cavarati". Both wrote Dhanushkodi as "Danish Kodi" or "Danish Cody".
- **English words in Kannada or Tamil** come back in the local script (ವೇವ್ಸ್, விண்ட் ஸ்பீட்), which our rules do not know.
- **Informal words** such as ಹೋಗ್ಬೋದಾ and போலாமா were heard properly.
- **Odia:** Chrome writes English nonsense ("Mangalore dinosaur"). Edge writes Odia.

Ten misheard sentences were then asked in the app. Nine were safe: it asked which place was meant, or still
answered for the right one. **One was wrong:** "How far is the border from Danish Kodi" was answered for Kodi, a
village in Karnataka.

### Calls for help

**What the audit found (Phase 8V.2).** 17 calls for help in ten languages, computer-made voices. The old rules were
lists of phrases: a sentence worded, joined or misspelt another way fell through, even when typed.

**What was changed (Phase 8V.2.1).** `packages/shared/src/emergency.ts` looks for what is happening (a boat, water,
coming in) and not for sentences. When it is not sure, the rescue numbers come up first and one question follows:
"Is someone in danger right now?" No sound was changed, no voice was added.

The rescue numbers are shown for:

| Calls                              | Rules                    | Typed | Chrome, normal | Chrome, strong noise | Edge, normal | Edge, strong noise |
| ---------------------------------- | ------------------------ | ----- | -------------- | -------------------- | ------------ | ------------------ |
| The 17 of the audit                | before                   | 16/17 | 14/17          | 8/17                 | 13/17        | 11/17              |
| The 17 of the audit                | after                    | 17/17 | 16/17          | 12/17                | 16/17        | 14/17              |
| **22 new ones, never seen before** | **after, first attempt** | 22/22 | **16/22**      | **11/22**            | **20/22**    | **11/22**          |
| The same 22                        | after learning from them | 22/22 | 20/22          | 17/22                | 21/22        | 15/22              |

**The third row is the fair one.** In the others the rules had been written after reading what the browsers wrote.
It says that a call in strong noise may be missed every second time. That is why the SOS button is on the voice
panel, and why words that were not understood stay on the screen.

By language, all 39 calls together, after the change (Chrome / Edge):

| Language  | Typed forms in the tests | Spoken, normal | Spoken, strong noise | What remains                                 |
| --------- | ------------------------ | -------------- | -------------------- | -------------------------------------------- |
| English   | 44                       | 7/7, 7/7       | 6/7, 7/7             | Chrome writes "thinking", "feeling", "file"  |
| Hindi     | 27                       | 4/4, 3/4       | 4/4, 4/4             | Edge once wrote nothing at all               |
| Marathi   | 20                       | 3/3, 3/3       | 3/3, 3/3             |                                              |
| Bengali   | 20                       | 3/3, 3/3       | 2/3, 3/3             |                                              |
| Tamil     | 22                       | 4/4, 4/4       | 4/4, 3/4             |                                              |
| Telugu    | 20                       | 3/3, 3/3       | 3/3, 3/3             |                                              |
| Malayalam | 20                       | 3/3, 3/3       | 1/3, 0/3             | weak in noise                                |
| Kannada   | 37                       | 6/6, 6/6       | 4/6, 4/6             | weak in noise                                |
| Gujarati  | 20                       | 3/3, 3/3       | 2/3, 1/3             | weak in noise                                |
| Odia      | 20                       | **0/3**, 2/3   | 0/3, 1/3             | Chrome cannot write Odia: use the SOS button |

- ದೋಣಿಯೊಳಗೆ ನೀರು ಬರುತ್ತಿದೆ, ಸಹಾಯ ಮಾಡಿ ("water is coming into the boat, help") is recognised, typed and spoken.
- "My boat is **thinking**" brings up the numbers and the question. "I am thinking of going fishing" does not.
- The voices were made by a computer and the noise too. No person has called for help into a real phone on a real
  boat, and no figure here says how often that would work.

### How fast, and in which browser

Measured in the built app with a **simulated** microphone and real voices at volume 0, on this one PC. Pictures:
[screenshots/phase-8v2-1](screenshots/phase-8v2-1/), all marked TEST. Nobody was called.

| What                                              | Time                                                                                                                                                        |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typed: numbers on the screen                      | 0.05–0.12 s after Enter, with our server held back for 6 s                                                                                                  |
| Spoken: numbers on the screen                     | 1.1 s after the first word in Kannada and Tamil, 1.6–2.4 s for longer English and Hindi sentences: as soon as the danger is heard, before the sentence ends |
| Voice after the numbers, English                  | 0.7 s on a quiet PC (the device's own voice)                                                                                                                |
| Voice after the numbers, Kannada, Tamil and Hindi | 3–6 s, because these voices come from the internet; the next sentence follows in 0.4 s                                                                      |

- 16 runs, all passed in the end; not every case in every combination. Chrome 390 × 844: typed with GPS refused and
  at sea, spoken, in doubt, offline. Chrome 1366 × 768: spoken, in doubt. Edge 390 × 844: typed, spoken, in doubt.
  Edge 1366 × 768: typed, spoken. English, Hindi, Kannada and Tamil.
- Once Google's Hindi voice never came and nothing was said. Now the two numbers are said in English after 6 s.
- Without a connection a phone in Bengaluru had its position in the banner, marked "only if the phone is on the
  boat". It is now left out when the phone is well inside the land.

### To be checked by native speakers

We wrote these words ourselves. A wrong one can miss a call for help, so please correct them.

- **All of `CALLS`** in `backend/tests/fixtures/emergencies.ts`, in every language but English: is this what a
  fisherman would really shout? What would he say instead?
- **Least sure:** the words for drifting (भरकटली, ভেসে যাচ্ছে, அடித்துச் செல்லப்படுகிறது, కొట్టుకుపోతోంది, ഒഴുകിപ്പോകുന്നു,
  ಕೊಚ್ಚಿ ಹೋಗುತ್ತಿದೆ, તણાઈ, ଭାସି ଯାଉଛି), for a hole in the boat (भोक, ফুটো, ஓட்டை, రంధ్రం, ചോർച്ച, ತೂತು, કાણું, କଣା), for
  losing the way (ହୁଡ଼ିଛୁ, चुकलो), and "somebody come" (`SOMEBODY_COME` in `emergency.ts`).
- **The Latin spellings** of every language: "doni mulugtide", "padagu moozhgudhu", "danga budi jauchhi" and the rest.
- **What the app says:** `em_call`, `em_radio`, `em_ask`, `em_yes`, `em_no`, `em_safe`, `em_guide` in
  `packages/shared/src/routeText.ts`.

## The conversation

Played in the built app with a **simulated** microphone and real voices at volume 0: ten flows in English, Hindi,
Kannada and Tamil, at phone and desktop size. All ten passed.

| Checked                                                     | Result                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------ |
| One tap to start; no microphone before the tap              | yes                                                          |
| Spoken answer, then listening again by itself               | yes, 0.4 s after the voice ends                              |
| Stop, repeat, interrupt                                     | yes, with a tap; not by speaking over it                     |
| A call for help goes first                                  | numbers on screen in 1.3 to 2.4 s, with the server held back |
| Changing the language keeps the chat and asks nothing       | yes                                                          |
| Never two microphones, never two voices, never hears itself | yes                                                          |
| One question sent once                                      | yes                                                          |
| What is said is the answer in the chat                      | yes, in the app's shortened wording                          |

**Seven minutes without a break** (Edge, Kannada, normal speed): 13 questions in 7.1 minutes, each sent once. The
answer came in 0.2 s (3.1 s at most, from a local server and simulated sources) and the voice 0.3 s later (2.1 s at
most). Page memory stayed between 10 and 16 MB, and the browser used 38% of one processor core.

Spoken answers lasted 18 to 44 seconds. "ಯಾಕೆ?" (why?) took 44 s, which is long to listen to on a boat.

## Offline and privacy

- **Offline**, only English can be spoken, by the Windows voices, and nothing can be listened to. Chrome offers an
  English and a Hindi pack for listening offline, and Edge an English one. They were not installed.
- The saved trip still opens offline, and listening stops with the reason on screen.
- Our code does not record, store or send sound. **The browser does send it** to Google (Chrome) or Microsoft
  (Edge) to be written down, and the text to be spoken by an online voice. The voice panel says so for listening.
- The microphone opens only from a tap. It closes on End, on a hidden page and after 45 s of silence.
- No real microphone was used in this audit. Every sound was made by a computer.

## What was not tested

- A real person's voice, a loudspeaker, a phone, a real boat's noise.
- How any voice sounds. That is for the listening page.
- Edge with fast speech, pauses, and the other noise levels.

## Listening page

Open [docs/audio-audit/index.html](audio-audit/index.html) once in Edge and once in Chrome, because each plays its
own voices. Choose a language, play the same sentence in each voice, and give marks from 1 to 5. The marks stay in
that browser. **Copy all my marks** puts them on the clipboard.

The Mithi samples are files made on this PC (`docs/audio-audit/mithi`, 120 files, 7.6 MB). The browser voices are
played live and were not recorded.
