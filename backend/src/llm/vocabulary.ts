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
    'জেলে',
    'માછીમારો',
    'ମତ୍ସ୍ୟଜୀବୀ',
    'மீனவர',
    'మత్స్యకార',
    'రద్దీ',
    'ಮೀನುಗಾರರ',
    'ಜನದಟ್ಟಣೆ',
    'മത്സ്യത്തൊഴിലാളി',
    'തിരക്ക',
  ],
} satisfies Record<string, readonly string[]>;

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
