import type { AgentName, ConversationTurn } from '@saagardrishti/shared';

import { generateJson, isLlmEnabled } from './gemini';

export type QueryIntent =
  | 'safety'
  | 'fishing'
  | 'weather'
  | 'ocean'
  | 'navigation'
  | 'zone'
  | 'alerts'
  /** "Why has the catch fallen here?" — asks for reasoning, not a reading. */
  | 'explain'
  | 'general';

export type Timeframe = 'now' | 'today' | 'tomorrow' | 'coming_days';

export interface QueryPlan {
  intent: QueryIntent;
  agents: AgentName[];
  timeframe: Timeframe;
  /** A place name the user mentioned as a destination, for the Route Agent. */
  destinationHint: string | null;
  /** True when the answer is materially worse without the user's position. */
  needsLocation: boolean;
  /**
   * True for a "which areas/regions..." style question, asking the Ocean
   * Data Agent to survey a spread of nearby points rather than answer for one
   * exact spot. Rule-detected only — the model doesn't widen this, since a
   * wrong widening would mean sampling many extra points for nothing.
   */
  surveyRegion: boolean;
  planner: 'rules' | 'model';
}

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
const NATIVE_TOPIC_WORDS = {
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
} satisfies Record<string, readonly string[]>;

const AGENT_KEYWORDS: ReadonlyArray<readonly [AgentName, readonly string[]]> = [
  [
    'pfz_agent',
    [
      'fish',
      'fishing',
      'catch',
      'pfz',
      'shoal',
      'where to fish',
      'meen',
      'machli',
      'mach',
      ...NATIVE_TOPIC_WORDS.fish,
    ],
  ],
  [
    'weather_agent',
    [
      'weather',
      'wind',
      'rain',
      'storm',
      'cyclon',
      'forecast',
      'wave',
      'swell',
      'gale',
      'squall',
      'mausam',
      ...NATIVE_TOPIC_WORDS.weather,
    ],
  ],
  [
    'ocean_data_agent',
    [
      'sst',
      'sea surface temperature',
      'temperature',
      'chlorophyll',
      'productivity',
      'current',
      'salinity',
      'front',
      'tide',
      'tidal',
      'high tide',
      'low tide',
      ...NATIVE_TOPIC_WORDS.ocean,
    ],
  ],
  [
    'gis_risk_agent',
    [
      'safe',
      'safety',
      'risk',
      'danger',
      'boundary',
      'border',
      'zone',
      'eez',
      'restricted',
      'protected',
      'sanctuary',
      'arrest',
      'limit',
      ...NATIVE_TOPIC_WORDS.risk,
    ],
  ],
  [
    'route_agent',
    [
      'route',
      'navigate',
      'navigation',
      'path',
      'how far',
      'distance to',
      'way to',
      'reach',
      'return to',
      'go back',
      // "where is the nearest harbour" is a routing question too.
      'nearest',
      'closest',
      'harbour',
      'harbor',
      'shelter',
      'landing centre',
      'landing center',
      ...NATIVE_TOPIC_WORDS.route,
    ],
  ],
];

const INTENT_RULES: ReadonlyArray<readonly [QueryIntent, readonly string[]]> = [
  // First, so "why has the catch declined?" is read as a question about cause
  // rather than as a plain fishing question. It only ever ADDS agents, so a
  // safety-flavoured "why is it unsafe" still keeps every safety agent.
  [
    'explain',
    [
      'why ',
      'why?',
      'declin',
      'dropped',
      'fallen',
      'falling',
      'less fish',
      'no fish',
      'poor catch',
      'low catch',
      'reduced',
      'used to be',
      'reason for',
      'what happened',
    ],
  ],
  [
    'safety',
    [
      'safe',
      'safety',
      'danger',
      'risk',
      'should i go',
      'can i go',
      'advisable',
      ...NATIVE_TOPIC_WORDS.risk,
    ],
  ],
  [
    'navigation',
    [
      'route',
      'navigate',
      'how far',
      'distance to',
      'way to',
      'reach',
      'nearest harbour',
      'nearest harbor',
      'nearest port',
    ],
  ],
  ['fishing', ['fish', 'fishing', 'catch', 'pfz', 'shoal', ...NATIVE_TOPIC_WORDS.fish]],
  ['zone', ['boundary', 'border', 'eez', 'restricted', 'protected', 'sanctuary', 'limit']],
  ['alerts', ['alert', 'warning', 'advisory', 'bulletin', ...NATIVE_TOPIC_WORDS.alerts]],
  ['ocean', ['sst', 'chlorophyll', 'sea surface temperature', 'current', 'salinity']],
  [
    'weather',
    [
      'weather',
      'wind',
      'rain',
      'storm',
      'cyclon',
      'wave',
      'swell',
      'forecast',
      'mausam',
      ...NATIVE_TOPIC_WORDS.weather,
    ],
  ],
];

/**
 * "Which regions/areas show good chlorophyll and SST" style question — a
 * plural scope word plus an ocean-data word, so a plain "what's the SST here"
 * (no scope word) still answers for one point, not a whole grid.
 */
function wantsRegionalSurvey(text: string): boolean {
  const haystack = text.toLowerCase();
  const scope = /\b(regions?|areas?|zones?|parts?|spots?)\b/.test(haystack);
  const oceanTopic =
    /\b(chlorophyll|sst|sea surface temperature|temperature|productiv|favou?rable|good conditions)\b/.test(
      haystack,
    );
  return scope && oceanTopic;
}

/**
 * A short question, or one opening with a continuation word, is read as
 * carrying on from the previous turn ("what about tomorrow?", "and a calmer
 * route?") rather than standing alone. Used only to decide whether it is
 * reasonable to re-use the PREVIOUS message's own text for a place/timeframe
 * this message does not name — never to invent one from nothing.
 */
export function looksLikeFollowUp(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  if (trimmed.length === 0) {
    return false;
  }
  if (/^(and|also|what about|how about|instead|or|what if|same|there|ok|okay)\b/.test(trimmed)) {
    return true;
  }
  return trimmed.length <= 25;
}

/** The most recent thing the user themself asked, for follow-up inheritance. */
export function lastUserTurn(history: ConversationTurn[]): string | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i]?.role === 'user') {
      return history[i]?.content ?? null;
    }
  }
  return null;
}

export function detectTimeframe(text: string): Timeframe {
  const haystack = text.toLowerCase();
  if (/\btomorrow\b|\bkal\b|\bnaalai\b/.test(haystack)) {
    return 'tomorrow';
  }
  if (/\b(next|coming|this week|few days|3 days|three days)\b/.test(haystack)) {
    return 'coming_days';
  }
  if (/\btoday\b|\btonight\b|\baaj\b/.test(haystack)) {
    return 'today';
  }
  return 'now';
}

/**
 * Pulls a destination out of phrasings like "route to Chennai" or
 * "how far is Kochi". Returns null rather than guessing when nothing matches —
 * the Route Agent then asks instead of routing somewhere arbitrary.
 */
export function extractDestination(text: string): string | null {
  const patterns = [
    /\b(?:route|way|path|sail|go|head|return|navigate)\s+(?:back\s+)?to\s+([A-Za-z][A-Za-z\s.'-]{2,40})/i,
    /\bhow\s+far\s+(?:is|to|from me to)\s+([A-Za-z][A-Za-z\s.'-]{2,40})/i,
    /\bdistance\s+to\s+([A-Za-z][A-Za-z\s.'-]{2,40})/i,
    /\bnearest\s+(harbour|harbor|port|landing centre|landing center)\b/i,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    const captured = match?.[1];
    if (captured) {
      const cleaned = captured
        .replace(/\b(today|tomorrow|now|please|safely|safe)\b/gi, '')
        .replace(/[?.!,]+$/, '')
        .trim();
      if (cleaned.length >= 3) {
        return cleaned;
      }
    }
  }
  return null;
}

/** Deterministic baseline. Always runs; the model only refines it. */
export function planWithRules(text: string): QueryPlan {
  const haystack = text.toLowerCase();

  const matched = AGENT_KEYWORDS.filter(([, keywords]) =>
    keywords.some((keyword) => haystack.includes(keyword)),
  ).map(([agent]) => agent);

  const intent =
    INTENT_RULES.find(([, keywords]) =>
      keywords.some((keyword) => haystack.includes(keyword)),
    )?.[0] ?? 'general';

  const agents = new Set<AgentName>(matched);

  // A safety question is never answered from one source alone.
  if (intent === 'safety') {
    agents.add('weather_agent');
    agents.add('gis_risk_agent');
  }
  if (intent === 'fishing') {
    agents.add('pfz_agent');
    agents.add('ocean_data_agent');
    agents.add('weather_agent');
  }
  if (intent === 'navigation') {
    agents.add('route_agent');
    agents.add('weather_agent');
  }
  if (intent === 'alerts') {
    agents.add('weather_agent');
  }
  // "Why has the catch fallen?" can only be engaged with honestly by putting
  // every observation we actually hold side by side, so pull them all in.
  if (intent === 'explain') {
    agents.add('ocean_data_agent');
    agents.add('pfz_agent');
    agents.add('weather_agent');
    agents.add('gis_risk_agent');
  }
  // Risk scoring needs conditions to score.
  if (agents.has('gis_risk_agent')) {
    agents.add('weather_agent');
  }
  // A bare greeting or an unclassifiable question still gets the conditions.
  if (agents.size === 0) {
    agents.add('weather_agent');
  }

  const surveyRegion = wantsRegionalSurvey(text);
  if (surveyRegion) {
    agents.add('ocean_data_agent');
  }

  return {
    intent,
    agents: [...agents],
    timeframe: detectTimeframe(text),
    destinationHint: extractDestination(text),
    needsLocation: true,
    surveyRegion,
    planner: 'rules',
  };
}

const VALID_AGENTS = new Set<AgentName>([
  'pfz_agent',
  'weather_agent',
  'ocean_data_agent',
  'gis_risk_agent',
  'route_agent',
]);

const VALID_INTENTS = new Set<QueryIntent>([
  'safety',
  'fishing',
  'weather',
  'ocean',
  'navigation',
  'zone',
  'alerts',
  'explain',
  'general',
]);

function validatePlan(raw: unknown): {
  intent: QueryIntent;
  agents: AgentName[];
  destination: string | null;
} {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Expected an object');
  }
  const value = raw as { intent?: unknown; agents?: unknown; destination?: unknown };

  const intent =
    typeof value.intent === 'string' && VALID_INTENTS.has(value.intent as QueryIntent)
      ? (value.intent as QueryIntent)
      : 'general';

  const agents = Array.isArray(value.agents)
    ? value.agents.filter(
        (agent): agent is AgentName =>
          typeof agent === 'string' && VALID_AGENTS.has(agent as AgentName),
      )
    : [];

  if (agents.length === 0) {
    throw new Error('Model selected no valid agents');
  }

  const destination =
    typeof value.destination === 'string' && value.destination.trim().length >= 3
      ? value.destination.trim()
      : null;

  return { intent, agents, destination };
}

/**
 * Plans the query. The model may widen or re-prioritise the agent set, but the
 * rule-based plan is the floor: anything the rules insisted on is kept, so a
 * confused model can never strip the safety agents out of a safety question.
 */
export async function planQuery(
  text: string,
  history: ConversationTurn[] = [],
): Promise<QueryPlan> {
  const baseline = planWithRules(text);

  if (!isLlmEnabled()) {
    return baseline;
  }

  const result = await generateJson(
    "You route a fisherman's question to the right specialist agents on an Indian marine advisory platform.\n" +
      'Agents:\n' +
      '- pfz_agent: INCOIS Potential Fishing Zone advisories (where fish are likely)\n' +
      '- weather_agent: wind, rain, waves, swell, cyclones, official IMD bulletins\n' +
      '- ocean_data_agent: sea surface temperature, chlorophyll, ocean productivity\n' +
      '- gis_risk_agent: maritime boundaries, restricted areas, overall go/no-go risk\n' +
      '- route_agent: planning a sea route between two points\n' +
      'Intents: safety, fishing, weather, ocean, navigation, zone, alerts, explain, general.\n' +
      'Use "explain" when the user asks WHY something changed (a catch that has fallen, ' +
      'fish that have moved) rather than asking for a current reading.\n' +
      'Choose every agent whose data the answer genuinely needs. Prefer more agents for ' +
      'safety questions. Extract a destination place name only if the user named one.\n' +
      'Earlier turns, if any, are for context only — this question may be a follow-up ' +
      '("and tomorrow?", "what about a calmer route?") that only makes sense against them.\n' +
      'Reply as {"intent":"...","agents":["..."],"destination":null}.',
    text.slice(0, 1000),
    validatePlan,
    // `planWithRules` above already produced a complete plan, so this call
    // must fail fast rather than eat the budget the answer's own rendering
    // needs.
    { history, timeoutMs: 8_000 },
  );

  if (!result.ok) {
    return baseline;
  }

  // Union with the baseline: the model adds, it never removes.
  const agents = new Set<AgentName>([...baseline.agents, ...result.value.agents]);

  return {
    intent: result.value.intent,
    agents: [...agents],
    timeframe: baseline.timeframe,
    destinationHint: baseline.destinationHint ?? result.value.destination,
    needsLocation: baseline.needsLocation,
    surveyRegion: baseline.surveyRegion,
    planner: 'model',
  };
}
