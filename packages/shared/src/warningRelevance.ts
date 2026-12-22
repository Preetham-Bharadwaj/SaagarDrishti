import type { AlertSeverity, MarineAlert } from './alerts';
import type { GeoPoint, Position } from './geo';

/**
 * What an official warning has to do with a trip at sea. One reading, made by
 * code and used everywhere: the chat, the zone cards, the route, the Safety tab,
 * the watch, the map and the report. No language model takes part in it.
 *
 * India's alert feed carries every kind of warning. A forest-fire warning for
 * Gujarat once read as "do not go fishing" off Jakhau. So a warning is judged by
 * the event its issuer named, by where it was drawn and by when it holds. The
 * issuer's own words can only make it matter MORE. A warning is never dropped:
 * one that does not bear on the trip is still listed, with the reason.
 */
export type WarningRelevance =
  /** Waves, wind, cyclone, tsunami, or an order to fishermen. */
  | 'marine'
  /** Weather that crosses the shore: storms, lightning, heavy rain, fog. */
  | 'coastal'
  /** A land hazard with evidence that it touches the harbour or the coast. */
  | 'access'
  /** Heat or cold: about the people aboard, not about the sea. */
  | 'personal'
  /** A land hazard, with nothing to show that it reaches the sea or the harbour. */
  | 'land'
  /** Not enough is known to say. Never read as "does not matter". */
  | 'uncertain'
  | 'outside_area'
  | 'outside_time';

/**
 * - `decides`: may rule a trip out, as severe as the issuer says it is.
 * - `withholds`: no go-ahead while it is not understood, but no ban either.
 * - `informs`: told and listed; the sea is judged without it.
 */
export type WarningEffect = 'decides' | 'withholds' | 'informs';

export type WarningBasis =
  | 'event_name'
  | 'issuer'
  | 'kind'
  | 'fishermen_told'
  | 'coast_named'
  | 'local_outline'
  | 'evacuation_or_smoke'
  | 'event_unknown'
  | 'drawn_elsewhere'
  | 'ended'
  | 'later';

export interface WarningReading {
  relevance: WarningRelevance;
  /** What the reading rests on, most telling first. */
  basis: WarningBasis[];
  /** Named for the reader, when it is a land or personal hazard we have a word for. */
  hazard: LandHazard | null;
}

export type LandHazard = 'fire' | 'flood' | 'landslide' | 'avalanche' | 'heat' | 'cold';

/** What the words of a warning speak of, in any language it was issued in. */
export type WarningMention = 'fishermen' | 'coast' | 'evacuation' | 'smoke';

export interface WarningTrip {
  /** The places of the trip that are known: the water asked about, boat, harbours, route. */
  places?: readonly GeoPoint[];
  fromIso?: string | null;
  toIso?: string | null;
  now?: Date;
}

type Domain = 'marine' | 'coastal' | 'personal' | 'land';

/**
 * The events the issuers name. Read only against the feed's event field, which
 * is written in English in every language block. The first row that fits wins, so
 * "Cold Day condition with Dense Fog" is fog. An event in no row is uncertain.
 */
const EVENTS: ReadonlyArray<readonly [Domain, RegExp, LandHazard | null]> = [
  [
    'marine',
    /cyclon|depression|hurricane|storm surge|tsunami|high wave|swell|kallakkadal|rough sea|sea (state|condition)|ocean|squall|gale|(strong|high|gusty) (surface )?wind|fisher|coastal (flood|erosion|inundation)|sea erosion|marine|rip current/i,
    null,
  ],
  [
    'coastal',
    /thunder|lightning|hail|rain|shower|cloud ?burst|fog|mist|smog|visibility|dust|sand ?storm|wind|storm/i,
    null,
  ],
  ['land', /(forest|wild|bush|pre) ?fire|fire (risk|danger|alert|weather)/i, 'fire'],
  ['land', /land ?slide|mud ?slide|rock ?fall/i, 'landslide'],
  ['land', /avalanche/i, 'avalanche'],
  ['land', /flood|inundation|dam (release|water)|river (level|water)/i, 'flood'],
  ['personal', /heat|hot (day|night|and humid)|warm night/i, 'heat'],
  ['personal', /cold|frost|freez/i, 'cold'],
  ['land', /snow/i, 'cold'],
];

/** Issuers with one field of work, for a warning whose event name says nothing. */
const ISSUERS: ReadonlyArray<readonly [Domain, RegExp, LandHazard | null]> = [
  ['marine', /\bincois\b/i, null],
  ['land', /\bfsi\b|forest survey/i, 'fire'],
  ['land', /\bdgre\b/i, 'avalanche'],
];

/**
 * Words that tie a land hazard to the sea, in the ten languages of the feed. They
 * only ever raise a reading, so a word too many costs an extra warning.
 */
const MENTIONS: Readonly<Record<WarningMention, RegExp>> = {
  fishermen:
    /fisher(m[ae]n|folk|y|ies)?\b|मछुआ|मछुवा|मच्छीमार|मासेमार|মৎস্যজীবী|জেলেদের|মৎস্যজীবি|மீனவ|మత్స్యకార|മത്സ്യത്തൊഴിലാളി|മീൻപിടി|ಮೀನುಗಾರ|માછીમાર|ମତ୍ସ୍ୟଜୀବୀ|ମାଛଧରା/i,
  coast:
    /\b(coast(al|line)?|seas?|seashore|beach(es)?|harbou?rs?|ports?|jett(y|ies)|offshore|boats?|vessels?|marine|fish landing)\b|समुद्र|तटीय|तटवर्ती|बंदरगाह|बंदर|किनारपट्टी|সমুদ্র|উপকূল|বন্দর|கடல்|கடலோர|துறைமுக|సముద్ర|తీర ?ప్రాంత|తీరం|ఓడరేవు|കടൽ|കടലി|തീരദേശ|തുറമുഖ|ಸಮುದ್ರ|ಕರಾವಳಿ|ಬಂದರ|સમુદ્ર|દરિયા|બંદર|ସମୁଦ୍ର|ଉପକୂଳ|ବନ୍ଦର/i,
  evacuation:
    /\b(evacuat\w*|roads? (is |are )?(closed|blocked)|take shelter)\b|खाली कर|स्थलांतर|সরিয়ে|வெளியேற|ఖాళీ చే|ഒഴിപ്പി|ಸ್ಥಳಾಂತರ|સ્થળાંતર|ସ୍ଥାନାନ୍ତର/i,
  smoke:
    /\b(smoke|haze|low visibility|poor visibility|reduced visibility)\b|धुआ|धुएँ|धुएं|धूर|ধোঁয়া|ধোঁয়া|புகை|పొగ|പുക|ಹೊಗೆ|ધુમાડ|ଧୂଆଁ/i,
};

export const mentionsIn = (text: string): WarningMention[] =>
  (Object.keys(MENTIONS) as WarningMention[]).filter((key) => MENTIONS[key].test(text));

const STAY_ASHORE = new RegExp(
  [
    String.raw`\b(not|never|refrain from|avoid)\b[^.;]{0,60}\b(ventur\w*|(go(ing)?|put(ting)?) (out )?(in)?to (the )?(deep )?seas?)\b`,
    String.raw`\bfishing( activit(y|ies)| operations?)?\b[^.;]{0,30}\b(suspended|banned|prohibited)\b`,
    String.raw`\b(total |complete )?suspension of fishing\b`,
  ].join('|'),
  'i',
);

/** Whether an issuer's own words tell fishermen to stay ashore. */
export const tellsToStayAshore = (text: string): boolean => STAY_ASHORE.test(text);

/** All the issuer wrote, instructions included. */
export const wordsOf = (
  alert: Pick<MarineAlert, 'headline' | 'description' | 'instruction' | 'event'>,
): string =>
  [alert.headline, alert.description, alert.instruction, alert.event].filter(Boolean).join('. ');

/** An outline this small is about a place; a wider one is about a state. */
const LOCAL_SPAN_KM = 60;
/** This close to such an outline, a harbour or a boat is taken to be touched by it. */
const LOCAL_REACH_KM = 5;
/** Further than this from every place of the trip, a drawn land hazard is elsewhere. */
const LAND_REACH_KM = 50;

const KM_PER_DEGREE = 111.2;

function kmToRing({ latitude, longitude }: GeoPoint, ring: readonly Position[]): number {
  const squeeze = Math.cos((latitude * Math.PI) / 180);
  const flat = ring.map(
    ([lon, lat]) =>
      [(lon - longitude) * squeeze * KM_PER_DEGREE, (lat - latitude) * KM_PER_DEGREE] as const,
  );
  let within = false;
  let nearest = Infinity;
  for (let i = 0, j = flat.length - 1; i < flat.length; j = i, i += 1) {
    const [ax, ay] = flat[j] as readonly [number, number];
    const [bx, by] = flat[i] as readonly [number, number];
    if (ay > 0 !== by > 0 && 0 < ((ax - bx) * -by) / (ay - by) + bx) within = !within;
    const [dx, dy] = [bx - ax, by - ay];
    const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(ax + along * dx, ay + along * dy));
  }
  return within ? 0 : nearest;
}

const spanKm = (ring: readonly Position[]): number => {
  const lats = ring.map(([, lat]) => lat);
  const lons = ring.map(([lon]) => lon);
  return Math.hypot(
    (Math.max(...lats) - Math.min(...lats)) * KM_PER_DEGREE,
    (Math.max(...lons) - Math.min(...lons)) *
      KM_PER_DEGREE *
      Math.cos(((lats[0] ?? 0) * Math.PI) / 180),
  );
};

/** The domain of a kind the feed adapter worked out, for a warning with no event field. */
const KIND_DOMAIN: Partial<Record<MarineAlert['kind'], Domain>> = {
  cyclone: 'marine',
  tsunami: 'marine',
  high_wave: 'marine',
  wind: 'marine',
  thunderstorm: 'coastal',
  rain: 'coastal',
};

function domainOf(alert: MarineAlert): {
  domain: Domain | null;
  hazard: LandHazard | null;
  basis: WarningBasis;
} {
  const event = alert.event?.trim();
  const named = event ? EVENTS.find(([, pattern]) => pattern.test(event)) : undefined;
  if (named) return { domain: named[0], hazard: named[2], basis: 'event_name' };
  const issuer = ISSUERS.find(([, pattern]) => pattern.test(alert.issuedBy));
  if (issuer) return { domain: issuer[0], hazard: issuer[2], basis: 'issuer' };
  const kind = KIND_DOMAIN[alert.kind];
  return kind
    ? { domain: kind, hazard: null, basis: 'kind' }
    : { domain: null, hazard: null, basis: 'event_unknown' };
}

/** What one warning has to do with one trip. */
export function readWarning(alert: MarineAlert, trip: WarningTrip = {}): WarningReading {
  const now = (trip.now ?? new Date()).getTime();
  const from = Math.max(now, Date.parse(trip.fromIso ?? '') || now);
  const until = Date.parse(trip.toIso ?? '');
  const { domain, hazard, basis } = domainOf(alert);
  const said = (relevance: WarningRelevance, ...why: WarningBasis[]): WarningReading => ({
    relevance,
    basis: [...new Set(why)],
    hazard: relevance === 'marine' || relevance === 'coastal' ? null : hazard,
  });

  const ends = Date.parse(alert.expiresAt ?? '');
  if (!Number.isNaN(ends) && ends <= from) return said('outside_time', 'ended', basis);
  const starts = Date.parse(alert.effectiveFrom ?? '');
  if (!Number.isNaN(starts) && !Number.isNaN(until) && starts > Math.max(until, now)) {
    return said('outside_time', 'later', basis);
  }

  // An order to fishermen is about the sea, whatever event it was filed under.
  const words = wordsOf(alert);
  if (tellsToStayAshore(words)) return said('marine', 'fishermen_told', basis);
  if (domain === 'marine' || domain === 'coastal') return said(domain, basis);

  // From here on it is a land hazard, one about people, or one not understood.
  const mentions = new Set([...(alert.mentions ?? []), ...mentionsIn(words)]);
  if (mentions.has('fishermen')) return said('access', 'fishermen_told', basis);
  if (domain === 'personal') return said('personal', basis);

  const rings = alert.polygons ?? (alert.polygon ? [alert.polygon] : []);
  const places = trip.places ?? [];
  const local = rings.filter((ring) => spanKm(ring) <= LOCAL_SPAN_KM);
  if (places.some((at) => local.some((ring) => kmToRing(at, ring) <= LOCAL_REACH_KM))) {
    return said('access', 'local_outline', basis);
  }
  const away =
    rings.length > 0 &&
    places.length > 0 &&
    places.every((at) => rings.every((ring) => kmToRing(at, ring) > LAND_REACH_KM));
  // Drawn far from here: its words about a coast are about the coast there.
  if (away) return said('outside_area', 'drawn_elsewhere', basis);
  if (mentions.has('coast')) return said('access', 'coast_named', basis);
  if (domain === null) return said('uncertain', basis);
  if (mentions.has('evacuation') || mentions.has('smoke')) {
    return said('uncertain', 'evacuation_or_smoke', basis);
  }
  return said('land', basis);
}

const EFFECT: Readonly<Record<WarningRelevance, WarningEffect>> = {
  marine: 'decides',
  coastal: 'decides',
  access: 'decides',
  uncertain: 'withholds',
  personal: 'informs',
  land: 'informs',
  outside_area: 'informs',
  outside_time: 'informs',
};

/** A warning nobody has read for relevance is taken at its full weight. */
export const effectOf = (alert: Pick<MarineAlert, 'reading'>): WarningEffect =>
  alert.reading ? EFFECT[alert.reading.relevance] : 'decides';

export const decidesTrip = (alert: Pick<MarineAlert, 'reading'>): boolean =>
  effectOf(alert) === 'decides';

/** Anything that keeps the sea from being called clear of warnings. */
export const bearsOnTrip = (alert: Pick<MarineAlert, 'reading'>): boolean =>
  effectOf(alert) !== 'informs';

export const isSevereAlert = ({ severity }: { severity: AlertSeverity }): boolean =>
  severity === 'severe' || severity === 'extreme';

/** Most telling first; the same warning read from two places keeps the stronger reading. */
const WEIGHT: readonly WarningRelevance[] = [
  'marine',
  'coastal',
  'access',
  'uncertain',
  'personal',
  'land',
  'outside_area',
  'outside_time',
];

export const strongerReading = (a: MarineAlert, b: MarineAlert): MarineAlert =>
  a.reading &&
  (!b.reading || WEIGHT.indexOf(b.reading.relevance) < WEIGHT.indexOf(a.reading.relevance))
    ? b
    : a;

/** The ones that bear on the trip first, in the order they came. */
export const byRelevance = (alerts: readonly MarineAlert[]): MarineAlert[] => [
  ...alerts.filter(decidesTrip),
  ...alerts.filter((alert) => effectOf(alert) === 'withholds'),
  ...alerts.filter((alert) => !bearsOnTrip(alert)),
];
