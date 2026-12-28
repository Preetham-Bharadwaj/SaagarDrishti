/**
 * The same topics in the nine Indic scripts the platform answers in.
 *
 * Without these the rule planner saw no keyword at all in a Kannada question
 * and fell back to `general` — one weather agent — so "ಮಂಗಳೂರಿನ ಹತ್ತಿರದ
 * ಮೀನುಗಾರಿಕೆ ವಲಯ ಯಾವುದು?" ("which is the nearest fishing zone to Mangaluru?")
 * came back as a wind-and-wave forecast with no advisory in it. The Gemini
 * planner usually gets this right, but it is the fallback that has to hold
 * when the model is slow or unreachable, and a fisherman at sea is exactly
 * the person most likely to meet that case.
 *
 * Entries are STEMS, matched as substrings, because these languages attach
 * case endings to the word itself ("ಮೀನುಗಾರಿಕೆ" → "ಮೀನುಗಾರಿಕೆಯ"). Each stem
 * is a content word specific to its topic — a stem short enough to appear
 * inside unrelated words would route a boat on a coincidence.
 */
export const NATIVE_TOPIC_WORDS = {
  // Fish / fishing / catch
  fish: ['मछली', 'मासे', 'মাছ', 'માછલી', 'ମାଛ', 'மீன', 'చేప', 'ಮೀನು', 'മീന', 'മീൻ', 'മത്സ്യ'],
  // Wave / swell / wind / weather / storm
  weather: [
    'मौसम',
    'हवामान',
    'लहर',
    'हवा',
    'तूफान',
    'वादळ',
    'আবহাওয়া',
    'ঢেউ',
    'বাতাস',
    'হাওয়া',
    'ঝড়',
    'હવામાન',
    'મોજ',
    'પવન',
    'વાવાઝોડ',
    'ପାଣିପାଗ',
    'ଲହଡ଼ି',
    'ପବନ',
    'ଝଡ଼',
    'வானிலை',
    'அலை',
    'காற்ற',
    'காத்து பல',
    'காத்து அடி',
    'காத்து வேக',
    'புயல',
    'వాతావరణ',
    'అల',
    'గాలి',
    'తుఫా',
    'ಹವಾಮಾನ',
    'ಅಲೆ',
    'ಗಾಳಿ',
    'ಚಂಡಮಾರುತ',
    'കാലാവസ്ഥ',
    'തിര',
    'കാറ്റ',
    'ചുഴലി',
  ],
  // Safe / safety / danger / risk / boundary
  risk: [
    'सुरक्षित',
    'खतर',
    'सीमा',
    'धोक',
    'নিরাপদ',
    'বিপদ',
    'সীমা',
    'સુરક્ષિત',
    'ભય',
    'સીમા',
    'ସୁରକ୍ଷିତ',
    'ବିପଦ',
    'ସୀମା',
    'பாதுகாப்ப',
    'ஆபத்த',
    'எல்லை',
    'సురక్షిత',
    'ప్రమాద',
    'సరిహద్ద',
    'ಸುರಕ್ಷಿತ',
    'ಅಪಾಯ',
    'ಗಡಿ',
    'സുരക്ഷിത',
    'അപകട',
    'അതിർത്തി',
  ],
  // Route / way / harbour / how far
  route: [
    'रास्त',
    'मार्ग',
    'बंदरगाह',
    'बंदर',
    'दूर',
    'পথ',
    'বন্দর',
    'দূর',
    'માર્ગ',
    'બંદર',
    'દૂર',
    'ବାଟ',
    'ବନ୍ଦର',
    'ଦୂର',
    'பாதை',
    'துறைமுக',
    'தூர',
    'మార్గ',
    'ఓడరేవ',
    'దూర',
    'ಮಾರ್ಗ',
    'ದಾರಿ',
    'ಬಂದರು',
    'ದೂರ',
    'വഴി',
    'തുറമുഖ',
    'ദൂര',
  ],
  // Sea temperature / chlorophyll / current / tide
  ocean: [
    'तापमान',
    'धारा',
    'ज्वार',
    'তাপমাত্রা',
    'স্রোত',
    'জোয়ার',
    'તાપમાન',
    'પ્રવાહ',
    'ભરતી',
    'ତାପମାତ୍ରା',
    'ସ୍ରୋତ',
    'ଜୁଆର',
    'வெப்பநிலை',
    'நீரோட்ட',
    'அலைக்கோட்ப',
    'ఉష్ణోగ్రత',
    'ప్రవాహ',
    'ఆటుపోట',
    'ತಾಪಮಾನ',
    'ಪ್ರವಾಹ',
    'ಉಬ್ಬರ',
    'താപനില',
    'പ്രവാഹ',
    'വേലിയേറ്റ',
  ],
  // Alert / warning / bulletin
  alerts: [
    'चेतावनी',
    'सूचना',
    'इशार',
    'সতর্ক',
    'বিজ্ঞপ্তি',
    'ચેતવણી',
    'સૂચના',
    'ଚେତାବନୀ',
    'ସୂଚନା',
    'எச்சரிக்கை',
    'அறிவிப்ப',
    'హెచ్చరిక',
    'ప్రకటన',
    'ಎಚ್ಚರಿಕೆ',
    'ಸೂಚನೆ',
    'മുന്നറിയിപ്പ',
    'അറിയിപ്പ',
  ],
  // Fishermen (plural or agent noun) / crowded. Never the bare word for fish
  // or fishing, which belongs to `fish` above; "ಮೀನುಗಾರ" is avoided because
  // it is also the start of "ಮೀನುಗಾರಿಕೆ" (fishing), and Marathi/Gujarati
  // likewise share a stem between "fisherman" and "fishing".
  community: [
    'मछुआर',
    'मच्छीमार',
    'और कौन सी नाव',
    'दूसरी नाव',
    'बाकी नाव',
    'জেলে',
    'માછીમારો',
    'ମତ୍ସ୍ୟଜୀବୀ',
    'மீனவர',
    'మత్స్యకార',
    'జాలర',
    'రద్దీ',
    'ಮೀನುಗಾರರ',
    'ಜನದಟ್ಟಣೆ',
    'മത്സ്യത്തൊഴിലാളി',
    'മീൻപിടുത്തക്കാ',
    'മീൻപിടിത്തക്കാ',
    'മീൻപിടിക്കുന്നവ',
    'തിരക്ക',
  ],
} satisfies Record<string, readonly string[]>;

/** "There": the place already being talked about. Never "is there a warning?". */
const THERE =
  /(?<!\b(?:is|are|was|will|be|if|whether)\s)\bthere\b(?!\s+(?:is|are|was|will|be|any|an?|no)\b|['’])|\b(that|the same|same) (place|area|spot|harbou?r|port|coast|side|region|location)\b/;
const NATIVE_THERE = [
  'वहाँ',
  'वहां',
  'वहीं',
  'उधर',
  'उस जगह',
  'उसी जगह',
  'तिथ',
  'तेथ',
  'तिकड',
  'त्या ठिकाणी',
  'त्याच ठिकाणी',
  'সেখান',
  'ওখান',
  'ওই জায়গা',
  'সেই জায়গা',
  'அங்க',
  'அந்த இட',
  'அதே இட',
  'అక్కడ',
  'ఆ ప్రదేశ',
  'ఆ చోట',
  'అదే చోట',
  'അവിട',
  'ആ സ്ഥല',
  'അതേ സ്ഥല',
  'ಅಲ್ಲಿ',
  'ಆ ಸ್ಥಳ',
  'ಅದೇ ಸ್ಥಳ',
  'ಆ ಜಾಗ',
  'ત્યાં',
  'તે જગ્યા',
  'એ જગ્યા',
  'તે જ જગ્યા',
  'ସେଠା',
  'ସେଠି',
  'ସେଇ ଜାଗା',
  'ସେହି ଜାଗା',
] as const;
/** "Here", "near me", "my harbour": the user's own place, whatever was discussed. */
const HERE =
  /\b(here|nearby|near (me|us)|(around|close to|next to|beside) (me|us)|where (i am|we are)|(my|our) (current |own |present )?(location|position|place|harbou?r|port|area|coast|boat)|nearest to me|yahan|yahaan|illi|inge|ikkada|ivide)\b/;
/** "My current location", "where I am": the phone's position, and nothing said earlier. */
const MY_POSITION =
  /\b(?:my|our) (?:current |own |present )?(?:location|position)\b|\b(?:my|our) (?:current|present) place\b|\bwhere (?:i am|we are)\b/;
const NATIVE_MY_POSITION = [
  'मेरी मौजूदा',
  'मेरी वर्तमान',
  'मेरी लोकेशन',
  'मेरी स्थिति',
  'मेरे स्थान',
  'मेरे मौजूदा',
  'मेरे वर्तमान',
  'जहाँ मैं',
  'जहां मैं',
  'मैं जहाँ',
  'मैं जहां',
  'என் இடத்த',
  'எனது இடத்த',
  'என் தற்போதைய',
  'எனது தற்போதைய',
  'நான் இருக்கும் இட',
  'நான் இருக்கிற இட',
  'ನನ್ನ ಸ್ಥಳ',
  'ನನ್ನ ಈಗಿನ',
  'ನನ್ನ ಪ್ರಸ್ತುತ',
  'ನಾನು ಇರುವ',
  'ನಾನಿರುವ',
] as const;
const NATIVE_HERE = [
  ...NATIVE_MY_POSITION,
  'यहाँ',
  'यहां',
  'यहीं',
  'इधर',
  'मेरे पास',
  'मेरे आस',
  'मेरे बंदर',
  'मेरी जगह',
  'हमारे पास',
  'इथे',
  'इथल',
  'येथे',
  'इकडे',
  'माझ्या जवळ',
  'माझ्याजवळ',
  'माझ्या बंदर',
  'आमच्या जवळ',
  'এখান',
  'আমার কাছ',
  'আমার বন্দর',
  'আমাদের কাছ',
  'இங்க',
  'என் அருக',
  'எனக்கு அருக',
  'என் துறைமுக',
  'எங்கள் துறைமுக',
  'ఇక్కడ',
  'నా దగ్గర',
  'నా సమీప',
  'నా ఓడరేవ',
  'మా ఓడరేవ',
  'ഇവിട',
  'എന്റെ അടുത്ത',
  'എന്റെ സമീപ',
  'എന്റെ തുറമുഖ',
  'ಇಲ್ಲಿ',
  'ನನ್ನ ಹತ್ತಿರ',
  'ನನ್ನ ಬಳಿ',
  'ನನ್ನ ಬಂದರ',
  'ನಮ್ಮ ಬಂದರ',
  'અહીં',
  'અહી',
  'મારી નજીક',
  'મારી પાસે',
  'મારા બંદર',
  'ଏଠା',
  'ଏଠି',
  'ମୋ ପାଖ',
  'ମୋ ବନ୍ଦର',
] as const;
/** "From", as the word after a name or the ending on it. */
const NATIVE_FROM =
  /(?:^|\s)(?:से|থেকে|నుండి|నుంచి)(?=\s|[?.,।]|$)|[\p{L}\p{M}](?:हून|पासून|থেকে|ிலிருந்து|லிருந்து|నుండి|నుంచి|ിൽനിന്ന്|ಿಂದ|થી|ରୁ)(?=\s|[?.,।]|$)|(?:இருந்து|നിന്ന്)(?=\s|[?.,।]|$)/u;

export const refersToThere = (text: string): boolean => {
  const haystack = text.toLowerCase();
  return THERE.test(haystack) || hasNativeWord(haystack, NATIVE_THERE);
};
export const refersToHere = (text: string): boolean => {
  const haystack = text.toLowerCase();
  return HERE.test(haystack) || hasNativeWord(haystack, NATIVE_HERE);
};
export const saysMyPosition = (text: string): boolean => {
  const haystack = text.toLowerCase();
  return MY_POSITION.test(haystack) || hasNativeWord(haystack, NATIVE_MY_POSITION);
};

/**
 * "Am I near the border off Dhanushkodi?", "I am near Dhanushkodi": where the
 * user is, although a place is named. Narrower than `refersToHere`, because
 * "nearby" belongs to the place as often as to the user, and "am I allowed to"
 * and "I am going to" say nothing of where anybody is.
 */
const WHERE_I_AM =
  /\b(?:am i|are we)\b(?!\s+(?:allowed|permitted|able|supposed|going|free)\b)|\b(?:i am|i['’]m|we are|we['’]re)\s+(?:now\s+|already\s+|currently\s+)?(?:at|in|near|off|close|beside|by|around)\b|\b(?:from|near|to) (?:me|us|here)\b|\b(?:my|our) boat\b/;
/** "I am at", with the word for "at" or "near" before the verb, and "my boat". */
const NATIVE_WHERE_I_AM =
  /(?:^|\s)(?:मैं|हम)\s(?:[^?!।]*\s)?(?:में|पर|पास|करीब|क़रीब|नज़दीक|नजदीक|किनारे)\s+(?:हूँ|हूं|हैं)|(?:मेरी|हमारी) नाव|(?:ல்|கிட்ட|அருகே)\s+இருக்(?:கிறே|கே|கிறோ)|(?:என்|எனது|எங்கள்) படக|(?:ಇ|ಲ್ಲಿ|ವಿ)ದ್ದ(?:ೇನ|ೀನ|ೇವ|ೀವ)|(?:ನನ್ನ|ನಮ್ಮ) ದೋಣಿ/u;

export const saysWhereTheyAre = (text: string): boolean => {
  const haystack = text.toLowerCase();
  return (
    WHERE_I_AM.test(haystack) ||
    MY_POSITION.test(haystack) ||
    NATIVE_WHERE_I_AM.test(haystack) ||
    hasNativeWord(haystack, NATIVE_HERE)
  );
};
/**
 * "Leave from Malpe instead." An instruction, and nothing but one: "Can I leave
 * from Malpe tomorrow?" asks about Malpe and changes nothing. Gives the place.
 */
const LEAVE_FROM =
  /^\s*(?:(?:ok|okay|no|then|please|now)[\s,]+)*(?:(?:i['’]?ll|i will|i want to|i['’]?m|i am|let me|let['’]?s)\s+(?:going to\s+)?)?(?:leave|leaving|start|starting|depart|departing|set out|go out|sail)\s+from\s+(.+?)(?:\s+(?:instead|now|please))*\s*[.!]*\s*$/i;
const SET_HARBOUR =
  /^\s*(?:please\s+)?(?:change|set|make|switch)\s+(?:my\s+)?(?:departure\s+|home\s+)?(?:harbou?r|port|departure(?:\s+(?:harbou?r|port|place|point))?|starting (?:point|place|harbou?r))\s+(?:to|as)\s+(.+?)(?:\s+(?:instead|now|please))*\s*[.!]*\s*$/i;

/**
 * The same instruction in the nine Indian languages, in their own scripts and in
 * the Latin letters people type: a name, "from", and a word for setting out that
 * ends the sentence. "Can I", "when" and "not" make it something else.
 */
const NOW = String.raw`(?:\s+(?:ही|अब|अभी|आता|এখন|এবার|இப்போது|இனி|ఇప్పుడు|ഇപ്പോൾ|ಈಗ|ಇನ್ನು|હવે|હમણાં|ଏବେ|ab|abhi|hi|aata|ekhon|ippo|ippodhu|ippudu|ippol|eega|iga|ivaga|have|ebe|instead))*`;
const LEAVES: readonly RegExp[] = [
  // Hindi, Marathi, Gujarati
  /^(.+?) से<NOW>\s+(?:निकल(?:ूँगा|ूंगा|ूँगी|ूंगी|ेंगे|ना है|ना चाहता हूँ|ना चाहता हूं|ना चाहते हैं|ो|ें|ते हैं|ता हूँ)|रवाना (?:होना है|होंगे|होऊँगा|होऊंगा)|जाना है|जाऊँगा|जाऊंगा|जाएँगे|जाएंगे)$/u,
  /^(.+?)(?:हून|पासून|वरून)<NOW>\s+(?:निघ(?:णार(?: आहे| आहोत)?|ायचे(?: आहे)?|ायचं(?: आहे)?|तो|ते|ू|ेन|ा)|जायचे आहे|जाणार(?: आहे)?)$/u,
  /^(.+?)\s?થી<NOW>\s+(?:નીકળ(?:ીશ|ીશું|વું છે|વાનું છે|ો|ીએ)|રવાના થ(?:ઈશ|વું છે)|જવું છે|જઈશ)$/u,
  // Bengali, Odia
  /^(.+?)\s?থেকে<NOW>\s+(?:রওনা (?:দেব|দেবো|দিব|হব|হবো|দিতে চাই|দাও|দিন)|বের হ(?:ব|বো|তে চাই)|বেরোব|বেরোবো|বেরোতে চাই|যাব|যাবো|যেতে চাই|ছাড়ব|ছাড়ব)$/u,
  /^(.+?)\s?ରୁ<NOW>\s+(?:ବାହାର(?:ିବି|ିବା|ନ୍ତୁ|ିବାକୁ ଚାହେଁ)|ଯିବି|ଯିବା)$/u,
  // Tamil, Telugu, Malayalam, Kannada
  /^(.+?(?:ிலிருந்து|லிருந்து|\s?இருந்து|\s?இலிருந்து))<NOW>\s+(?:புறப்பட(?:ு|ுகிறேன்|ுவேன்|ுவோம்| வேண்டும்|ணும்|ப் போகிறேன்)|புறப்படு(?:கிறேன்|வேன்|வோம்)|கிளம்ப(?:ுகிறேன்|ுவேன்|ணும்| வேண்டும்|ு))$/u,
  /^(.+?)\s?(?:నుండి|నుంచి)<NOW>\s+(?:బయలుదేర(?:ుతాను|తాను|ుతాం|తాం|ాలి|ండి|ుతున్నాను)|వెళ్తాను|వెళ్ళాలి|వెళ్లాలి)$/u,
  /^(.+?(?:ിൽ\s?നിന്ന്|ിൽ\s?നിന്നും|\s?നിന്ന്|\s?നിന്നും))<NOW>\s+(?:പുറപ്പെ(?:ടും|ടണം|ടാം|ടുന്നു|ടുക)|ഇറങ്ങ(?:ും|ണം|ാം)|പോകണം|പോകും)$/u,
  /^(.+?ಿಂದ)<NOW>\s+(?:ಹೊರಡ(?:ುತ್ತೇನೆ|ುತ್ತೇವೆ|ಬೇಕು|ೋಣ|ಿ|ು|ಲು ಬಯಸುತ್ತೇನೆ)|ಹೋಗಬೇಕು|ಹೋಗುತ್ತೇನೆ)$/u,
  // In Latin letters
  /^(.+?) se<NOW> (?:nikal(?:unga|ungi|enge|na hai|na he|o)|nikl(?:unga|ungi|enge|na hai)|jana hai|jaana hai|jaunga|jaenge|jayenge|ravana hona hai)$/i,
  /^(.+?)(?: ?hun| ?pasun| ?varun)<NOW> (?:nigh(?:nar|naar|ayche|aycha|aych|ein|en|u)(?: aahe| ahe)?|jaych[ea](?: aahe| ahe)?|janar)$/i,
  /^(.+?) ?thi<NOW> (?:nikl?al?(?:ish|ishu|vu chhe|vu che|vanu chhe|vanu che|o)|javu chhe|javu che|jaish)$/i,
  /^(.+?) theke<NOW> (?:rowna debo|rona debo|roona debo|robona debo|berobo|ber hobo|jabo|jete chai|charbo)$/i,
  /^(.+?) ?ru<NOW> (?:bahar(?:ibi|iba|antu)|jibi|jiba)$/i,
  /^(.+?)(?: ?la| ?le| ?il|l)?[ -]?(?:irundhu|irunthu|irundu|erundhu|lerundhu|lendhu|lirundhu|lirunthu)(?:<NOW>) (?:ke?i?lamb(?:uren|uven|anum|anam|a poren|u|alam)|purappad(?:uren|uven|anum|u)|purapadu(?:ren|ven)|poganum)$/i,
  /^(.+?) (?:nunchi|nundi)<NOW> (?:bayalud[ae]r(?:atanu|uthanu|utanu|ali|atam|andi)|bayaluderthanu|bayaldertha|veltanu|velthanu|vellali)$/i,
  /^(.+?)(?: ?il)? (?:ninn?u|ninnum)<NOW> (?:purappe(?:dum|danam|dam|dunnu)|purapedanam|irang(?:um|anam|aam)|pokanam)$/i,
  /^(.+?)(?: ?a?y?inda| ?yinda| ?dinda)<NOW> (?:hora?d(?:tini|thini|thene|tene|uttene|utteene|beku|ona)|hogbeku|hogtini|hogthini)$/i,
].map((pattern) => new RegExp(pattern.source.replace('<NOW>', NOW), pattern.flags));

/** "Make my harbour Malpe." The words for harbour, the name, and "make" or "change". */
const SETS: readonly RegExp[] = [
  /^(?:मेरा |अपना |मेरे )?(?:बंदरगाह|हार्बर|पोर्ट) (?:बदल ?कर |बदलके )?(.+?)(?: पर| को)? (?:कर दो|कर दें|कर दीजिए|करो|करें|रखो|रखें)$/u,
  /^(?:माझे |माझं |माझा )?(?:बंदर|हार्बर) (?:बदलून )?(.+?) (?:करा|कर|ठेवा)$/u,
  /^(?:আমার )?বন্দর (?:বদলে |পাল্টে |বদলিয়ে )?(.+?) (?:করো|করুন|করে দাও|করে দিন)$/u,
  /^(?:என் |எனது )?துறைமுகத்தை (.+?)(?:க்கு|ஆக| என) மாற்று(?:ங்கள்)?$/u,
  /^(?:నా )?(?:ఓడరేవును|ఓడరేవు|హార్బర్‌ను|హార్బర్) (.+?)(?:కి|కు|గా) మార్చ(?:ు|ండి)$/u,
  /^(?:എന്റെ )?(?:തുറമുഖം|ഹാർബർ) (.+?)(?:യിലേക്ക്|ിലേക്ക്|ലേക്ക്| ആയി| ആക്കി) ?മാറ്റ(?:ുക|ൂ|ണം)$/u,
  /^(?:ನನ್ನ )?(?:ಬಂದರನ್ನು|ಬಂದರು) (.+?)(?:ಗೆ|ಕ್ಕೆ| ಎಂದು) ಬದಲ(?:ಿಸಿ|ಾಯಿಸಿ|ಿಸು|ಾಯಿಸು)$/u,
  /^(?:મારું |મારુ |મારા )?બંદર (?:બદલીને )?(.+?) (?:કરો|કરી દો|રાખો)$/u,
  /^(?:ମୋ |ମୋର )?ବନ୍ଦର (?:ବଦଳାଇ )?(.+?) (?:କରନ୍ତୁ|କର|କରିଦିଅ)$/u,
  /^(?:mera |meri |mere |maza |majhe |amar |maru )?(?:bandargah|bandar|bondor|harbou?r|port) (?:badal ?kar |badlun |bodle )?(.+?) (?:karo|kar do|kardo|kara|koro|kore dao|kari do|rakho)$/i,
  /^(?:en |enoda |naa |na |ente |nanna )?(?:thuraimugathai|thuramugham|odarevu|bandaru|bandarannu|harbou?r) (?:a |ai |ni |nu )?(.+?)[ -]?(?:ku|ki|kku|ge|ilekku|lekku|aakki|aaga) (?:maathu|mathu|maathunga|marchu|marchandi|maattuka|mattu|badalisi|badlayisi|badalayisi)$/i,
];
/** Said before the name: "I", "we", "ok", "instead of that". */
const BEFORE =
  /^(?:(?:ठीक है|अच्छा|नहीं|अब|मैं|हम|मुझे|हमें|मी|आम्ही|मला|आता|আমি|আমরা|এখন|এবার|நான்|நாங்கள்|இப்போது|నేను|మేము|ఇప్పుడు|ഞാൻ|ഞങ്ങൾ|ഇപ്പോൾ|ನಾನು|ನಾವು|ಈಗ|હું|અમે|મારે|હવે|ମୁଁ|ଆମେ|ଏବେ|ok|okay|no|ab|main|mai|hum|mujhe|mi|aamhi|mala|ami|amra|naan|nan|naanga|ippo|nenu|memu|ippudu|njan|njangal|naanu|nanu|naavu|navu|eega|hu|hun|ame|mare|mu|mun|ame)[\s,]+)+/iu;

const NO_PLACE =
  /^(?:(?:कौन|किस|कहाँ|कहां|कोण|कुठ|কোন|কোথা|எந்த|எங்கி|ఏ |ఎక్కడ|ഏത്|എവിടെ|ಯಾವ|ಎಲ್ಲಿ|કયા|ક્યાં|କେଉଁ|kis |kaun|kahan|kon |yava|elli|entha|enga|ethu|evide)|(?:समुद्र|सागर|घर|সমুদ্র|বাড়ি|কাল|கடல|வீட்ட|సముద్రం|ఇంటి|കടല|വീട്ട|ಸಮುದ್ರ|ಮನೆ|દરિયા|ઘર|ସମୁଦ୍ର|ଘର|samudra|kadal|ghar|kal|aaj)[\p{L}\p{M}]*(?:\s|$))/iu;

function departureNative(text: string): string | null {
  if (/[?？]/.test(text)) return null;
  const said = text
    .normalize('NFC')
    .trim()
    .replace(/[\s.!।,]+$/u, '')
    .replace(/\s+/g, ' ')
    .replace(BEFORE, '');
  for (const pattern of [...LEAVES, ...SETS]) {
    const name = pattern.exec(said)?.[1]?.trim();
    // A name, not a sentence that happens to end in "I will go from there".
    if (!name || name.length < 3 || name.split(' ').length > 4) continue;
    // "From here", "from which harbour" and "from the sea" name no place.
    return refersToHere(name) || refersToThere(name) || NO_PLACE.test(name) ? null : name;
  }
  return null;
}

export const departureNamed = (text: string): string | null =>
  (LEAVE_FROM.exec(text) ?? SET_HARBOUR.exec(text))?.[1]?.trim() ?? departureNative(text);

export const saysFromNative = (text: string): boolean => NATIVE_FROM.test(text);

/**
 * Whether a word in `text` BEGINS with one of these stems.
 *
 * Word-initial, not anywhere: "कल" (tomorrow) sits inside "निकलना" (to set
 * out), and "बंदर" (harbour) inside "पोरबंदर". Case endings are suffixes, so a
 * prefix still matches every inflected form. A stem with a space in it is a
 * phrase and is matched as written.
 */
export function hasNativeWord(text: string, stems: readonly string[]): boolean {
  const tokens = text.split(/[^\p{L}\p{M}\p{N}]+/u);
  return stems.some((stem) =>
    stem.includes(' ') ? text.includes(stem) : tokens.some((token) => token.startsWith(stem)),
  );
}
