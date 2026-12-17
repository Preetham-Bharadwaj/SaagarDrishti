import type {
  SafetyActionCode,
  SafetyAlert,
  SafetyAlertCode,
  SafetyAssessment,
  SafetyLimitationCode,
} from './safety';

/**
 * What a safety alert says, in every supported language.
 *
 * Fixed sentences with the figures dropped in, for the same reason as
 * `safetyText.ts`: a warning must read the same, with the same numbers,
 * whether or not a language model is reachable. Used by the API and the
 * interface. An official warning has no template: its issuer's own words are
 * shown as issued.
 *
 * The translations have not been reviewed by native speakers.
 */

type SentenceKey =
  | Exclude<SafetyAlertCode, 'official_warning'>
  /** Added when the alert is for the chosen fishing zone. */
  | 'at_destination'
  /** Added when the boundary is a derived line. */
  | 'approximate'
  /** Added when the source could not be read again. */
  | 'not_rechecked'
  | `act_${SafetyActionCode}`
  | `limit_${SafetyLimitationCode}`
  | `assess_${SafetyAssessment['status']}`;

type Sentences = Readonly<Record<SentenceKey, string>>;

const EN: Sentences = {
  cyclone_near: '{name} is about {d} km away. Reported by {source}.',
  waves_high: 'Waves up to {v} m are forecast, highest {time}.',
  swell_high: 'Swell up to {v} m is forecast, highest {time}.',
  wind_high: 'Wind up to {v} km/h, counting gusts, is forecast, strongest {time}.',
  thunderstorm: 'Thunderstorms are in the forecast from {time}. This is not observed lightning.',
  visibility_low: 'Visibility may fall to {v} km, lowest {time}.',
  zone_inside: 'You are inside {name}. Fishing may be restricted here.',
  zone_near: '{name} is about {d} km away.',
  zone_approaching: 'You are moving towards {name}: about {d} km, {m} minutes.',
  zone_uncertain:
    'Your GPS is only accurate to {a} m, and {name} is {d} km away. You may already be at it or across it.',
  zone_outside: 'You appear to be outside {name}.',
  community_hazard: 'Reported by fishermen about {d} km away ({n}). Not verified.',
  route_restricted: 'Your planned route crosses {name}.',
  at_destination: 'This is for the fishing zone you chose, not where you are.',
  approximate: 'This line is approximate, not the legal boundary.',
  not_rechecked: 'This could not be checked again just now.',
  act_follow_issuer: 'Follow the instructions of {issuer}.',
  act_check_bulletin: 'Check the IMD sea bulletin. Be ready to head for shelter.',
  act_turn_away: 'Turn away from it and confirm your position.',
  act_confirm_position: 'Keep well clear until your position is certain.',
  act_confirm_rules: 'Ask the fisheries or forest department what is allowed here.',
  act_keep_lookout: 'Keep a good lookout there.',
  act_replan_route: 'Choose another route.',
  limit_warnings_unverified:
    'Official warnings could not be checked. This does NOT mean there are none.',
  limit_warnings_partial:
    'Only some official warning sources could be read. Check the IMD sea bulletin too.',
  limit_cyclone_unverified: 'No cyclone feed could be read.',
  limit_forecast_missing: 'The wave or wind forecast for this position could not be read.',
  limit_position_stale: 'Your position is old, so it was not used.',
  limit_position_inaccurate: 'Your GPS position is not accurate.',
  limit_position_manual: 'This is for the harbour you picked, not for where you are.',
  limit_zones_unavailable: 'Boundaries could not be checked.',
  limit_boundary_not_loaded:
    'The international boundary line is not in our data. We cannot warn you about crossing it.',
  limit_zones_approximate: 'The boundaries here are approximate, not legal lines.',
  limit_no_lightning_feed: 'There is no live lightning feed, only the forecast.',
  limit_community_unavailable: 'Reports from fishermen could not be read.',
  assess_hazards: 'Hazards found',
  assess_none_found: 'No hazard found in what was checked. This is not an all-clear.',
  assess_insufficient: 'Not enough information to judge conditions here.',
};

const TEXT: Readonly<Record<string, Sentences>> = {
  en: EN,
  hi: {
    cyclone_near: '{name} लगभग {d} km दूर है। सूचना: {source}।',
    waves_high: '{v} m तक ऊँची लहरों का अनुमान है, सबसे ऊँची {time}।',
    swell_high: '{v} m तक महातरंग (swell) का अनुमान है, सबसे ऊँची {time}।',
    wind_high: 'झोंकों सहित {v} km/h तक हवा का अनुमान है, सबसे तेज़ {time}।',
    thunderstorm: '{time} से गरज-चमक का अनुमान है। यह देखी गई बिजली नहीं है।',
    visibility_low: 'दृश्यता घटकर {v} km हो सकती है, सबसे कम {time}।',
    zone_inside: 'आप {name} के अंदर हैं। यहाँ मछली पकड़ने पर रोक हो सकती है।',
    zone_near: '{name} लगभग {d} km दूर है।',
    zone_approaching: 'आप {name} की ओर बढ़ रहे हैं: लगभग {d} km, {m} मिनट।',
    zone_uncertain:
      'आपका GPS केवल {a} m तक सही है और {name} {d} km दूर है। हो सकता है आप वहाँ पहुँच चुके हों या पार कर चुके हों।',
    zone_outside: 'आप {name} के बाहर लगते हैं।',
    community_hazard: 'मछुआरों ने लगभग {d} km दूर इसकी सूचना दी ({n})। जाँचा नहीं गया।',
    route_restricted: 'आपका रास्ता {name} से होकर जाता है।',
    at_destination: 'यह आपके चुने मछली क्षेत्र के लिए है, जहाँ आप हैं वहाँ के लिए नहीं।',
    approximate: 'यह रेखा अनुमानित है, कानूनी सीमा नहीं।',
    not_rechecked: 'इसे अभी दोबारा जाँचा नहीं जा सका।',
    act_follow_issuer: '{issuer} के निर्देशों का पालन करें।',
    act_check_bulletin: 'IMD का समुद्री बुलेटिन देखें। आश्रय की ओर जाने को तैयार रहें।',
    act_turn_away: 'उससे दूर मुड़ें और अपनी जगह पक्की करें।',
    act_confirm_position: 'जब तक अपनी जगह पक्की न हो, उससे काफ़ी दूर रहें।',
    act_confirm_rules: 'यहाँ क्या अनुमति है, मत्स्य या वन विभाग से पूछें।',
    act_keep_lookout: 'वहाँ अच्छी तरह नज़र रखें।',
    act_replan_route: 'दूसरा रास्ता चुनें।',
    limit_warnings_unverified:
      'आधिकारिक चेतावनियाँ जाँची नहीं जा सकीं। इसका मतलब यह नहीं कि कोई चेतावनी नहीं है।',
    limit_warnings_partial: 'केवल कुछ आधिकारिक चेतावनी स्रोत पढ़े जा सके। IMD का समुद्री बुलेटिन भी देखें।',
    limit_cyclone_unverified: 'चक्रवात की कोई जानकारी नहीं पढ़ी जा सकी।',
    limit_forecast_missing: 'इस जगह की लहर या हवा का अनुमान नहीं पढ़ा जा सका।',
    limit_position_stale: 'आपकी जगह की जानकारी पुरानी है, इसलिए इस्तेमाल नहीं की गई।',
    limit_position_inaccurate: 'आपकी GPS जगह सटीक नहीं है।',
    limit_position_manual: 'यह आपके चुने बंदरगाह के लिए है, जहाँ आप हैं वहाँ के लिए नहीं।',
    limit_zones_unavailable: 'सीमाएँ जाँची नहीं जा सकीं।',
    limit_boundary_not_loaded:
      'अंतरराष्ट्रीय सीमा रेखा हमारे डेटा में नहीं है। उसे पार करने की चेतावनी हम नहीं दे सकते।',
    limit_zones_approximate: 'यहाँ की सीमाएँ अनुमानित हैं, कानूनी रेखाएँ नहीं।',
    limit_no_lightning_feed: 'बिजली की सीधी जानकारी नहीं है, केवल अनुमान है।',
    limit_community_unavailable: 'मछुआरों की सूचनाएँ नहीं पढ़ी जा सकीं।',
    assess_hazards: 'ख़तरे मिले',
    assess_none_found: 'जो जाँचा गया उसमें कोई ख़तरा नहीं मिला। इसका मतलब सब सुरक्षित नहीं है।',
    assess_insufficient: 'यहाँ के हालात बताने के लिए जानकारी काफ़ी नहीं है।',
  },
  mr: {
    cyclone_near: '{name} सुमारे {d} km दूर आहे. माहिती: {source}.',
    waves_high: '{v} m पर्यंत उंच लाटांचा अंदाज आहे, सर्वात उंच {time}.',
    swell_high: '{v} m पर्यंत महातरंगांचा (swell) अंदाज आहे, सर्वात उंच {time}.',
    wind_high: 'झोतांसह {v} km/h पर्यंत वाऱ्याचा अंदाज आहे, सर्वात जोरदार {time}.',
    thunderstorm: '{time} पासून गडगडाटी वादळाचा अंदाज आहे. ही प्रत्यक्ष दिसलेली वीज नाही.',
    visibility_low: 'दृश्यता {v} km पर्यंत कमी होऊ शकते, सर्वात कमी {time}.',
    zone_inside: 'तुम्ही {name} च्या आत आहात. इथे मासेमारीवर निर्बंध असू शकतात.',
    zone_near: '{name} सुमारे {d} km दूर आहे.',
    zone_approaching: 'तुम्ही {name} कडे जात आहात: सुमारे {d} km, {m} मिनिटे.',
    zone_uncertain:
      'तुमचे GPS फक्त {a} m पर्यंत अचूक आहे आणि {name} {d} km दूर आहे. तुम्ही तिथे पोहोचला असाल किंवा ते ओलांडले असेल.',
    zone_outside: 'तुम्ही {name} च्या बाहेर असल्याचे दिसते.',
    community_hazard: 'मच्छिमारांनी सुमारे {d} km दूर हे कळवले ({n}). पडताळलेले नाही.',
    route_restricted: 'तुमचा मार्ग {name} मधून जातो.',
    at_destination: 'हे तुम्ही निवडलेल्या मासेमारी क्षेत्रासाठी आहे, तुम्ही आहात तिथले नाही.',
    approximate: 'ही रेषा अंदाजे आहे, कायदेशीर सीमा नाही.',
    not_rechecked: 'हे आत्ता पुन्हा तपासता आले नाही.',
    act_follow_issuer: '{issuer} च्या सूचनांचे पालन करा.',
    act_check_bulletin: 'IMD चे सागरी बुलेटिन पाहा. आसऱ्याला जाण्यास तयार राहा.',
    act_turn_away: 'त्यापासून दूर वळा आणि तुमचे ठिकाण निश्चित करा.',
    act_confirm_position: 'तुमचे ठिकाण निश्चित होईपर्यंत त्यापासून बरेच दूर राहा.',
    act_confirm_rules: 'इथे काय करता येते ते मत्स्य किंवा वन विभागाला विचारा.',
    act_keep_lookout: 'तिथे नीट लक्ष ठेवा.',
    act_replan_route: 'दुसरा मार्ग निवडा.',
    limit_warnings_unverified: 'अधिकृत इशारे तपासता आले नाहीत. याचा अर्थ इशारा नाही असा नाही.',
    limit_warnings_partial: 'काहीच अधिकृत इशारा स्रोत वाचता आले. IMD चे सागरी बुलेटिनही पाहा.',
    limit_cyclone_unverified: 'चक्रीवादळाची कोणतीही माहिती वाचता आली नाही.',
    limit_forecast_missing: 'या ठिकाणचा लाटा किंवा वाऱ्याचा अंदाज वाचता आला नाही.',
    limit_position_stale: 'तुमच्या ठिकाणाची माहिती जुनी आहे, म्हणून वापरली नाही.',
    limit_position_inaccurate: 'तुमचे GPS ठिकाण अचूक नाही.',
    limit_position_manual: 'हे तुम्ही निवडलेल्या बंदरासाठी आहे, तुम्ही आहात तिथले नाही.',
    limit_zones_unavailable: 'सीमा तपासता आल्या नाहीत.',
    limit_boundary_not_loaded:
      'आंतरराष्ट्रीय सीमारेषा आमच्या डेटामध्ये नाही. ती ओलांडण्याबद्दल आम्ही इशारा देऊ शकत नाही.',
    limit_zones_approximate: 'इथल्या सीमा अंदाजे आहेत, कायदेशीर रेषा नाहीत.',
    limit_no_lightning_feed: 'विजेची थेट माहिती नाही, फक्त अंदाज आहे.',
    limit_community_unavailable: 'मच्छिमारांच्या सूचना वाचता आल्या नाहीत.',
    assess_hazards: 'धोके आढळले',
    assess_none_found: 'जे तपासले त्यात धोका आढळला नाही. याचा अर्थ सर्व सुरक्षित असा नाही.',
    assess_insufficient: 'इथली परिस्थिती सांगण्यासाठी पुरेशी माहिती नाही.',
  },
  bn: {
    cyclone_near: '{name} প্রায় {d} km দূরে। জানিয়েছে: {source}।',
    waves_high: '{v} m পর্যন্ত ঢেউয়ের পূর্বাভাস আছে, সবচেয়ে উঁচু {time}।',
    swell_high: '{v} m পর্যন্ত স্ফীত ঢেউয়ের (swell) পূর্বাভাস আছে, সবচেয়ে উঁচু {time}।',
    wind_high: 'দমকা সহ {v} km/h পর্যন্ত বাতাসের পূর্বাভাস আছে, সবচেয়ে জোরালো {time}।',
    thunderstorm: '{time} থেকে বজ্রঝড়ের পূর্বাভাস আছে। এটি দেখা যাওয়া বজ্রপাত নয়।',
    visibility_low: 'দৃশ্যমানতা কমে {v} km হতে পারে, সবচেয়ে কম {time}।',
    zone_inside: 'আপনি {name}-এর ভিতরে আছেন। এখানে মাছ ধরায় নিষেধ থাকতে পারে।',
    zone_near: '{name} প্রায় {d} km দূরে।',
    zone_approaching: 'আপনি {name}-এর দিকে যাচ্ছেন: প্রায় {d} km, {m} মিনিট।',
    zone_uncertain:
      'আপনার GPS মাত্র {a} m পর্যন্ত সঠিক, আর {name} {d} km দূরে। আপনি হয়তো সেখানে পৌঁছে গেছেন বা পার হয়ে গেছেন।',
    zone_outside: 'মনে হচ্ছে আপনি {name}-এর বাইরে আছেন।',
    community_hazard: 'জেলেরা প্রায় {d} km দূরে এটি জানিয়েছেন ({n})। যাচাই করা হয়নি।',
    route_restricted: 'আপনার পথ {name} পার হয়ে যায়।',
    at_destination: 'এটি আপনার বেছে নেওয়া মাছ ধরার এলাকার জন্য, আপনি যেখানে আছেন তার জন্য নয়।',
    approximate: 'এই রেখাটি আনুমানিক, আইনি সীমানা নয়।',
    not_rechecked: 'এটি এখন আবার যাচাই করা যায়নি।',
    act_follow_issuer: '{issuer}-এর নির্দেশ মেনে চলুন।',
    act_check_bulletin: 'IMD-এর সমুদ্র বুলেটিন দেখুন। আশ্রয়ে যাওয়ার জন্য তৈরি থাকুন।',
    act_turn_away: 'সেখান থেকে ঘুরে যান এবং নিজের অবস্থান নিশ্চিত করুন।',
    act_confirm_position: 'অবস্থান নিশ্চিত না হওয়া পর্যন্ত অনেকটা দূরে থাকুন।',
    act_confirm_rules: 'এখানে কী করা যায় তা মৎস্য বা বন দপ্তরকে জিজ্ঞাসা করুন।',
    act_keep_lookout: 'সেখানে ভালো করে নজর রাখুন।',
    act_replan_route: 'অন্য পথ বেছে নিন।',
    limit_warnings_unverified: 'সরকারি সতর্কতা যাচাই করা যায়নি। এর মানে এই নয় যে কোনো সতর্কতা নেই।',
    limit_warnings_partial: 'শুধু কিছু সরকারি সতর্কতার উৎস পড়া গেছে। IMD-এর সমুদ্র বুলেটিনও দেখুন।',
    limit_cyclone_unverified: 'ঘূর্ণিঝড়ের কোনো তথ্য পড়া যায়নি।',
    limit_forecast_missing: 'এই জায়গার ঢেউ বা বাতাসের পূর্বাভাস পড়া যায়নি।',
    limit_position_stale: 'আপনার অবস্থান পুরোনো, তাই ব্যবহার করা হয়নি।',
    limit_position_inaccurate: 'আপনার GPS অবস্থান সঠিক নয়।',
    limit_position_manual: 'এটি আপনার বেছে নেওয়া বন্দরের জন্য, আপনি যেখানে আছেন তার জন্য নয়।',
    limit_zones_unavailable: 'সীমানা যাচাই করা যায়নি।',
    limit_boundary_not_loaded:
      'আন্তর্জাতিক সীমারেখা আমাদের তথ্যে নেই। সেটি পার হওয়া নিয়ে আমরা সতর্ক করতে পারি না।',
    limit_zones_approximate: 'এখানকার সীমানা আনুমানিক, আইনি রেখা নয়।',
    limit_no_lightning_feed: 'বজ্রপাতের সরাসরি তথ্য নেই, শুধু পূর্বাভাস আছে।',
    limit_community_unavailable: 'জেলেদের খবর পড়া যায়নি।',
    assess_hazards: 'বিপদ পাওয়া গেছে',
    assess_none_found: 'যা যাচাই করা হয়েছে তাতে বিপদ পাওয়া যায়নি। এর মানে সব নিরাপদ নয়।',
    assess_insufficient: 'এখানকার অবস্থা বলার মতো যথেষ্ট তথ্য নেই।',
  },
  ta: {
    cyclone_near: '{name} சுமார் {d} km தொலைவில் உள்ளது. தகவல்: {source}.',
    waves_high: '{v} m வரை அலைகள் எதிர்பார்க்கப்படுகின்றன, மிக உயரம் {time}.',
    swell_high: '{v} m வரை பெருங்கடல் அலைகள் (swell) எதிர்பார்க்கப்படுகின்றன, மிக உயரம் {time}.',
    wind_high: 'பலத்த வீச்சுடன் {v} km/h வரை காற்று எதிர்பார்க்கப்படுகிறது, மிக வலுவாக {time}.',
    thunderstorm: '{time} முதல் இடியுடன் கூடிய மழை எதிர்பார்க்கப்படுகிறது. இது நேரில் காணப்பட்ட மின்னல் அல்ல.',
    visibility_low: 'பார்வைத் தூரம் {v} km ஆகக் குறையலாம், மிகக் குறைவு {time}.',
    zone_inside: 'நீங்கள் {name} பகுதிக்குள் இருக்கிறீர்கள். இங்கு மீன்பிடிக்கத் தடை இருக்கலாம்.',
    zone_near: '{name} சுமார் {d} km தொலைவில் உள்ளது.',
    zone_approaching: 'நீங்கள் {name} நோக்கிச் செல்கிறீர்கள்: சுமார் {d} km, {m} நிமிடம்.',
    zone_uncertain:
      'உங்கள் GPS {a} m வரை மட்டுமே துல்லியம், {name} {d} km தொலைவில் உள்ளது. நீங்கள் ஏற்கனவே அங்கு இருக்கலாம் அல்லது கடந்திருக்கலாம்.',
    zone_outside: 'நீங்கள் {name} பகுதிக்கு வெளியே இருப்பதாகத் தெரிகிறது.',
    community_hazard: 'சுமார் {d} km தொலைவில் மீனவர்கள் தெரிவித்தது ({n}). சரிபார்க்கப்படவில்லை.',
    route_restricted: 'உங்கள் வழி {name} பகுதியைக் கடக்கிறது.',
    at_destination: 'இது நீங்கள் தேர்ந்தெடுத்த மீன்பிடி மண்டலத்துக்கு, நீங்கள் இருக்கும் இடத்துக்கு அல்ல.',
    approximate: 'இந்தக் கோடு தோராயமானது, சட்டப்படியான எல்லை அல்ல.',
    not_rechecked: 'இதை இப்போது மீண்டும் சரிபார்க்க முடியவில்லை.',
    act_follow_issuer: '{issuer} வழிமுறைகளைப் பின்பற்றுங்கள்.',
    act_check_bulletin: 'IMD கடல் அறிவிப்பைப் பாருங்கள். பாதுகாப்பான இடம் செல்லத் தயாராக இருங்கள்.',
    act_turn_away: 'அதிலிருந்து விலகித் திரும்புங்கள், உங்கள் இடத்தை உறுதி செய்யுங்கள்.',
    act_confirm_position: 'உங்கள் இடம் உறுதியாகும் வரை நன்றாக விலகி இருங்கள்.',
    act_confirm_rules: 'இங்கு என்ன அனுமதி என்று மீன்வளம் அல்லது வனத்துறையிடம் கேளுங்கள்.',
    act_keep_lookout: 'அங்கு நன்றாகக் கவனித்துச் செல்லுங்கள்.',
    act_replan_route: 'வேறு வழியைத் தேர்ந்தெடுங்கள்.',
    limit_warnings_unverified:
      'அதிகாரப்பூர்வ எச்சரிக்கைகளைச் சரிபார்க்க முடியவில்லை. எச்சரிக்கை இல்லை என்று இதற்குப் பொருள் அல்ல.',
    limit_warnings_partial:
      'சில அதிகாரப்பூர்வ எச்சரிக்கை மூலங்களை மட்டுமே படிக்க முடிந்தது. IMD கடல் அறிவிப்பையும் பாருங்கள்.',
    limit_cyclone_unverified: 'புயல் தகவல் எதையும் படிக்க முடியவில்லை.',
    limit_forecast_missing: 'இந்த இடத்தின் அலை அல்லது காற்று முன்னறிவிப்பைப் படிக்க முடியவில்லை.',
    limit_position_stale: 'உங்கள் இடத் தகவல் பழையது, எனவே பயன்படுத்தவில்லை.',
    limit_position_inaccurate: 'உங்கள் GPS இடம் துல்லியமாக இல்லை.',
    limit_position_manual: 'இது நீங்கள் தேர்ந்தெடுத்த துறைமுகத்துக்கு, நீங்கள் இருக்கும் இடத்துக்கு அல்ல.',
    limit_zones_unavailable: 'எல்லைகளைச் சரிபார்க்க முடியவில்லை.',
    limit_boundary_not_loaded:
      'சர்வதேச எல்லைக் கோடு எங்கள் தரவில் இல்லை. அதைக் கடப்பது பற்றி எங்களால் எச்சரிக்க முடியாது.',
    limit_zones_approximate: 'இங்குள்ள எல்லைகள் தோராயமானவை, சட்டப்படியான கோடுகள் அல்ல.',
    limit_no_lightning_feed: 'நேரடி மின்னல் தகவல் இல்லை, முன்னறிவிப்பு மட்டுமே உள்ளது.',
    limit_community_unavailable: 'மீனவர் தகவல்களைப் படிக்க முடியவில்லை.',
    assess_hazards: 'ஆபத்துகள் கண்டறியப்பட்டன',
    assess_none_found: 'சரிபார்த்தவற்றில் ஆபத்து எதுவும் இல்லை. எல்லாம் பாதுகாப்பு என்று இதற்குப் பொருள் அல்ல.',
    assess_insufficient: 'இங்குள்ள நிலையைக் கூறப் போதுமான தகவல் இல்லை.',
  },
  te: {
    cyclone_near: '{name} సుమారు {d} km దూరంలో ఉంది. సమాచారం: {source}.',
    waves_high: '{v} m వరకు అలలు వస్తాయని అంచనా, అత్యధికం {time}.',
    swell_high: '{v} m వరకు ఉప్పెన అలలు (swell) వస్తాయని అంచనా, అత్యధికం {time}.',
    wind_high: 'ఈదురులతో {v} km/h వరకు గాలి వీస్తుందని అంచనా, అత్యధికం {time}.',
    thunderstorm: '{time} నుండి ఉరుములతో వాన అంచనా ఉంది. ఇది కళ్లారా చూసిన పిడుగు కాదు.',
    visibility_low: 'కనిపించే దూరం {v} km కి తగ్గవచ్చు, అత్యల్పం {time}.',
    zone_inside: 'మీరు {name} లోపల ఉన్నారు. ఇక్కడ చేపల వేటపై నిషేధం ఉండవచ్చు.',
    zone_near: '{name} సుమారు {d} km దూరంలో ఉంది.',
    zone_approaching: 'మీరు {name} వైపు వెళ్తున్నారు: సుమారు {d} km, {m} నిమిషాలు.',
    zone_uncertain:
      'మీ GPS {a} m వరకే ఖచ్చితం, {name} {d} km దూరంలో ఉంది. మీరు ఇప్పటికే అక్కడ ఉండవచ్చు లేదా దాటి ఉండవచ్చు.',
    zone_outside: 'మీరు {name} బయట ఉన్నట్లు కనిపిస్తోంది.',
    community_hazard: 'సుమారు {d} km దూరంలో మత్స్యకారులు తెలిపారు ({n}). ధృవీకరించలేదు.',
    route_restricted: 'మీ మార్గం {name} గుండా వెళ్తుంది.',
    at_destination: 'ఇది మీరు ఎంచుకున్న చేపల ప్రాంతం కోసం, మీరు ఉన్న చోటు కోసం కాదు.',
    approximate: 'ఈ గీత సుమారుగా గీసినది, చట్టపరమైన సరిహద్దు కాదు.',
    not_rechecked: 'దీన్ని ఇప్పుడు మళ్లీ తనిఖీ చేయలేకపోయాం.',
    act_follow_issuer: '{issuer} సూచనలను పాటించండి.',
    act_check_bulletin: 'IMD సముద్ర బులెటిన్ చూడండి. సురక్షిత చోటుకు వెళ్లడానికి సిద్ధంగా ఉండండి.',
    act_turn_away: 'దాని నుండి దూరంగా తిరగండి, మీ స్థానాన్ని నిర్ధారించుకోండి.',
    act_confirm_position: 'మీ స్థానం ఖచ్చితమయ్యే వరకు బాగా దూరంగా ఉండండి.',
    act_confirm_rules: 'ఇక్కడ ఏమి అనుమతో మత్స్య లేదా అటవీ శాఖను అడగండి.',
    act_keep_lookout: 'అక్కడ బాగా గమనిస్తూ ఉండండి.',
    act_replan_route: 'వేరే మార్గం ఎంచుకోండి.',
    limit_warnings_unverified: 'అధికారిక హెచ్చరికలను తనిఖీ చేయలేకపోయాం. అంటే హెచ్చరికలు లేవని కాదు.',
    limit_warnings_partial: 'కొన్ని అధికారిక హెచ్చరిక వనరులు మాత్రమే చదవగలిగాం. IMD సముద్ర బులెటిన్ కూడా చూడండి.',
    limit_cyclone_unverified: 'తుఫాను సమాచారం ఏదీ చదవలేకపోయాం.',
    limit_forecast_missing: 'ఈ చోటు అలల లేదా గాలి అంచనాను చదవలేకపోయాం.',
    limit_position_stale: 'మీ స్థాన సమాచారం పాతది, అందుకే వాడలేదు.',
    limit_position_inaccurate: 'మీ GPS స్థానం ఖచ్చితంగా లేదు.',
    limit_position_manual: 'ఇది మీరు ఎంచుకున్న రేవు కోసం, మీరు ఉన్న చోటు కోసం కాదు.',
    limit_zones_unavailable: 'సరిహద్దులను తనిఖీ చేయలేకపోయాం.',
    limit_boundary_not_loaded: 'అంతర్జాతీయ సరిహద్దు రేఖ మా డేటాలో లేదు. దాన్ని దాటడం గురించి మేము హెచ్చరించలేము.',
    limit_zones_approximate: 'ఇక్కడి సరిహద్దులు సుమారుగా ఉన్నవి, చట్టపరమైన రేఖలు కావు.',
    limit_no_lightning_feed: 'పిడుగుల ప్రత్యక్ష సమాచారం లేదు, అంచనా మాత్రమే ఉంది.',
    limit_community_unavailable: 'మత్స్యకారుల నివేదికలను చదవలేకపోయాం.',
    assess_hazards: 'ప్రమాదాలు కనిపించాయి',
    assess_none_found: 'తనిఖీ చేసిన వాటిలో ప్రమాదం కనిపించలేదు. అంటే అంతా సురక్షితం అని కాదు.',
    assess_insufficient: 'ఇక్కడి పరిస్థితి చెప్పడానికి తగినంత సమాచారం లేదు.',
  },
  ml: {
    cyclone_near: '{name} ഏകദേശം {d} km അകലെയാണ്. അറിയിച്ചത്: {source}.',
    waves_high: '{v} m വരെ തിരമാല പ്രവചിക്കുന്നു, ഏറ്റവും ഉയരം {time}.',
    swell_high: '{v} m വരെ കടൽത്തിരത്തള്ളൽ (swell) പ്രവചിക്കുന്നു, ഏറ്റവും ഉയരം {time}.',
    wind_high: 'ആഞ്ഞുവീശൽ ഉൾപ്പെടെ {v} km/h വരെ കാറ്റ് പ്രവചിക്കുന്നു, ഏറ്റവും ശക്തം {time}.',
    thunderstorm: '{time} മുതൽ ഇടിമിന്നൽ പ്രവചിക്കുന്നു. ഇത് നേരിട്ട് കണ്ട മിന്നലല്ല.',
    visibility_low: 'കാഴ്ചദൂരം {v} km ആയി കുറഞ്ഞേക്കാം, ഏറ്റവും കുറവ് {time}.',
    zone_inside: 'നിങ്ങൾ {name} ഉള്ളിലാണ്. ഇവിടെ മീൻപിടിത്തത്തിന് നിയന്ത്രണം ഉണ്ടാകാം.',
    zone_near: '{name} ഏകദേശം {d} km അകലെയാണ്.',
    zone_approaching: 'നിങ്ങൾ {name} ഭാഗത്തേക്ക് നീങ്ങുന്നു: ഏകദേശം {d} km, {m} മിനിറ്റ്.',
    zone_uncertain:
      'നിങ്ങളുടെ GPS {a} m വരെ മാത്രമേ കൃത്യമുള്ളൂ, {name} {d} km അകലെയാണ്. നിങ്ങൾ ഇതിനകം അവിടെ എത്തിയിരിക്കാം, അല്ലെങ്കിൽ കടന്നിരിക്കാം.',
    zone_outside: 'നിങ്ങൾ {name} പുറത്താണെന്ന് തോന്നുന്നു.',
    community_hazard: 'ഏകദേശം {d} km അകലെ മത്സ്യത്തൊഴിലാളികൾ അറിയിച്ചത് ({n}). സ്ഥിരീകരിച്ചിട്ടില്ല.',
    route_restricted: 'നിങ്ങളുടെ വഴി {name} കടന്നുപോകുന്നു.',
    at_destination: 'ഇത് നിങ്ങൾ തിരഞ്ഞെടുത്ത മീൻപിടിത്ത മേഖലയ്ക്കാണ്, നിങ്ങൾ നിൽക്കുന്ന സ്ഥലത്തിനല്ല.',
    approximate: 'ഈ രേഖ ഏകദേശമാണ്, നിയമപരമായ അതിർത്തിയല്ല.',
    not_rechecked: 'ഇത് ഇപ്പോൾ വീണ്ടും പരിശോധിക്കാനായില്ല.',
    act_follow_issuer: '{issuer} നൽകുന്ന നിർദ്ദേശങ്ങൾ പാലിക്കുക.',
    act_check_bulletin: 'IMD കടൽ ബുള്ളറ്റിൻ നോക്കുക. സുരക്ഷിത സ്ഥലത്തേക്ക് പോകാൻ തയ്യാറാകുക.',
    act_turn_away: 'അതിൽ നിന്ന് അകന്ന് തിരിയുക, നിങ്ങളുടെ സ്ഥാനം ഉറപ്പാക്കുക.',
    act_confirm_position: 'സ്ഥാനം ഉറപ്പാകുന്നതുവരെ നന്നായി അകന്നു നിൽക്കുക.',
    act_confirm_rules: 'ഇവിടെ എന്ത് അനുവദനീയമാണെന്ന് ഫിഷറീസ് അല്ലെങ്കിൽ വനം വകുപ്പിനോട് ചോദിക്കുക.',
    act_keep_lookout: 'അവിടെ നന്നായി ശ്രദ്ധിക്കുക.',
    act_replan_route: 'മറ്റൊരു വഴി തിരഞ്ഞെടുക്കുക.',
    limit_warnings_unverified:
      'ഔദ്യോഗിക മുന്നറിയിപ്പുകൾ പരിശോധിക്കാനായില്ല. മുന്നറിയിപ്പ് ഇല്ലെന്ന് ഇതിനർത്ഥമില്ല.',
    limit_warnings_partial:
      'ചില ഔദ്യോഗിക മുന്നറിയിപ്പ് ഉറവിടങ്ങൾ മാത്രമേ വായിക്കാനായുള്ളൂ. IMD കടൽ ബുള്ളറ്റിനും നോക്കുക.',
    limit_cyclone_unverified: 'ചുഴലിക്കാറ്റ് വിവരങ്ങളൊന്നും വായിക്കാനായില്ല.',
    limit_forecast_missing: 'ഈ സ്ഥലത്തെ തിരമാല അല്ലെങ്കിൽ കാറ്റ് പ്രവചനം വായിക്കാനായില്ല.',
    limit_position_stale: 'നിങ്ങളുടെ സ്ഥാനവിവരം പഴയതാണ്, അതിനാൽ ഉപയോഗിച്ചില്ല.',
    limit_position_inaccurate: 'നിങ്ങളുടെ GPS സ്ഥാനം കൃത്യമല്ല.',
    limit_position_manual: 'ഇത് നിങ്ങൾ തിരഞ്ഞെടുത്ത തുറമുഖത്തിനാണ്, നിങ്ങൾ നിൽക്കുന്ന സ്ഥലത്തിനല്ല.',
    limit_zones_unavailable: 'അതിർത്തികൾ പരിശോധിക്കാനായില്ല.',
    limit_boundary_not_loaded:
      'അന്താരാഷ്ട്ര അതിർത്തിരേഖ ഞങ്ങളുടെ ഡാറ്റയിൽ ഇല്ല. അത് കടക്കുന്നതിനെക്കുറിച്ച് ഞങ്ങൾക്ക് മുന്നറിയിപ്പ് നൽകാനാവില്ല.',
    limit_zones_approximate: 'ഇവിടത്തെ അതിർത്തികൾ ഏകദേശമാണ്, നിയമപരമായ രേഖകളല്ല.',
    limit_no_lightning_feed: 'മിന്നലിന്റെ തത്സമയ വിവരമില്ല, പ്രവചനം മാത്രമേയുള്ളൂ.',
    limit_community_unavailable: 'മത്സ്യത്തൊഴിലാളികളുടെ റിപ്പോർട്ടുകൾ വായിക്കാനായില്ല.',
    assess_hazards: 'അപകടങ്ങൾ കണ്ടെത്തി',
    assess_none_found: 'പരിശോധിച്ചതിൽ അപകടമൊന്നും കണ്ടില്ല. എല്ലാം സുരക്ഷിതമാണെന്ന് ഇതിനർത്ഥമില്ല.',
    assess_insufficient: 'ഇവിടത്തെ സ്ഥിതി പറയാൻ മതിയായ വിവരമില്ല.',
  },
  kn: {
    cyclone_near: '{name} ಸುಮಾರು {d} km ದೂರದಲ್ಲಿದೆ. ಮಾಹಿತಿ: {source}.',
    waves_high: '{v} m ವರೆಗೆ ಅಲೆಗಳ ಮುನ್ಸೂಚನೆ ಇದೆ, ಅತಿ ಎತ್ತರ {time}.',
    swell_high: '{v} m ವರೆಗೆ ಉಬ್ಬರ ಅಲೆಗಳ (swell) ಮುನ್ಸೂಚನೆ ಇದೆ, ಅತಿ ಎತ್ತರ {time}.',
    wind_high: 'ಬಿರುಸು ಸೇರಿ {v} km/h ವರೆಗೆ ಗಾಳಿಯ ಮುನ್ಸೂಚನೆ ಇದೆ, ಅತಿ ಜೋರು {time}.',
    thunderstorm: '{time} ರಿಂದ ಗುಡುಗು ಸಹಿತ ಮಳೆಯ ಮುನ್ಸೂಚನೆ ಇದೆ. ಇದು ಕಣ್ಣಾರೆ ಕಂಡ ಮಿಂಚಲ್ಲ.',
    visibility_low: 'ಗೋಚರತೆ {v} km ಗೆ ಇಳಿಯಬಹುದು, ಅತಿ ಕಡಿಮೆ {time}.',
    zone_inside: 'ನೀವು {name} ಒಳಗೆ ಇದ್ದೀರಿ. ಇಲ್ಲಿ ಮೀನುಗಾರಿಕೆಗೆ ನಿರ್ಬಂಧ ಇರಬಹುದು.',
    zone_near: '{name} ಸುಮಾರು {d} km ದೂರದಲ್ಲಿದೆ.',
    zone_approaching: 'ನೀವು {name} ಕಡೆಗೆ ಹೋಗುತ್ತಿದ್ದೀರಿ: ಸುಮಾರು {d} km, {m} ನಿಮಿಷ.',
    zone_uncertain:
      'ನಿಮ್ಮ GPS {a} m ವರೆಗೆ ಮಾತ್ರ ನಿಖರ, {name} {d} km ದೂರದಲ್ಲಿದೆ. ನೀವು ಈಗಾಗಲೇ ಅಲ್ಲಿರಬಹುದು ಅಥವಾ ದಾಟಿರಬಹುದು.',
    zone_outside: 'ನೀವು {name} ಹೊರಗೆ ಇರುವಂತೆ ಕಾಣುತ್ತದೆ.',
    community_hazard: 'ಸುಮಾರು {d} km ದೂರದಲ್ಲಿ ಮೀನುಗಾರರು ತಿಳಿಸಿದ್ದಾರೆ ({n}). ಪರಿಶೀಲಿಸಿಲ್ಲ.',
    route_restricted: 'ನಿಮ್ಮ ದಾರಿ {name} ಮೂಲಕ ಹೋಗುತ್ತದೆ.',
    at_destination: 'ಇದು ನೀವು ಆರಿಸಿದ ಮೀನುಗಾರಿಕೆ ವಲಯಕ್ಕೆ, ನೀವು ಇರುವ ಜಾಗಕ್ಕೆ ಅಲ್ಲ.',
    approximate: 'ಈ ಗೆರೆ ಅಂದಾಜು, ಕಾನೂನುಬದ್ಧ ಗಡಿ ಅಲ್ಲ.',
    not_rechecked: 'ಇದನ್ನು ಈಗ ಮತ್ತೆ ಪರಿಶೀಲಿಸಲು ಆಗಲಿಲ್ಲ.',
    act_follow_issuer: '{issuer} ಸೂಚನೆಗಳನ್ನು ಪಾಲಿಸಿ.',
    act_check_bulletin: 'IMD ಸಮುದ್ರ ಬುಲೆಟಿನ್ ನೋಡಿ. ಸುರಕ್ಷಿತ ಜಾಗಕ್ಕೆ ಹೋಗಲು ಸಿದ್ಧರಾಗಿರಿ.',
    act_turn_away: 'ಅದರಿಂದ ದೂರ ತಿರುಗಿ, ನಿಮ್ಮ ಸ್ಥಳವನ್ನು ಖಚಿತಪಡಿಸಿಕೊಳ್ಳಿ.',
    act_confirm_position: 'ನಿಮ್ಮ ಸ್ಥಳ ಖಚಿತವಾಗುವವರೆಗೆ ಸಾಕಷ್ಟು ದೂರವಿರಿ.',
    act_confirm_rules: 'ಇಲ್ಲಿ ಏನು ಅನುಮತಿ ಇದೆ ಎಂದು ಮೀನುಗಾರಿಕೆ ಅಥವಾ ಅರಣ್ಯ ಇಲಾಖೆಯನ್ನು ಕೇಳಿ.',
    act_keep_lookout: 'ಅಲ್ಲಿ ಚೆನ್ನಾಗಿ ಗಮನವಿಡಿ.',
    act_replan_route: 'ಬೇರೆ ದಾರಿ ಆರಿಸಿ.',
    limit_warnings_unverified: 'ಅಧಿಕೃತ ಎಚ್ಚರಿಕೆಗಳನ್ನು ಪರಿಶೀಲಿಸಲು ಆಗಲಿಲ್ಲ. ಎಚ್ಚರಿಕೆ ಇಲ್ಲ ಎಂದು ಇದರ ಅರ್ಥವಲ್ಲ.',
    limit_warnings_partial: 'ಕೆಲವು ಅಧಿಕೃತ ಎಚ್ಚರಿಕೆ ಮೂಲಗಳನ್ನು ಮಾತ್ರ ಓದಲು ಆಯಿತು. IMD ಸಮುದ್ರ ಬುಲೆಟಿನ್ ಕೂಡ ನೋಡಿ.',
    limit_cyclone_unverified: 'ಚಂಡಮಾರುತದ ಯಾವುದೇ ಮಾಹಿತಿ ಓದಲು ಆಗಲಿಲ್ಲ.',
    limit_forecast_missing: 'ಈ ಜಾಗದ ಅಲೆ ಅಥವಾ ಗಾಳಿಯ ಮುನ್ಸೂಚನೆ ಓದಲು ಆಗಲಿಲ್ಲ.',
    limit_position_stale: 'ನಿಮ್ಮ ಸ್ಥಳದ ಮಾಹಿತಿ ಹಳೆಯದು, ಆದ್ದರಿಂದ ಬಳಸಿಲ್ಲ.',
    limit_position_inaccurate: 'ನಿಮ್ಮ GPS ಸ್ಥಳ ನಿಖರವಾಗಿಲ್ಲ.',
    limit_position_manual: 'ಇದು ನೀವು ಆರಿಸಿದ ಬಂದರಿಗೆ, ನೀವು ಇರುವ ಜಾಗಕ್ಕೆ ಅಲ್ಲ.',
    limit_zones_unavailable: 'ಗಡಿಗಳನ್ನು ಪರಿಶೀಲಿಸಲು ಆಗಲಿಲ್ಲ.',
    limit_boundary_not_loaded:
      'ಅಂತರರಾಷ್ಟ್ರೀಯ ಗಡಿ ರೇಖೆ ನಮ್ಮ ಮಾಹಿತಿಯಲ್ಲಿ ಇಲ್ಲ. ಅದನ್ನು ದಾಟುವ ಬಗ್ಗೆ ನಾವು ಎಚ್ಚರಿಸಲು ಆಗುವುದಿಲ್ಲ.',
    limit_zones_approximate: 'ಇಲ್ಲಿನ ಗಡಿಗಳು ಅಂದಾಜು, ಕಾನೂನುಬದ್ಧ ರೇಖೆಗಳಲ್ಲ.',
    limit_no_lightning_feed: 'ಮಿಂಚಿನ ನೇರ ಮಾಹಿತಿ ಇಲ್ಲ, ಮುನ್ಸೂಚನೆ ಮಾತ್ರ ಇದೆ.',
    limit_community_unavailable: 'ಮೀನುಗಾರರ ವರದಿಗಳನ್ನು ಓದಲು ಆಗಲಿಲ್ಲ.',
    assess_hazards: 'ಅಪಾಯಗಳು ಕಂಡುಬಂದಿವೆ',
    assess_none_found: 'ಪರಿಶೀಲಿಸಿದ್ದರಲ್ಲಿ ಅಪಾಯ ಕಂಡುಬಂದಿಲ್ಲ. ಎಲ್ಲವೂ ಸುರಕ್ಷಿತ ಎಂದು ಇದರ ಅರ್ಥವಲ್ಲ.',
    assess_insufficient: 'ಇಲ್ಲಿನ ಪರಿಸ್ಥಿತಿ ಹೇಳಲು ಸಾಕಷ್ಟು ಮಾಹಿತಿ ಇಲ್ಲ.',
  },
  gu: {
    cyclone_near: '{name} આશરે {d} km દૂર છે. માહિતી: {source}.',
    waves_high: '{v} m સુધી ઊંચાં મોજાંની આગાહી છે, સૌથી ઊંચાં {time}.',
    swell_high: '{v} m સુધી મહામોજાં (swell)ની આગાહી છે, સૌથી ઊંચાં {time}.',
    wind_high: 'ઝાપટાં સાથે {v} km/h સુધી પવનની આગાહી છે, સૌથી જોરદાર {time}.',
    thunderstorm: '{time} થી ગાજવીજની આગાહી છે. આ નજરે જોયેલી વીજળી નથી.',
    visibility_low: 'દૃશ્યતા ઘટીને {v} km થઈ શકે, સૌથી ઓછી {time}.',
    zone_inside: 'તમે {name} ની અંદર છો. અહીં માછીમારી પર પ્રતિબંધ હોઈ શકે.',
    zone_near: '{name} આશરે {d} km દૂર છે.',
    zone_approaching: 'તમે {name} તરફ જઈ રહ્યા છો: આશરે {d} km, {m} મિનિટ.',
    zone_uncertain:
      'તમારું GPS ફક્ત {a} m સુધી ચોક્કસ છે અને {name} {d} km દૂર છે. તમે કદાચ ત્યાં પહોંચી ગયા હો અથવા પાર કરી ગયા હો.',
    zone_outside: 'તમે {name} ની બહાર હો તેમ લાગે છે.',
    community_hazard: 'માછીમારોએ આશરે {d} km દૂર આ જણાવ્યું છે ({n}). ચકાસાયેલું નથી.',
    route_restricted: 'તમારો રસ્તો {name} માંથી પસાર થાય છે.',
    at_destination: 'આ તમે પસંદ કરેલા માછીમારી વિસ્તાર માટે છે, તમે છો ત્યાં માટે નહીં.',
    approximate: 'આ રેખા અંદાજિત છે, કાનૂની સીમા નથી.',
    not_rechecked: 'આ હમણાં ફરી તપાસી શકાયું નથી.',
    act_follow_issuer: '{issuer} ની સૂચનાઓનું પાલન કરો.',
    act_check_bulletin: 'IMD નું દરિયાઈ બુલેટિન જુઓ. આશ્રયે જવા તૈયાર રહો.',
    act_turn_away: 'તેનાથી દૂર વળો અને તમારું સ્થાન ચોક્કસ કરો.',
    act_confirm_position: 'તમારું સ્થાન ચોક્કસ ન થાય ત્યાં સુધી ઘણા દૂર રહો.',
    act_confirm_rules: 'અહીં શું માન્ય છે તે મત્સ્ય કે વન વિભાગને પૂછો.',
    act_keep_lookout: 'ત્યાં સારી રીતે નજર રાખો.',
    act_replan_route: 'બીજો રસ્તો પસંદ કરો.',
    limit_warnings_unverified: 'સત્તાવાર ચેતવણીઓ તપાસી શકાઈ નથી. એનો અર્થ એ નથી કે કોઈ ચેતવણી નથી.',
    limit_warnings_partial: 'ફક્ત કેટલાક સત્તાવાર ચેતવણી સ્રોત વાંચી શકાયા. IMD નું દરિયાઈ બુલેટિન પણ જુઓ.',
    limit_cyclone_unverified: 'વાવાઝોડાની કોઈ માહિતી વાંચી શકાઈ નથી.',
    limit_forecast_missing: 'આ સ્થાનની મોજાં કે પવનની આગાહી વાંચી શકાઈ નથી.',
    limit_position_stale: 'તમારા સ્થાનની માહિતી જૂની છે, તેથી વાપરી નથી.',
    limit_position_inaccurate: 'તમારું GPS સ્થાન ચોક્કસ નથી.',
    limit_position_manual: 'આ તમે પસંદ કરેલા બંદર માટે છે, તમે છો ત્યાં માટે નહીં.',
    limit_zones_unavailable: 'સીમાઓ તપાસી શકાઈ નથી.',
    limit_boundary_not_loaded:
      'આંતરરાષ્ટ્રીય સીમા રેખા અમારા ડેટામાં નથી. તે પાર કરવા વિશે અમે ચેતવી શકતા નથી.',
    limit_zones_approximate: 'અહીંની સીમાઓ અંદાજિત છે, કાનૂની રેખાઓ નથી.',
    limit_no_lightning_feed: 'વીજળીની સીધી માહિતી નથી, ફક્ત આગાહી છે.',
    limit_community_unavailable: 'માછીમારોના અહેવાલ વાંચી શકાયા નથી.',
    assess_hazards: 'જોખમ મળ્યાં',
    assess_none_found: 'જે તપાસ્યું તેમાં જોખમ મળ્યું નથી. એનો અર્થ બધું સલામત છે એવો નથી.',
    assess_insufficient: 'અહીંની સ્થિતિ કહેવા માટે પૂરતી માહિતી નથી.',
  },
  or: {
    cyclone_near: '{name} ପ୍ରାୟ {d} km ଦୂରରେ ଅଛି। ସୂଚନା: {source}।',
    waves_high: '{v} m ପର୍ଯ୍ୟନ୍ତ ଲହଡ଼ିର ପୂର୍ବାନୁମାନ ଅଛି, ସବୁଠାରୁ ଉଚ୍ଚ {time}।',
    swell_high: '{v} m ପର୍ଯ୍ୟନ୍ତ ବଡ଼ ଢେଉ (swell)ର ପୂର୍ବାନୁମାନ ଅଛି, ସବୁଠାରୁ ଉଚ୍ଚ {time}।',
    wind_high: 'ଝଟକା ସହ {v} km/h ପର୍ଯ୍ୟନ୍ତ ପବନର ପୂର୍ବାନୁମାନ ଅଛି, ସବୁଠାରୁ ଜୋର {time}।',
    thunderstorm: '{time} ରୁ ଘଡ଼ଘଡ଼ି ବର୍ଷାର ପୂର୍ବାନୁମାନ ଅଛି। ଏହା ଦେଖାଯାଇଥିବା ବିଜୁଳି ନୁହେଁ।',
    visibility_low: 'ଦୃଶ୍ୟମାନତା {v} km କୁ କମିପାରେ, ସବୁଠାରୁ କମ୍ {time}।',
    zone_inside: 'ଆପଣ {name} ଭିତରେ ଅଛନ୍ତି। ଏଠାରେ ମାଛ ଧରିବାରେ କଟକଣା ଥାଇପାରେ।',
    zone_near: '{name} ପ୍ରାୟ {d} km ଦୂରରେ ଅଛି।',
    zone_approaching: 'ଆପଣ {name} ଆଡ଼କୁ ଯାଉଛନ୍ତି: ପ୍ରାୟ {d} km, {m} ମିନିଟ୍।',
    zone_uncertain:
      'ଆପଣଙ୍କ GPS କେବଳ {a} m ପର୍ଯ୍ୟନ୍ତ ସଠିକ୍, ଏବଂ {name} {d} km ଦୂରରେ ଅଛି। ଆପଣ ହୁଏତ ସେଠାରେ ପହଞ୍ଚିସାରିଛନ୍ତି କିମ୍ବା ପାର ହୋଇସାରିଛନ୍ତି।',
    zone_outside: 'ଆପଣ {name} ବାହାରେ ଥିବା ପରି ଲାଗୁଛି।',
    community_hazard: 'ମତ୍ସ୍ୟଜୀବୀମାନେ ପ୍ରାୟ {d} km ଦୂରରେ ଏହା ଜଣାଇଛନ୍ତି ({n})। ଯାଞ୍ଚ ହୋଇନାହିଁ।',
    route_restricted: 'ଆପଣଙ୍କ ବାଟ {name} ଦେଇ ଯାଉଛି।',
    at_destination: 'ଏହା ଆପଣ ବାଛିଥିବା ମାଛ ଧରିବା ଅଞ୍ଚଳ ପାଇଁ, ଆପଣ ଥିବା ସ୍ଥାନ ପାଇଁ ନୁହେଁ।',
    approximate: 'ଏହି ରେଖା ଆନୁମାନିକ, ଆଇନଗତ ସୀମା ନୁହେଁ।',
    not_rechecked: 'ଏହାକୁ ଏବେ ପୁଣି ଯାଞ୍ଚ କରିହେଲା ନାହିଁ।',
    act_follow_issuer: '{issuer}ଙ୍କ ନିର୍ଦ୍ଦେଶ ମାନନ୍ତୁ।',
    act_check_bulletin: 'IMD ସମୁଦ୍ର ବୁଲେଟିନ୍ ଦେଖନ୍ତୁ। ଆଶ୍ରୟକୁ ଯିବାକୁ ପ୍ରସ୍ତୁତ ରୁହନ୍ତୁ।',
    act_turn_away: 'ସେଠାରୁ ଦୂରକୁ ବୁଲନ୍ତୁ ଓ ନିଜ ସ୍ଥାନ ନିଶ୍ଚିତ କରନ୍ତୁ।',
    act_confirm_position: 'ନିଜ ସ୍ଥାନ ନିଶ୍ଚିତ ନହେବା ପର୍ଯ୍ୟନ୍ତ ବହୁତ ଦୂରରେ ରୁହନ୍ତୁ।',
    act_confirm_rules: 'ଏଠାରେ କଣ ଅନୁମତି ଅଛି, ମତ୍ସ୍ୟ କିମ୍ବା ବନ ବିଭାଗକୁ ପଚାରନ୍ତୁ।',
    act_keep_lookout: 'ସେଠାରେ ଭଲ ଭାବେ ନଜର ରଖନ୍ତୁ।',
    act_replan_route: 'ଅନ୍ୟ ବାଟ ବାଛନ୍ତୁ।',
    limit_warnings_unverified: 'ସରକାରୀ ଚେତାବନୀ ଯାଞ୍ଚ କରିହେଲା ନାହିଁ। ଏହାର ଅର୍ଥ ନୁହେଁ ଯେ କୌଣସି ଚେତାବନୀ ନାହିଁ।',
    limit_warnings_partial: 'କେବଳ କିଛି ସରକାରୀ ଚେତାବନୀ ଉତ୍ସ ପଢ଼ିହେଲା। IMD ସମୁଦ୍ର ବୁଲେଟିନ୍ ମଧ୍ୟ ଦେଖନ୍ତୁ।',
    limit_cyclone_unverified: 'ବାତ୍ୟାର କୌଣସି ସୂଚନା ପଢ଼ିହେଲା ନାହିଁ।',
    limit_forecast_missing: 'ଏହି ସ୍ଥାନର ଲହଡ଼ି କିମ୍ବା ପବନ ପୂର୍ବାନୁମାନ ପଢ଼ିହେଲା ନାହିଁ।',
    limit_position_stale: 'ଆପଣଙ୍କ ସ୍ଥାନର ସୂଚନା ପୁରୁଣା, ତେଣୁ ବ୍ୟବହାର କରାଗଲା ନାହିଁ।',
    limit_position_inaccurate: 'ଆପଣଙ୍କ GPS ସ୍ଥାନ ସଠିକ୍ ନୁହେଁ।',
    limit_position_manual: 'ଏହା ଆପଣ ବାଛିଥିବା ବନ୍ଦର ପାଇଁ, ଆପଣ ଥିବା ସ୍ଥାନ ପାଇଁ ନୁହେଁ।',
    limit_zones_unavailable: 'ସୀମା ଯାଞ୍ଚ କରିହେଲା ନାହିଁ।',
    limit_boundary_not_loaded:
      'ଆନ୍ତର୍ଜାତୀୟ ସୀମାରେଖା ଆମ ତଥ୍ୟରେ ନାହିଁ। ତାହା ପାର ହେବା ବିଷୟରେ ଆମେ ଚେତାବନୀ ଦେଇପାରିବୁ ନାହିଁ।',
    limit_zones_approximate: 'ଏଠାକାର ସୀମା ଆନୁମାନିକ, ଆଇନଗତ ରେଖା ନୁହେଁ।',
    limit_no_lightning_feed: 'ବିଜୁଳିର ସିଧା ସୂଚନା ନାହିଁ, କେବଳ ପୂର୍ବାନୁମାନ ଅଛି।',
    limit_community_unavailable: 'ମତ୍ସ୍ୟଜୀବୀଙ୍କ ସୂଚନା ପଢ଼ିହେଲା ନାହିଁ।',
    assess_hazards: 'ବିପଦ ମିଳିଲା',
    assess_none_found: 'ଯାହା ଯାଞ୍ଚ ହେଲା ସେଥିରେ ବିପଦ ମିଳିଲା ନାହିଁ। ଏହାର ଅର୍ଥ ସବୁ ସୁରକ୍ଷିତ ନୁହେଁ।',
    assess_insufficient: 'ଏଠାକାର ପରିସ୍ଥିତି କହିବାକୁ ଯଥେଷ୍ଟ ସୂଚନା ନାହିଁ।',
  },
};

function fill(text: string, values: Readonly<Record<string, string | number>>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

/** Looks up one sentence, falling back to English for an unknown language. */
export function safetySentence(
  locale: string,
  key: SentenceKey,
  values: Readonly<Record<string, string | number>> = {},
): string {
  return fill((TEXT[locale] ?? EN)[key], values);
}

/** Every alert time is shown on the Indian clock, whatever the phone is set to. */
function localTime(iso: string, locale: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return new Intl.DateTimeFormat(`${locale}-IN`, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    // Western digits, as everywhere else in the app and on IMD bulletins.
    numberingSystem: 'latn',
    timeZone: 'Asia/Kolkata',
  }).format(at);
}

export type AlertWording = Pick<SafetyAlert, 'code' | 'params' | 'description'> & {
  /** Only a watch holds on to alerts it could not check again. */
  verified?: boolean;
};

/** The alert in one language, with every figure as it was measured. */
export function describeSafetyAlert(alert: AlertWording, locale: string): string {
  // The issuer's own words, never re-worded or machine-translated here.
  const main =
    alert.code === 'official_warning'
      ? alert.description
      : safetySentence(locale, alert.code, {
          ...alert.params,
          ...(typeof alert.params.time === 'string'
            ? { time: localTime(alert.params.time, locale) }
            : {}),
        });
  const notes: string[] = [];
  if (alert.params.destination) notes.push(safetySentence(locale, 'at_destination'));
  if (alert.params.approximate) notes.push(safetySentence(locale, 'approximate'));
  if (alert.verified === false) notes.push(safetySentence(locale, 'not_rechecked'));
  return [main, ...notes].join(' ');
}

export function safetyAction(
  alert: Pick<SafetyAlert, 'action' | 'source' | 'params'>,
  locale: string,
): string {
  return safetySentence(locale, `act_${alert.action}`, {
    issuer: String(alert.params.issuer ?? alert.source.name),
  });
}

export function safetyLimitation(code: SafetyLimitationCode, locale: string): string {
  return safetySentence(locale, `limit_${code}`);
}

/** Exposed so a test can check that no language drops a figure. */
export const SAFETY_SENTENCES = TEXT;
