/**
 * Short sentences for the chat, in every language. Part of `talkText.ts`, kept apart
 * only for its size. The translations have not been reviewed by native speakers.
 */
export const SHORT_EN = {
  // Times compared where no gust was read: a gust is never filled in from the wind.
  periodSeaNoGust: '{p}: waves up to {n} m, wind up to {w} km/h.',
  periodWindNoGust: '{p}: wind up to {w} km/h.',
  avoidWarningAll: 'Stay away from all {n} zones near you: an official warning covers them.',
} as const;

export type ShortTextKey = keyof typeof SHORT_EN;

export const SHORT_TEXT: Readonly<Record<string, Readonly<Record<ShortTextKey, string>>>> = {
  hi: {
    periodSeaNoGust: '{p}: लहरें {n} m तक, हवा {w} km/h तक।',
    periodWindNoGust: '{p}: हवा {w} km/h तक।',
    avoidWarningAll: 'पास के सभी {n} क्षेत्रों से दूर रहें: वहाँ सरकारी चेतावनी लागू है।',
  },
  mr: {
    periodSeaNoGust: '{p}: लाटा {n} m पर्यंत, वारा {w} km/h पर्यंत.',
    periodWindNoGust: '{p}: वारा {w} km/h पर्यंत.',
    avoidWarningAll: 'जवळच्या सर्व {n} क्षेत्रांपासून दूर राहा: तिथे सरकारी इशारा लागू आहे.',
  },
  bn: {
    periodSeaNoGust: '{p}: ঢেউ {n} m পর্যন্ত, বাতাস {w} km/h পর্যন্ত।',
    periodWindNoGust: '{p}: বাতাস {w} km/h পর্যন্ত।',
    avoidWarningAll: 'কাছের {n}টি এলাকার সবগুলো থেকে দূরে থাকুন: সেখানে সরকারি সতর্কতা আছে।',
  },
  ta: {
    periodSeaNoGust: '{p}: அலைகள் {n} m வரை, காற்று {w} km/h வரை.',
    periodWindNoGust: '{p}: காற்று {w} km/h வரை.',
    avoidWarningAll: 'அருகிலுள்ள {n} மண்டலங்களுக்கும் போகாதீர்கள்: அங்கெல்லாம் அரசு எச்சரிக்கை உள்ளது.',
  },
  te: {
    periodSeaNoGust: '{p}: అలలు {n} m వరకు, గాలి {w} km/h వరకు.',
    periodWindNoGust: '{p}: గాలి {w} km/h వరకు.',
    avoidWarningAll: 'దగ్గరి {n} ప్రాంతాలకూ వెళ్లకండి: వాటన్నిటికీ ప్రభుత్వ హెచ్చరిక ఉంది.',
  },
  kn: {
    periodSeaNoGust: '{p}: ಅಲೆಗಳು {n} m ವರೆಗೆ, ಗಾಳಿ {w} km/h ವರೆಗೆ.',
    periodWindNoGust: '{p}: ಗಾಳಿ {w} km/h ವರೆಗೆ.',
    avoidWarningAll: 'ಹತ್ತಿರದ ಎಲ್ಲಾ {n} ವಲಯಗಳಿಂದ ದೂರವಿರಿ: ಅಲ್ಲಿ ಸರ್ಕಾರಿ ಎಚ್ಚರಿಕೆ ಇದೆ.',
  },
  ml: {
    periodSeaNoGust: '{p}: തിര {n} m വരെ, കാറ്റ് {w} km/h വരെ.',
    periodWindNoGust: '{p}: കാറ്റ് {w} km/h വരെ.',
    avoidWarningAll: 'അടുത്തുള്ള {n} മേഖലകളിലും പോകരുത്: അവിടെയെല്ലാം ഔദ്യോഗിക മുന്നറിയിപ്പുണ്ട്.',
  },
  gu: {
    periodSeaNoGust: '{p}: મોજાં {n} m સુધી, પવન {w} km/h સુધી.',
    periodWindNoGust: '{p}: પવન {w} km/h સુધી.',
    avoidWarningAll: 'નજીકના તમામ {n} વિસ્તારોથી દૂર રહો: ત્યાં સત્તાવાર ચેતવણી છે.',
  },
  or: {
    periodSeaNoGust: '{p}: ଲହଡ଼ି {n} m ପର୍ଯ୍ୟନ୍ତ, ପବନ {w} km/h ପର୍ଯ୍ୟନ୍ତ।',
    periodWindNoGust: '{p}: ପବନ {w} km/h ପର୍ଯ୍ୟନ୍ତ।',
    avoidWarningAll: 'ପାଖର ସମସ୍ତ {n}ଟି ଅଞ୍ଚଳରୁ ଦୂରରେ ରୁହନ୍ତୁ: ସେଠାରେ ସରକାରୀ ଚେତାବନୀ ଅଛି।',
  },
};
