/**
 * What can be said to the voice conversation itself: "say it again", "speak slowly",
 * "stop listening". Understood here on the phone, in ten languages, with no model and no
 * request. Only a sentence that is nothing but the command counts: "show the map" is one,
 * "show the fishing zones near Malpe on the map" is a question.
 *
 * The words of the nine Indian languages have not been reviewed by native speakers.
 */
export type VoiceCommand =
  | 'repeat'
  | 'previous'
  | 'slower'
  | 'normal'
  /** Close the microphone, stay in the conversation. */
  | 'pause'
  | 'end'
  | 'map';

/**
 * Every word of the sentence must belong to the command, and one of each group must be
 * there. Words are the beginnings of words: Indian languages add endings to them.
 */
interface Said {
  command: VoiceCommand;
  /** One word of each group has to be said. */
  need: ReadonlyArray<readonly string[]>;
  /** What may stand beside them. */
  may?: readonly string[];
}

const list = (words: string): string[] => words.split(' ');

const AGAIN = list(
  'फिर दोबारा दुबारा वापस पुन्हा परत আবার மறுபடி திரும்ப மீண்டும் இன்னொரு மறுமுறை మళ్ళీ మళ్లీ ఇంకోసారి మరోసారి വീണ്ടും ഒന്നുകൂടി ഒന്നൂടെ ಮತ್ತೆ ಮತ್ತೊಮ್ಮೆ ಇನ್ನೊಮ್ಮೆ ಪುನಃ ફરી ପୁଣି ପୁନର୍ବାର phir fir dobara punha parat abar marupadi thirumba meendum malli veendum matte innomme fari puni',
);
const SAY = list(
  'बोल कह बता सांग सुना বল শোনা சொல் பேசு கூறு చెప్ప మాట్లాడ പറ ಹೇಳ ಮಾತ ಮಾತಾ બોલ કહ કહો କୁହ କହ bol kaho batao sang bolo bolun sollu sol pesu cheppu cheppandi parayu para heli helu mathadi matadi bolje kuha',
);
const SLOW = list(
  'धीरे धीमे आहिस्ता हळू सावकाश আস্তে ধীরে மெதுவா மெல்ல నెమ్మది మెల్ల నిదాన പതുക്കെ പതിയെ സാവധാനം മെല്ലെ ನಿಧಾನ ಮೆಲ್ಲ ધીમે ધીરે ଧୀରେ dheere dhire halu aaste methuva nemmadi pathukke nidhana dhime',
);
const CLOSE = list(
  'बंद बन्द रोक रुक थांब বন্ধ থাম நிறுத்த ஆஃப் ఆపు ఆప ఆపండి నిలిపి നിർത്ത ഓഫ് ನಿಲ್ಲಿಸ ಆಫ್ બંધ રોક ବନ୍ଦ ରୋକ band bandh roko thamb bondho niruthu aapu nirthu nillisi',
);
const FINISH = list(
  'खत्म ख़त्म समाप्त बंद बन्द संपव थांब শেষ বন্ধ முடி நிறுத்த ముగించ ఆపు ఆపండి അവസാനിപ്പിക്ക നിർത്ത ಮುಗಿಸ ನಿಲ್ಲಿಸ બંધ પૂર ખતમ ଶେଷ ବନ୍ଦ',
);
const EAR = list(
  'सुन माइक माइक्रोफोन ऐक শোন মাইক கேட்ப மைக் வினవ వినడ మైక్ കേൾക്ക മൈക്ക് ಕೇಳ ಮೈಕ್ સાંભળ માઇક માઈક ଶୁଣ ମାଇକ mic mike',
);
const TALK = list(
  'बातचीत बात संवाद संभाषण बोलण কথা কথোপকথন আলাপ உரையாடல பேச்ச సంభాషణ మాటల സംഭാഷണ സംസാര ಸಂಭಾಷಣೆ ಮಾತು ಮಾತುಕತೆ વાતચીત વાત କଥାବାର୍ତ୍ତା କଥା',
);
const MAP = list(
  'नक्शा नक़्शा नक्शे मैप नकाशा মানচিত্র ম্যাপ வரைபட மேப் మ్యాప్ పటం పటాన్ని മാപ്പ് ഭൂപട ನಕ್ಷೆ ನಕ್ಷೆಯ ಮ್ಯಾಪ್ નકશો નકશા મેપ ମାନଚିତ୍ର ମ୍ୟାପ naksha nakshe nakasha map',
);
const SHOW = list(
  'दिखा दाखव দেখা காட்ட காண்பி చూపించ చూపు കാണിക്ക ತೋರಿಸ બતાવ દેખાડ ଦେଖା dikhao dikha dakhva dekhao kaattu chupinchu kaanikku thorisi torisi batavo',
);
const EARLIER = list(
  'पिछल पहले मागच आधीच আগের முந்தைய முந்தின మునుపటి ముందటి ഇതിനു മുമ്പത്തെ ಹಿಂದಿನ પાછલ અગાઉ આગળ ପୂର୍ବ ଆଗ pichla pichhla magche ager munthaiya munupati mumbathe hindina pachhlo',
);
const ANSWER = list(
  'जवाब उत्तर উত্তর জবাব பதில் సమాధాన జవాబు ഉത്തര മറുപടി ಉತ್ತರ જવાબ ઉત્તર ଉତ୍ତର ଜବାବ jawab uttar uttara bathil javab javabu',
);
/** Little words around a command, in any of the languages. */
const SMALL = list(
  'से एक बार और वही तो ज़रा जरा करो करें कर कीजिए दो दीजिए ना जी वाला वाली मुझे का की को एकदा करा द्या मला ते কর করুন করো একবার আর দাও দিন আমাকে টা ஒரு முறை ஒருமுறை பண்ணு செய் பண்ணுங்க எனக்கு அதை கொஞ்சம் చేయి చేయండి ఒకసారి కొంచెం నాకు దాన్ని ഒന്ന് കൂടി ചെയ്യ അത് എനിക്ക് ಒಮ್ಮೆ ಮಾಡಿ ಸ್ವಲ್ಪ ಅದನ್ನು ನನಗೆ કરો એક વાર મને તે થોડું ନି ଥରେ ଆଉ କର କରନ୍ତୁ ମୋତେ se ek baar aur karo kar do madi pannu cheyyi oru murai',
);

const COMMANDS: readonly Said[] = [
  { command: 'previous', need: [EARLIER, ANSWER], may: [...SAY, ...AGAIN, ...SMALL] },
  { command: 'repeat', need: [AGAIN], may: [...SAY, ...ANSWER, ...SMALL] },
  { command: 'slower', need: [SLOW], may: [...SAY, ...SLOW, ...SMALL] },
  { command: 'pause', need: [EAR, CLOSE], may: SMALL },
  { command: 'end', need: [TALK, FINISH], may: SMALL },
  { command: 'map', need: [MAP, SHOW], may: SMALL },
];

const ENGLISH: ReadonlyArray<readonly [VoiceCommand, RegExp]> = [
  [
    'previous',
    /^((go|take me) back( to)?|repeat|read|say|tell me|play|what was)?( me)? ?(the |your )?(previous|earlier|last but one) (answer|one|reply)( again)?$|^go back( one)?$/,
  ],
  [
    'repeat',
    /^((can|could|will|would) you )?((please )?(repeat|say|tell me|read|speak)( (that|it|this|the answer|the last answer|your answer|what you said))?( again| once more| one more time)?|(say|tell|read) (that|it) again|once more|again|come again|pardon|what did you say|repeat (the )?last answer)$/,
  ],
  [
    'slower',
    /^((can|could|will|would) you )?(please )?(speak|talk|say it|read)( a (little|bit))?( more)? (slow|slowly|slower)( down)?$|^(slow down|slower|slowly)$/,
  ],
  [
    'normal',
    /^(speak|talk|read)( a (little|bit))?( more)? (faster|quickly|quicker|normally|normal|at (a )?normal speed)$|^(normal speed|faster)$/,
  ],
  [
    'pause',
    /^(stop listening|(turn|switch) off (the |your )?(mic|mike|microphone)|(pause|mute|stop|close) (the |your )?(mic|mike|microphone|listening)|(mic|microphone) off|pause|wait|hold on)$/,
  ],
  [
    'end',
    /^((end|stop|close|finish|exit|quit)( the| this)? (conversation|chat|talking|call|voice( mode| conversation| chat)?)|(good ?)?bye( bye)?|that'?s (all|it)( for now)?|i'?m done|(thank you|thanks)( very much)?,? (bye|goodbye|that'?s all)|stop|exit)$/,
  ],
  [
    'map',
    /^(show|open|see|go to|take me to)( me| us)?( the| my)? map$|^(show|put|see)( me)? (it|that|this|them|those|that one|this one) on (the|my|a) map$|^(back to the map|map please|the map)$/,
  ],
];

const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}' ]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

const begins = (word: string, stems: readonly string[]): boolean =>
  stems.some((stem) => (/^[a-z]/.test(stem) ? word === stem : word.startsWith(stem)));

/** Longer than this is a question, whatever is in it. */
const MAX_WORDS = 7;

export function voiceCommandIn(text: string): VoiceCommand | null {
  const words = wordsOf(text);
  if (words.length === 0 || words.length > MAX_WORDS) return null;
  const english = words
    .join(' ')
    .replace(/^(ok|okay|please|now) | (please|now|da|yaar|bhai)$/g, '');
  const said = ENGLISH.find(([, pattern]) => pattern.test(english));
  if (said) return said[0];
  return (
    COMMANDS.find(
      ({ need, may = [] }) =>
        need.every((group) => words.some((word) => begins(word, group))) &&
        words.every((word) => need.some((group) => begins(word, group)) || begins(word, may)),
    )?.command ?? null
  );
}
