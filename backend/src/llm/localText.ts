import type { RiskLevel } from '@saagardrishti/shared';

/**
 * The few sentences that must reach a fisherman in their own language whether
 * or not a language model is available: the question we need answered, the
 * hazard level, and "we could not check the official warnings".
 *
 * Fixed text, so a critical line is never at the mercy of a translation or a
 * quota. English is the per-key fallback. `{n}`-style placeholders are filled
 * by `localText`.
 */
const EN = {
  askLocation: 'Where are you? Share your location, or tell me the nearest harbour.',
  askZone:
    'Which fishing zone do you mean? I have no list of zones open in this chat. Ask me to find fishing zones first.',
  warningsUnverified:
    'Official warnings could not be checked right now. This does NOT mean there are none. Confirm with IMD or your harbour before going out.',
  hazard: 'Hazard level: {level}.',
  low: 'LOW',
  moderate: 'MODERATE',
  high: 'HIGH — conditions are poor',
  severe: 'SEVERE — dangerous',
  waves: 'Highest waves: {n} m.',
  wind: 'Strongest wind: {n} km/h.',
  zone: 'Fishing zone {n}: {d} km, {dir}.',
  details: 'Full details in English:',
} as const;

export type LocalTextKey = keyof typeof EN;

const TEXT: Readonly<Record<string, Readonly<Record<LocalTextKey, string>>>> = {
  en: EN,
  hi: {
    askLocation: 'आप कहाँ हैं? अपनी जगह साझा करें, या पास के बंदरगाह का नाम बताएँ।',
    askZone: 'आप किस मछली क्षेत्र की बात कर रहे हैं? पहले मुझसे मछली के क्षेत्र ढूँढने को कहें।',
    warningsUnverified:
      'सरकारी चेतावनियाँ अभी जाँची नहीं जा सकीं। इसका मतलब यह नहीं कि कोई चेतावनी नहीं है। जाने से पहले IMD या अपने बंदरगाह से पक्का करें।',
    hazard: 'ख़तरे का स्तर: {level}।',
    low: 'कम',
    moderate: 'मध्यम',
    high: 'ज़्यादा — हालात ख़राब हैं',
    severe: 'बहुत ज़्यादा — ख़तरनाक',
    waves: 'सबसे ऊँची लहरें: {n} m।',
    wind: 'सबसे तेज़ हवा: {n} km/h।',
    zone: 'मछली क्षेत्र {n}: {d} km, {dir}।',
    details: 'पूरी जानकारी अंग्रेज़ी में:',
  },
  mr: {
    askLocation: 'तुम्ही कुठे आहात? तुमचे ठिकाण शेअर करा, किंवा जवळच्या बंदराचे नाव सांगा.',
    askZone: 'तुम्ही कोणत्या मासेमारी क्षेत्राबद्दल विचारत आहात? आधी मला मासेमारी क्षेत्रे शोधायला सांगा.',
    warningsUnverified:
      'अधिकृत इशारे आत्ता तपासता आले नाहीत. याचा अर्थ इशारा नाही असा नाही. जाण्यापूर्वी IMD किंवा तुमच्या बंदराकडून खात्री करा.',
    hazard: 'धोक्याची पातळी: {level}.',
    low: 'कमी',
    moderate: 'मध्यम',
    high: 'जास्त — परिस्थिती खराब आहे',
    severe: 'अतिशय जास्त — धोकादायक',
    waves: 'सर्वात उंच लाटा: {n} m.',
    wind: 'सर्वात जोरदार वारा: {n} km/h.',
    zone: 'मासेमारी क्षेत्र {n}: {d} km, {dir}.',
    details: 'संपूर्ण माहिती इंग्रजीत:',
  },
  bn: {
    askLocation: 'আপনি কোথায় আছেন? আপনার অবস্থান জানান, অথবা কাছের বন্দরের নাম বলুন।',
    askZone: 'আপনি কোন মাছ ধরার এলাকার কথা বলছেন? আগে আমাকে মাছ ধরার এলাকা খুঁজতে বলুন।',
    warningsUnverified:
      'সরকারি সতর্কতা এখন যাচাই করা যায়নি। এর মানে এই নয় যে কোনো সতর্কতা নেই। যাওয়ার আগে IMD বা আপনার বন্দর থেকে নিশ্চিত হন।',
    hazard: 'বিপদের মাত্রা: {level}।',
    low: 'কম',
    moderate: 'মাঝারি',
    high: 'বেশি — অবস্থা খারাপ',
    severe: 'খুব বেশি — বিপজ্জনক',
    waves: 'সবচেয়ে উঁচু ঢেউ: {n} m।',
    wind: 'সবচেয়ে জোর বাতাস: {n} km/h।',
    zone: 'মাছ ধরার এলাকা {n}: {d} km, {dir}।',
    details: 'সম্পূর্ণ তথ্য ইংরেজিতে:',
  },
  ta: {
    askLocation:
      'நீங்கள் எங்கே இருக்கிறீர்கள்? உங்கள் இடத்தைப் பகிருங்கள், அல்லது அருகிலுள்ள துறைமுகத்தின் பெயரைச் சொல்லுங்கள்.',
    askZone: 'எந்த மீன்பிடி பகுதியைக் கேட்கிறீர்கள்? முதலில் மீன்பிடி பகுதிகளைத் தேடச் சொல்லுங்கள்.',
    warningsUnverified:
      'அதிகாரப்பூர்வ எச்சரிக்கைகளை இப்போது சரிபார்க்க முடியவில்லை. எச்சரிக்கை இல்லை என்று அர்த்தம் இல்லை. செல்லும் முன் IMD அல்லது உங்கள் துறைமுகத்தில் உறுதி செய்யுங்கள்.',
    hazard: 'ஆபத்து நிலை: {level}.',
    low: 'குறைவு',
    moderate: 'நடுத்தரம்',
    high: 'அதிகம் — நிலைமை மோசம்',
    severe: 'மிக அதிகம் — ஆபத்தானது',
    waves: 'அதிகபட்ச அலை உயரம்: {n} m.',
    wind: 'அதிகபட்ச காற்று வேகம்: {n} km/h.',
    zone: 'மீன்பிடி பகுதி {n}: {d} km, {dir}.',
    details: 'முழு விவரம் ஆங்கிலத்தில்:',
  },
  te: {
    askLocation: 'మీరు ఎక్కడ ఉన్నారు? మీ స్థానాన్ని పంచుకోండి, లేదా దగ్గరి ఓడరేవు పేరు చెప్పండి.',
    askZone: 'మీరు ఏ చేపల వేట ప్రాంతం గురించి అడుగుతున్నారు? ముందుగా చేపల వేట ప్రాంతాలు వెతకమని అడగండి.',
    warningsUnverified:
      'అధికారిక హెచ్చరికలను ఇప్పుడు తనిఖీ చేయలేకపోయాము. అంటే హెచ్చరికలు లేవని అర్థం కాదు. వెళ్లే ముందు IMD లేదా మీ ఓడరేవులో నిర్ధారించుకోండి.',
    hazard: 'ప్రమాద స్థాయి: {level}.',
    low: 'తక్కువ',
    moderate: 'మధ్యస్థం',
    high: 'ఎక్కువ — పరిస్థితులు బాగాలేవు',
    severe: 'చాలా ఎక్కువ — ప్రమాదకరం',
    waves: 'అత్యధిక అలలు: {n} m.',
    wind: 'అత్యధిక గాలి: {n} km/h.',
    zone: 'చేపల వేట ప్రాంతం {n}: {d} km, {dir}.',
    details: 'పూర్తి వివరాలు ఇంగ్లీషులో:',
  },
  ml: {
    askLocation: 'നിങ്ങൾ എവിടെയാണ്? നിങ്ങളുടെ സ്ഥലം പങ്കിടുക, അല്ലെങ്കിൽ അടുത്ത തുറമുഖത്തിന്റെ പേര് പറയുക.',
    askZone: 'ഏത് മീൻപിടിത്ത മേഖലയെക്കുറിച്ചാണ് ചോദിക്കുന്നത്? ആദ്യം മീൻപിടിത്ത മേഖലകൾ കണ്ടെത്താൻ പറയുക.',
    warningsUnverified:
      'ഔദ്യോഗിക മുന്നറിയിപ്പുകൾ ഇപ്പോൾ പരിശോധിക്കാൻ കഴിഞ്ഞില്ല. മുന്നറിയിപ്പ് ഇല്ല എന്നല്ല ഇതിന്റെ അർത്ഥം. പോകുന്നതിന് മുമ്പ് IMD-യിലോ നിങ്ങളുടെ തുറമുഖത്തോ ഉറപ്പാക്കുക.',
    hazard: 'അപകട നില: {level}.',
    low: 'കുറവ്',
    moderate: 'ഇടത്തരം',
    high: 'കൂടുതൽ — സ്ഥിതി മോശം',
    severe: 'വളരെ കൂടുതൽ — അപകടകരം',
    waves: 'ഏറ്റവും ഉയർന്ന തിര: {n} m.',
    wind: 'ഏറ്റവും ശക്തമായ കാറ്റ്: {n} km/h.',
    zone: 'മീൻപിടിത്ത മേഖല {n}: {d} km, {dir}.',
    details: 'മുഴുവൻ വിവരങ്ങൾ ഇംഗ്ലീഷിൽ:',
  },
  kn: {
    askLocation: 'ನೀವು ಎಲ್ಲಿದ್ದೀರಿ? ನಿಮ್ಮ ಸ್ಥಳವನ್ನು ಹಂಚಿಕೊಳ್ಳಿ, ಅಥವಾ ಹತ್ತಿರದ ಬಂದರಿನ ಹೆಸರು ಹೇಳಿ.',
    askZone: 'ನೀವು ಯಾವ ಮೀನುಗಾರಿಕೆ ವಲಯದ ಬಗ್ಗೆ ಕೇಳುತ್ತಿದ್ದೀರಿ? ಮೊದಲು ಮೀನುಗಾರಿಕೆ ವಲಯಗಳನ್ನು ಹುಡುಕಲು ಹೇಳಿ.',
    warningsUnverified:
      'ಅಧಿಕೃತ ಎಚ್ಚರಿಕೆಗಳನ್ನು ಈಗ ಪರಿಶೀಲಿಸಲು ಆಗಲಿಲ್ಲ. ಇದರ ಅರ್ಥ ಎಚ್ಚರಿಕೆ ಇಲ್ಲ ಎಂದಲ್ಲ. ಹೋಗುವ ಮೊದಲು IMD ಅಥವಾ ನಿಮ್ಮ ಬಂದರಿನಲ್ಲಿ ಖಚಿತಪಡಿಸಿಕೊಳ್ಳಿ.',
    hazard: 'ಅಪಾಯದ ಮಟ್ಟ: {level}.',
    low: 'ಕಡಿಮೆ',
    moderate: 'ಮಧ್ಯಮ',
    high: 'ಹೆಚ್ಚು — ಪರಿಸ್ಥಿತಿ ಚೆನ್ನಾಗಿಲ್ಲ',
    severe: 'ತುಂಬಾ ಹೆಚ್ಚು — ಅಪಾಯಕಾರಿ',
    waves: 'ಅತಿ ಎತ್ತರದ ಅಲೆಗಳು: {n} m.',
    wind: 'ಅತಿ ಜೋರಾದ ಗಾಳಿ: {n} km/h.',
    zone: 'ಮೀನುಗಾರಿಕೆ ವಲಯ {n}: {d} km, {dir}.',
    details: 'ಪೂರ್ಣ ವಿವರ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ:',
  },
  gu: {
    askLocation: 'તમે ક્યાં છો? તમારું સ્થાન શેર કરો, અથવા નજીકના બંદરનું નામ કહો.',
    askZone: 'તમે કયા માછીમારી વિસ્તારની વાત કરો છો? પહેલાં મને માછીમારી વિસ્તારો શોધવા કહો.',
    warningsUnverified:
      'સત્તાવાર ચેતવણીઓ હમણાં તપાસી શકાઈ નથી. એનો અર્થ એ નથી કે કોઈ ચેતવણી નથી. જતાં પહેલાં IMD અથવા તમારા બંદર પાસે ખાતરી કરો.',
    hazard: 'જોખમનું સ્તર: {level}.',
    low: 'ઓછું',
    moderate: 'મધ્યમ',
    high: 'વધારે — સ્થિતિ ખરાબ છે',
    severe: 'ખૂબ વધારે — જોખમી',
    waves: 'સૌથી ઊંચાં મોજાં: {n} m.',
    wind: 'સૌથી તેજ પવન: {n} km/h.',
    zone: 'માછીમારી વિસ્તાર {n}: {d} km, {dir}.',
    details: 'સંપૂર્ણ વિગત અંગ્રેજીમાં:',
  },
  or: {
    askLocation: 'ଆପଣ କେଉଁଠି ଅଛନ୍ତି? ଆପଣଙ୍କ ସ୍ଥାନ ସେୟାର କରନ୍ତୁ, କିମ୍ବା ପାଖ ବନ୍ଦରର ନାମ କୁହନ୍ତୁ।',
    askZone: 'ଆପଣ କେଉଁ ମାଛ ଧରିବା ଅଞ୍ଚଳ କଥା କହୁଛନ୍ତି? ପ୍ରଥମେ ମୋତେ ମାଛ ଧରିବା ଅଞ୍ଚଳ ଖୋଜିବାକୁ କୁହନ୍ତୁ।',
    warningsUnverified:
      'ସରକାରୀ ଚେତାବନୀ ବର୍ତ୍ତମାନ ଯାଞ୍ଚ ହୋଇପାରିଲା ନାହିଁ। ଏହାର ଅର୍ଥ ନୁହେଁ ଯେ କୌଣସି ଚେତାବନୀ ନାହିଁ। ଯିବା ପୂର୍ବରୁ IMD କିମ୍ବା ଆପଣଙ୍କ ବନ୍ଦରରୁ ନିଶ୍ଚିତ କରନ୍ତୁ।',
    hazard: 'ବିପଦ ସ୍ତର: {level}।',
    low: 'କମ୍',
    moderate: 'ମଧ୍ୟମ',
    high: 'ଅଧିକ — ପରିସ୍ଥିତି ଖରାପ',
    severe: 'ବହୁତ ଅଧିକ — ବିପଜ୍ଜନକ',
    waves: 'ସବୁଠାରୁ ଉଚ୍ଚ ଲହଡ଼ି: {n} m।',
    wind: 'ସବୁଠାରୁ ଜୋର ପବନ: {n} km/h।',
    zone: 'ମାଛ ଧରିବା ଅଞ୍ଚଳ {n}: {d} km, {dir}।',
    details: 'ସମ୍ପୂର୍ଣ୍ଣ ବିବରଣୀ ଇଂରାଜୀରେ:',
  },
};

export function localText(
  locale: string,
  key: LocalTextKey,
  values: Readonly<Record<string, string | number>> = {},
): string {
  const text = TEXT[locale]?.[key] ?? EN[key];
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

/** The hazard verdict as fixed text, or null when there is none to give. */
export function localHazard(locale: string, level: RiskLevel): string | null {
  return level === 'unknown'
    ? null
    : localText(locale, 'hazard', { level: localText(locale, level) });
}
