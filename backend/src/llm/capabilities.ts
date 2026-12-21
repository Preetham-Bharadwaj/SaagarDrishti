import {
  countryName,
  SUPPORTED_LOCALES,
  type AgentName,
  type Capability,
  type SeaScope,
  type ZoneReference,
} from '@saagardrishti/shared';

import { hasNativeWord, NATIVE_TOPIC_WORDS } from './vocabulary';

/**
 * Deterministic reading of what a question asks for.
 *
 * This is the shortcut for plain requests and the floor for complex ones: the
 * language model may add capabilities to what is found here but never remove
 * one (see `planner.ts`). It reads English, the nine Indic scripts and the
 * Latin-script spellings fishermen type ("hogbahuda", "kahan milegi").
 */

// --- Words --------------------------------------------------------------------

const any = (text: string, latin: RegExp, native: readonly string[] = []): boolean =>
  latin.test(text) || hasNativeWord(text, native);

const FISH =
  /\b(fish|fishing|pfz|shoals?|catch|meen|meenu|machli|machhli|machhi|masoli|mase|chepalu|chepa|mach|machh|machha)\b/;

const NEAR =
  /\b(near|nearby|around|hatra|hattira|paas|pakkathula|daggara|aduthu|najik|kache|pakhare)\b/;
const NEAR_NATIVE = [
  'पास',
  'नज़दीक',
  'नजदीक',
  'जवळ',
  'ಹತ್ತಿರ',
  'அருகில்',
  'దగ్గర',
  'സമീപ',
  'അടുത്ത',
  'નજીક',
  'কাছে',
  'ପାଖ',
];
/** Asks for a place, as opposed to mentioning one. */
const WHERE =
  /\b(where|nearest|closest|find|show|which|elli|kahan|kaha|kidhar|enge|engu|ekkada|evide|evideya|kuthe|kyan|kothay|kouthi|keuthi)\b/;
const WHERE_NATIVE = [
  'कहाँ',
  'कहां',
  'किधर',
  'कुठे',
  'ಎಲ್ಲಿ',
  'ಯಾವ',
  'எங்கே',
  'எங்கு',
  'எந்த',
  'ఎక్కడ',
  'എവിടെ',
  'ક્યાં',
  'কোথায়',
  'କେଉଁଠ',
];

const SAFETY_WORD = /\b(safe|safely|safety|danger|dangerous|risk|risky|advisable)\b/;
const SAFETY_NATIVE = [
  'सुरक्षित',
  'खतर',
  'ख़तर',
  'धोक',
  'নিরাপদ',
  'বিপদ',
  'સુરક્ષિત',
  'ભય',
  'ସୁରକ୍ଷିତ',
  'ବିପଦ',
  'பாதுகாப்ப',
  'ஆபத்த',
  'సురక్షిత',
  'ప్రమాద',
  'ಸುರಕ್ಷಿತ',
  'ಅಪಾಯ',
  'സുരക്ഷിത',
  'അപകട',
];
const GO =
  /\b(can|should|could|may|shall) (i|we) (go|sail|fish|venture|leave|set out|take)\b|\b(can|should|could|may|shall) (i|we) (continue|carry on|keep|stay|remain)\b|\b(i|we) (can|should|could|may) (i |we )?(go|sail|fish)\b|\b(ok(ay)?|good|fine|alright) to (go|sail|fish)\b|\bgood (day|time) (to|for) (go|fish|sail)|\b(hogbahuda|hogabahuda|hogabahudu|hogbahudu|hogabeka|hogona|pogalama|pokalama|pogalaama|vellavacha|vellocha|vellavaccha|vellagalama|pokamo|pokaamo|jaipariba|jaiparibi)\b|\b(jaana|jana) (theek|thik|sahi)|\bja+ ?sak(te|ta|ti|to)\b|\bja+u? shak(to|te)\b|\bja+i shaka?y\b|\b(jawa|jaoa) jabe\b/;
const GO_NATIVE = [
  'ಹೋಗಬಹುದ',
  'ಹೋಗಬೇಕ',
  'ಹೋಗೋಣ',
  'जा सकत',
  'जाना ठीक',
  'जाना सही',
  'जाऊ शक',
  'जावे का',
  'যাওয়া যাবে',
  'যেতে পারি',
  'போகலாமா',
  'செல்லலாமா',
  'వెళ్లవచ్చా',
  'వెళ్ళవచ్చా',
  'వెళ్లొచ్చా',
  'പോകാമോ',
  'പോകാൻ പറ്റുമോ',
  'જઈ શકાય',
  'જઈ શકુ',
  'જવાય',
  'ଯାଇପାରିବ',
];

const WAVES =
  /\b(waves?|swell|alai|alaigal|lehar|lahar|alegalu|rough sea|sea (state|rough))\b|\bsea rough\b/;
const WAVES_NATIVE = ['लहर', 'लाट', 'ঢেউ', 'મોજ', 'ଲହଡ଼ି', 'அலை', 'అల', 'ಅಲೆ', 'തിര'];
const TIDES = /\b(tides?|tidal|jwar|bhata|bharti|oat)\b/;
const TIDES_NATIVE = [
  'ज्वार',
  'भरती',
  'ओहोटी',
  'জোয়ার',
  'ভাটা',
  'ભરતી',
  'ଜୁଆର',
  'ஓதம்',
  'ఆటుపోట',
  'ಉಬ್ಬರ',
  'വേലിയേറ്റ',
];
const CYCLONE = /\b(cyclones?|cyclonic|hurricane|toofan|tufan|chakravat|puyal|chandamaruta)\b/;
const CYCLONE_NATIVE = [
  'तूफान',
  'तूफ़ान',
  'चक्रवात',
  'चक्रीवादळ',
  'ঘূর্ণিঝড়',
  'વાવાઝોડ',
  'ବାତ୍ୟା',
  'புயல',
  'తుఫా',
  'ಚಂಡಮಾರುತ',
  'ചുഴലി',
  // A low or a depression is what a cyclone grows from, and IMD's outlook is about them.
  'कम दबाव',
  'निम्न दबाव',
  'कमी दाब',
  'নিম্নচাপ',
  'লঘুচাপ',
  'લો પ્રેશર',
  'હળવું દબાણ',
  'ଲଘୁଚାପ',
  'காற்றழுத்த தாழ்வு',
  'అల్పపీడన',
  'వాయుగుండ',
  'ವಾಯುಭಾರ ಕುಸಿತ',
  'ಕಡಿಮೆ ಒತ್ತಡ',
  'ന്യൂനമർദ',
];
/** "Low pressure", "a depression", "the cyclone outlook": cyclone questions by other words. */
const LOW_PRESSURE =
  /\b(low[- ]pressure|depressions?|cyclogenesis|tropical (storm|weather outlook)|(cyclone|storm|tropical) outlook)\b|\boutlook\b.*\b(bay of bengal|arabian sea)\b/;

/** The two seas IMD's outlook speaks of, in the words people use for them. */
type SeaBasinName = Exclude<SeaScope, 'both'>;
const SEA_BASINS: ReadonlyArray<{
  basin: SeaBasinName;
  words: RegExp;
  native: readonly string[];
}> = [
  {
    basin: 'bay_of_bengal',
    words: /\b(bay of bengal|bengal bay)\b/,
    native: [
      'बंगाल की खाड़ी',
      'बंगालच्या उपसागर',
      'বঙ্গোপসাগর',
      'બંગાળની ખાડી',
      'ବଙ୍ଗୋପସାଗର',
      // Without the final virama: "கடலில்" (in the sea) changes it to a vowel sign.
      'வங்கக் கடல',
      'వంగాళాఖాత',
      'బంగాళాఖాత',
      'ಬಂಗಾಳಕೊಲ್ಲಿ',
      'ബംഗാൾ ഉൾക്കടൽ',
      'ബംഗാൾ ഉൾക്കടല',
    ],
  },
  {
    basin: 'arabian_sea',
    words: /\barabian sea\b/,
    native: [
      'अरब सागर',
      'अरबी समुद्र',
      'আরব সাগর',
      'અરબી સમુદ્ર',
      'ଆରବ ସାଗର',
      'அரபிக் கடல',
      'அரபிக்கடல',
      'అరేబియా సముద్ర',
      'ಅರಬ್ಬೀ ಸಮುದ್ರ',
      'ಅರೇಬಿಯನ್ ಸಮುದ್ರ',
      'അറബിക്കടൽ',
      'അറബിക്കടല',
    ],
  },
];

/**
 * The question with every sea's name taken out, for reading the place in it:
 * the "Bengal" of "Bay of Bengal" is not West Bengal.
 */
export function withoutSeaNames(text: string): string {
  let rest = text;
  for (const { words, native } of SEA_BASINS) {
    rest = rest.replace(new RegExp(words.source, 'gi'), ' ');
    for (const word of native) rest = rest.split(word).join(' ');
  }
  return rest;
}

/** "Which sea has a cyclone risk?": both seas, though neither is named. */
const BOTH_SEAS =
  /\b(which sea|which of the (two )?seas|both seas|either sea|(the )?two seas|indian seas|seas (around|near|off) india|(around|off) (the )?indian (coast|peninsula))\b/;

/** "What about the other sea?": the sea not talked about last. */
const OTHER_SEA = /\b(the )?other sea\b/;
export const asksOtherSea = (text: string): boolean => OTHER_SEA.test(text.toLowerCase());

/** "How will that affect Mangaluru?": what was just said, for a place. */
const AFFECTS =
  /\b(affect|effect on|impact|hit|reach|mean for|matter for|come (to|near|towards?))\w*\b/;
export const asksEffectOn = (text: string): boolean => AFFECTS.test(text.toLowerCase());

/**
 * The sea a question is about as a whole ("any low pressure in the Arabian Sea?"),
 * both ("the Arabian Sea and the Bay of Bengal", "which sea…?"), or null.
 */
export function seaBasinIn(text: string): SeaScope | null {
  const haystack = text.toLowerCase();
  const named = SEA_BASINS.filter(({ words, native }) => any(haystack, words, native));
  if (named.length === 2 || (named.length === 0 && BOTH_SEAS.test(haystack))) return 'both';
  return named.length === 1 ? (named[0]?.basin ?? null) : null;
}

const LIGHTNING = /\b(lightning|thunder\w*|bijli|minnal|sidilu)\b/;
const LIGHTNING_NATIVE = [
  'बिजली',
  'वीज',
  'वीजा',
  'বজ্র',
  'વીજળી',
  'ବଜ୍ର',
  'ବିଜୁଳି',
  'மின்னல்',
  'இடி',
  'పిడుగు',
  'మెరుపు',
  'ಮಿಂಚು',
  'ಸಿಡಿಲು',
  'മിന്നൽ',
  'ഇടി',
];
const WEATHER =
  /\b(weather|wind|winds|windy|rain|rainy|storms?|forecast|gale|squalls?|visibility|conditions?|mausam|mosam|havaman|hawaman|havamana|vaanilai|vanilai|kaalavastha|kalavastha|vatavaranam|gaali|hawa)\b|\b(how|is|will) (is |be )?the (sea|water|ocean) (be )?(now|today|tomorrow|like|ok(ay)?|fine|good|bad|rough|calm)\b|\b(sea|samudra|kadal|kadalu) (state|kaisa|kaise|hege|eppadi|engane)\b/;
const WARNINGS = /\b(warnings?|alerts?|advisor(y|ies)|bulletins?|chetavani|echcharike)\b/;

const PORT_WORDS = /\b(ports?|harbou?rs?|bandar(gah|u)?|thuraimugam|thuramukham|revu)\b/;
const PORT_NATIVE = ['बंदर', 'বন্দর', 'બંદર', 'ବନ୍ଦର', 'துறைமுக', 'ఓడరేవ', 'రేవు', 'ಬಂದರ', 'തുറമുഖ'];
const OPEN_SEA = /\b(high|open|deep) seas?\b|\bgmdss\b/;

/** One sentence at a time: "from Chennai Port? Any cyclone?" asks nothing about the port. */
const warnedOf = (text: string, about: (sentence: string) => boolean): boolean =>
  text
    .toLowerCase()
    .split(/[.?!।\n]+/)
    .some(
      (sentence) =>
        about(sentence) &&
        (any(sentence, WARNINGS, NATIVE_TOPIC_WORDS.alerts) || /\bsignals?\b/.test(sentence)),
    );

/** Warnings for a port are a list of their own, so a question about them gets its own answer. */
export const asksAboutPortWarnings = (text: string): boolean =>
  warnedOf(text, (sentence) => any(sentence, PORT_WORDS, PORT_NATIVE));

export const asksAboutOpenSeaWarnings = (text: string): boolean =>
  warnedOf(text, (sentence) => OPEN_SEA.test(sentence));

const SST = /\b(sst|sea surface temperature|(sea|water|ocean) temp\w*|temperature)\b/;
const SST_NATIVE = [
  'तापमान',
  'তাপমাত্রা',
  'તાપમાન',
  'ତାପମାତ୍ରା',
  'வெப்பநிலை',
  'ఉష్ణోగ్రత',
  'ತಾಪಮಾನ',
  'താപനില',
];
const CHLOROPHYLL = /\b(chlorophyll|plankton|chla)\b/;
const CHLOROPHYLL_NATIVE = [
  'क्लोरोफिल',
  'हरितद्रव्य',
  'ক্লোরোফিল',
  'ક્લોરોફિલ',
  'குளோரோபில்',
  'క్లోరోఫిల్',
  'ಕ್ಲೋರೊಫಿಲ್',
  'ക്ലോറോഫിൽ',
];

const DECLINE =
  /\b(declin\w*|dropped|fallen|falling|less fish|no fish|fewer fish|poor catch|low catch|reduced|used to be|productivity)\b/;
const DECLINE_NATIVE = [
  'कम',
  'कमी',
  'घट',
  'ಕಡಿಮೆ',
  'ಕುಸಿ',
  'குறை',
  'తగ్గ',
  'കുറ',
  'ઓછ',
  'ઘટ',
  'কম',
  'କମ',
];
const WHY = /\b(why|explain|reason|yaake|yake|kyon|kyun|kyu|yen|enduku|enthukondu|keno|kahinki)\b/;
const WHY_NATIVE = ['क्यों', 'ಏಕೆ', 'ಯಾಕೆ', 'ஏன்', 'ఎందుకు', 'എന്തുകൊണ്ട', 'કેમ', 'কেন', 'କାହିଁକି'];

const BOATS =
  /\b((other|nearby|many|fewer|fewest|more|less|reported) (reported |fishing )?(boats?|vessels?|fishermen|fishers)|(boats?|vessels?|fishermen|fishers) (near|nearby|around|there|out)|how many (boats|fishermen)|crowd\w*|busy|busiest|bheed)\b/;
const REPORTS =
  /\b(community|reports?|reported|reporting|local hazards?|floating|debris|obstacles?|what (are|have) (the )?(other )?fishermen)\b/;
const LESS_CROWDED =
  /\b((fewer|fewest|less|least) (reported )?(boats?|vessels?|fishermen|crowd\w*|busy)|quiet(er|est)|uncrowded|not crowded|kam (bheed|naav|nav)|kadime (doni|jana))\b/;
const LESS_CROWDED_NATIVE = [
  'कम भीड़',
  'कम नाव',
  'कमी गर्दी',
  'कमी बोटी',
  'ಕಡಿಮೆ ದೋಣಿ',
  'ಕಡಿಮೆ ಜನ',
  'குறைந்த படகு',
  'கூட்டம் குறை',
  'తక్కువ పడవ',
  'తక్కువ రద్దీ',
  'കുറച്ച് വള്ള',
  'തിരക്ക് കുറ',
  'ઓછી ભીડ',
  'ઓછી હોડી',
  'কম ভিড়',
  'কম নৌকা',
  'କମ୍ ଭିଡ଼',
];

const BOUNDARY =
  /\b(boundar(y|ies)|borders?|eez|imbl|restricted|restrictions?|protected|sanctuar(y|ies)|marine (parks?|reserves?)|national parks?|prohibited|forbidden|geofenc\w*|no[- ]fishing|gadi|seema|sarhad|ellai|sarihaddu|athirthi)\b|\b(another|other|foreign|neighbou?r\w*|sri lankan?|pakistani?|bangladeshi?|maldivian|burmese|indonesian?|thai)( countr(y|ies)(['’]s|s['’])?)? (sea|waters?|side)\b/;
const BOUNDARY_NATIVE = [
  'सीमा',
  'সীমা',
  'સીમા',
  'ସୀମା',
  'எல்லை',
  'సరిహద్ద',
  'ಗಡಿ',
  'അതിർത്തി',
  'प्रतिबंधित',
  'ನಿಷೇಧ',
  'सरहद',
  'संरक्षित',
  'निषिद्ध',
  'ಸಂರಕ್ಷಿತ',
  'ಬಾರ್ಡರ್',
  'সংরক্ষিত',
  'নিষিদ্ধ',
  'சரணாலய',
  'பாதுகாக்கப்பட்ட',
  'தடைசெய்யப்பட்ட',
  'నిషేధ',
  'സംരക്ഷിത',
  'നിരോധിത',
  'સંરક્ષિત',
  'પ્રતિબંધ',
  'ସଂରକ୍ଷିତ',
  'ନିଷେଧ',
];

/** "Can I fish here?": whether this water is open, and only then the sea. */
const FISH_HERE =
  /\b(can|may|could|am|are) (i|we) (allowed to )?(fish|catch fish|do fishing|put (out )?(my |the )?nets?)( \w+)? (here|at this (spot|place|point)|in (this|these) (area|waters?|place|spot))\b|\b(fishing|fish) (is |be )?(allowed|permitted|banned|legal|prohibited)( \w+)? (here|at this|in (this|these))\b|\b(illi|yahan|yahaan|ithe|ekhane|inge|ikkada|ivide|ahin|ahi|ethare)\b.*\b(hidi\w*bahud\w*|pakad sak\w*|pakdu shak\w*|dhor\w* par\w*|pidi\w*kalam\w*|patta\w*ch\w*|pidikk\w*mo|pakdi shak\w*|dharipari\w*)\b/;
const FISH_HERE_NATIVE: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['यहाँ', ['पकड़ सक', 'पकड सक', 'मार सक', 'मछली मार']],
  ['यहां', ['पकड़ सक', 'पकड सक', 'मार सक', 'मछली मार']],
  ['इथे', ['पकडू शक', 'मासेमारी कर']],
  ['येथे', ['पकडू शक', 'मासेमारी कर']],
  ['এখানে', ['ধরতে পার', 'ধরা যা']],
  ['இங்க', ['பிடிக்கலாம', 'பிடிக்க முடியு', 'பிடிக்கமுடியு']],
  ['ఇక్కడ', ['పట్టవచ్చ', 'పట్టొచ్చ', 'పట్టుకోవచ్చ']],
  ['ഇവിടെ', ['പിടിക്കാമോ', 'പിടിക്കാൻ', 'പിടിക്കാം']],
  ['ಇಲ್ಲಿ', ['ಹಿಡಿಯಬಹುದ', 'ಹಿಡೀಬಹುದ']],
  ['અહીં', ['પકડી શક', 'મારી શક']],
  ['ଏଠା', ['ଧରିପାର', 'ଧରି ପାର']],
  ['ଏଠି', ['ଧରିପାର', 'ଧରି ପାର']],
];
export function asksToFishHere(text: string): boolean {
  const haystack = text.toLowerCase();
  return (
    FISH_HERE.test(haystack) ||
    FISH_HERE_NATIVE.some(
      ([here, may]) => haystack.includes(here) && may.some((word) => haystack.includes(word)),
    )
  );
}

/** Areas with rules of their own, as opposed to the line between two countries. */
const PROTECTED_AREAS =
  /\b(protected|restricted|restrictions?|prohibited|forbidden|no[- ]fishing|sanctuar(y|ies)|marine (parks?|reserves?)|national parks?)\b/;
const PROTECTED_AREAS_NATIVE = [
  'संरक्षित',
  'प्रतिबंधित',
  'निषिद्ध',
  'ಸಂರಕ್ಷಿತ',
  'ನಿಷೇಧ',
  'সংরক্ষিত',
  'নিষিদ্ধ',
  'சரணாலய',
  'பாதுகாக்கப்பட்ட',
  'தடைசெய்யப்பட்ட',
  'నిషేధ',
  'സംരക്ഷിത',
  'നിരോധിത',
  'સંરક્ષિત',
  'પ્રતિબંધ',
  'ସଂରକ୍ଷିତ',
  'ନିଷେଧ',
];
export const asksAboutProtectedAreas = (text: string): boolean =>
  any(text.toLowerCase(), PROTECTED_AREAS, PROTECTED_AREAS_NATIVE);

/** "Does my route cross another country's waters?" */
export function asksAboutRouteCrossing(text: string): boolean {
  const haystack = text.toLowerCase();
  return (
    any(haystack, BOUNDARY, BOUNDARY_NATIVE) &&
    (/\b(route|way|path|trip)\b.*\b(cross\w*|enters?|goes? (into|through|over)|pass\w*|touch\w*|near)\b/.test(
      haystack,
    ) ||
      hasNativeWord(haystack, ROUTE_NATIVE))
  );
}

/** "Why is this zone blocked?", as opposed to why it was chosen. */
export const asksWhyBlocked = (text: string): boolean =>
  /\b(blocked|closed|excluded|restricted|left out|not (suggested|recommended|allowed|shown)|avoid\w*)\b/.test(
    text.toLowerCase(),
  );

const NEIGHBOURS: ReadonlyArray<readonly [string, RegExp]> = [
  ['LK', /\b(sri ?lankan?|lanka)\b/],
  ['PK', /\b(pakistani?)\b/],
  ['BD', /\b(bangladeshi?|bangla desh)\b/],
  ['MV', /\b(maldives|maldivian)\b/],
  ['MM', /\b(myanmar|burma|burmese)\b/],
  ['ID', /\b(indonesian?)\b/],
  ['TH', /\b(thailand|thai)\b/],
];
/** A neighbouring country named in the question, in any of the app's languages. */
export function namedNeighbour(text: string): string | null {
  const haystack = text.toLowerCase();
  for (const [code, words] of NEIGHBOURS) {
    if (words.test(haystack)) return code;
    const native = SUPPORTED_LOCALES.some(({ code: locale }) => {
      const name = countryName(code, locale).toLowerCase();
      // Case endings are attached to the name, so its last letter may change.
      return locale !== 'en' && name.length >= 4 && haystack.includes(name.slice(0, -1));
    });
    if (native) return code;
  }
  return null;
}

/** "Can I go around it?": another way, not whether to go out at all. */
export const asksToGoAround = (text: string): boolean =>
  /\b(go|sail|pass|get|way|route) around (it|this|that|the)\b/.test(text.toLowerCase());

const ROUTE =
  /\b(routes?|navigate|navigation|directions?|path|take me|guide me|way to|how far|distance to|how (do|can|to) (i |we )?(get|reach)|raasta|rasta|daari|vazhi|marga)\b/;
const ROUTE_NATIVE = [
  // "Take me to…"
  'ले चलो',
  'ले चलिए',
  'ಕರೆದೊಯ್',
  'रास्त',
  'मार्ग',
  'পথ',
  'রাস্তা',
  'માર્ગ',
  'રસ્ત',
  'ବାଟ',
  'பாதை',
  'வழி',
  'మార్గ',
  'దారి',
  'ಮಾರ್ಗ',
  'ದಾರಿ',
  'വഴി',
];
const RETURN =
  /\b(go|going|get|come|coming) (back )?home\b|\b(return|get back|go back|going back|take me back|route me back|head back|back) (me )?(to )?(the |my )?(nearest |closest )?(shore|harbou?r|port|home|land|coast)\b|\b(nearest|closest|safe) (fishing |landing )?(harbou?rs?|ports?|landing cent(re|er)s?|shelter|centres?)\b|\bshelter\b|\b(wapas|vapas|waapas|dadakke|karaikku|odduki)\b/;
const RETURN_NATIVE = [
  'वापस',
  'वापिस',
  'परत',
  'ವಾಪಸ',
  'ಹಿಂತಿರುಗ',
  'ದಡಕ್ಕೆ',
  'கரைக்கு',
  'திரும்ப',
  'ఒడ్డుకు',
  'తిరిగి',
  'കരയിലേക്ക',
  'തിരിച്ച',
  'પાછ',
  'কূলে',
  'ফির',
  'ଫେରି',
];
// The harbour itself, asked for by name of the thing rather than the place.
const HARBOUR_NATIVE = ['बंदरगाह', 'बंदर', 'বন্দর', 'બંદર', 'ବନ୍ଦର', 'துறைமுக', 'ఓడరేవ', 'ಬಂದರು', 'തുറമുഖ'];
const COMPARE_ROUTES =
  /\bavoid (the |this )?(rough|bad|high|stormy|heavy) \w+|\b(compare (the |these )?routes?|(calmer|shorter|safer|alternative|alternate|other|another|different|better) routes?|routes? (compared|options?)|which route)\b/;

const COMPARE_ROUTES_NATIVE = [
  'दूसरा रास्त',
  'दूसरे रास्त',
  'और कोई रास्त',
  'दुसरा मार्ग',
  'अन्य पथ',
  'অন্য পথ',
  'অন্য রাস্তা',
  'બીજો રસ્ત',
  'ଅନ୍ୟ ବାଟ',
  'வேறு வழி',
  'வேறு பாதை',
  'వేరే దారి',
  'మరో దారి',
  'ಬೇರೆ ದಾರಿ',
  'ಬೇರೆ ಮಾರ್ಗ',
  'വേറെ വഴി',
  'മറ്റൊരു വഴി',
];
/** The route shown before: whether it still holds. */
const ROUTE_CHANGED = /\b(changed?|still|now|updated?|worse|better)\b/;
const MY_ROUTE = /\b(my|this|that|the|our) (planned |current )?(route|way back|path)\b/;
/** "The harbour I started from". */
const HOME =
  /\b(harbou?r|port|place|shore) (that |where )?(i|we) (started|left|came|set out|set off|departed|sailed)\b|\bwhere (i|we) (started|left|came|set out|set off|departed)\b|\b(previous|starting|departure|home) (harbou?r|port)\b/;
const HOME_NATIVE = [
  'निकला था',
  'निकले थे',
  'चला था',
  'निघाल',
  'রওনা',
  'નીકળ્',
  'ବାହାରିଥି',
  'புறப்பட்ட',
  'బయలుదేరిన',
  'പുറപ്പെട്ട',
  'ಹೊರಟ',
];

export const refersToHome = (text: string): boolean => any(text.toLowerCase(), HOME, HOME_NATIVE);

const ZONE_NOUN =
  '(?:fishing )?(?:zones?|places?|spots?|areas?|grounds?|options?|locations?|one|pfz)';
const COMPARE = new RegExp(
  `\\bcompare\\b|\\bbest ${ZONE_NOUN}\\b|\\b(which|what) (${ZONE_NOUN} )?(is|are|should|would|looks?) .*\\b(best|better|go|choose|prefer|closer|calmer|safer)\\b`,
);

/** "Which zones should I stay away from?" */
const AVOID =
  /\bavoid(ed|ing)?\b|\b(stay|keep) away\b|\bsteer clear\b|\b(should|must) (i |we )?not (go|fish)\b|\bshouldn'?t (i |we )?(go|fish)\b/;
const DANGEROUS_PLACE = new RegExp(`\\b(unsafe|dangerous|hazardous) ${ZONE_NOUN}\\b`);
const A_PLACE = /\b(zones?|areas?|places?|spots?|grounds?|waters|pfz|where)\b/;
const AVOID_NATIVE = [
  'बचना',
  'बचें',
  'बचूं',
  'टाळ',
  'ತಪ್ಪಿಸ',
  'தவிர்க்க',
  'నివారించ',
  'తప్పించ',
  'ഒഴിവാക്ക',
  'ટાળ',
  'এড়ি',
  'এড়া',
  'ଏଡ଼ା',
];

// --- References to an earlier answer -------------------------------------------

const RANK_WORDS: ReadonlyArray<readonly [number, RegExp, readonly string[]]> = [
  [
    1,
    new RegExp(
      `\\b(first|1st|top) ${ZONE_NOUN}\\b|\\b(zone|option|number) (1|one)\\b|\\b(pehla|pehli|pahla|pahli|modalane|modala|mudhal|modati|aadyathe)\\b`,
    ),
    ['पहला', 'पहली', 'पहले', 'पहिल', 'ಮೊದಲ', 'முதல்', 'మొదటి', 'ആദ്യ', 'પહેલ', 'প্রথম', 'ପ୍ରଥମ'],
  ],
  [
    2,
    new RegExp(
      `\\b(second|2nd) ${ZONE_NOUN}\\b|\\b(zone|option|number) (2|two)\\b|\\b(doosra|dusra|doosri|eradane|irandavathu|rendava|randamathe)\\b`,
    ),
    [
      'दूसरा',
      'दूसरी',
      'दुसर',
      'ಎರಡನೇ',
      'ಎರಡನೆಯ',
      'இரண்டாவது',
      'రెండవ',
      'రెండో',
      'രണ്ടാമ',
      'બીજ',
      'দ্বিতীয়',
      'ଦ୍ୱିତୀୟ',
    ],
  ],
  [
    3,
    new RegExp(
      `\\b(third|3rd) ${ZONE_NOUN}\\b|\\b(zone|option|number) (3|three)\\b|\\b(teesra|tisra|mooraneya|moonravathu|moodava)\\b`,
    ),
    ['तीसरा', 'तीसरी', 'तिसर', 'ಮೂರನೇ', 'மூன்றாவது', 'మూడవ', 'മൂന്നാമ', 'ત્રીજ', 'তৃতীয়', 'ତୃତୀୟ'],
  ],
];
const SELECTED = new RegExp(
  `\\b(that|this|the same|same|selected|chosen|recommended) ${ZONE_NOUN}\\b`,
);
const SELECTED_NATIVE = [
  'उस जगह',
  'वही जगह',
  'ಆ ಜಾಗ',
  'ಆ ವಲಯ',
  'அந்த இடம்',
  'அந்த மண்டல',
  'ఆ ప్రాంత',
  'ആ സ്ഥല',
  'તે જગ્યા',
  'ওই জায়গা',
  'ସେହି ସ୍ଥାନ',
];
const ANOTHER = new RegExp(
  `\\b(another|next|different|some other|other) (nearby )?${ZONE_NOUN}\\b`,
);
const ANOTHER_NATIVE = [
  'ಬೇರೆ ವಲಯ',
  'ಬೇರೆ ಜಾಗ',
  'ಇನ್ನೊಂದು',
  'दूसरी जगह',
  'कोई और जगह',
  'दुसरी जागा',
  'வேறு இடம்',
  'வேறு மண்டல',
  'మరో ప్రాంత',
  'వేరే ప్రాంత',
  'വേറെ സ്ഥല',
  'മറ്റൊരു സ്ഥല',
  'બીજી જગ્યા',
  'অন্য জায়গা',
  'ଅନ୍ୟ ସ୍ଥାନ',
];
/** "Which one…", "any of them": the whole set shown before. */
const THE_SET =
  /\b(which one|which of (them|these|those)|among (them|these|those)|of (them|these|those))\b/;
const YOUR_CHOICE =
  /\b(you|u) (choose|chose|select|selected|pick|picked|recommend|recommended|suggest|suggested)\b/;

export function detectZoneReference(text: string): ZoneReference | null {
  const haystack = text.toLowerCase();
  // "Another" before ordinals: "दूसरी जगह" is "another place", not "zone 2".
  if (any(haystack, ANOTHER, ANOTHER_NATIVE)) {
    return { kind: 'another' };
  }
  for (const [rank, latin, native] of RANK_WORDS) {
    if (any(haystack, latin, native)) {
      return { kind: 'rank', rank };
    }
  }
  if (any(haystack, SELECTED, SELECTED_NATIVE)) {
    return { kind: 'selected' };
  }
  return null;
}

/** True when the question is about the zones an earlier answer showed. */
export function refersToShownZones(text: string): boolean {
  const haystack = text.toLowerCase();
  return detectZoneReference(text) !== null || THE_SET.test(haystack) || YOUR_CHOICE.test(haystack);
}

// --- Capabilities ----------------------------------------------------------------

/**
 * "Protected fishing areas" are areas with rules of their own, not fishing zones
 * to go to: read as zones, the question was once answered with the nearest PFZ.
 */
const withoutRuledFishingAreas = (haystack: string): string =>
  haystack
    .replace(
      /\b(protected|restricted|prohibited|closed|banned|no[- ]fishing) fishing (zones?|areas?|grounds?|waters?)\b/g,
      '$1 areas',
    )
    // And "fishing restrictions" asks about rules, not for a place to fish.
    .replace(/\bfishing (restrictions?)\b/g, '$1');

/**
 * Whether the words name a fishing zone as a place to go. A trip there must
 * never be planned to a harbour instead, whatever was talked about before.
 */
export function namesFishingZone(text: string): boolean {
  const haystack = withoutRuledFishingAreas(
    text.toLowerCase().replace(/\bfishing (harbou?rs?|ports?)\b/g, '$1'),
  );
  return (
    /\b(fish(ing)?|catch) (zones?|areas?|grounds?|spots?|places?)\b|\bpfz\b/.test(haystack) ||
    // "The nearest zone": asked for afresh, so never the one shown before.
    /\b(nearest|closest) (zone|spot)s?\b/.test(haystack) ||
    hasNativeWord(haystack, NATIVE_TOPIC_WORDS.fish)
  );
}

/** "What happens if the fishing-zone source is unavailable?": about the app, not the sea. */
export function asksAboutMissingZones(text: string): boolean {
  const haystack = text.toLowerCase();
  return (
    /\b(what|how)\b.*\b(if|when)\b/.test(haystack) &&
    /\b(sources?|feeds?|data|incois|pfz|servers?|advisor(y|ies))\b/.test(haystack) &&
    /\b(fish(ing)?|zones?|pfz|incois)\b/.test(haystack) &&
    /\b(unavailable|not available|down|offline|fails?|failed|missing|not working|stops? working|(cannot|can't|can not|could not) be (read|reached|loaded))\b/.test(
      haystack,
    )
  );
}

/** "Can I stay here?" is asked by someone already out, not planning a trip. */
const STAYING = /\b(continue|carry on|keep|stay|remain)\b/;

/**
 * "Can I go fishing today?" ('go') or "is it safe to fish?" ('safe'); null
 * when the question is not about going out to fish. "Can I go tomorrow?" says
 * nothing about fish and, here, can mean nothing else.
 */
/** Fishing or setting out is in the words at all: "risk" alone is not a trip. */
export function talksOfFishingOrGoing(text: string): boolean {
  const haystack = text.toLowerCase();
  return any(haystack, GO, GO_NATIVE) || any(haystack, FISH, NATIVE_TOPIC_WORDS.fish);
}

export function asksAboutFishingTrip(text: string): 'go' | 'safe' | null {
  const haystack = text.toLowerCase();
  // About one spot, or about the way past something: not about a trip to be planned.
  if (asksToFishHere(text) || asksToGoAround(text)) return null;
  const goes = any(haystack, GO, GO_NATIVE) && !STAYING.test(haystack);
  if (!goes && !any(haystack, FISH, NATIVE_TOPIC_WORDS.fish)) return null;
  // Never "you can plan to go" to someone asking whether to stay out there.
  if (any(haystack, SAFETY_WORD, SAFETY_NATIVE) || STAYING.test(haystack)) return 'safe';
  return any(haystack, GO, GO_NATIVE) ? 'go' : null;
}

/** Every capability the wording plainly asks for, most decision-critical first. */
export function detectCapabilities(text: string): Capability[] {
  // "Fishing harbour" is a harbour, and "fishing boats" are boats.
  const haystack = withoutRuledFishingAreas(
    text
      .toLowerCase()
      .replace(/\bfishing (harbou?rs?|ports?|boats?|vessels?)\b/g, '$1')
      // "The sea near my fishing spot" asks about the sea, not for a zone.
      .replace(/\b(my|our) (usual )?fishing (location|spot|place|area|ground)s?\b/g, '$1 $3'),
  );

  const found = new Set<Capability>();
  const reference = detectZoneReference(haystack);
  const fish = any(haystack, FISH, NATIVE_TOPIC_WORDS.fish);
  const where = any(haystack, WHERE, WHERE_NATIVE);
  const near = any(haystack, NEAR, NEAR_NATIVE);
  const safetyWord = any(haystack, SAFETY_WORD, SAFETY_NATIVE);
  const why = any(haystack, WHY, WHY_NATIVE);
  const go = any(haystack, GO, GO_NATIVE);
  const boundary = any(haystack, BOUNDARY, BOUNDARY_NATIVE);

  if (asksToGoAround(haystack)) return ['COMPARE_ROUTES'];
  if (asksToFishHere(haystack)) return ['CHECK_BOUNDARY', 'CHECK_FISHING_CONDITIONS'];
  // "How far am I from the boundary?" measures to a line. Nobody is routed to one.
  const toTheLine =
    boundary &&
    /\b(how far|distance)\b/.test(haystack) &&
    !/\b(routes?|path|navigate|directions?|take me|guide me|harbou?r|port)\b/.test(haystack);
  const route = !toTheLine && any(haystack, ROUTE, ROUTE_NATIVE);
  if (route && (why || (MY_ROUTE.test(haystack) && ROUTE_CHANGED.test(haystack)))) {
    return ['EXPLAIN_ROUTE'];
  }
  if (why && (reference !== null || YOUR_CHOICE.test(haystack))) {
    return ['EXPLAIN_PREVIOUS_RESULT'];
  }
  if (why && any(haystack, WARNINGS, NATIVE_TOPIC_WORDS.alerts)) {
    return ['EXPLAIN_ALERT'];
  }
  if (
    (fish || /\bproductiv/.test(haystack)) &&
    (DECLINE.test(haystack) || (why && hasNativeWord(haystack, DECLINE_NATIVE)))
  ) {
    found.add('ANALYZE_FISH_PRODUCTIVITY');
  }

  const goingHome = /\b(go|going|get|come|coming) (back )?home\b/.test(haystack);
  if (safetyWord || (go && !goingHome && !(where && fish && /\bwhere\b/.test(haystack)))) {
    found.add('CHECK_FISHING_CONDITIONS');
  }

  const lessCrowded = any(haystack, LESS_CROWDED, LESS_CROWDED_NATIVE);
  if (lessCrowded) {
    found.add('FIND_LESS_CROWDED_PFZ');
  } else {
    if (any(haystack, BOATS, NATIVE_TOPIC_WORDS.community)) {
      found.add('FIND_NEARBY_FISHERMEN');
    }
    if (REPORTS.test(haystack)) {
      found.add('GET_COMMUNITY_REPORTS');
    }
  }

  const comparesRoutes = any(haystack, COMPARE_ROUTES, COMPARE_ROUTES_NATIVE);
  const avoid =
    !route &&
    !comparesRoutes &&
    ((AVOID.test(haystack) && A_PLACE.test(haystack)) ||
      DANGEROUS_PLACE.test(haystack) ||
      (fish && hasNativeWord(haystack, AVOID_NATIVE)));
  if (avoid) {
    found.add('FIND_ZONES_TO_AVOID');
  }
  if (comparesRoutes) {
    found.add('COMPARE_ROUTES');
  } else if (
    any(haystack, RETURN, RETURN_NATIVE) ||
    any(haystack, HOME, HOME_NATIVE) ||
    /\b(which|what) (harbou?r|port|landing cent(re|er))\b/.test(haystack) ||
    (!fish && hasNativeWord(haystack, HARBOUR_NATIVE))
  ) {
    found.add('RETURN_TO_SHORE');
  } else if (route) {
    found.add('PLAN_FISHING_ROUTE');
  }

  if (
    !comparesRoutes &&
    // Comparing the water along a coast is not comparing fishing zones.
    !(any(haystack, SST, SST_NATIVE) && !fish) &&
    COMPARE.test(haystack) &&
    !lessCrowded &&
    // "Where should I not go" matches "should ... go" without comparing.
    (!avoid || /\b(best|better|compare)\b/.test(haystack))
  ) {
    found.add('COMPARE_PFZ');
  }
  const asksForZone = new RegExp(`\\b(show|find|see|get)\\b.*\\b${ZONE_NOUN}\\b`).test(haystack);
  if (
    (fish || reference?.kind === 'another') &&
    !lessCrowded &&
    !avoid &&
    !found.has('ANALYZE_FISH_PRODUCTIVITY') &&
    !found.has('PLAN_FISHING_ROUTE') &&
    // "Can I go fishing" asks about the sea, not for a place.
    (where || asksForZone || reference?.kind === 'another' || !go) &&
    !(safetyWord && !where) &&
    !(found.has('GET_COMMUNITY_REPORTS') && !where && !near)
  ) {
    found.add('FIND_PFZ');
  }

  if (any(haystack, CYCLONE, CYCLONE_NATIVE) || LOW_PRESSURE.test(haystack)) {
    found.add('CHECK_CYCLONE');
  }
  if (any(haystack, LIGHTNING, LIGHTNING_NATIVE)) found.add('CHECK_LIGHTNING');
  if (any(haystack, WARNINGS, NATIVE_TOPIC_WORDS.alerts) || asksAboutPortWarnings(text)) {
    found.add('CHECK_OFFICIAL_WARNINGS');
  }
  if (boundary) found.add('CHECK_BOUNDARY');
  if (any(haystack, WAVES, WAVES_NATIVE)) found.add('CHECK_WAVES');
  if (any(haystack, TIDES, TIDES_NATIVE)) found.add('CHECK_TIDES');
  if (
    WEATHER.test(haystack) ||
    (hasNativeWord(haystack, NATIVE_TOPIC_WORDS.weather) &&
      !found.has('CHECK_WAVES') &&
      !found.has('CHECK_CYCLONE'))
  ) {
    found.add('CHECK_WEATHER');
  }
  if (any(haystack, SST, SST_NATIVE)) found.add('ANALYZE_SST');
  if (any(haystack, CHLOROPHYLL, CHLOROPHYLL_NATIVE)) found.add('ANALYZE_CHLOROPHYLL');

  return [...found];
}

/** Which specialists each capability needs. Order does not matter here. */
export const CAPABILITY_AGENTS: Readonly<Record<Capability, readonly AgentName[]>> = {
  // Not the ocean agent: its satellite images take seconds and say nothing about
  // which zones INCOIS lists. "Why is the catch low" does ask for them.
  FIND_PFZ: ['pfz_agent', 'weather_agent', 'gis_risk_agent'],
  COMPARE_PFZ: ['pfz_agent', 'weather_agent', 'community_agent', 'gis_risk_agent'],
  FIND_LESS_CROWDED_PFZ: ['pfz_agent', 'community_agent', 'weather_agent', 'gis_risk_agent'],
  FIND_ZONES_TO_AVOID: ['pfz_agent', 'weather_agent', 'gis_risk_agent'],
  CHECK_FISHING_CONDITIONS: ['weather_agent', 'gis_risk_agent'],
  CHECK_WEATHER: ['weather_agent'],
  CHECK_WAVES: ['weather_agent'],
  CHECK_TIDES: ['ocean_data_agent'],
  CHECK_CYCLONE: ['weather_agent', 'gis_risk_agent'],
  CHECK_LIGHTNING: ['weather_agent', 'gis_risk_agent'],
  // Both: IMD bulletins come with the weather, SACHET alerts with the risk.
  CHECK_OFFICIAL_WARNINGS: ['weather_agent', 'gis_risk_agent'],
  ANALYZE_SST: ['ocean_data_agent'],
  ANALYZE_CHLOROPHYLL: ['ocean_data_agent'],
  ANALYZE_FISH_PRODUCTIVITY: ['ocean_data_agent', 'pfz_agent', 'weather_agent', 'gis_risk_agent'],
  FIND_NEARBY_FISHERMEN: ['community_agent', 'weather_agent'],
  GET_COMMUNITY_REPORTS: ['community_agent', 'weather_agent'],
  CHECK_BOUNDARY: ['gis_risk_agent', 'weather_agent'],
  PLAN_FISHING_ROUTE: ['route_agent', 'weather_agent', 'gis_risk_agent'],
  RETURN_TO_SHORE: ['route_agent', 'weather_agent', 'gis_risk_agent'],
  COMPARE_ROUTES: ['route_agent', 'weather_agent', 'gis_risk_agent'],
  EXPLAIN_ROUTE: ['route_agent', 'weather_agent', 'gis_risk_agent'],
  EXPLAIN_PREVIOUS_RESULT: ['pfz_agent', 'weather_agent', 'gis_risk_agent'],
  // The alert itself comes from the safety watch; these say what holds now.
  EXPLAIN_ALERT: ['weather_agent', 'gis_risk_agent'],
  GENERAL_MARINE_QUERY: ['weather_agent'],
};

/**
 * Whether the rules can be trusted on their own. Short, recognised and about
 * one or two things: no model call is worth its latency or quota there.
 */
export function isPlainRequest(text: string, capabilities: readonly Capability[]): boolean {
  const words = text.trim().split(/\s+/).length;
  return capabilities.length >= 1 && capabilities.length <= 3 && words <= 16;
}
