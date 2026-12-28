import type { Aspect, LimitTopic, QuestionKind } from '../index';

import { hasNativeWord } from './vocabulary';

/**
 * What kind of answer a question wants, read apart from what it is about.
 *
 * "When should I fish?" and "where should I fish?" share every topic word, and
 * once got the same list of zones. A kind is one small set of question words per
 * language, so a new way of asking is covered for every topic at once. The words
 * are the ones fishermen type, in ten languages, their own script or Latin letters.
 */

interface Words {
  latin: RegExp;
  native: readonly string[];
}
const says = (text: string, { latin, native }: Words): boolean =>
  latin.test(text) || hasNativeWord(text, native);

/** "When" that asks, not "warn me when…" or "what happens when…". */
const WHEN: Words = {
  latin:
    /(^|[.?!,]\s*|\b(and|so|then|tell me|about|know|exactly) )(when('s|s)?|how soon)\b(?! (i|we) (come|get|am|are|reach)\b)|\b(what|which|at what|wat) (is )?(the )?(time|hour)\b|\b(best|good|right|ideal|better|safest|calmest) (time|hour|slot|part of the day)\b|\b(which|what) part of (the day|the morning|the afternoon|today|tomorrow)\b|\b(ya+va+ga(lu)?|ya+va? (time|hottu|samaya)|eppo|eppa|eppozhu|eppol|eppothu|eppudu|epudu|[ey]e? (time|samayam)|kab|kis (time|samay|waqt)|kaun ?s[ae] (time|samay|waqt)|(eth|ethu) samayath?u?|kitne baje|kadhi|kevha|kenvha|kyare|kakhon|kokhon|kobe|kebe|kete ?bele|eshtu gantege|ethra manikku|ethana(i)? manikku|(endha|entha|enna) (neram|time))\b/,
  native: [
    'कब',
    'कितने बजे',
    'किस समय',
    'किस वक्त',
    'किस वक़्त',
    'सही समय',
    'अच्छा समय',
    'सही वक्त',
    'अच्छा वक्त',
    'कौन सा समय',
    'कधी',
    'कोणती वेळ',
    'कोणत्या वेळ',
    'योग्य वेळ',
    'चांगली वेळ',
    'केव्हा',
    'किती वाजता',
    'কখন',
    'কোন সময়',
    'কোন সময়টা',
    'কবে',
    'কয়টায়',
    'কটার সময়',
    'কটায়',
    'எப்போ',
    'எப்பொழுது',
    'எப்ப ',
    'எந்த நேர',
    'எத்தனை மணிக்கு',
    'ఎప్పుడ',
    'ఎన్ని గంటలకు',
    'ఏ సమయ',
    'എപ്പോ',
    'എപ്പൊ',
    'ഏത് സമയ',
    'എത്ര മണിക്ക്',
    'ಯಾವಾಗ',
    'ಎಷ್ಟು ಗಂಟೆಗೆ',
    'ಯಾವ ಸಮಯ',
    'ಯಾವ ಹೊತ್ತ',
    'ಯಾವ ಟೈಮ್',
    'ક્યારે',
    'કેટલા વાગ',
    'કયા સમય',
    'କେବେ',
    'କେତେବେଳେ',
    'କେଉଁ ସମୟ',
  ],
};
const HOW_LONG: Words = {
  latin:
    /\b(how (long|much time|many (hours|hrs|minutes|mins|days))|travel(l?ing)? time)\b|\b(ye?shtu|eshtu) (time|hottu|samaya|gante|ghante)\b|\b(evlo|evvalavu|evalavu) (neram|nerom|time)\b|\bethana(i)? mani neram\b|\bkitn[aei] (time|samay|der|ghante|waqt)\b|\bkiti (vel|time|taas|tas)\b|\b(entha|enta) (sepu|time|samayam)\b|\b(ethra|etra) (neram|samayam|time)\b|\bketl[oai] (samay|time|vaar|kalak)\b|\bkoto ?(kkhon|khon|somoy|time)\b|\bkete (samaya|time|ghanta)\b/,
  native: [
    'कितना समय',
    'कितना टाइम',
    'कितना वक्त',
    'कितनी देर',
    'कितने घंट',
    'किती वेळ',
    'किती तास',
    'কতক্ষণ',
    'কত সময়',
    'কত ঘণ্ট',
    'எவ்வளவு நேர',
    'எத்தனை மணி நேர',
    'ఎంత సమయ',
    'ఎంతసేప',
    'ఎంత సేప',
    'ఎన్ని గంటలు',
    'എത്ര സമയ',
    'എത്ര നേര',
    'എത്ര മണിക്കൂ',
    'ಎಷ್ಟು ಸಮಯ',
    'ಎಷ್ಟು ಹೊತ್ತ',
    'ಎಷ್ಟು ಟೈಮ್',
    'ಎಷ್ಟು ಗಂಟೆ ಬೇಕ',
    'કેટલો સમય',
    'કેટલી વાર',
    'કેટલા કલાક',
    'କେତେ ସମୟ',
    'କେତେ ଘଣ୍ଟ',
  ],
};
const HOW_FAR: Words = {
  latin:
    /\bhow far\b|\bdistance\b|\b(ye?shtu|eshtu) (doora|dura|dooora|km)\b|\b(evlo|evvalavu) (dooram|duram|thooram|thuram)\b|\bkitn[ai] (door|dur|doori|duri|km)\b|\bkiti (lamb|dur|door|antar)\b|\b(entha|enta|ethra|etra) (dooram|duram)\b|\bketl[uoe] (dur|door)\b|\bkoto dur\b|\bkete dura\b/,
  native: [
    'कितनी दूर',
    'कितना दूर',
    'कितने दूर',
    'किती लांब',
    'किती दूर',
    'কত দূর',
    'எவ்வளவு தூர',
    'ఎంత దూర',
    'എത്ര ദൂര',
    'ಎಷ್ಟು ದೂರ',
    'કેટલું દૂર',
    'કેટલે દૂર',
    'કેટલા દૂર',
    'କେତେ ଦୂର',
  ],
};
const WHY: Words = {
  latin:
    /\b(what('s| is| was)? (stopping|preventing|keeping|holding|blocking)|why|reason|how come|yaake|yake|yaak|kyon|kyun|kyu|kyo|enduku|enthukondu|enthuk?ond|keno|kahinki|en da|yen|yaen|ka barr?e)\b/,
  native: [
    'क्यों',
    'क्यूँ',
    'क्यूं',
    'किसलिए',
    'का बर',
    'कशामुळे',
    'कशासाठी',
    'কেন',
    'ஏன்',
    'எதனால்',
    'ఎందుక',
    'എന്തുകൊണ്ട',
    'എന്താ കാരണ',
    'ಏಕೆ',
    'ಯಾಕೆ',
    'ಯಾಕ',
    'કેમ',
    'શા માટે',
    'କାହିଁକି',
  ],
};
const WHAT_IF: Words = {
  latin: /\b(what (happens )?if|what about if|suppose|if i (leave|go|start|wait))\b/,
  native: ['अगर', 'जर', 'যদি', 'ஒருவேளை', 'ఒకవేళ', 'ಒಂದು ವೇಳೆ', 'જો ', 'ଯଦି'],
};
/** The way back, in the words of a question about its time. */
const RETURNS: Words = {
  latin:
    /\b(return|(come|get|go|head|be|turn|reach|sail) (back|home)|back (home|to (shore|harbou?r|port|land))|thirumb\w*|wapas|vapas|waapas|vaapas|tirigi|thirich\w*|marali|vaapasu|parat|pachh?[aoiu]|fir(te|bo)|pheri\w*)\b/,
  native: [
    'वापस',
    'वापिस',
    'लौट',
    'परत',
    'ফির',
    'திரும்ப',
    'తిరిగి',
    'తిరిగ',
    'തിരിച്ച',
    'മടങ്ങ',
    'ವಾಪಸ',
    'ಹಿಂತಿರುಗ',
    'ಮರಳಿ',
    'પાછ',
    'ଫେରି',
  ],
};
const STAYS: Words = {
  latin:
    /\b(stay|remain|keep fishing|continue|carry on|fish|be out)\b.*\b(until|till|upto|up to)\b|\bhow long (can|could|may|should) (i|we) (stay|fish|be|remain)\b|\b(latest|longest)\b.*\b(stay|remain|fish|be out)\b|\b(till|until|up ?to) (what time|when)\b|\b(finish|complete|be done)\b.*\bbefore\b/,
  native: ['तक रुक', 'पर्यंत थांब', 'পর্যন্ত থাক', 'வரை இருக்க', 'వరకు ఉండ', 'വരെ നിൽക്ക', 'ವರೆಗೆ ಇರ'],
};
/** Getting stronger, or easing: a question about where the weather is heading. */
const TREND: Words = {
  latin:
    /\b(increases?|decreases?|reduces?|rises?|drops?|eases?|settles?|changes?|pick up|die down|calm down|slow down|(get|become|turn) (stronger|weaker|worse|better|calmer|rougher|rough|calm)|(jaasti|jasti|kadime) (agutta|aagutta|aguta)|kam (hog[ia]|hoga)|badh ?eg[ia]|tez hog[ia]|kuraiyum\w*|adhigamagum\w*|taggutund\w*|perugutund\w*|kurayum\w*|koodum\w*)\b/,
  native: [
    'बढ़ेग',
    'कम होग',
    'थमेग',
    'वाढेल',
    'কমবে',
    'বাড়বে',
    'குறையும',
    'அதிகரிக்கும',
    'తగ్గుతుంద',
    'పెరుగుతుంద',
    'കുറയു',
    'കൂടു',
    'ಕಡಿಮೆಯಾಗ',
    'ಜಾಸ್ತಿಯಾಗ',
    'ಹೆಚ್ಚಾಗ',
    'ઘટશે',
    'વધશે',
    'କମିବ',
    'ବଢ଼ିବ',
  ],
};

const ASPECT_WORDS: ReadonlyArray<readonly [Aspect, Words]> = [
  [
    'windDirection',
    {
      latin:
        /\bwinds? direction\b|\bdirection (of|is) the wind\b|\b(which|what) (direction|side)\b.*\bwind\b|\bwind\b.*\b(direction|coming from|blowing from)\b/,
      native: [
        'हवा की दिशा',
        'हवा किस दिशा',
        'वाऱ्याची दिशा',
        'বাতাসের দিক',
        'காற்றின் திசை',
        'గాలి దిశ',
        'കാറ്റിന്റെ ദിശ',
        'ಗಾಳಿಯ ದಿಕ್ಕ',
        'ಗಾಳಿ ದಿಕ್ಕ',
        'પવનની દિશા',
        'ପବନର ଦିଗ',
      ],
    },
  ],
  ['gusts', { latin: /\bgust(s|y)?\b/, native: ['झोंक', 'झोत', 'দমকা', 'వడిగాలి'] }],
  [
    'visibility',
    {
      latin: /\b(visibility|fog|foggy|mist|haze)\b/,
      native: ['कोहरा', 'धुंध', 'धुके', 'কুয়াশা', 'மூடுபனி', 'పొగమంచు', 'മൂടൽമഞ്ഞ്', 'ಮಂಜು', 'ધુમ્મસ', 'କୁହୁଡ଼ି'],
    },
  ],
  [
    'rain',
    {
      latin:
        /\b(rain\w*|showers?|drizzle|male|baarish|barish|mazhai|mazha|varsham|vaana|paus|brishti|varsad)\b/,
      native: ['ಮಳೆ', 'बारिश', 'वर्षा', 'पाऊस', 'বৃষ্টি', 'மழை', 'వర్షం', 'వాన', 'മഴ', 'વરસાદ', 'ବର୍ଷା'],
    },
  ],
  ['swell', { latin: /\bswells?\b/, native: [] }],
  [
    'current',
    {
      latin:
        /\b(sea|ocean|water|tidal) currents?\b|\b(strong|fast|speed of) (is )?(the )?currents?\b|\bcurrents? (strong|speed|fast|like|now|today|near)\b|\bcurrents\b/,
      native: [
        'समुद्री धारा',
        'पानी का बहाव',
        'நீரோட்ட',
        'ప్రవాహ',
        'ഒഴുക്ക',
        'ನೀರಿನ ಹರಿವ',
        'સમુદ્રી પ્રવાહ',
        'স্রোত',
        'ସ୍ରୋତ',
        'प्रवाह',
      ],
    },
  ],
  [
    'waves',
    {
      latin: /\b(waves?|alai|alaigal|alegalu|ale|lehar|lahar|laharen|tirakal|thira)\b/,
      native: ['लहर', 'लाट', 'ঢেউ', 'મોજ', 'ଲହଡ଼ି', 'அலை', 'అల', 'ಅಲೆ', 'തിര'],
    },
  ],
  [
    'wind',
    {
      latin:
        /\b(winds?|windy|breeze|gale|blow(ing|s)? (hard|strong\w*)|gaali|gale|hawa|hava|kaatru|kaathu|kaattu|kattu|pavan|batas|vaara|vara)\b/,
      native: [
        'ಗಾಳಿ',
        'हवा',
        'वारा',
        'वाऱ्या',
        'বাতাস',
        'হাওয়া',
        'காற்று',
        'காத்து பல',
        'காத்து அடி',
        'காத்து வேக',
        'గాలి',
        'കാറ്റ്',
        'પવન',
        'ପବନ',
      ],
    },
  ],
];

const LIMITS: ReadonlyArray<readonly [LimitTopic, Words]> = [
  [
    'fuel',
    {
      latin:
        /\b(fuel|diesel|petrol|kerosene|lit(re|er)s?|how much (money|cost)|cost|costs|expenses?|kharch\w*|karchu|kharchu|selavu|chelavu|profit|earn)\b/,
      native: [
        'डीजल',
        'डीज़ल',
        'डिझेल',
        'खर्च',
        'ईंधन',
        'इंधन',
        'ಡೀಸೆಲ್',
        'ಇಂಧನ',
        'ಖರ್ಚು',
        'டீசல்',
        'எரிபொருள்',
        'செலவ',
        'డీజిల్',
        'ఇంధన',
        'ఖర్చు',
        'ഡീസൽ',
        'ഇന്ധന',
        'ചെലവ',
        'ડીઝલ',
        'ખર્ચ',
        'બળતણ',
        'ডিজেল',
        'জ্বালানি',
        'খরচ',
        'ଡିଜେଲ',
        'ଇନ୍ଧନ',
        'ଖର୍ଚ୍ଚ',
      ],
    },
  ],
  [
    'permission',
    {
      latin:
        /\b(licen[cs]es?|permits?|permission|legal(ly)?|illegal|(fishing|trawl(ing)?|monsoon) ban|ban period|closed season)\b/,
      native: [
        'लाइसेंस',
        'परवाना',
        'ಪರವಾನಗಿ',
        'உரிமம்',
        'లైసెన్స్',
        'ലൈസൻസ്',
        'લાઇસન્સ',
        'লাইসেন্স',
        'ଲାଇସେନ୍ସ',
      ],
    },
  ],
  [
    'guarantee',
    {
      latin:
        /\b(guarantee\w*|100 ?%|promise|for sure|surely|definitely)\b.*\b(fish|catch)\b|\b(fish|catch)\b.*\b(guarantee\w*|100 ?%|for sure|surely|definitely)\b|\bhow (much|many) (fish|catch|kg)\b|\bwill (i|we) (get|catch|find)\b.*\b(fish|catch)\b/,
      native: [],
    },
  ],
  [
    'species',
    {
      latin:
        /\b(tuna|sardines?|mackerels?|pomfrets?|prawns?|shrimps?|squids?|hilsa|ilish|seer ?fish|king ?fish|anchov(y|ies)|bangude|bangda|surmai|rawas|paplet|mathi|ayala|vanjaram|crabs?|lobsters?|cuttlefish|ribbon ?fish|bombil|bombay duck|(which|what) (kind|type|sort|species)s?( of)? fish|fish species)\b/,
      native: [
        'बांगड',
        'पापलेट',
        'सुरमई',
        'কোন মাছ',
        'ইলিশ',
        'மத்தி',
        'வஞ்சிர',
        'അയല',
        'മത്തി',
        'ಬಂಗುಡೆ',
        'ಅಂಜಲ್',
        'પાપલેટ',
      ],
    },
  ],
];

const HOW_KNOW: Words = {
  latin:
    /\bhow (do|did|can) (you|u) (know|say|tell|get)\b|\bwho (gives|provides|sends|supplies|makes)\b.*\b(data|information|info|forecasts?|this|these|it)\b|\bwhere (did|does|do|is) (this|that|the|your|you) .*\b(from|information|info|data)\b|\b(what|which) (is |are )?(your |the )?(source|sources|data)\b|\bwho (told|says|said)\b|\bare you sure\b|\bis (this|that|it) (correct|true|accurate|reliable)\b|\bcan i trust\b|\bhege gott\w*\b|\beppadi therium\w*\b|\bkaise pata\b/,
  native: [
    'कैसे पता',
    'कैसे मालूम',
    'कसं कळल',
    'कसे कळल',
    'কীভাবে জান',
    'কী করে জান',
    'எப்படி தெரி',
    'ఎలా తెలు',
    'എങ്ങനെ അറി',
    'ಹೇಗೆ ಗೊತ್ತ',
    'કેવી રીતે ખબર',
    'କିପରି ଜାଣ',
  ],
};
/** Going out at all, for "why can't I go?" and "when should I go?". */
const GOING: Words = {
  latin:
    /\b(go|going|leave|leaving|start|set out|sail|depart|fish|fishing|venture|trip|hog\w*|horad\w*|pog\w*|poka\w*|kelamb\w*|kilamb\w*|ja+n[ae]|ja+u+|nikal\w*|nigh\w*|vell\w*|bayalud\w*|jav\w*|jaw\w*|jib\w*|jaib\w*|jabo)\b/,
  native: [
    'जाना',
    'जाऊ',
    'जाए',
    'जाव',
    'निकल',
    'निघ',
    'যাব',
    'যাওয়',
    'যেতে',
    'বের',
    'போக',
    'போகல',
    'கிளம்ப',
    'புறப்பட',
    'வெள்ள',
    'వెళ్ల',
    'వెళ్ళ',
    'బయలుద',
    'പോക',
    'പോകണ',
    'പുറപ്പെ',
    'ಹೋಗ',
    'ಹೊರಡ',
    'જવ',
    'જઈ',
    'નીકળ',
    'ଯିବ',
    'ଯାଇ',
    'ବାହାର',
    'मछली',
    'मासेमार',
    'মাছ',
    'மீன்',
    'చేప',
    'മീൻ',
    'ಮೀನ',
    'માછ',
    'ମାଛ',
  ],
};
const CALMER = /\b(calm(er|est)?|quiet(er)?|shanta?|amaidhi\w*)\b/;
const BETTER =
  /\b(better|worse|calmer|rougher|safer|best)\b|\b(olledu|olleya|nalla\w*|behtar|accha|achha|chang(la|le)|manchi|bhalo)\b/;
const CROSSING_OR_ROUTE =
  /\b(reach|arrive|get (there|to)|go (there|to)|take (me )?to|travel|to (the )?(zone|spot|first|second|third|harbou?r|port)|there)\b/;

export interface QuestionReading {
  kind: QuestionKind | null;
  /** All asked about by name, in the order of `ASPECT_WORDS`. */
  aspects: Aspect[];
  limit: LimitTopic | null;
  /** "Why?", and nothing else to go by. */
  bareWhy: boolean;
  howKnow: boolean;
  returns: boolean;
  stays: boolean;
  sunset: boolean;
  trend: boolean;
  goes: boolean;
  /** "Why did you say no?" */
  refused: boolean;
  calmer: boolean;
  better: boolean;
  /** The time a journey takes, as against how long something lasts. */
  journey: boolean;
}

/** "male" (Kannada for rain) and "ale" are read only beside Indian words. */
export function readQuestion(text: string): QuestionReading {
  const haystack = text.toLowerCase().normalize('NFC');
  const words = haystack.split(/[^\p{L}\p{M}\p{N}']+/u).filter(Boolean);
  const aspects = ASPECT_WORDS.filter(([, list]) => says(haystack, list)).map(([name]) => name);
  // A gust and a direction are the wind's: the finer word is the one asked for.
  const fine = aspects.some((entry) => entry === 'gusts' || entry === 'windDirection');
  const named = aspects.filter(
    (entry) => !(entry === 'wind' && fine) && !(entry === 'waves' && aspects.includes('swell')),
  );
  const why = says(haystack, WHY);
  const howLong = says(haystack, HOW_LONG);
  const howFar = says(haystack, HOW_FAR);
  const whatIf = says(haystack, WHAT_IF);
  const when = !howLong && says(haystack, WHEN);
  const trend = says(haystack, TREND);
  const limit = whatIf
    ? /\bboat\b/.test(haystack) &&
      /\b(small|big|larg|other|different|mechani|fibre|country|new)/.test(haystack)
      ? 'boatSize'
      : trend && !when
        ? 'windUp'
        : null
    : (LIMITS.find(([, list]) => says(haystack, list))?.[0] ?? null);

  const kind: QuestionKind | null = why
    ? 'WHY'
    : howLong
      ? 'HOW_LONG'
      : howFar
        ? 'HOW_FAR'
        : when
          ? 'WHEN'
          : whatIf
            ? 'WHAT_IF'
            : limit === 'fuel' || /\bhow (much|many)\b/.test(haystack)
              ? 'HOW_MUCH'
              : null;
  return {
    kind,
    aspects: named,
    limit,
    bareWhy:
      why &&
      words.length <= 4 &&
      named.length === 0 &&
      !/\b(zone|spot|route|place|catch|fish|go|one|warning|alert|blocked)\b/.test(haystack) &&
      !(says(haystack, GOING) && !/^(why|yake|yaake)( da| so| not)?\W*$/.test(haystack)),
    howKnow: says(haystack, HOW_KNOW),
    returns: says(haystack, RETURNS),
    stays: says(haystack, STAYS),
    sunset: /\b(sunset|sun ?down|sun sets|dark|nightfall)\b/.test(haystack),
    trend,
    goes: says(haystack, GOING),
    refused:
      why &&
      /\b(say|says|said|saying|tell|told|telling) (me |us )?(no|not|don'?t)\b/.test(haystack),
    calmer: CALMER.test(haystack),
    better: BETTER.test(haystack),
    journey:
      howLong && !says(haystack, STAYS) && (CROSSING_OR_ROUTE.test(haystack) || named.length === 0),
  };
}
