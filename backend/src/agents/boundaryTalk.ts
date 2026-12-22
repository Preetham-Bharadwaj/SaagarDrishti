import type {
  AgentFindings,
  BoundaryReading,
  LineReading,
  PfzRestriction,
  ZoneCheck,
} from '@saagardrishti/shared';
import { countryName, isAreaKind, SAFETY_RULES, safetySentence } from '@saagardrishti/shared';

import type { AgentContext } from './types';
import {
  asksAboutProtectedAreas,
  asksToFishHere,
  namedNeighbour,
  namesFishingZone,
} from '../llm/capabilities';
import { quoteExternal } from '../llm/grounding';
import { talk, type TalkKey } from '../llm/talkText';

/**
 * What an answer says about boundaries and closed areas.
 *
 * Fixed sentences only. A distance is always to a line on our map, never to
 * "the border"; nothing here says that somebody has crossed one, is clear of
 * one, or which way to steer.
 */

/** Further off than this, an area is not worth a sentence nobody asked for. */
const MENTION_KM = 20;
const MAX_AREAS = 2;
/** With a neighbour's line this close, our own 12 mile limit is not the question. */
const OWN_LIMITS_KM = 60;

type Say = (key: TalkKey, values?: Record<string, string | number>) => string;

const isBorder = ({ kind }: LineReading): boolean => kind === 'international_boundary';

/** Worked out by this app: a circle or a band, never an outline anybody published. */
const isDerived = ({ dataClass, authority }: ZoneCheck['zone']): boolean =>
  dataClass === 'derived_approximation' ||
  (dataClass === undefined && authority?.startsWith('Derived') === true);

/**
 * The reading for this answer: what the map holds, with what only the safety
 * watch and the phone can add. A watch speaks for the boat, so it is never
 * used for a place somebody asked about.
 */
export function boundaryReading(
  context: AgentContext,
  findings: AgentFindings,
  now = Date.now(),
): BoundaryReading | null {
  const reading = findings.geofence?.boundary;
  if (!reading) return null;
  const { client, assumedPlace } = context;
  // Only a measured position on the water is a boat. A harbour picked from a
  // list, or a named place, is never worded as where somebody is.
  const measured = assumedPlace === null && client?.locationSource === 'gps';
  const basis = !measured ? 'place' : reading.basis === 'land' ? 'land' : 'boat';
  const watch = measured ? findings.monitoring : null;
  const fresh =
    watch && now - Date.parse(watch.checkedAt) <= SAFETY_RULES.checkStaleMs ? watch.boundary : null;
  const nearest = reading.lines.find(isBorder);
  const same = fresh && nearest && fresh.neighbour === nearest.neighbour ? fresh : null;
  return {
    ...reading,
    basis,
    movement: same?.movement ?? 'unknown',
    possibleCrossing: same?.possibleCrossing === true,
    uncertain:
      basis === 'boat' &&
      nearest !== undefined &&
      ((client?.accuracyM ?? 0) / 1000 >= nearest.distanceKm || same?.uncertain === true),
  };
}

export interface BoundaryTalk {
  /** What was asked, as whole sentences. */
  answer: string[];
  /** When nobody asked: only what is close enough to matter. */
  notes: string[];
}

export function boundaryTalk(
  context: AgentContext,
  findings: AgentFindings,
  say: Say,
): BoundaryTalk {
  const { locale, question } = context;
  const checks = findings.geofence?.checks ?? [];
  const areas = checks.filter(({ zone }) => isAreaKind(zone.kind));
  // Only a measured position on the water is a boat (see `boundaryReading`).
  const measured = context.assumedPlace === null && context.client?.locationSource === 'gps';
  const areaLine = ({ zone, inside, distanceToBoundaryKm }: ZoneCheck): string => {
    const name = quoteExternal(zone.name);
    // A rule that a verified source gives is said as it is, wherever it was asked from.
    if (inside && zone.transit === 'prohibited') return say('areaNoEntry', { name });
    if (inside && zone.fishing === 'prohibited') return say('areaNoFishing', { name });
    // A circle round a park's published centre says roughly where it is and
    // nothing more: never that anybody is in it, nor how far its edge is. It
    // once told a question about Rameswaram "this spot is inside" a park.
    if (isDerived(zone)) return say('areaMaybeNear', { name });
    if (!inside) return say('areaNear', { name, d: distanceToBoundaryKm.toFixed(0) });
    // A town or harbour somebody named is not where their boat is.
    if (!measured) return say('areaMaybeNear', { name });
    return zone.dataClass === 'authoritative_operational'
      ? say('areaInside', { name })
      : say('areaMaybeInside', { name });
  };

  if (!context.plan.capabilities.includes('CHECK_BOUNDARY')) {
    const near = checks.filter(
      // The 12 nm line is a jurisdiction, not something to keep clear of.
      (check) => check.warning !== null && check.zone.kind !== 'territorial_waters',
    );
    const notes = near.slice(0, 3).map((check) => {
      const { zone, distanceToBoundaryKm } = check;
      if (isAreaKind(zone.kind)) return areaLine(check);
      const d = distanceToBoundaryKm.toFixed(0);
      return zone.neighbour
        ? safetySentence(locale, 'line_near', { country: countryName(zone.neighbour, locale), d })
        : say(zone.authority?.startsWith('Derived') ? 'lineNear' : 'lineNearOfficial', {
            name: quoteExternal(zone.name),
            d,
          });
    });
    return { answer: [], notes };
  }

  const answer: string[] = [];
  const reading = boundaryReading(context, findings);
  const border = reading?.lines.find(isBorder);

  if (asksToFishHere(question)) {
    const inside = areas.filter((check) => check.inside);
    answer.push(...inside.slice(0, MAX_AREAS).map(areaLine));
    const close = areas.find((check) => !check.inside && check.distanceToBoundaryKm <= MENTION_KM);
    if (inside.length === 0) answer.push(say('banNotKnown'), ...(close ? [areaLine(close)] : []));
    if (reading && border && border.distanceKm <= MENTION_KM) {
      answer.push(...lineLines(context, reading, border, say).slice(0, 1), say('borderApprox'));
    } else if (reading?.gap) {
      answer.push(gapLine(locale, reading, say));
    }
    return { answer, notes: [] };
  }

  if (asksAboutProtectedAreas(question) && !namesFishingZone(question) && !context.shownZone) {
    if (reading === null) return { answer, notes: [] };
    const shown = areas.slice(0, MAX_AREAS);
    answer.push(...shown.map(areaLine));
    if (shown.length === 0) answer.push(say('noAreas', { n: reading.reachKm }));
    // Not beside a rule that is already known.
    else if (shown.some(({ zone }) => ![zone.fishing, zone.transit].includes('prohibited'))) {
      answer.push(say('areaRule'));
    }
    // "Am I entering restricted waters?" means the neighbour's as well.
    if (!/\b(areas?|sanctuar\w*|parks?|reserves?)\b/i.test(question)) {
      if (border) answer.push(...lineLines(context, reading, border, say));
      else if (reading.gap) answer.push(gapLine(locale, reading, say));
    }
    return { answer, notes: [] };
  }

  // About one of the fishing zones: the zones' own section answers that.
  if (context.shownZone || namesFishingZone(question)) return { answer, notes: [] };
  // India's own limits, where no neighbour's line is nearer.
  const limits =
    border && border.distanceKm <= OWN_LIMITS_KM
      ? []
      : checks
          .filter(
            ({ zone, warning }) =>
              warning !== null && (zone.kind === 'territorial_waters' || zone.kind === 'eez'),
          )
          .map(({ zone, distanceToBoundaryKm }) => {
            const derived = zone.authority?.startsWith('Derived');
            const key =
              derived && zone.kind === 'territorial_waters'
                ? 'lineTwelve'
                : derived
                  ? 'lineNear'
                  : 'lineNearOfficial';
            return say(key, {
              name: quoteExternal(zone.name),
              d: distanceToBoundaryKm.toFixed(0),
            });
          });
  if (!reading) return { answer: limits, notes: [] };

  const country = namedNeighbour(question);
  const line = reading.lines.find(
    (entry) => isBorder(entry) && (country === null || entry.neighbour === country),
  );
  if (line) {
    answer.push(...lineLines(context, reading, line, say));
  } else if (reading.gap && (country === null || reading.gap.neighbour === country)) {
    answer.push(gapLine(locale, reading, say, placeOf(context, reading)));
  } else if (country === 'PK') {
    answer.push(
      safetySentence(locale, 'boundary_unresolved', { country: countryName('PK', locale) }),
    );
  } else {
    answer.push(say('borderNone', { n: reading.lineReachKm ?? reading.reachKm }));
  }
  if (country === null) answer.push(...limits);
  const inside = areas.find((check) => check.inside);
  // Not what was asked: that it may be there is enough. Its name is in Details.
  if (inside) answer.push(isDerived(inside.zone) ? say('areaMaybeShort') : areaLine(inside));
  return { answer, notes: [] };
}

/** The place named or picked, when the reading is for that and not for a boat. */
const placeOf = (context: AgentContext, reading: BoundaryReading): string | null =>
  reading.basis === 'place'
    ? ((context.assumedPlace ?? context.client?.harbourName)?.split(',')[0]?.trim() ?? null)
    : null;

const gapLine = (
  locale: string,
  { gap }: BoundaryReading,
  say: Say,
  place: string | null = null,
): string =>
  gap?.reason === 'unresolved'
    ? safetySentence(locale, 'boundary_unresolved', { country: countryName(gap.neighbour, locale) })
    : gap && place
      ? say('borderGapPlace', { country: countryName(gap.neighbour, locale), place })
      : say('borderGap');

function lineLines(
  context: AgentContext,
  reading: BoundaryReading,
  line: LineReading,
  say: Say,
): string[] {
  const { locale } = context;
  const country = countryName(line.neighbour ?? '', locale);
  const d = line.distanceKm < 10 ? line.distanceKm.toFixed(1) : line.distanceKm.toFixed(0);
  const place = placeOf(context, reading);
  if (reading.possibleCrossing) return [safetySentence(locale, 'boundary_crossing', { country })];

  const lines: string[] = [];
  if (reading.uncertain) {
    const a = Math.round(context.client?.accuracyM ?? 0);
    lines.push(safetySentence(locale, 'line_uncertain', { a, country, d }));
  } else if (place) {
    return [
      say('borderPlace', { country, d, place }),
      ...(line.conflict ? [safetySentence(locale, 'conflict')] : []),
      say('borderPlaceApprox'),
    ];
  } else {
    lines.push(safetySentence(locale, 'line_near', { country, d }));
  }
  if (line.conflict) lines.push(safetySentence(locale, 'conflict'));
  if (reading.basis === 'boat') {
    if (reading.movement === 'approaching') lines.push(say('borderCloser'));
    else if (reading.movement === 'moving_away') lines.push(say('borderAway'));
    else if (reading.movement === 'unknown') lines.push(say('borderNoMove'));
  }
  lines.push(say('borderApprox'));
  return lines;
}

/** Why a fishing zone is not suggested, when a boundary or an area is the reason. */
export function zoneRestrictionLine(
  restriction: PfzRestriction,
  rank: number,
  locale: string,
): string {
  const { code, neighbour, distanceKm } = restriction;
  const name = quoteExternal(restriction.name);
  const country = neighbour ? countryName(neighbour, locale) : '';
  switch (code) {
    case 'fishing_prohibited':
    case 'entry_prohibited':
      return talk(locale, 'zoneShut', { n: rank, name });
    case 'area_rules_unknown':
      return talk(locale, 'zoneRules', { n: rank, name });
    case 'at_boundary':
      return talk(locale, 'zoneBorder', { n: rank, country, d: distanceKm.toFixed(0) });
    case 'beyond':
      return neighbour
        ? talk(locale, 'zoneBeyond', { n: rank, country })
        : talk(locale, 'avoidArea', { n: rank });
    case 'not_checked':
      return safetySentence(locale, 'limit_zones_unavailable');
  }
}

/** For the Details view and the report: each line with where it comes from. */
export function boundaryFacts(reading: BoundaryReading | null | undefined): string[] {
  if (!reading) return [];
  const facts = reading.lines
    .filter(isBorder)
    .slice(0, 3)
    .map(({ name, distanceKm, dataClass, source, effectiveOn, conflict }) =>
      [
        `${name}: the mapped line is about ${distanceKm} km away.`,
        dataClass === 'official_documentary'
          ? `Positions copied from the published text${effectiveOn ? `, in force since ${effectiveOn}` : ''}${source ? ` (${source})` : ''}.`
          : `From a research dataset${source ? ` (${source})` : ''}, not an official source.`,
        'Not for navigation.',
        ...(conflict ? ['Two sources place it differently; the nearer is used.'] : []),
      ].join(' '),
    );
  if (reading.gap) {
    const country = countryName(reading.gap.neighbour, 'en');
    facts.push(
      reading.gap.reason === 'unresolved'
        ? `India and ${country} have no agreed sea boundary in this water.`
        : `The boundary with ${country} is not in our data for this water.`,
    );
  }
  return facts;
}
