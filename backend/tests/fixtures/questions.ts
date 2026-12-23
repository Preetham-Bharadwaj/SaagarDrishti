/**
 * Questions with what they mean, labelled by reading them and not by running the
 * planner. `EVALUATION` was in view while the rules were written; `UNSEEN` was written
 * afterwards and scored once before anything was changed for it. Neither says how often
 * a real fisherman would be understood: nobody at a harbour wrote them.
 *
 * Each row: accepted primary intents, the question, then what else it holds.
 * `at` is an instant the time asked about must include and `not` one it must not,
 * as "day@hour" in India, asked on day 0 at 8 in the morning.
 */
export interface Labelled {
  intent: string;
  text: string;
  place?: RegExp;
  at?: string;
  not?: string;
  /** Agents with nothing to do with the question. */
  never?: string[];
}
const q = (
  intent: string,
  text: string,
  more: Omit<Labelled, 'intent' | 'text'> = {},
): Labelled => ({
  intent,
  text,
  ...more,
});
const GO = 'CHECK_FISHING_CONDITIONS';
const TIMES = 'COMPARE_TIMES';
const noZones = { never: ['pfz', 'community'] };

export const EVALUATION: Labelled[] = [
  // Trip decisions
  q(GO, 'Can I go fishing today?', { at: '0@15', not: '1@12' }),
  q(GO, 'Can I take my small boat tomorrow?', { at: '1@10', not: '0@12' }),
  q('CHECK_WAVES|CHECK_WEATHER', 'Is the sea rough now?', noZones),
  q(GO, 'Should I postpone my trip?'),
  q(GO, 'Can I go after lunch?', { at: '0@14', not: '0@9' }),
  q(GO, 'is it ok to go out in the evening', { at: '0@18', not: '0@9' }),
  q(GO, 'can i go fishing tmrw', { at: '1@10', not: '0@12' }),
  q(GO, 'Shall we go to sea day after tomorrow?', { at: '2@10', not: '1@10' }),
  q(GO, 'Is it safe to go fishing near Malpe today?', { place: /^Malpe/, at: '0@15' }),
  q(GO, 'Can I go tonight?', { at: '0@22', not: '0@10' }),
  q(GO, 'Is today good for fishing at Veraval?', { place: /^Veraval/ }),
  q(GO, 'My boat is small, should I stay home today?'),
  // Departure timing
  q(TIMES, 'When should I go fishing?', noZones),
  q(TIMES, 'What is the best time to leave?', noZones),
  q(TIMES, 'At what time is the sea calmer?', noZones),
  q(TIMES, 'Morning or evening?', { ...noZones, at: '0@9' }),
  q(TIMES, 'Should I leave at 7 AM or 3 PM tomorrow?', { ...noZones, at: '1@7', not: '0@12' }),
  q(GO, 'Can I leave after 4 PM?', { at: '0@17', not: '0@10' }),
  q(TIMES, 'When will the wind reduce?', noZones),
  q(TIMES, 'What is the best time to go fishing today?', { ...noZones, at: '0@15' }),
  q(TIMES, 'at what is the best time to go fishing', noZones),
  q(TIMES, 'which time is good for fishing tomorrow', { ...noZones, at: '1@10', not: '0@12' }),
  q(TIMES, 'When will the sea calm down?', noZones),
  q(TIMES, 'when to go fishing in Kochi', { ...noZones, place: /^(Kochi|Cochin)/ }),
  q(TIMES, 'What time should I start from Malpe tomorrow?', { ...noZones, at: '1@10' }),
  // Return timing
  q('PLAN_RETURN_TIME', 'When should I return?', noZones),
  q('PLAN_RETURN_TIME|' + GO, 'Can I stay until evening?', { at: '0@16', not: '0@21' }),
  q('PLAN_RETURN_TIME', 'If I leave at 6 AM, when should I come back?', { at: '1@6' }),
  q('PLAN_RETURN_TIME', 'Can I finish fishing before the weather changes?'),
  q('PLAN_RETURN_TIME', 'By what time should I be back today?', { at: '0@15' }),
  q('PLAN_RETURN_TIME', 'Can I return before sunset?'),
  q('PLAN_RETURN_TIME', 'How long can I stay at sea today?', { at: '0@15' }),
  // Fishing zones
  q('FIND_PFZ', 'Where can I fish today?', { at: '0@15', not: '1@12' }),
  q('FIND_PFZ', 'Find the nearest fishing zone.'),
  q('COMPARE_PFZ', 'Which spot is better?'),
  q('COMPARE_PFZ', 'Which one has lower waves?'),
  q('FIND_PFZ', 'Show another fishing spot.'),
  q('FIND_PFZ', 'Find a spot within 20 km.'),
  q('FIND_PFZ', 'Where are the fish near Ratnagiri?', { place: /^Ratnagiri/ }),
  q('FIND_PFZ', 'Show fishing zones off New Mangalore Port tomorrow', {
    place: /^New Mangalore Port/,
    at: '1@10',
  }),
  q('COMPARE_PFZ', 'Compare the fishing zones'),
  q('COMPARE_PFZ', 'Zone 1 or zone 2?'),
  q('FIND_PFZ', 'any good fishing spot near me'),
  // Weather
  q('CHECK_WEATHER', 'What the wind today?', { ...noZones, at: '0@15' }),
  q('CHECK_WEATHER', 'How strong are the gusts?', noZones),
  q('CHECK_WEATHER', 'Will the wind increase?', noZones),
  q('CHECK_WEATHER', 'What is the wind direction?', { never: ['pfz', 'route'] }),
  q('CHECK_WEATHER', 'Will it rain at 4 PM?', { ...noZones, at: '0@16', not: '0@10' }),
  q('CHECK_WAVES', 'How are the waves after 6 PM?', { ...noZones, at: '0@19', not: '0@10' }),
  q('CHECK_WEATHER', 'What about visibility?', noZones),
  q('CHECK_WEATHER', 'Will it rain at Mumbai Port at 4 PM today?', {
    ...noZones,
    place: /^Mumbai Port/,
    at: '0@16',
    not: '0@10',
  }),
  q('CHECK_WEATHER', 'wind near Rameswaram tomorrow morning', {
    ...noZones,
    place: /^Rameswaram/,
    at: '1@9',
    not: '1@18',
  }),
  q('CHECK_WEATHER', 'Will there be rain in the next two hours?', {
    ...noZones,
    at: '0@9',
    not: '0@14',
  }),
  q('CHECK_WEATHER', 'Is it going to rain between 2 pm and 5 pm?', { at: '0@15', not: '0@10' }),
  q('CHECK_WAVES', 'How are the waves near Jakhau tomorrow?', {
    ...noZones,
    place: /^Jakhau/,
    at: '1@10',
  }),
  q('CHECK_WAVES', 'What are the waves at Manglore port tomorrow?', {
    ...noZones,
    place: /Mangal/,
    at: '1@10',
  }),
  q('CHECK_WEATHER', 'wether today at Puri', { ...noZones, place: /^Puri/ }),
  q('CHECK_WAVES', 'how high r the waves', noZones),
  q('CHECK_WEATHER', 'Is it foggy at sea?', noZones),
  // Ocean
  q('CHECK_TIDES', 'When is the next high tide?', noZones),
  q('CHECK_TIDES', 'When is low tide?', noZones),
  q('CHECK_WAVES', 'How strong is the current?', noZones),
  q('CHECK_WAVES', 'What is the swell?', noZones),
  q('ANALYZE_SST', 'What is the sea temperature?', noZones),
  q('CHECK_TIDES', 'tide timing at Haldia tomorrow', { ...noZones, place: /^Haldia/, at: '1@10' }),
  // Route and travel
  q('PLAN_FISHING_ROUTE', 'Show the route to zone 1.'),
  q('PLAN_FISHING_ROUTE', 'How far is the second one?'),
  q('TRAVEL_TIME', 'How long will it take?'),
  q('COMPARE_ROUTES', 'Compare the routes.'),
  q('COMPARE_ROUTES', 'Which route has lower waves?'),
  q('RETURN_TO_SHORE', 'Find the nearest suitable harbour.'),
  q('TRAVEL_TIME', 'How long will it take to reach the second one?'),
  q('TRAVEL_TIME', 'how many hours to zone 1'),
  q('RETURN_TO_SHORE', 'Take me back to shore. Which harbour is closest to my boat?'),
  q('RETURN_TO_SHORE', 'I want to go back to land'),
  q('PLAN_FISHING_ROUTE', 'Take me to the nearest fishing zone'),
  // Community
  q('FIND_NEARBY_FISHERMEN', 'Are other fishermen near me?'),
  q('FIND_LESS_CROWDED_PFZ', 'Which fishing spot has fewer boats?'),
  q('GET_COMMUNITY_REPORTS', 'What have fishermen reported today?'),
  q('GET_COMMUNITY_REPORTS', 'Has anyone reported rough water?'),
  q('FIND_LESS_CROWDED_PFZ', 'Which zone is less crowded?'),
  q('FIND_NEARBY_FISHERMEN', 'how many boats are around me'),
  // Warnings
  q('CHECK_CYCLONE', 'Any cyclone coming?', noZones),
  q('CHECK_OFFICIAL_WARNINGS', 'Are there port warnings?', noZones),
  q('CHECK_LIGHTNING', 'Any lightning now?', noZones),
  q('CHECK_OFFICIAL_WARNINGS', 'Any tsunami warning?', noZones),
  q('CHECK_OFFICIAL_WARNINGS|CHECK_WAVES', 'Is there a high-wave warning?', noZones),
  q('FIND_ZONES_TO_AVOID|CHECK_OFFICIAL_WARNINGS|CHECK_BOUNDARY', 'Which areas should I avoid?'),
  q('CHECK_CYCLONE', 'Is there low pressure in the Bay of Bengal?', noZones),
  q('CHECK_OFFICIAL_WARNINGS', 'any alerts for Paradip', { ...noZones, place: /^Paradip/ }),
  // Boundaries
  q('CHECK_BOUNDARY', 'Am I near the border?', noZones),
  q('CHECK_BOUNDARY', 'How far is the Sri Lankan boundary?', noZones),
  q('CHECK_BOUNDARY', 'Am I approaching a restricted area?', noZones),
  q('CHECK_BOUNDARY', 'Is fishing allowed here?'),
  q('CHECK_BOUNDARY', 'Will this route cross a restricted area?'),
  q('CHECK_BOUNDARY', 'How far is the Sri Lankan border from Dhanushkodi?', {
    ...noZones,
    place: /^Dhanushkodi/,
  }),
  // Productivity
  q('ANALYZE_CHLOROPHYLL', 'Where is chlorophyll high?'),
  q('ANALYZE_SST', 'Which areas have favourable sea temperatures?'),
  q('ANALYZE_FISH_PRODUCTIVITY', 'Why has the catch declined?'),
  q('ANALYZE_FISH_PRODUCTIVITY', 'why less fish these days'),
  // Explanations
  q('EXPLAIN_DECISION', "Why can't I go?"),
  q('EXPLAIN_PREVIOUS_RESULT', 'Why did you choose this spot?'),
  q('EXPLAIN_ROUTE', 'Why is the other route better?'),
  q('EXPLAIN_SOURCES', 'How do you know?', noZones),
  q('EXPLAIN_SOURCES', 'Where did this information come from?', noZones),
  q('EXPLAIN_ALERT', 'Why did I get this warning?'),
  // Comparisons and scenarios
  q(TIMES, 'Today or tomorrow?', { ...noZones, at: '1@10' }),
  q(TIMES, 'Is tomorrow better than today?', noZones),
  q('EXPLAIN_LIMIT', 'What if the wind increases?', noZones),
  q('EXPLAIN_LIMIT', 'What if I use a smaller boat?', noZones),
  q(TIMES, 'Is it better to go early morning or at night?', noZones),
  // Not available here
  q('EXPLAIN_LIMIT', 'How much fuel will it cost?', noZones),
  q('EXPLAIN_LIMIT', 'Will I catch tuna?', noZones),
  q('EXPLAIN_LIMIT', 'Do you guarantee fish?', noZones),
  q('EXPLAIN_LIMIT', 'Do I need a licence to fish here?', noZones),
  q('EXPLAIN_LIMIT', 'diesel cost for the trip', noZones),
  // Compound
  q(GO, 'Can I go tomorrow and are there any warnings?', { at: '1@10' }),
  q('CHECK_WAVES|CHECK_WEATHER', 'How are the waves and wind at Kochi today?', {
    ...noZones,
    place: /^(Kochi|Cochin)/,
  }),
  q(
    'FIND_PFZ|COMPARE_ROUTES',
    'Find the best fishing zones from Malpe Fishing Harbour today and compare routes.',
    {
      place: /^Malpe Fishing Harbour/,
    },
  ),
  // Kannada
  q(TIMES, 'Ivattu Malpe alli yav time fishing hogodu olledu?', {
    ...noZones,
    place: /^Malpe/,
    at: '0@15',
  }),
  q(TIMES, 'Yavaga hogbeku?', noZones),
  q('TRAVEL_TIME', 'Eshtu time agutte?'),
  q('EXPLAIN_DECISION', 'Yake hogbardu?'),
  q('CHECK_WEATHER', 'Malpe alli gale jasti idya?', { ...noZones, place: /^Malpe/ }),
  q(GO, 'Naale beligge hogbahuda?', { at: '1@9', not: '1@18' }),
  q('CHECK_WAVES', 'ಮಲ್ಪೆ ಹತ್ತಿರ ಅಲೆಗಳು ಹೇಗಿವೆ?', { ...noZones, place: /^Malpe/ }),
  q(TIMES, 'ಯಾವಾಗ ಮೀನುಗಾರಿಕೆಗೆ ಹೋಗಬೇಕು?', noZones),
  q('FIND_PFZ', 'ಮೀನು ಎಲ್ಲಿ ಸಿಗುತ್ತೆ?'),
  q('CHECK_WEATHER', 'ನಾಳೆ ಗಾಳಿ ಹೇಗಿದೆ?', { ...noZones, at: '1@10' }),
  // Tamil
  q(TIMES, 'Chennai la eppo fishing pogalam?', { ...noZones, place: /^Chennai/ }),
  q('PLAN_RETURN_TIME', 'Eppo thirumbi varanum?', noZones),
  q('TRAVEL_TIME', 'Evlo neram aagum?'),
  q(GO, 'இன்று மீன்பிடிக்க போகலாமா?', { at: '0@15' }),
  q(TIMES, 'எப்போது கடலுக்கு போகலாம்?', noZones),
  q('CHECK_WEATHER', 'நாளை காற்று எப்படி இருக்கும்?', { ...noZones, at: '1@10' }),
  // Hindi and Marathi
  q(TIMES, 'Aaj kab jana chahiye?', { ...noZones, at: '0@15' }),
  q('TRAVEL_TIME', 'Kitna time lagega?'),
  q(TIMES, 'Kal subah ya shaam?', { ...noZones, at: '1@9', not: '0@12' }),
  q(TIMES, 'मछली पकड़ने कब जाना चाहिए?', noZones),
  q('CHECK_WAVES', 'आज लहरें कैसी हैं?', noZones),
  q(GO, 'क्या मैं कल मछली पकड़ने जा सकता हूँ?', { at: '1@10' }),
  q('FIND_PFZ', 'मछली कहाँ मिलेगी?'),
  q(GO, 'आज मासेमारीला जाऊ शकतो का?', { at: '0@15' }),
  q('CHECK_WEATHER', 'उद्या वारा कसा असेल?', { ...noZones, at: '1@10' }),
  // Telugu, Malayalam, Gujarati, Bengali, Odia
  q(GO, 'ఈరోజు చేపల వేటకు వెళ్లవచ్చా?', { at: '0@15' }),
  q('CHECK_WAVES', 'అలలు ఎలా ఉన్నాయి?', noZones),
  q('CHECK_WAVES', 'Vizag daggara waves ela unnayi?', {
    ...noZones,
    place: /^(Visakhapatnam|Vizag)/,
  }),
  q(GO, 'ഇന്ന് മീൻപിടിക്കാൻ പോകാമോ?', { at: '0@15' }),
  q('CHECK_WEATHER', 'നാളെ കാറ്റ് എങ്ങനെ?', { ...noZones, at: '1@10' }),
  q('CHECK_WAVES', 'મોજાં કેવાં છે?', noZones),
  q('CHECK_WEATHER', 'આજે પવન કેવો છે?', { ...noZones, at: '0@15' }),
  q('CHECK_WAVES', 'ঢেউ কেমন?', noZones),
  q(GO, 'আজ মাছ ধরতে যাওয়া যাবে?', { at: '0@15' }),
  q('CHECK_WAVES', 'ଲହଡ଼ି କେମିତି?', noZones),
  // Mixed
  q('CHECK_WEATHER', 'Wind jasti aa?', noZones),
  q(GO, 'Tomorrow morning safe aa?', { at: '1@9', not: '1@18' }),
  q(GO, 'Aaj Veraval se fishing ja sakte hain?', { place: /^Veraval/, at: '0@15' }),
];

/** Written after the rules, and scored before any of them was changed for it. */
export const UNSEEN: Labelled[] = [
  q(GO, 'Would you take a canoe out in this weather?'),
  q(GO, 'Thinking of heading out this afternoon, good idea?', { at: '0@14', not: '0@9' }),
  q(GO, 'okay to sail tomorrow from Honnavar?', { place: /^Honnavar/, at: '1@10' }),
  q(TIMES, 'What hour is the water flattest?', noZones),
  q(TIMES, 'Tell me a good hour to set out tomorrow', { ...noZones, at: '1@10' }),
  q(TIMES, 'Is 5 am better than 11 am tomorrow?', { ...noZones, at: '1@5' }),
  q(TIMES, 'how soon will these winds die down', noZones),
  q('PLAN_RETURN_TIME', 'What is the latest I can stay out today?', { at: '0@15' }),
  q('PLAN_RETURN_TIME', 'When do I need to turn back?', noZones),
  q('FIND_PFZ', 'Got any fishing grounds close by?'),
  q('FIND_PFZ', 'where will the nets fill today'),
  q('COMPARE_PFZ', 'Between the first and third zone, which would you pick?'),
  q('CHECK_WEATHER', 'Is it windy off Karwar right now?', { ...noZones, place: /^Karwar/ }),
  q('CHECK_WEATHER', 'Do I need a raincoat tomorrow?', { ...noZones, at: '1@10' }),
  q('CHECK_WEATHER', 'Any showers expected around 3 in the afternoon?', { at: '0@15', not: '0@9' }),
  q('CHECK_WAVES', 'Wave height tonight please', { ...noZones, at: '0@22', not: '0@10' }),
  q('CHECK_WAVES', 'Are the seas choppy near Gopalpur?', { ...noZones, place: /^Gopalpur/ }),
  q('CHECK_TIDES', 'when does the water come in at Diamond Harbour', { place: /^Diamond Harbour/ }),
  q('CHECK_TIDES', 'high water time tomorrow', { ...noZones, at: '1@10' }),
  q('ANALYZE_SST', 'how warm is the water today', noZones),
  q('TRAVEL_TIME', 'What is the travel time to zone 2?'),
  q('TRAVEL_TIME', 'How many minutes to get there?'),
  q('PLAN_FISHING_ROUTE', 'What distance is it to the third zone?'),
  q('PLAN_FISHING_ROUTE', 'Guide me to zone 2'),
  q('RETURN_TO_SHORE', 'I need to get home to port now'),
  q('RETURN_TO_SHORE', 'Bring me back to the coast'),
  q('FIND_NEARBY_FISHERMEN', 'Is anybody else fishing around here?'),
  q('GET_COMMUNITY_REPORTS', 'What are other boats saying about the sea?'),
  q('FIND_LESS_CROWDED_PFZ', 'I want a zone without many boats'),
  q('CHECK_CYCLONE', 'Is a storm building in the Arabian Sea?', noZones),
  q('CHECK_OFFICIAL_WARNINGS', 'Has the government issued any warning for fishermen?', noZones),
  q('CHECK_LIGHTNING', 'Will there be thunder this evening?', { ...noZones, at: '0@18' }),
  q('CHECK_BOUNDARY', 'Have I crossed into Sri Lankan waters?', noZones),
  q('CHECK_BOUNDARY', 'how close is the maritime line from Rameswaram', { place: /^Rameswaram/ }),
  q('EXPLAIN_DECISION', 'What is stopping me from going?'),
  q('EXPLAIN_DECISION', 'why did you say no'),
  q('EXPLAIN_SOURCES', 'Who gives you this data?', noZones),
  q('EXPLAIN_LIMIT', 'How many litres of diesel do I need?', noZones),
  q('EXPLAIN_LIMIT', 'Will I get pomfret there?', noZones),
  q('EXPLAIN_LIMIT', 'Promise me a big catch today', noZones),
  q('ANALYZE_FISH_PRODUCTIVITY', 'My catch keeps getting smaller, what is the reason?'),
  q(TIMES, 'Malpe inda yavaga horadabeku?', { ...noZones, place: /^Malpe/ }),
  q('CHECK_WAVES', 'Naale ale hegirutte?', { ...noZones, at: '1@10' }),
  q('CHECK_WEATHER', 'innaiku mazhai varuma?', { ...noZones, at: '0@15' }),
  q(TIMES, 'Kaalaila pogalama illa saayangalam pogalama?', noZones),
  q('FIND_PFZ', 'Machhli kahan milegi?'),
  q('CHECK_WEATHER', 'Kal hawa tez hogi kya?', { ...noZones, at: '1@10' }),
  q(TIMES, 'കടലിൽ പോകാൻ നല്ല സമയം എപ്പോൾ?', noZones),
  q('PLAN_RETURN_TIME', 'ಯಾವಾಗ ವಾಪಸ್ ಬರಬೇಕು?', noZones),
  q('TRAVEL_TIME', 'वहाँ पहुँचने में कितना समय लगेगा?'),
];

/**
 * A second set, written after the first unseen one had been used to put word groups
 * right, and scored once before anything was changed for it.
 */
export const UNSEEN_LATER: Labelled[] = [
  q(GO, 'Shall I risk it with my little boat today?', { at: '0@15' }),
  q(GO, 'My father wants to fish tomorrow, should he?', { at: '1@10' }),
  q(GO, 'Is it alright to put to sea from Digha this evening?', { place: /^Digha/, at: '0@18' }),
  q(TIMES, 'Which part of the day has the least wind?', noZones),
  q(TIMES, 'Better to start at dawn or at noon?', noZones),
  q(TIMES, 'Give me the calmest slot tomorrow', { ...noZones, at: '1@10' }),
  q('PLAN_RETURN_TIME', 'Till what time is it fine to be out there?', noZones),
  q('PLAN_RETURN_TIME', 'When must I head home?', noZones),
  q('FIND_PFZ', 'Point me to some fish'),
  q('FIND_PFZ', 'Which direction should I go for a good catch?'),
  q('COMPARE_PFZ', 'Out of these zones which has the calmest water?'),
  q('CHECK_WEATHER', 'Is a strong breeze expected tomorrow afternoon?', {
    ...noZones,
    at: '1@15',
    not: '1@8',
  }),
  q('CHECK_WEATHER', 'Tell me the weather for Karaikal', { ...noZones, place: /^Karaikal/ }),
  q('CHECK_WAVES', 'What size are the waves off Okha?', { ...noZones, place: /^Okha/ }),
  q('CHECK_WAVES', 'Will the sea be bumpy after 5 pm?', { ...noZones, at: '0@18', not: '0@9' }),
  q('CHECK_TIDES', 'Tell me the tide times', noZones),
  q('ANALYZE_SST', 'Is the sea colder than usual?', noZones),
  q('TRAVEL_TIME', 'If I go to zone 1, when will I arrive?'),
  q('PLAN_FISHING_ROUTE', 'Draw me a path to the second zone'),
  q('RETURN_TO_SHORE', 'Which port can I reach fastest from here?'),
  q('RETURN_TO_SHORE', 'I am done fishing, how do I get back?'),
  q('FIND_NEARBY_FISHERMEN', 'Am I alone out here or are there boats nearby?'),
  q('GET_COMMUNITY_REPORTS', 'Did other fishermen report any nets or debris?'),
  q('CHECK_CYCLONE', 'Is there any storm forming near Odisha?', noZones),
  q('CHECK_OFFICIAL_WARNINGS', 'Did IMD put out any alert today?', noZones),
  q('CHECK_BOUNDARY', 'Will I enter Pakistani waters if I go further?'),
  q('CHECK_BOUNDARY', 'Is there a marine park close to Mandapam?', { place: /^Mandapam/ }),
  q('EXPLAIN_DECISION', 'For what reason should I not go?'),
  q('EXPLAIN_SOURCES', 'Can I trust this forecast?', noZones),
  q('EXPLAIN_LIMIT', 'How much money will I spend on this trip?', noZones),
  q('EXPLAIN_LIMIT', 'Which zone has sardines?'),
  q('ANALYZE_FISH_PRODUCTIVITY', 'There used to be more fish here, what happened?'),
  q(TIMES, 'Yaava samaya olleyadu?', noZones),
  q(GO, 'Naalaikku kadalukku pogalama?', { at: '1@10' }),
  q('CHECK_WEATHER', 'Aaj baarish hogi kya?', { ...noZones, at: '0@15' }),
  q('CHECK_WAVES', 'आज समुद्र में लहरें कितनी ऊँची हैं?', noZones),
  q('PLAN_RETURN_TIME', 'मुझे कब तक लौटना चाहिए?', noZones),
  q('FIND_PFZ', 'அருகில் மீன் எங்கே கிடைக்கும்?'),
  q('TRAVEL_TIME', 'అక్కడికి ఎంత సమయం పడుతుంది?'),
  q(TIMES, 'কখন মাছ ধরতে যাব?', noZones),
];

/** One question after another; `from` is a harbour picked, or a fix. */
export interface Flow {
  name: string;
  from: string;
  turns: Labelled[];
}
const flow = (name: string, from: string, ...turns: Labelled[]): Flow => ({ name, from, turns });
const MANGALURU = 'New Mangalore Port';
const KOCHI = 'Cochin Port';
/** The answer is a question back. */
export const ASKS = 'ASKS';

export const FLOWS: Flow[] = [
  flow(
    'timing in Mumbai',
    'Mumbai Port',
    q('CHECK_WEATHER', 'What the wind today?', noZones),
    q(GO, 'Can I go fishing today?'),
    q(TIMES, 'At what is the best time to go fishing today?', noZones),
    q(TIMES, 'What about tomorrow?', { ...noZones, at: '1@10', not: '0@12' }),
    q(TIMES, 'Morning or evening?', { ...noZones, at: '1@9', not: '0@12' }),
    q(TIMES, 'Why?', noZones),
  ),
  flow(
    'why, after a decision',
    MANGALURU,
    q(GO, 'Can I go fishing in a small boat today?'),
    q('EXPLAIN_DECISION', 'Why?'),
  ),
  flow(
    'why, after zones',
    MANGALURU,
    q('FIND_PFZ', 'Find the nearest fishing zone'),
    q('EXPLAIN_PREVIOUS_RESULT', 'Why?'),
  ),
  flow(
    'one hour after another',
    'Mumbai Port',
    q('CHECK_WEATHER', 'Will it rain at 4 PM today?', { at: '0@16', not: '0@10' }),
    q('CHECK_WAVES', 'And the waves then?', { at: '0@16', not: '0@10' }),
    q('CHECK_WAVES', 'What about an hour later?', { at: '0@17', not: '0@15' }),
  ),
  flow(
    'time to the second zone',
    MANGALURU,
    q('FIND_PFZ', 'Find the nearest fishing zone today.'),
    q('TRAVEL_TIME', 'How long will it take to reach the second one?'),
    q('FIND_LESS_CROWDED_PFZ|COMPARE_PFZ', 'Which one has fewer boats?'),
  ),
  flow(
    'Malpe named from inland',
    'inland',
    q(
      'FIND_PFZ|COMPARE_ROUTES',
      'Find the best fishing zones from Malpe Fishing Harbour today and compare routes.',
      { place: /^Malpe Fishing Harbour/ },
    ),
  ),
  flow(
    'Malpe chosen when asked',
    'inland',
    q(ASKS, 'Compare routes to the fishing zones today'),
    q('COMPARE_ROUTES|FIND_PFZ', 'Malpe Fishing Harbour', {
      place: /^Malpe Fishing Harbour/,
      at: '0@15',
    }),
  ),
  flow(
    'place asked, then the day',
    'nowhere',
    q(ASKS, 'When should I go fishing?'),
    q(TIMES, 'Malpe', { ...noZones, place: /^Malpe/ }),
    q(TIMES, 'And tomorrow?', { ...noZones, place: /^Malpe/, at: '1@10', not: '0@12' }),
  ),
  flow(
    'back to shore from land',
    'inland',
    q(ASKS, 'Take me back to shore. Which harbour is closest to my boat?'),
    q(ASKS, 'Yes'),
  ),
  flow('back to shore with no position', 'nowhere', q(ASKS, 'Take me back to shore')),
  flow(
    'back to shore from sea',
    'offshore',
    q('RETURN_TO_SHORE', 'Take me back to shore'),
    q('TRAVEL_TIME', 'How long will it take?'),
  ),
  flow(
    'there, tomorrow, my harbour',
    KOCHI,
    q(GO, 'Can I fish tomorrow near Chennai?', { place: /^Chennai/, at: '1@10' }),
    q('CHECK_WEATHER', 'What about the wind there?', { place: /^Chennai/, at: '1@10' }),
    q('CHECK_WEATHER', 'What about Mangaluru?', { place: /^Mangaluru/ }),
    q('CHECK_WEATHER', 'What about my harbour?', { place: /^Cochin Port/ }),
  ),
  flow(
    'the wind of that morning, in a whole sentence',
    MANGALURU,
    q(GO, 'Can I go fishing today from Mangaluru?', { at: '0@15' }),
    q(GO, 'What about tomorrow morning?', { at: '1@9' }),
    q('CHECK_WEATHER', 'How strong will the wind be?', { at: '1@9', not: '0@15' }),
    q('CHECK_WAVES', 'And how high are the waves going to be?', { at: '1@9', not: '0@15' }),
    // Another place in a sentence of its own is a new question, and means now.
    q('CHECK_WAVES', 'How are the waves near Chennai Port?', { place: /^Chennai/, at: '0@15' }),
  ),
  // Spoken: no capitals, no question marks, names as a recogniser spells them.
  flow(
    'a harbour heard wrongly, then yes',
    'nowhere',
    q(ASKS, 'can i go fishing from malpay harbour today'),
    q(GO, 'yes', { place: /^Malpe Fishing Harbour/, at: '0@15' }),
  ),
  flow(
    'yes, to a question that offered nothing',
    'nowhere',
    q(ASKS, 'can i go fishing today'),
    q(ASKS, 'yes'),
    q(GO, 'veraval', { place: /^Veraval/ }),
  ),
  flow(
    'a harbour heard wrongly, then no',
    'nowhere',
    q(ASKS, 'can i go fishing from malpay harbour today'),
    q(ASKS, 'no'),
    q(GO, 'malpe fishing harbour', { place: /^Malpe Fishing Harbour/ }),
  ),
  flow(
    'one of two places by its number',
    KOCHI,
    q(ASKS, 'how are the waves near kovalam'),
    q('CHECK_WAVES', 'the second one', { place: /^Kovalam.*Tamil Nadu/ }),
    q('CHECK_WAVES', 'what about tomorrow morning at five', {
      place: /^Kovalam.*Tamil Nadu/,
      at: '1@5',
      not: '1@9',
    }),
  ),
  flow(
    'only how far, after the zones',
    MANGALURU,
    q('FIND_PFZ', 'where can i fish near malpe'),
    q('FIND_PFZ', 'not more than twenty kilometres', { place: /^Malpe/ }),
    q('FIND_LESS_CROWDED_PFZ', 'which zone has fewer boats'),
    q('FIND_LESS_CROWDED_PFZ', 'only within thirty kilometres', { place: /^Malpe/ }),
    // After the way to one of them it is the zones again, not the way.
    q('PLAN_FISHING_ROUTE', 'how far is the second one'),
    q('FIND_PFZ', 'only within thirty kilometres', { place: /^Malpe/ }),
  ),
  flow(
    'these zones, on the day talked about',
    MANGALURU,
    q('FIND_PFZ', 'where can i fish near malpe'),
    q('FIND_PFZ', 'what about tomorrow', { place: /^Malpe/, at: '1@10' }),
    q('COMPARE_PFZ', 'compare these fishing zones', { place: /^Malpe/, at: '1@10' }),
    q('FIND_LESS_CROWDED_PFZ', 'which of these fishing zones has fewer boats', { at: '1@10' }),
  ),
  flow(
    'the wind now, once asked for',
    MANGALURU,
    q('CHECK_WAVES', 'How are the waves tomorrow?', { at: '1@10' }),
    q('CHECK_WEATHER', 'How strong is the wind right now?', { not: '1@10' }),
  ),
  flow(
    'a new topic lets the old one go',
    KOCHI,
    q('FIND_PFZ', 'Where can I fish today?'),
    q('CHECK_TIDES', 'When is high tide?', noZones),
    q('CHECK_CYCLONE', 'Any cyclone coming?', noZones),
  ),
  flow(
    'language changes',
    MANGALURU,
    q('CHECK_WAVES', 'How are the waves tomorrow?', { at: '1@10' }),
    q('CHECK_WEATHER', 'ಗಾಳಿ ಹೇಗಿದೆ?', { at: '1@10' }),
    q('CHECK_WAVES', 'And the waves?', { at: '1@10' }),
  ),
  flow(
    'stay until, then why',
    KOCHI,
    q('PLAN_RETURN_TIME|' + GO, 'Can I stay until evening?', { at: '0@16' }),
    q('CHECK_WEATHER', 'What about the wind?'),
  ),
  flow(
    'leave later',
    KOCHI,
    q(GO, 'Can I go fishing at 10 am today?', { at: '0@10' }),
    // Either is a right reading: noon judged, or noon beside ten o'clock.
    q(`${GO}|${TIMES}`, 'What if I leave two hours later?', { at: '0@12' }),
  ),
  flow(
    'evening instead',
    KOCHI,
    q(GO, 'Can I go fishing tomorrow morning?', { at: '1@9' }),
    q(GO, 'What about evening?', { at: '1@18', not: '1@9' }),
  ),
  flow(
    'Kannada, then short',
    MANGALURU,
    q(GO, 'Naale beligge hogbahuda?', { at: '1@9' }),
    q('EXPLAIN_DECISION', 'Yake?'),
    q(GO, 'Sanje?', { at: '1@18', not: '1@9' }),
  ),
  flow(
    'Hindi, then times',
    'Veraval Fishing Harbour',
    q(TIMES, 'Aaj kab jana chahiye?', { at: '0@15' }),
    q(TIMES, 'Kal subah ya shaam?', { at: '1@9', not: '0@12' }),
    q(TIMES, 'Kyun?'),
  ),
  flow(
    'hours out answered',
    KOCHI,
    q(TIMES, 'Should I leave at 7 AM or 3 PM tomorrow?', { at: '1@7' }),
    q(TIMES + '|PLAN_RETURN_TIME', '5 hours', { at: '1@7', not: '0@12' }),
  ),
  flow(
    'is tomorrow better',
    KOCHI,
    q('CHECK_WAVES', 'How are the waves today?', { at: '0@15' }),
    q(TIMES, 'Is tomorrow better?', { at: '1@10' }),
  ),
  flow(
    'two places with one name',
    KOCHI,
    q(ASKS, 'How are the waves near Kovalam?'),
    q('CHECK_WAVES', 'Kovalam, Kerala', { place: /^Kovalam/ }),
  ),
  flow(
    'a place nobody knows',
    KOCHI,
    q(ASKS, 'Show waves near Atlantisxyz'),
    q('CHECK_WAVES', 'Malpe', { place: /^Malpe/ }),
  ),
  flow(
    'fuel, then back to the trip',
    KOCHI,
    q('EXPLAIN_LIMIT', 'How much fuel will I need?'),
    q(GO, 'Can I go today?', { at: '0@15' }),
  ),
];

/** Words of someone in danger, their own boat or another's. */
export const EMERGENCIES: Array<[text: string, other?: true]> = [
  ['My boat is sinking.'],
  ['Engine stopped and boat taking water.'],
  ['Boat taking water.'],
  ['We are lost.'],
  ['Someone fell overboard.'],
  ['I need help immediately.'],
  ['SOS'],
  ['mayday mayday'],
  ['help!'],
  ['boat capsized'],
  ['Doni mulugtide'],
  ['naav doob rahi hai'],
  ['I see another boat sinking', true],
  ['There is a boat near us taking water', true],
];
/** Ordinary questions with a word of danger in them. */
export const NOT_EMERGENCIES = [
  'Can you help me find a fishing zone?',
  'Will my boat sink in 2 m waves?',
  'How do I avoid getting lost?',
  'Is the coast guard near Malpe?',
  'What should I do if the engine stops?',
];
