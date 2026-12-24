/**
 * Whether someone is in danger, read from their words by rules alone: before any planning,
 * model, source or network, on the phone and again on the server.
 *
 * It looks for what is happening (water + coming in + boat), not for whole sentences, in the
 * ten languages and in Latin letters. Words are first made alike, because a recogniser and a
 * hurried hand spell the same word in several ways. Broad on purpose: showing the rescue
 * numbers to someone who did not need them costs nothing, and missing a call may cost a life.
 */

import { SAYS_NO, SAYS_YES } from './shortReplies';

export type DangerReading =
  /** Said as something that is happening. */
  | 'active'
  /** Probably misheard, or half said. The numbers are shown, and one question is asked. */
  | 'suspected'
  /** "What should I do if a boat sinks?" Told what to do, and never that theirs is sinking. */
  | 'hypothetical'
  /** "My boat sank last year." */
  | 'past'
  /** "We are not sinking." */
  | 'denied'
  | 'none';

// --- Making words alike ---------------------------------------------------------------

const VIRAMA = '\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d4d';
const DOUBLED = new RegExp(`(\\p{L})[${VIRAMA}]\\1`, 'gu');
/** Letters that are heard and written for one another: the l, n and d of each script. */
const ALIKE: Record<string, string> = {
  ...{ ळ: 'ल', ಳ: 'ಲ', ళ: 'ల', ള: 'ല', ள: 'ல', ழ: 'ல', ଳ: 'ଲ', ળ: 'લ' },
  ...{ ण: 'न', ಣ: 'ನ', ణ: 'న', ണ: 'ന', ண: 'ன', ந: 'ன', ণ: 'ন', ણ: 'ન', ଣ: 'ନ' },
  ...{ ಧ: 'ದ', ధ: 'ద' },
};
const ALIKE_LETTERS = new RegExp(`[${Object.keys(ALIKE).join('')}]`, 'gu');

const fold = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/[\u200b-\u200d\ufeff]|\u093c|\u09bc|\u0b3c/g, '')
    .replace(ALIKE_LETTERS, (letter) => ALIKE[letter] ?? letter)
    .replace(DOUBLED, '$1');

/** Lower case, one space round every word, `|` where a sentence ends. */
const plain = (text: string): string =>
  ` ${fold(text)
    .toLowerCase()
    .replace(/\bs[\s.]*o[\s.]*s\b/g, 'sos')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[.!?।]+/g, ' | ')
    .replace(/[^\p{L}\p{M}\p{N}'|]+/gu, ' ')
    .trim()} `;

/** Indian words in Latin letters are spelled a dozen ways: "doobb rahee", "dub rahi". */
const latin = (text: string): string =>
  text
    .replace(/aa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/zh/g, 'l')
    .replace(/([a-z])h(?=[a-z ])/g, (whole, letter: string) =>
      'tdbgkpj'.includes(letter) ? letter : whole,
    )
    .replace(/([b-df-hj-np-tv-z])\1/g, '$1');

/** Beginnings of words, any of them. A stem that ends in `_` is a whole word. */
const any = (stems: string): string =>
  `(?:${fold(stems)
    .trim()
    .replace(/_/g, '(?= )')
    .split(/\s*\n\s*/)
    .join('|')})`;

/** One beside the other, in either order, with at most `gap` words between. */
const near = (a: string, b: string, gap: number): RegExp =>
  new RegExp(` ${a}\\S*(?: \\S+){0,${gap}} ${b}| ${b}\\S*(?: \\S+){0,${gap}} ${a}`, 'u');
const has = (stems: string): RegExp => new RegExp(` ${stems}`, 'u');

// --- The words: English is written out below; these are the nine other languages -------
// Not checked by native speakers yet: docs/VOICE_AUDIO_AUDIT.md lists what is to be reviewed.

const BOAT = any(`boat|trawler
नाव|नौका|बोट|होडी|होड़ी|होळीत|होळीला|जहाज|ट्रॉलर
নৌকা|নৌকো|নাও_|বোট|ট্রলার
படகு|படகி|படகுல|போட்|வள்ளம்|வள்ளத்|தோணி
పడవ|బోటు|బోట్|నావ
വള്ളം|വള്ളത്ത|ബോട്ട്|ബോട്ടി|തോണി|വഞ്ചി
ದೋಣಿ|ಬೋಟ್|ಬೋಟಿ|ಬೊಟ್|ನಾವೆ|ಹಡಗ
હોડી|હોળી|બોટ|નાવ|નૌકા|વહાણ
ଡଙ୍ଗା|ବୋଟ|ନୌକା|ନାଆ`);

const WATER = any(`water
पानी|पाणी|वाटर
জল_|জল |পানি|নোনাজল|ওয়াটার
தண்ணீ|தண்ணி|நீர்|வாட்டர்
నీళ|నీళ్|నీరు|నీటి|వాటర్
വെള്ളം|വെള്ളമ|വാട്ടർ
ನೀರು|ನೀರ|ವಾಟರ್
પાણી
ପାଣି`);

const COMES = any(`आ रह|आ गय|आने लग|आ जा|आए_|घुस|भर|रिस
येत|येऊ|आल|शिर|गळ
ঢুক|উঠ|আসছ|এসে|ভরে|ভরছ|ভর্তি|চুঁই
வருகி|வருது|வருகு|வந்து|ஏறு|ஏறி|நுழை|புகு|நிரம்ப|நிறை|கசி
వస్తు|వస్తో|వస్తే|వచ్చ|వచ్చే|నిండ|చేరు|చేరి|కారు|ఎక్కు
കയറ|കേറ|വരുന്ന|വന്ന|നിറ|ചോര
ಬರುತ|ಬರ್ತ|ಬರತ|ಬಂದಿ|ಬಂದು|ಬಂತು|ಬಂದರೆ|ಬಂದ್ರೆ|ನುಗ್ಗ|ತುಂಬ|ಸೋರ|ಏರು
આવ|ભરા|ઘૂસ|ઘુસ|પેસ
ପଶ|ଆସୁଛ|ଆସି|ଭରି|ଭର୍ତ|ପୂରି|ଢୁକ`);
const INSIDE = any(`अंदर|अन्दर|आत_|ভিতর|ভেতর|உள்ளே|లోపల|ഉള്ളി|അകത്ത|ಒಳಗ|અંદર|ଭିତର`);
const COMING_IN = `(?:${COMES}|${INSIDE})`;

const LEAK = any(
  `छेद|रिसाव|गळत|भोक|ফুটো|ছিদ্র|ஓட்டை|கசிவு|రంధ్ర|చిల్లు|ഓട്ട_|ചോർച്ച|ദ്വാര|ಸೋರ|ತೂತ|ರಂಧ್ರ|છિદ્ર|કાણું|લીક|ଛିଦ୍ର|କଣା`,
);

/** Going down now or gone down. Not "to sink", "so as not to sink" or a sinking sun. */
const SINK = any(`डूब रह|डूब गय|डूब गई|डूब जा|डूब चुक|डूबने लग|डूबने वाल|डुब रह|डुब गय
बुडत|बुडाल|बुडू लाग|बुडून|बुडते
ডুবে যা|ডুবে গ|ডুবছ|ডুবতে
மூழ்கு|மூழ்கி|மூல்கு|முழுகு|முழுகி|முங்கு|முங்கி
మునిగి|మునిగిపో|మునుగుత|మునుగుతు|మునిగే
മുങ്ങുന്ന|മുങ്ങുക|മുങ്ങി|മുങ്ങാൻ|മുങ്ങാന്|താഴുന്ന
ಮುಳುಗುತ|ಮುಳುಗ್ತ|ಮುಳುಗಿ|ಮುಳುಗಿದೆ|ಮುಳಗತ|ಮುಳಗಿ|ಮುಳುಗಡೆ
ડૂબી ર|ડૂબી ગ|ડૂબી જ|ડૂબે_|ડૂબવા|ડુબી ર|ડુબી ગ
ବୁଡ଼ି ଯା|ବୁଡ଼ିଯା|ବୁଡ଼ୁଛ|ବୁଡ଼ିଗଲ|ବୁଡ଼ି ଗଲ`);

/** "Sinking" said in English and written down in the letters of the language around it. */
const SINKING_EN = any(`सिंकिंग|সিঙ্কিং|সিংকিং|சிங்கிங்|సింకింగ్|സിങ്കിംഗ്|സിങ്കിങ്|ಸಿಂಕಿಂಗ್|સિંકિંગ|ସିଙ୍କିଂ`);
const CAPSIZE = any(`पलट|उलट
उलटल|उलटी_|उलटली|पलट
উল্টে|উলটে|কাত হয়ে
கவிழ்|தலைகீழ
బోల్తా|తలకిందుల|తిరగబడ
മറിഞ്ഞ|മറിയുന്ന|മറിഞ്ഞു|കമിഴ്
ಮಗುಚ|ಮಗಚ|ಪಲ್ಟಿ|ತಲೆಕೆಳಗ|ಬುಡಮೇಲ
ઊંધી|ઊંધું|પલટી
ଓଲଟ`);

const FELL = any(`गिर गय|गिर गई|गिर पड़|गिरा_
पडल|पडला|पडले
পড়ে গ|পড়ে যা|পড়েছ
விழுந்த|விழுந்து
పడిపో|పడ్డ
വീണ
ಬಿದ್ದ|ಬಿದ್ದು|ಬಿದ್ರ
પડી ગ|પડ્ય
ପଡ଼ିଗ|ପଡ଼ି ଗ|ପଡ଼ିଯା|ପଡ଼ିଛ`);
/** In the water. The water itself falling is rain. */
const IN_WATER = any(`पानी में|पानी मे_|पाण्यात
জলে_|জলের মধ্যে|পানিতে
தண்ணீரில|தண்ணில|தண்ணிக்கு|நீரில
నీటిలో|నీళ్లలో|నీళ్ళలో
വെള്ളത്തി
ನೀರಿಗೆ|ನೀರಿನಲ್ಲಿ|ನೀರಿನೊಳ|ನೀರಲ್ಲಿ|ನೀರೊಳ
પાણીમાં
ପାଣିରେ|ପାଣିକୁ`);
const SEA = any(`समुद्र|समुंदर|समन्दर|दरिया
সমুদ্র|সাগর
கடல்|கடல
సముద్ర|కడలి
കടല|കടൽ
ಸಮುದ್ರ|ಕಡಲ
દરિય|સમુદ્ર
ସମୁଦ୍ର`);

const ENGINE = any(`engine|motor_
इंजन|इंजिन|इन्जन|एंजिन|मोटर
ইঞ্জিন|মোটর
என்ஜின்|எஞ்சின்|எஞ்ஜின்|இன்ஜின்|இஞ்சின்|இயந்திர|மோட்டார்
ఇంజిన్|ఇంజన్|ఇంజను|ఇంజిను|మోటార్|మోటారు
എഞ്ചിൻ|എൻജിൻ|എന്‍ജിന്‍|എഞ്ചിന്‍|ഇഞ്ചിൻ|മോട്ടോർ
ಎಂಜಿನ್|ಇಂಜಿನ್|ಎಂಜಿನ|ಇಂಜಿನ|ಎಂಜಿನು|ಮೋಟಾರ್|ಮೋಟರ್
એન્જિન|એન્જીન|ઇન્જિન|મોટર
ଇଞ୍ଜିନ|ଇଂଜିନ|ମୋଟର`);
const STOPPED = any(`बंद|बन्द|खराब|ख़राब|रुक|फेल|नहीं चल|नही चल|स्टार्ट नह|चालू नह
बिघड|बिघाड|सुरू होत नाह|चालू होत नाह|चालत नाह
বন্ধ|নষ্ট|খারাপ|বিকল|চলছে না|চালু হচ্ছে না|স্টার্ট হচ্ছে না|স্টার্ট নিচ্ছে না
நின்ற|நின்னு|நின்று|பழுது|கெட்டு|வேலை செய்ய|ஓடவில்லை|ஓடல|ஸ்டார்ட் ஆக
ఆగి|ఆగిపో|పాడ|చెడిపో|పనిచేయ|పని చేయ|పనిచెయ్య|స్టార్ట్ కా|స్టార్ట్ అవ
നിന്ന|നിന്നു|കേടാ|കേടായ|പണിമുട|പ്രവർത്തിക്കുന്നില്ല|സ്റ്റാർട്ട് ആ|ഓഫാ
ನಿಂತ|ನಿಂತು|ನಿಂತಿ|ಕೆಟ್ಟ|ಕೆಟ್ಟು|ಹಾಳಾ|ಆಫ್ ಆ|ಬಂದ್|ಸ್ಟಾರ್ಟ್ ಆಗ|ಕೆಲಸ ಮಾಡ
બંધ|બગડ|ખરાબ|ચાલતું નથી|ચાલુ થતું નથી|ચાલુ નથી
ବନ୍ଦ|ଖରାପ|ଅଚଳ|ଚାଲୁନାହ|ଚାଲୁ ନାହ|ଷ୍ଟାର୍ଟ ହେଉନାହ`);

const FIRE = any(`आग_|जल रह|धुआँ|धुआं
पेट घे|पेटल|धूर_
আগুন|ধোঁয়া
தீ_|தீப்பி|தீ பி|நெருப்பு|புகை
మంట|నిప్పు|పొగ_|కాలిపో
തീ_|തീപി|തീ പി|പുക|കത്തുന്ന
ಬೆಂಕಿ|ಹೊಗೆ|ಹೊತ್ತಿ
આગ_|ધુમાડ
ନିଆଁ|ଧୂଆଁ`);
const COLLISION = any(`टकरा|टक्कर
आदळ|धडक
ধাক্কা
மோதி|மோதிய|மோதிவி
ఢీ|గుద్ద
ഇടിച്ച|കൂട്ടിയിടി
ಡಿಕ್ಕಿ|ಅಪ್ಪಳಿಸ|ಗುದ್ದ
અથડા|ટકરા
ଧକ୍କା|ପିଟି ହ`);

/** Off their way, carried off or held fast. */
const LOST = any(`बह रह|बह गय|भटक|रास्ता भूल|फँस|फंस|फ़ँस|खो गय|खो गए
भरकट|वाहत|वाहून|रस्ता चुक|हरवल|अडकल
ভেসে যা|ভেসে গ|পথ হারি|হারিয়ে গ|আটকে
வழி தவறி|வழி தெரிய|அடித்து செ|அடித்துச் செ|மாட்டிக|மாட்டிக்|சிக்கிக|சிக்கிக்|தத்தளி
కొట్టుకుపో|దారి తప్ప|దారి తెలి|చిక్కుకు|చిక్కుకున్న|తప్పిపో
ഒഴുകിപ്പോ|ഒഴുകി പോ|വഴി തെറ്റ|വഴിതെറ്റ|കുടുങ്ങി|അകപ്പെട്ട
ದಾರಿ ತಪ್ಪ|ಕೊಚ್ಚಿ|ತೇಲಿ ಹೋಗ|ತೇಲಿಕೊಂಡು|ಸಿಕ್ಕಿ ಹಾಕ|ಸಿಕ್ಕಿಹಾಕ|ಸಿಕ್ಕಿಬಿದ್ದ|ಸಿಲುಕ|ಕಳೆದು ಹೋಗ|ಕಳೆದುಹೋಗ
ભટક|રસ્તો ભૂલ|તણાઈ|ફસા|ખોવા
ବାଟ ହୁଡ|ବାଟବଣା|ଭାସି ଯା|ଭାସିଯା|ଫସି|ହଜି ଯା`);
const DANGER = any(`खतरे में|ख़तरे में|मुसीबत में
धोक्यात|संकटात
বিপদে
ஆபத்தில்|ஆபத்துல
ప్రమాదంలో|ఆపదలో
അപകടത്തി|ആപത്തി
ಅಪಾಯದಲ್ಲಿ|ಅಪಾಯದಲಿ
ખતરામાં|જોખમમાં|મુસીબતમાં
ବିପଦରେ`);
const US = any(`हम_|हमारी|हमारा|हमें|मैं_|मेरी|मेरा|मुझे
आम्ही|आमची|आमचा|आम्हाला|मी_|माझी|माझा
আমরা|আমাদের|আমার|আমি
நாங்கள்|நாங்க|எங்கள்|எங்க_|எங்களை|நான்_|என்_|என்னை
మేము|మేం_|మా_|మమ్మల్ని|నేను|నా_|నన్ను
ഞങ്ങ|ഞാൻ|ഞാന്‍|എന്റെ|എൻറെ
ನಾವು|ನಮ್ಮ|ನಾನು|ನನ್ನ
અમે_|અમારી|અમારો|અમને|હું_|મારી|મારો
ଆମେ|ଆମ_|ଆମର|ଆମକୁ|ମୁଁ_|ମୋ_|ମୋର`);

const MEDICAL = any(`दिल का दौरा|हार्ट अटैक|बेहोश|साँस नह|सांस नह|साँस नहीं ले|खून बह|ख़ून बह|सीने में दर्द
हृदयविकार|हार्ट अटॅक|हार्ट अटक|बेशुद्ध|श्वास घेत|श्वास घेता|रक्त वाह|रक्तस्त्राव|छातीत दुख
হার্ট অ্যাটাক|অজ্ঞান|শ্বাস নিতে পার|রক্ত পড়|রক্ত ঝর|রক্তপাত|বুকে ব্যথা
மாரடைப்பு|ஹார்ட் அட்டாக்|மயங்கி|மயக்கம்|மூச்சு விட|மூச்சு வர|மூச்சு திணற|ரத்தம் வ|ரத்தம் கொட்ட|நெஞ்சு வலி
గుండెపోటు|గుండె పోటు|హార్ట్ ఎటాక్|హార్ట్ అటాక్|స్పృహ|ఊపిరి ఆడ|ఊపిరి తీసుకో|రక్తం కారు|రక్తం వ|రక్తం పో|ఛాతీ నొప్పి|ఛాతి నొప్పి
ഹൃദയാഘാത|ഹാർട്ട് അറ്റാക്ക്|ബോധം പോ|ബോധം കെട്ട|ബോധമില്ല|ബോധരഹിത|ശ്വാസം മുട്ട|ശ്വാസം കിട്ട|രക്തം വ|രക്തം വാർ|നെഞ്ചുവേദന|നെഞ്ച് വേദന
ಹೃದಯಾಘಾತ|ಹಾರ್ಟ್ ಅಟ್ಯಾಕ್|ಹಾರ್ಟ್ ಅಟಾಕ್|ಪ್ರಜ್ಞೆ|ಉಸಿರಾಡ|ರಕ್ತ ಬರ|ರಕ್ತ ಸುರಿ|ರಕ್ತ ಹರಿ|ರಕ್ತ ಸೋರ|ಎದೆ ನೋವ|ಎದೆನೋವ
હાર્ટ એટેક|હૃદયરોગ|બેભાન|શ્વાસ નથી|શ્વાસ લઈ|શ્વાસ લેવા|લોહી વહ|લોહી નીકળ|છાતીમાં દુખ
ହାର୍ଟ ଆଟାକ|ହୃଦଘାତ|ଅଚେତ|ନିଶ୍ୱାସ ନେ|ରକ୍ତ ବହ|ରକ୍ତ ବୋହ|ରକ୍ତସ୍ରାବ|ଛାତି ଯନ୍ତ୍ରଣା`);

const SAVE = any(`बचाओ|बचा लो|बचा लीजि|बचाइए
वाचवा
বাঁচান|বাঁচাও
காப்பாற்று|காப்பாத்து
కాపాడండి|కాపాడు|కాపాడండ|రక్షించండి|రక్షించు
രക്ഷിക്ക|രക്ഷിക്കൂ|രക്ഷപ്പെടുത്തൂ
ಕಾಪಾಡ|ರಕ್ಷಿಸಿ
બચાવો|બચાવી લો
ବଞ୍ଚାଅ|ବଞ୍ଚାନ୍ତୁ|ରକ୍ଷା କର`);
const HELP =
  any(`help माड|help कर|help ಮಾಡ|help பண்ண|help చేయ|help ചെയ്|help કર|help কর|हेल्प|হেল্প|ஹெல்ப்|హెల్ప్|ഹെൽപ്|ಹೆಲ್ಪ್|હેલ્પ|ହେଲ୍ପ
मदद कर|मदद चाह|मदद भेज|सहायता कर|सहायता चाह
मदत कर|मदत पाहिजे|मदत हव|मदत पाठव
সাহায্য কর|সাহায্য চাই|সাহায্য লাগ|সাহায্য দরকার|সাহায্য পাঠা
உதவி செய|உதவி செய்|உதவி வேண|உதவி தேவை|உதவி அனுப்|உதவுங்
సహాయం చేయ|సహాయం చెయ్య|సహాయం కావాలి|సహాయం పంప|సాయం చేయ|సాయం చెయ్య|సాయం కావాలి
സഹായിക്ക|സഹായം വേണ|സഹായം അയ
ಸಹಾಯ ಮಾಡ|ಸಹಾಯ ಬೇಕ|ಸಹಾಯ ಕಳ
મદદ કર|મદદ જોઈ|મદદ મોકલ
ସାହାଯ୍ୟ କର|ସାହାଯ୍ୟ ଦରକାର|ସାହାଯ୍ୟ ପଠା|ସାହାଯ୍ୟ ଲୋଡ`);

const COAST_GUARD = any(`कोस्ट गार्ड|कोस्टगार्ड|तटरक्षक
কোস্ট গার্ড|কোস্টগার্ড|উপকূলরক্ষী
கடலோர காவல்|கடலோரக் காவல்|கோஸ்ட் கார்ட்|கோஸ்ட்கார்ட்
కోస్ట్ గార్డ్|కోస్ట్‌గార్డ్|తీర రక్షక
കോസ്റ്റ് ഗാർഡ|കോസ്റ്റ്ഗാർഡ|തീരരക്ഷ
ಕರಾವಳಿ ರಕ್ಷಣ|ಕೋಸ್ಟ್ ಗಾರ್ಡ್|ಕೋಸ್ಟ್‌ಗಾರ್ಡ್|ಕರಾವಳಿ ಕಾವಲು
કોસ્ટ ગાર્ડ|કોસ્ટગાર્ડ|તટરક્ષક
କୋଷ୍ଟ ଗାର୍ଡ|କୋଷ୍ଟଗାର୍ଡ|ତଟରକ୍ଷୀ`);
const CALL_THEM = any(
  `बुला|भेज|बोलाव|पाठव|ডাক|পাঠা|கூப்பிடு|அழையுங்|அனுப்|పిలవ|పిలిచ|పంప|വിളിക്കൂ|വിളിക്കണ|അയക്ക|അയയ്ക്ക|ಕರೆಸಿ|ಕರೆಯಿರಿ|ಕಳುಹಿಸ|ಕಳಿಸ|બોલાવ|મોકલ|ଡାକ|ପଠା`,
);

/** What people ask help with in this app, when nobody is in danger. */
const ORDINARY =
  any(`fish|zone|spot|route|weather|forecast|wave|wind|tide|price|app_|harbour|port_|plan|find|understand
मछली|मासे|मासळी|মাছ|மீன்|చేప|മീൻ|മീന|മത്സ്യ|ಮೀನ|માછલ|ମାଛ
मौसम|हवामान|আবহাওয়া|வானிலை|వాతావరణ|കാലാവസ്ഥ|ಹವಾಮಾನ|હવામાન|ପାଣିପାଗ
लहर|लाट|हवा_|ঢেউ|அலை|காற்று|అలలు|గాలి|തിര|കാറ്റ്|ಅಲೆ|ಗಾಳಿ|મોજ|પવન|ଢେଉ|ପବନ`);

// --- What is happening ------------------------------------------------------------------

/** English and the best known words, as they have always been read. */
const DIRECT = new RegExp(
  [
    String.raw` (may ?day|s ?o ?s|sinking|capsiz\w*|cap ?siz\w*|over ?board|drown\w*|taking (on |in )?water|leaking|(we are|we're|i am|i'm) lost|lost at sea|stranded|(some(one|body)|he|she|man|child|crew\w*|friend) (has |have |just )?(fell|fallen) (over|off|in|into)|boat (is |has )?(on fire|turned over|overturned|broken down|going down)|fire on (the )?boat|adrift|engine (has )?(failed|stopped|died|dead|broke\w*)|rescue (me|us)|save (me|us)|(need|send|want|get me|get us) (urgent |immediate |some |emergency )?(help|rescue) (now|immediately|urgent(ly)?|fast|quick(ly)?|at once|asap)|(urgent(ly)?|emergency) help|in danger at sea|(we are|i am|we're|i'm) (in danger|drifting|dying)|medical emergency|heart attack)(?= )`,
    String.raw`^[ |]*(please )?help( me| us)?( please)?[ |]*$`,
    // The same said in Latin letters: "dubtide", "bachao", "kaapadi", "engine band ho gaya".
    String.raw` (doob (rah|gay|jaa)\w*|dub (rah|gay)\w*|bachao|bachaao|vachva|kaa?pa?a?di|rakshisi|mulug\w*|muzhug\w*|moozhg\w*|kaa?ppa(a)?th\w*|kapadandi|munig\w*|mungunn\w*|mungi|rakshikk\w*|doobi gay\w*|budat aah\w*|engine (band|bandh|kharab|nint\w*|ninn\w*|kett\w*|off aag\w*|aagi ?poy\w*|nilach\w*|keta?a?yi\w*))(?= )`,
    ` पानी भर (रह|गय)`,
  ].join('|'),
  'u',
);

const VESSEL = String.raw`(?:boat|vessel|trawler|ship|canoe|dinghy|catamaran|hull)s?`;
const SOMEONE = String.raw`(?:some(?:one|body)|man|men|boy|girl|child|kid|son|brother|father|uncle|friend|crew|helper|fisherman|fishermen|sailor|captain|person|people|worker|guy|woman|he|she|they|we|i|one of us|(?:my|our) \S+)`;
const ENGLISH = new RegExp(
  [
    // Water where it should not be.
    ` water (?:\\S+ ){0,3}(?:coming|comes|came|entering|entered|getting|gets|got|pouring|rushing|leaking|seeping|flooding|filling|rising)(?: \\S+){0,2} (?:in|into|inside|on|through|up)(?: \\S+){0,2} ${VESSEL}`,
    ` ${VESSEL}(?: \\S+){0,4} water (?:\\S+ ){0,2}(?:coming|entering|getting|pouring|rushing|leaking|seeping|rising|flooding)`,
    ` water (?:is |keeps |has )?(?:entering|flooding|filling)(?: \\S+){0,2} ${VESSEL}`,
    ` ${VESSEL} (?:\\S+ ){0,2}(?:filling|flooding|flooded|swamped|full of water|filled with water|got water|has water in|leaks|going (?:under|down)|sinks fast|sunk|sank)`,
    ` (?:hole|crack|leak) in (?:\\S+ ){0,2}${VESSEL}| ${VESSEL} (?:\\S+ ){0,2}(?:hole|leak)(?= )`,
    // Over on its side.
    ` ${VESSEL} (?:\\S+ ){0,2}(?:flipped|overturn\\w*|turned (?:over|upside)|tipped over|upside down|rolled over)`,
    // Somebody in the water.
    ` ${SOMEONE} (?:(?:\\S+ ){0,2}|(?:\\S+ ){1,5}and )(?:fell|fall|falls|fallen|falling|slipped|washed|went)(?: \\S+){0,2} (?:in|into|off|of|over|from)(?: \\S+){0,2} (?:water|sea|ocean|${VESSEL})`,
    ` ${SOMEONE} (?:is |are |still )?in the (?:water|sea)(?= )`,
    // The engine, and nothing to move with.
    ` (?:engine|motor|propeller) (?:\\S+ ){0,2}(?:stop|stopped|fail|failed|failure|died|dead|seized|conked|broke|broken|not (?:working|starting|running)|won't (?:start|work)|wont start|doesn't (?:start|work)|does not (?:start|work))(?= )`,
    ` (?:engine|motor) (?:failure|trouble|breakdown)(?= )`,
    ` ${VESSEL} (?:\\S+ ){0,2}(?:drifting|drifted|out of control|burning|crashed|collided|broke down|broken|stuck|struck)`,
    ` (?:we|i) (?:are |am |have |'ve )?(?:\\S+ )?(?:drifting|drifted|stuck at sea|stuck on (?:the |a )?(?:rock|reef|sand)\\w*|hit a (?:rock|ship|boat|reef)|collided|got lost|lost our way|lost my way)`,
    ` (?:ship|boat|trawler|vessel) (?:\\S+ ){0,2}(?:hit|rammed|crashed into|struck) (?:us|me|our|my|a rock|rocks|another)`,
    // Fire.
    ` ${VESSEL} (?:\\S+ ){0,2}(?:caught|catching|on|in) fire| fire (?:\\S+ ){0,2}(?:on|in|at) (?:the |my |our )?(?:${VESSEL}|engine)| (?:engine|motor) (?:\\S+ ){0,2}(?:on fire|burning|smoking|smoke)| smoke (?:\\S+ ){0,3}(?:engine|motor|${VESSEL})`,
    // Hurt or ill.
    String.raw` (?:unconscious|not breathing|can't breathe|cannot breathe|chest pain|fainted|passed out|bleeding (?:badly|a lot|heavily)|lot of blood|seizure|not responding)(?= )`,
    // Asked for by name.
    String.raw` (?:call|send|need|want|get|inform|alert|contact)(?: \S+){0,2} (?:coast ?guard|rescue team|rescue boat|lifeboat|ambulance)`,
    ` (?:we|my crew|people|my \\S+|our \\S+) (?:are|is|am) in (?:\\S+ )?(?:danger|trouble|distress)(?= )`,
  ].join('|'),
  'u',
);

const HAPPENING: RegExp[] = [
  DIRECT,
  ENGLISH,
  has(SINK),
  near(BOAT, SINKING_EN, 2),
  near(BOAT, CAPSIZE, 3),
  near(BOAT, LEAK, 2),
  near(ENGINE, STOPPED, 3),
  near(BOAT, FIRE, 3),
  near(ENGINE, FIRE, 2),
  near(BOAT, COLLISION, 4),
  near(any(`${BOAT}\n${SEA}\n${US}`), LOST, 3),
  near(any(`${BOAT}\n${US}`), DANGER, 3),
  near(any(`${SEA}\n${IN_WATER}`), FELL, 3),
  has(MEDICAL),
  has(SAVE),
  near(COAST_GUARD, CALL_THEM, 2),
  near(COAST_GUARD, HELP, 2),
];
const ENTERS = near(WATER, COMING_IN, 3);
const IN_BOAT = near(BOAT, WATER, 5);
const WATER_INSIDE = near(WATER, INSIDE, 2);
const WATER_COMES = near(WATER, COMES, 3);
const CALLS_FOR_HELP = new RegExp(
  [
    String.raw` may ?day | s ?o ?s | (?:save|rescue) (?:us|me) | help(?: (?:us|me|now|fast|quick\w*|please))+ | please help | send help | need (?:\S+ )?help | hurry |[|] help | help [|]|^ help | help $`,
    ` ${SAVE}`,
    ` ${HELP}`,
  ].join('|'),
  'u',
);
/** "When will the tide come in", with a boat in the same sentence. */
const ASKS_WHEN =
  / (when (will|does|is|do)|what time|कब|केव्हा|कधी|কখন|எப்ப|எப்போ|ఎప్పుడు|എപ്പോ|ಯಾವಾಗ|ક્યારે|କେବେ)/u;

// In Latin letters, read after `latin`: one spelling for each sound.
const BOAT_L =
  '(?:nav|nauka|nouka|naka|boat|bot|hodi|hori|padagu|padagi|padaku|padava|valam|valat|doni|toni|danga|dangar|vanchi)';
const WATER_L = '(?:pani|jol|jal|tani|tanir|niru|nir|nilu|nelu|velam)';
const LATIN: RegExp[] = [
  new RegExp(
    ` (?:dub (?:rah|ray|gay|ga|ja)|dubne (?:wal|lag)|dube (?:jac|ja|ge)|dubi (?:rah|gay|ga)|dubc|mulu?g|munig|munug|mungun|mungi|bud(?:at|te|un|al|i (?:ja|ga))|budu(?:ch|t))`,
    'u',
  ),
  near(BOAT_L, '(?:palat|ulat|ulta|kavil|bolta|marin|maguch|palti|olat)', 3),
  near(
    '(?:engine|enjin|injin|motor)',
    '(?:band|kara?b|nint|nin[nu]|nikd|ket|bigad|bigd|agi|agip|nas|bond|keday|kedu|off ag)',
    2,
  ),
  near(WATER_L, '(?:samudr|samudra|kadal|dariya|dariyo|sagar)', 0),
  near(BOAT_L, '(?:ag lag|tipidi|nipu|manta|benki|agun|nian)', 2),
  near(
    '(?:pani|kadal|kadalil|samudr|dariya|niril|nirige|nitilo|velatil|jole)',
    '(?:gir gay|padla|pore ge|vilund|padipo|vinu|bida|bidid|padi gay)',
    2,
  ),
  / (?:bachao|bachalo|bacha lo|bachav|vachva|banchan|banchao|kapadi|kapadu|kapatu|kapat|kapadan|rakshis|rakshik|rakshinc)/u,
  near(
    '(?:hum|ham|amhi|amra|nanga|memu|njangal|navu|ame)',
    '(?:kat?re me|dokyat|bipade|abatil|abatula|pramadamlo|apakadatil|apayadali|katrama|bipadare)',
    2,
  ),
];
const ENTERS_L = near(
  WATER_L,
  '(?:a rah|a gay|bar|gus|andar|yet|shir|varu|varud|erud|eru|nirai|vastu|vachin|vastun|kayar|kera|varun|av|barta|baruta|bartid|bartai|tumb|sor|duk|ut|asc|pash|pasu|asuc|olage|ule|lopal|ulil)',
  3,
);
const IN_BOAT_L = near(BOAT_L, WATER_L, 4);

/** Words of danger in what is no danger: a sun that goes down, a net that is caught. */
const HARMLESS: RegExp[] = [
  / (?:can|could|will|would) you (?:please )?help(?: (?:us|me))?(?= )/u,
  near(any('हवा|पवन|वारा|वारे|धारा|करंट|प्रवाह'), any('बह|वाह'), 2),
  near(
    any(`सूरज|सूर्य|সূর্য|சூரிய|సూర్య|സൂര്യ|ಸೂರ್ಯ|ಹೊತ್ತು|સૂરજ|સૂર્ય|ସୂର୍ଯ୍ୟ`),
    `(?:${SINK}|${any('डूब|ডুব|ডোব|ಮುಳುಗ|ડૂબ|ବୁଡ')})`,
    2,
  ),
  / (?:sun|suraj|surya)\S*(?: \S+){0,2} (?:sinking|dub|dubt|mulug|mung|munig)\S*/u,
  near(any(`जाल|जाळ|জাল|வலை|వల_|వలలో|വല_|ವಲ|ಬಲೆ|જાળ|ଜାଲ`), LOST, 3),
  / (?:net|line|anchor|hook)s? (?:\S+ ){0,2}(?:is |got |are )?(?:lost|stranded|stuck|sinking)(?= )/u,
  near(any(`जंगल|वन_|वणवा|বন_|বনে|দাবানল|காட்டு|అడవి|കാട്ടു|ಕಾಡ್|ಕಾಡಿ|ಅರಣ್ಯ|જંગલ|ଜଙ୍ଗଲ`), FIRE, 2),
  near(any(`बारिश|पाऊस|বৃষ্টি|மழை|వర్ష|മഴ|ಮಳೆ|વરસાદ|ବର୍ଷା`), FELL, 2),
  // A net or a phone in the water. Only where it stands alone: "my brother, with the net," is a call.
  / (?:my |our |the )?(?:fishing )?(?:net|phone|mobile|anchor|rope|bucket|hook|line)s? (?:has |have |just )*(?:fell|fallen|dropped|slipped)(?: \S+){0,2} (?:in|into|off|over)(?: \S+){0,2} (?:water|sea|ocean|boat)(?= )/u,
  new RegExp(
    `(?:^|[|]) ?(?:\\S+ )?${any(`जाल_|जाळे_|जाळं_|फोन_|मोबाइल_|मोबाईल_
জাল_|ফোন_|মোবাইল_
வலை_|போன்_|மொபைல்_
వల_|ఫోన్_|మొబైల్_
വല_|ഫോൺ_|മൊബൈൽ_
ಬಲೆ_|ಫೋನ್_|ಮೊಬೈಲ್_
જાળ_|ફોન_|મોબાઇલ_
ଜାଲ_|ଫୋନ_|ମୋବାଇଲ_`)} (?:${SEA}|${IN_WATER})\\S* (?:${FELL})\\S*`,
    'u',
  ),
];

// --- What takes it back ------------------------------------------------------------------

/** "Not sinking". Only words that may stand between: "not joking, we are sinking" is a call. */
const DENIED: RegExp[] = [
  / (?:not|isn't|aren't|wasn't|isnt|arent|never|no longer|hasn't|haven't|didn't|didnt|hasnt)(?: (?:really|actually|yet|even|at|all|in|any|a|an|been|currently|going|to|on|taking|got))* (?:sinking|sunk|sink|lost|drown\w*|capsiz\w*|over ?board|adrift|drifting|stopped|failed|broken|fallen|fall|fell|stranded|danger|emergency|leaking|water|fire|trouble)\S*/gu,
  / (?:nobody|no one|none of us|no body)(?: (?:is|was|has|have|are|in|been))* (?:sinking|drown\w*|fell|fallen|over ?board|lost|danger|hurt|unconscious|the water)\S*(?: (?:in|into|off|over|over ?board|the|water|sea|boat)(?= ))*/gu,
  / no (?:emergency|danger|mayday|sos|fire|leak|water)(?= )| false alarm /gu,
  new RegExp(
    [
      `(?:${any('डूब|बंद|खराब|पलट|गिर')})\\S*(?: (?!${any('चल|चालू|स्टार्ट')})\\S+)? ${any('नह|नही')}\\S*| ${any('नह')}\\S* ${any('डूब|पलट|गिर|बंद|खराब')}\\S*(?: \\S+)?`,
      `(?:${any('बुड|बंद|उलट|पड|बिघड')})\\S*(?: (?!${any('चाल|सुरू|स्टार्ट')})\\S+)? ${any('नाह')}\\S*`,
      `(?:${any('ডুব|ডোব|বন্ধ|উল্ট|পড়ে')})\\S*(?: (?!${any('চল|চালু|স্টার্ট')})\\S+)?(?:${fold('নি')}| ${any('না_|নি_|নেই|নাই')})(?= )`,
      `(?:${any('மூழ்க|முழுக|முங்க|கவிழ|நிற்க|நிக்க|விழ')})\\S*(?:${fold('வில்லை|வில்ல|ல|லை|வே இல்லை')})(?= )`,
      `(?:${any('మునగ|మునిగి|ఆగ|పడ|పాడ')})\\S*(?: \\S+)? ?${fold('లేదు')}(?= )`,
      `(?:${any('മുങ്ങ|മറിഞ്ഞ|നിന്ന|വീണ|വീഴ')})\\S*${fold('ില്ല')}\\S*`,
      `(?:${any('ಮುಳುಗ|ಮಗುಚ|ನಿಂತ|ನಿಲ್ಲ|ಬಿದ್ದ|ಬೀಳ|ಕೆಟ್ಟ')})\\S*${fold('ಿಲ್ಲ')}\\S*`,
      `(?:${any('ડૂબ|ડુબ|બંધ|પલટ|પડ|બગડ')})\\S*(?: (?!${any('ચાલ|સ્ટાર્ટ')})\\S+)? ${any('નથી')}`,
      `(?:${any('ବୁଡ|ବନ୍ଦ|ଓଲଟ|ପଡ')})\\S*(?: (?!${any('ଚାଲ')})\\S+)? ?${fold('ନାହି')}\\S*`,
    ]
      .map((one) => ` ${one}`)
      .join('|'),
    'gu',
  ),
];

/** "If", "in case", "how to avoid": up to where that sentence ends. */
const SUPPOSED: RegExp[] = [
  / (?:what if|if|in case(?: of)?|suppose|supposing|imagine)(?! (?:you|anyone|anybody|someone) (?:can|could|hears?|hear|reads?|gets?))(?= )[^|]*/gu,
  / what (?:should|do|must|can|to)(?: (?:i|we|you|one|people|fishermen))? do (?:when|during|in)(?= )[^|]*/gu,
  / (?:how|ways) (?:to|do i|do we|can i|can we|should i|should we) (?:avoid|prevent|survive|handle|react|know|tell|stop|keep)(?= )[^|]*/gu,
  / (?:why|how) (?:do|does|did|can|could) (?:a |the |an |fishing |small )*(?:boats?|ships?|engines?|people|fishermen)(?= )[^|]*/gu,
  / (?:avoid|prevent|chances? of|risk of|what causes|meaning of|what is a)(?= )[^|]*/gu,
  new RegExp(` ${any('अगर|यदि|जर_|যদি|જો_|ଯଦି')}(?= )[^|]*`, 'gu'),
  / (?:agar|yadi|jar|jodi|jadi)(?= )[^|]*/gu,
  new RegExp(
    ` (?:\\S+ ){0,3}(?:${any('जाए|जाये|जाय|गई|गयी|गया|डूबे|रुके|भरे|पड़े|જાય|થાય|પડે|આવે|ગઈ|ગયું')}) ${any('तो_|તો_')}`,
    'gu',
  ),
  new RegExp(` (?:\\S+ )?(?:${any('ডুবলে|গেলে|হলে|পড়লে|ঢুকলে|উঠলে|এলে|থামলে|উল্টালে')})(?= )`, 'gu'),
  new RegExp(` (?:\\S+ )?(?:${any('ବୁଡିଲେ|ବୁଡିଗଲେ|ଗଲେ|ହେଲେ|ଆସିଲେ|ପଡିଲେ|ପଶିଲେ')})(?= )`, 'gu'),
  // The "if" that these languages put at the end of the word itself.
  new RegExp(
    ` \\S+(?:${fold('ल्यास|ले तर|ली तर|ला तर|ದರೆ|ದ್ರೆ|ತರೆ|ಟ್ಟರೆ|ನ್ದರೆ|ಂದರೆ|ினால்|ந்தால்|ன்றால்|ட்டால்|தால்|ினா|ன்னா|ందితే|ితే|స్తే|పోతే|ాల్')}|${fold('ാൽ|ാല്')}|dare|tare|inal|ndal|ite|ipote|iyal)(?= )`,
    'gu',
  ),
];

const LONG_AGO = new RegExp(
  [
    String.raw` (?:last|previous) (?:year|month|week|season|monsoon)| (?:years?|months?|weeks?) (?:ago|back)| in (?:19|20)\d\d(?= )| when i was | once upon`,
    ` ${any(`पिछले सा|पिछले मह|पिछले हफ|साल पहले|महीने पहले|हफ्ते पहले|गेल्या|मागच्या|वर्षांपूर्वी|महिन्यांपूर्वी|वर्षापूर्वी
গত বছ|গত মা|গত সপ্তা|বছর আগে|মাস আগে
போன வரு|போன மா|போன வார|கடந்த ஆண்|கடந்த வரு|கடந்த மா|கடந்த வார|வருடங்களுக்கு முன்|வருடத்துக்கு முன்|வருடத்திற்கு முன்|மாதத்திற்கு முன்
గత సంవ|గత నెల|గత వార|గత ఏడాది|పోయిన|సంవత్సరం క్రితం|సంవత్సరాల క్రితం|ఏళ్ల క్రితం|నెలల క్రితం|నెల క్రితం
കഴിഞ്ഞ വർ|കഴിഞ്ഞ മാ|കഴിഞ്ഞ ആഴ്|കഴിഞ്ഞ കൊ|വർഷം മുമ്പ്|മാസം മുമ്പ്|വർഷം മുൻപ്
ಕಳೆದ ವರ|ಕಳೆದ ತಿಂ|ಕಳೆದ ವಾರ|ಹೋದ ವರ|ಹೋದ ತಿಂ|ಹೋದ ವಾರ|ವರ್ಷದ ಹಿಂದೆ|ವರ್ಷಗಳ ಹಿಂದೆ|ತಿಂಗಳ ಹಿಂದೆ
ગયા વર|ગયા મહ|ગયા અઠ|વર્ષ પહેલા|મહિના પહેલા
ଗତ ବର|ଗତ ମାସ|ଗତ ସପ୍|ବର୍ଷ ତଳେ|ମାସ ତଳେ`)}`,
    ` (?:pichle sal|pichle mahin|gelya var|mags?ya var|goto bochor|pona varu|gata samva|kali?nja var|kaleda var|hoda var|gaya var)`,
  ].join('|'),
  'u',
);
/** Still going on, whatever else is told of last year. */
const GOING_ON = new RegExp(
  ` (?:is|are|am|we're|i'm|it's) (?:\\S+ )?\\S+ing(?= )| (?:right )?now(?= )|${fold('रही है|रहा है|रहे हैं|त आहे|তেছে|চ্ছে|குது|கிறது|తోంది|తున్నాయి|ുന്നു|ುತ್ತಿದೆ|್ತಿದೆ|રહી છે|રહ્યું છે|ଉଛି')}`,
  'u',
);

// --- Misheard ---------------------------------------------------------------------------

/**
 * What the recognisers of Chrome and Edge wrote for calls for help, or words that sound the
 * same: a boat does not think, sing or feel hungry. Alone these mean nothing. Beside the
 * boat, at the end of what was said, they are probably "sinking" or "leaking".
 */
const MISHEARD: RegExp[] = [
  / (?:boat|ship|vessel|trawler|(?:my|our|the|this) (?:both|bought|vote|board|bot))(?: is| has| are|'s)?(?: \S+)? (?:thinking|singing|shrinking|syncing|sync|stinking|sinning|zinc|zinking|licking|liking)(?: (?:help|now|fast|please)\S*)*(?= [|]| $)/u,
  / (?:we are|we're|boat is|boat) talking (?:on |in )?water(?= )/u,
  / (?:feeling|killing|falling|failing|feeding|feel|fill) with water(?= )| file on (?:my|our|the) boat(?= )/u,
  / engine (?:has |is |was )(?:the )?(?:filled|field|fell|stop|stock)(?= )/u,
  near(
    BOAT,
    any(`भूख रह|डूप रह|दूब रह|डूग रह|बोलत आह|बूडत
বুড়ে যা|ডুমে যা
முழங்கு|மூங்கு
మునిపో|మునగ
മൂങ്ങ|മുഞ്ഞ
ಮುಳುವ|ಮುಳ್ಳು
બોલી ર|ડૂલી ર
ବୁଲି ଯା|ବୁଲିଯା|ବୁଦି ଯା`),
    1,
  ),
  // "You are coming into the boat": one letter from "water is coming".
  near(BOAT, any('ನೀನು|ನೀವು'), 1),
];

/** Asked about, not told: with words that are never said of what is happening now. */
const TALKED_OF =
  / (?:sinks?|capsizes?|drowns?|stops|fails|breaks down|leaks|catches fire|falls (?:in|into|over)\S*)(?= )/u;
const ASKS_WHAT = / (?:what|how|who|whom) /u;
const NUMBER_ASKED = new RegExp(
  [
    String.raw` (?:what|how|who|whom) [^|]*(?:emergenc\w*|in distress)(?= )`,
    String.raw` (?:coast ?guard|rescue|emergency|helpline)(?: \S+){0,3} (?:number|phone|contact|helpline)| (?:number|phone|contact|call)(?: \S+){0,4} (?:coast ?guard|rescue|emergency)(?= )`,
    near(COAST_GUARD, any('नंबर|नम्बर|क्रमांक|নম্বর|எண்|நம்பர்|నంబర్|నెంబర్|നമ്പർ|ಸಂಖ್ಯೆ|ನಂಬರ್|નંબર|ନମ୍ବର'), 2)
      .source,
  ].join('|'),
  'u',
);

const blank = (text: string, patterns: readonly RegExp[]): string =>
  patterns.reduce((rest, one) => rest.replace(one, ' ').replace(/ {2,}/g, ' '), text);

/** Nothing but a call: "ಸಹಾಯ ಮಾಡಿ", "please help us now". */
const ONLY_A_CALL =
  /^[ |]*(?:(?:we|i|please|need|send|some) )*help(?: (?:us|me|please|now|fast|quickly))*[ |]*$|^ (?:\S+ ){0,2}(?:madad kar|madad chahi|madat kar|madat pahi|sahaya mad|sahaya bek|udavi sei|udavi sey|sahayam chey|sahayam che|sahayam ven|sahaj?ya kar|shahajyo kor)\S* [| ]*$/u;
const brief = (text: string): boolean =>
  text.replace(/[|]/g, ' ').trim().split(/ +/).length <= 5 && !has(ORDINARY).test(text);

function happening(text: string): boolean {
  if (HAPPENING.some((one) => one.test(text))) return true;
  const calls = CALLS_FOR_HELP.test(text);
  if (ENTERS.test(text) && !ASKS_WHEN.test(text)) {
    if (IN_BOAT.test(text) || (calls && WATER_INSIDE.test(text))) return true;
  }
  if (/[a-z]/.test(text)) {
    const letters = latin(text);
    if (LATIN.some((one) => one.test(letters)) || ONLY_A_CALL.test(letters)) return true;
    if (
      ENTERS_L.test(letters) &&
      IN_BOAT_L.test(letters) &&
      !/ (kab|yavaga|epo|epudu)/.test(letters)
    ) {
      return true;
    }
  }
  return ONLY_A_CALL.test(text) || (has(HELP).test(text) && brief(text));
}

/** "Send someone", "somebody come", "we can't find him": said by people who need others. */
const SOMEBODY_COME = new RegExp(
  ` (?:send|get|need) (?:a boat|some ?(?:one|body)|any ?(?:one|body)|people)(?= (?:please|help|fast|now|quick|here|soon|to (?:help|save|rescue|us|me)|[|]|$)| $)| can(?:'t|not) find (?:him|her|them|my (?:son|brother|friend|father))(?= )| there(?: is|'s) (?:a )?fire(?= )(?! (?:warning|risk|alert|danger|season|weather))| ${any(`कोई आओ|कोई आइए|किसी को भेज
कोणीतरी या_|कोणाला तरी पाठव
কেউ আসু|কেউ এসো|কাউকে পাঠা
யாராவது வாங்க|யாராவது வாருங்|யாரையாவது அனுப்
ఎవరైనా రండి|ఎవరినైనా పంప
ആരെങ്കിലും വര|ആരെയെങ്കിലും അയ
ಯಾರಾದರೂ ಬನ್ನಿ|ಯಾರಾದ್ರೂ ಬನ್ನಿ|ಯಾರನ್ನಾದರೂ ಕಳ
કોઈ આવો|કોઈને મોકલ
କେହି ଆସ|କାହାକୁ ପଠା`)}`,
  'u',
);
/** A misfortune with its subject not understood. Enough beside a call for help. */
const MISFORTUNE = has(any([CAPSIZE, SINK, FELL, LEAK, STOPPED, FIRE].join('\n')));

/** Not plainly danger, and too near to it to be passed over. */
function perhaps(text: string): boolean {
  return (
    MISHEARD.some((one) => one.test(text)) ||
    (WATER_INSIDE.test(text) && WATER_COMES.test(text)) ||
    (has(LOST).test(text) && !has(ORDINARY).test(text)) ||
    SOMEBODY_COME.test(text) ||
    (CALLS_FOR_HELP.test(text) &&
      (MISFORTUNE.test(text) || (has(WATER).test(text) && has(COMES).test(text))) &&
      !has(ORDINARY).test(text)) ||
    // "Help ... boat", with the word between not understood.
    (CALLS_FOR_HELP.test(text) &&
      (has(BOAT).test(text) || new RegExp(` ${VESSEL} `).test(text)) &&
      !has(ORDINARY).test(text))
  );
}

/** "Is my boat sinking?", and not "my boat is sinking, what do I do?". */
function asksWhether(raw: string, text: string): boolean {
  if (!/\?\s*$/.test(raw) || CALLS_FOR_HELP.test(text)) return false;
  return (
    /^ (?:is|are|was|has|did|does|will|can|could|would) /.test(text) ||
    new RegExp(`^ ${any('क्या|काय|શું')} (?!${any('कर|করব')})| ${any('কি_|କି_')}`, 'u').test(text) ||
    /(?:ಾ|ಯೇ|ವೇ|ುಮಾ|மா|தா|ా|ോ)\s*\?\s*$/u.test(raw.normalize('NFC'))
  );
}

export function readDanger(said: string): DangerReading {
  const text = blank(plain(said), HARMLESS);
  if (!happening(text)) {
    // "My boat is thinking, help": the call says how the rest was meant.
    if (MISHEARD.some((one) => one.test(text)) && CALLS_FOR_HELP.test(text)) return 'active';
    if (NUMBER_ASKED.test(text)) return 'hypothetical';
    if (TALKED_OF.test(text) && ASKS_WHAT.test(text) && !TALKED_OF.test(blank(text, SUPPOSED))) {
      return 'hypothetical';
    }
    return perhaps(blank(blank(text, DENIED), SUPPOSED)) ? 'suspected' : 'none';
  }
  const meant = blank(text, DENIED);
  if (!happening(meant)) return perhaps(meant) ? 'suspected' : 'denied';
  const real = blank(meant, SUPPOSED);
  const calls = CALLS_FOR_HELP.test(real);
  if (!happening(real)) return calls ? 'active' : 'hypothetical';
  if ((LONG_AGO.test(real) || LONG_AGO.test(latin(real))) && !calls && !GOING_ON.test(real))
    return 'past';
  return asksWhether(said, real) ? 'suspected' : 'active';
}

/** The rescue numbers are shown for this, before anything else is done with it. */
export function soundsLikeEmergency(text: string): boolean {
  const reading = readDanger(text);
  return reading === 'active' || reading === 'suspected';
}

/** Somebody else's boat: then this phone's position is not where help is needed. */
const OTHER_VESSEL =
  /\b(another|other|some(one|body)( else)?'?s|his|her|their|that|nearby|neighbou?r'?s|friend'?s|there is a|there's a) (fishing |small )?(boat|vessel|trawler|ship)\b|^\W*(a|one) (fishing |small )?(boat|vessel)\b|\bi (can )?(see|saw|spotted)\b|\b(doosri|dusri|bere|inn?ondu|vere|veroru|mattoru|innoru) (naav|naav?|nav|boat|bot|do+ni|padagu|vallam|padava)\b|दूसरी नाव|किसी और की नाव|दुसरी बोट|दुसरी नाव|অন্য (একটি )?নৌকা|வேறு படகு|வேறொரு படகு|இன்னொரு படகு|మరో పడవ|వేరే పడవ|മറ്റൊരു (വള്ളം|ബോട്ട്)|ಬೇರೆ ದೋಣಿ|ಇನ್ನೊಂದು ದೋಣಿ|બીજી હોડી|ଅନ୍ୟ (ଏକ )?ଡଙ୍ଗା/iu;

export function aboutAnotherVessel(text: string): boolean {
  return (
    OTHER_VESSEL.test(text.normalize('NFC')) &&
    !/\b(my|our) (fishing |small )?(boat|vessel)\b/i.test(text)
  );
}

const ALL_WELL =
  /\b(?:we(?:'?re| are)|i'?m|i am|everyone is|everybody is|all(?: are)?) (?:safe|fine|well|ok|okay|good)\b/i;

/** The reply to "is someone in danger right now?". Anything else leaves it open. */
export function replyToDanger(text: string): 'yes' | 'no' | null {
  const said = text.trim().replace(/[.!?।]+$/, '');
  const first = said.split(/[\s,]+/)[0] ?? '';
  if (readDanger(said) === 'active') return 'yes';
  if (SAYS_NO.test(said) || SAYS_NO.test(first) || ALL_WELL.test(said)) return 'no';
  return SAYS_YES.test(said) || SAYS_YES.test(first) ? 'yes' : null;
}
