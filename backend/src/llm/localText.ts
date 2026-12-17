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
  askUnknownPlace:
    'I do not know a coastal place in India called “{name}”. Which place do you mean?',
  askWhichPlace: '“{name}” covers more than one stretch of coast. Which place do you mean?',
  placeOptions: 'For example: {list}.',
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
  zonesUnread:
    'Fishing zones could not be read from INCOIS just now. This does not mean there are none.',
  zonesOld:
    'There is no current INCOIS fishing-zone advisory, only an old one. Do not plan a trip on it.',
  zonesNone: 'INCOIS lists no fishing zone within reach right now.',
  warningsInForce: 'Official warnings in force for this area: {n}. Follow them.',
  forecastOnly: 'This level comes from forecast figures only.',
  bulletinUnread: 'The official IMD marine bulletin could not be read.',
} as const;

export type LocalTextKey = keyof typeof EN;

const TEXT: Readonly<Record<string, Readonly<Record<LocalTextKey, string>>>> = {
  en: EN,
  hi: {
    askLocation: 'आप कहाँ हैं? अपनी जगह साझा करें, या पास के बंदरगाह का नाम बताएँ।',
    askUnknownPlace: 'मुझे भारत के तट पर “{name}” नाम की जगह नहीं मिली। आप किस जगह की बात कर रहे हैं?',
    askWhichPlace: '“{name}” में तट के कई हिस्से आते हैं। आप किस जगह की बात कर रहे हैं?',
    placeOptions: 'जैसे: {list}।',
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
    zonesUnread: 'INCOIS से मछली क्षेत्र अभी पढ़े नहीं जा सके। इसका मतलब यह नहीं कि कोई क्षेत्र नहीं है।',
    zonesOld: 'INCOIS की अभी की मछली क्षेत्र सलाह नहीं है, सिर्फ़ पुरानी है। उसके भरोसे न जाएँ।',
    zonesNone: 'INCOIS की सूची में अभी पहुँच के अंदर कोई मछली क्षेत्र नहीं है।',
    warningsInForce: 'इस इलाके के लिए लागू सरकारी चेतावनियाँ: {n}। इनका पालन करें।',
    forecastOnly: 'यह स्तर सिर्फ़ पूर्वानुमान के आँकड़ों से है।',
    bulletinUnread: 'IMD का समुद्री बुलेटिन पढ़ा नहीं जा सका।',
  },
  mr: {
    askLocation: 'तुम्ही कुठे आहात? तुमचे ठिकाण शेअर करा, किंवा जवळच्या बंदराचे नाव सांगा.',
    askUnknownPlace:
      'भारताच्या किनाऱ्यावर “{name}” नावाचे ठिकाण मला सापडले नाही. तुम्हाला कोणते ठिकाण म्हणायचे आहे?',
    askWhichPlace: '“{name}” मध्ये किनाऱ्याचे अनेक भाग येतात. तुम्हाला कोणते ठिकाण म्हणायचे आहे?',
    placeOptions: 'उदाहरणार्थ: {list}.',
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
    zonesUnread: 'INCOIS कडून मासेमारी क्षेत्रे आत्ता वाचता आली नाहीत. याचा अर्थ क्षेत्रे नाहीत असा नाही.',
    zonesOld: 'INCOIS चा सध्याचा मासेमारी क्षेत्र सल्ला नाही, फक्त जुना आहे. त्यावर अवलंबून जाऊ नका.',
    zonesNone: 'INCOIS च्या यादीत सध्या आवाक्यातील मासेमारी क्षेत्र नाही.',
    warningsInForce: 'या भागासाठी लागू अधिकृत इशारे: {n}. त्यांचे पालन करा.',
    forecastOnly: 'ही पातळी फक्त अंदाजाच्या आकड्यांवरून आहे.',
    bulletinUnread: 'IMD चे सागरी बुलेटिन वाचता आले नाही.',
  },
  bn: {
    askLocation: 'আপনি কোথায় আছেন? আপনার অবস্থান জানান, অথবা কাছের বন্দরের নাম বলুন।',
    askUnknownPlace: 'ভারতের উপকূলে “{name}” নামে কোনো জায়গা পেলাম না। আপনি কোন জায়গার কথা বলছেন?',
    askWhichPlace: '“{name}” বলতে উপকূলের একাধিক অংশ বোঝায়। আপনি কোন জায়গার কথা বলছেন?',
    placeOptions: 'যেমন: {list}।',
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
    zonesUnread: 'INCOIS থেকে মাছ ধরার এলাকা এখন পড়া যায়নি। এর মানে এই নয় যে কোনো এলাকা নেই।',
    zonesOld: 'INCOIS-এর বর্তমান মাছ ধরার এলাকার পরামর্শ নেই, শুধু পুরনোটি আছে। তার ভরসায় যাবেন না।',
    zonesNone: 'INCOIS-এর তালিকায় এখন নাগালের মধ্যে কোনো মাছ ধরার এলাকা নেই।',
    warningsInForce: 'এই এলাকার জন্য জারি সরকারি সতর্কতা: {n}। এগুলি মেনে চলুন।',
    forecastOnly: 'এই মাত্রা শুধু পূর্বাভাসের হিসাব থেকে।',
    bulletinUnread: 'IMD-এর সমুদ্র বুলেটিন পড়া যায়নি।',
  },
  ta: {
    askLocation:
      'நீங்கள் எங்கே இருக்கிறீர்கள்? உங்கள் இடத்தைப் பகிருங்கள், அல்லது அருகிலுள்ள துறைமுகத்தின் பெயரைச் சொல்லுங்கள்.',
    askUnknownPlace: 'இந்தியக் கடற்கரையில் “{name}” என்ற இடம் எனக்குத் தெரியவில்லை. எந்த இடத்தைச் சொல்கிறீர்கள்?',
    askWhichPlace: '“{name}” கடற்கரையின் பல பகுதிகளைக் குறிக்கும். எந்த இடத்தைச் சொல்கிறீர்கள்?',
    placeOptions: 'உதாரணமாக: {list}.',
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
    zonesUnread:
      'INCOIS மீன்பிடி மண்டலங்களை இப்போது படிக்க முடியவில்லை. மண்டலங்கள் இல்லை என்று இதற்குப் பொருள் இல்லை.',
    zonesOld:
      'தற்போதைய INCOIS மீன்பிடி மண்டல அறிவிப்பு இல்லை, பழையது மட்டுமே உள்ளது. அதை நம்பிப் போக வேண்டாம்.',
    zonesNone: 'INCOIS பட்டியலில் இப்போது எட்டும் தூரத்தில் மீன்பிடி மண்டலம் இல்லை.',
    warningsInForce: 'இந்தப் பகுதிக்கு நடப்பில் உள்ள அதிகாரப்பூர்வ எச்சரிக்கைகள்: {n}. அவற்றைப் பின்பற்றுங்கள்.',
    forecastOnly: 'இந்த நிலை முன்னறிவிப்பு எண்களிலிருந்து மட்டுமே.',
    bulletinUnread: 'IMD கடல் அறிக்கையைப் படிக்க முடியவில்லை.',
  },
  te: {
    askLocation: 'మీరు ఎక్కడ ఉన్నారు? మీ స్థానాన్ని పంచుకోండి, లేదా దగ్గరి ఓడరేవు పేరు చెప్పండి.',
    askUnknownPlace: 'భారత తీరంలో “{name}” అనే చోటు నాకు దొరకలేదు. మీరు ఏ చోటు గురించి అడుగుతున్నారు?',
    askWhichPlace: '“{name}” అంటే తీరంలో చాలా భాగాలు వస్తాయి. మీరు ఏ చోటు గురించి అడుగుతున్నారు?',
    placeOptions: 'ఉదాహరణకు: {list}.',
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
    zonesUnread: 'INCOIS చేపల జోన్లను ఇప్పుడు చదవలేకపోయాం. అంటే జోన్లు లేవని అర్థం కాదు.',
    zonesOld: 'ప్రస్తుత INCOIS చేపల జోన్ సలహా లేదు, పాతది మాత్రమే ఉంది. దానిపై ఆధారపడి వెళ్లకండి.',
    zonesNone: 'INCOIS జాబితాలో ఇప్పుడు అందుబాటు దూరంలో చేపల జోన్ లేదు.',
    warningsInForce: 'ఈ ప్రాంతానికి అమలులో ఉన్న అధికారిక హెచ్చరికలు: {n}. వాటిని పాటించండి.',
    forecastOnly: 'ఈ స్థాయి సూచన అంకెల నుండి మాత్రమే.',
    bulletinUnread: 'IMD సముద్ర బులెటిన్ చదవలేకపోయాం.',
  },
  ml: {
    askLocation: 'നിങ്ങൾ എവിടെയാണ്? നിങ്ങളുടെ സ്ഥലം പങ്കിടുക, അല്ലെങ്കിൽ അടുത്ത തുറമുഖത്തിന്റെ പേര് പറയുക.',
    askUnknownPlace: 'ഇന്ത്യയുടെ തീരത്ത് “{name}” എന്ന സ്ഥലം എനിക്ക് കണ്ടെത്താനായില്ല. ഏത് സ്ഥലമാണ് ഉദ്ദേശിക്കുന്നത്?',
    askWhichPlace: '“{name}” തീരത്തിന്റെ പല ഭാഗങ്ങൾ ഉൾപ്പെടുന്നതാണ്. ഏത് സ്ഥലമാണ് ഉദ്ദേശിക്കുന്നത്?',
    placeOptions: 'ഉദാഹരണത്തിന്: {list}.',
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
    zonesUnread: 'INCOIS മീൻപിടി മേഖലകൾ ഇപ്പോൾ വായിക്കാനായില്ല. മേഖലകളില്ല എന്നല്ല ഇതിനർത്ഥം.',
    zonesOld: 'നിലവിലുള്ള INCOIS മീൻപിടി മേഖല നിർദ്ദേശമില്ല, പഴയതു മാത്രമേയുള്ളൂ. അതിനെ ആശ്രയിച്ച് പോകരുത്.',
    zonesNone: 'INCOIS പട്ടികയിൽ ഇപ്പോൾ എത്താവുന്ന ദൂരത്തിൽ മീൻപിടി മേഖലയില്ല.',
    warningsInForce: 'ഈ പ്രദേശത്തിന് നിലവിലുള്ള ഔദ്യോഗിക മുന്നറിയിപ്പുകൾ: {n}. അവ പാലിക്കുക.',
    forecastOnly: 'ഈ നില പ്രവചന കണക്കുകളിൽ നിന്ന് മാത്രമാണ്.',
    bulletinUnread: 'IMD കടൽ ബുള്ളറ്റിൻ വായിക്കാനായില്ല.',
  },
  kn: {
    askLocation: 'ನೀವು ಎಲ್ಲಿದ್ದೀರಿ? ನಿಮ್ಮ ಸ್ಥಳವನ್ನು ಹಂಚಿಕೊಳ್ಳಿ, ಅಥವಾ ಹತ್ತಿರದ ಬಂದರಿನ ಹೆಸರು ಹೇಳಿ.',
    askUnknownPlace: 'ಭಾರತದ ಕರಾವಳಿಯಲ್ಲಿ “{name}” ಎಂಬ ಸ್ಥಳ ನನಗೆ ಸಿಗಲಿಲ್ಲ. ನೀವು ಯಾವ ಸ್ಥಳದ ಬಗ್ಗೆ ಕೇಳುತ್ತಿದ್ದೀರಿ?',
    askWhichPlace: '“{name}” ಕರಾವಳಿಯ ಹಲವು ಭಾಗಗಳನ್ನು ಒಳಗೊಂಡಿದೆ. ನೀವು ಯಾವ ಸ್ಥಳದ ಬಗ್ಗೆ ಕೇಳುತ್ತಿದ್ದೀರಿ?',
    placeOptions: 'ಉದಾಹರಣೆಗೆ: {list}.',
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
    zonesUnread: 'INCOIS ಮೀನುಗಾರಿಕೆ ವಲಯಗಳನ್ನು ಈಗ ಓದಲಾಗಲಿಲ್ಲ. ವಲಯಗಳಿಲ್ಲ ಎಂದು ಇದರ ಅರ್ಥವಲ್ಲ.',
    zonesOld: 'ಈಗಿನ INCOIS ಮೀನುಗಾರಿಕೆ ವಲಯ ಸಲಹೆ ಇಲ್ಲ, ಹಳೆಯದು ಮಾತ್ರ ಇದೆ. ಅದನ್ನು ನಂಬಿ ಹೋಗಬೇಡಿ.',
    zonesNone: 'INCOIS ಪಟ್ಟಿಯಲ್ಲಿ ಈಗ ತಲುಪುವ ದೂರದಲ್ಲಿ ಮೀನುಗಾರಿಕೆ ವಲಯ ಇಲ್ಲ.',
    warningsInForce: 'ಈ ಪ್ರದೇಶಕ್ಕೆ ಜಾರಿಯಲ್ಲಿರುವ ಅಧಿಕೃತ ಎಚ್ಚರಿಕೆಗಳು: {n}. ಅವುಗಳನ್ನು ಪಾಲಿಸಿ.',
    forecastOnly: 'ಈ ಮಟ್ಟ ಮುನ್ಸೂಚನೆಯ ಅಂಕಿಗಳಿಂದ ಮಾತ್ರ.',
    bulletinUnread: 'IMD ಸಮುದ್ರ ಬುಲೆಟಿನ್ ಓದಲಾಗಲಿಲ್ಲ.',
  },
  gu: {
    askLocation: 'તમે ક્યાં છો? તમારું સ્થાન શેર કરો, અથવા નજીકના બંદરનું નામ કહો.',
    askUnknownPlace: 'ભારતના દરિયાકાંઠે “{name}” નામની જગ્યા મને મળી નહીં. તમે કઈ જગ્યાની વાત કરો છો?',
    askWhichPlace: '“{name}” માં કાંઠાના ઘણા ભાગ આવે છે. તમે કઈ જગ્યાની વાત કરો છો?',
    placeOptions: 'જેમ કે: {list}.',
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
    zonesUnread: 'INCOIS ના માછીમારી વિસ્તારો અત્યારે વાંચી શકાયા નથી. એનો અર્થ એ નથી કે કોઈ વિસ્તાર નથી.',
    zonesOld: 'INCOIS ની હાલની માછીમારી વિસ્તાર સલાહ નથી, ફક્ત જૂની છે. તેના ભરોસે ન જાઓ.',
    zonesNone: 'INCOIS ની યાદીમાં અત્યારે પહોંચમાં કોઈ માછીમારી વિસ્તાર નથી.',
    warningsInForce: 'આ વિસ્તાર માટે અમલમાં સત્તાવાર ચેતવણીઓ: {n}. તેનું પાલન કરો.',
    forecastOnly: 'આ સ્તર ફક્ત આગાહીના આંકડા પરથી છે.',
    bulletinUnread: 'IMD નું દરિયાઈ બુલેટિન વાંચી શકાયું નથી.',
  },
  or: {
    askLocation: 'ଆପଣ କେଉଁଠି ଅଛନ୍ତି? ଆପଣଙ୍କ ସ୍ଥାନ ସେୟାର କରନ୍ତୁ, କିମ୍ବା ପାଖ ବନ୍ଦରର ନାମ କୁହନ୍ତୁ।',
    askUnknownPlace: 'ଭାରତର ଉପକୂଳରେ “{name}” ନାମକ ସ୍ଥାନ ମୋତେ ମିଳିଲା ନାହିଁ। ଆପଣ କେଉଁ ସ୍ଥାନ କଥା କହୁଛନ୍ତି?',
    askWhichPlace: '“{name}” ରେ ଉପକୂଳର ଅନେକ ଅଂଶ ଆସେ। ଆପଣ କେଉଁ ସ୍ଥାନ କଥା କହୁଛନ୍ତି?',
    placeOptions: 'ଯେପରି: {list}।',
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
    zonesUnread: 'INCOIS ର ମାଛ ଧରିବା ଅଞ୍ଚଳ ବର୍ତ୍ତମାନ ପଢ଼ାଯାଇପାରିଲା ନାହିଁ। ଏହାର ଅର୍ଥ ନୁହେଁ ଯେ କୌଣସି ଅଞ୍ଚଳ ନାହିଁ।',
    zonesOld:
      'INCOIS ର ବର୍ତ୍ତମାନର ମାଛ ଧରିବା ଅଞ୍ଚଳ ପରାମର୍ଶ ନାହିଁ, କେବଳ ପୁରୁଣା ଅଛି। ତା ଉପରେ ଭରସା କରି ଯାଆନ୍ତୁ ନାହିଁ।',
    zonesNone: 'INCOIS ତାଲିକାରେ ବର୍ତ୍ତମାନ ପହଞ୍ଚ ଭିତରେ କୌଣସି ମାଛ ଧରିବା ଅଞ୍ଚଳ ନାହିଁ।',
    warningsInForce: 'ଏହି ଅଞ୍ଚଳ ପାଇଁ ଲାଗୁ ଥିବା ସରକାରୀ ଚେତାବନୀ: {n}। ସେଗୁଡ଼ିକ ମାନନ୍ତୁ।',
    forecastOnly: 'ଏହି ସ୍ତର କେବଳ ପୂର୍ବାନୁମାନ ସଂଖ୍ୟାରୁ।',
    bulletinUnread: 'IMD ର ସମୁଦ୍ର ବୁଲେଟିନ ପଢ଼ାଯାଇପାରିଲା ନାହିଁ।',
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
