import type { AgentFindings, Evidence, MarineAlert } from '@saagardrishti/shared';
import { SAFETY_DISCLAIMER } from '@saagardrishti/shared';

import { formatIst, type Agent, type AgentContext, type AgentOutput } from './types';
import { env } from '../config/env';
import { generateText, isLlmEnabled } from '../llm/gemini';
import { localeLabel } from '../llm/language';
import type { QueryIntent } from '../llm/planner';
import { bearingDeg, compassLabel, haversineKm } from '../utils/geo';

/*
 * How much of each list reaches the chat answer.
 *
 * The answer is read on a phone, often at sea, often by someone who wants one
 * number and a direction. Everything trimmed here is still shown in full in
 * the Evidence and Sources tabs and on the map — this caps what is *said*,
 * never what is known.
 */
const MAX_ZONES_IN_ANSWER = 2;
const MAX_ALERTS_IN_ANSWER = 2;
const MAX_FACTORS_IN_ANSWER = 3;

/**
 * Response Agent.
 *
 * Composes the answer in two separable steps:
 *
 *   1. A deterministic brief is built from the findings. Every number in the
 *      final answer originates here, and this step alone produces a complete,
 *      correct English answer.
 *   2. Gemini rewrites that brief into the user's language.
 *
 * The model is never given the raw data and never asked a question of fact, so
 * it cannot introduce a wave height or a warning that no source reported. If
 * the model is absent or fails, step 1's text is sent as-is.
 */

/**
 * Which part of the brief a section is, independent of its wording. The
 * answer text keeps only the sections the question actually asked for (see
 * `SECTIONS_BY_INTENT`); the key is what makes that selection readable, and
 * survives a heading being reworded.
 */
export type SectionKey =
  | 'conditions'
  | 'warnings'
  | 'pfz'
  | 'ocean'
  | 'survey'
  | 'zones'
  | 'harbours'
  | 'route'
  | 'why'
  | 'explain';

export interface ResponseBrief {
  headline: string;
  sections: Array<{ key: SectionKey; heading: string; lines: string[] }>;
  caveats: string[];
}

/**
 * Sections never dropped, whatever was asked.
 *
 * A warning in force and a boundary you are about to cross are the two things
 * a fisherman cannot be left to find for himself in a tab. Withholding either
 * to keep an answer short is the wrong direction of error.
 */
const ALWAYS_KEEP: ReadonlySet<SectionKey> = new Set(['warnings', 'zones']);

/**
 * What each intent asks for, beyond `ALWAYS_KEEP`.
 *
 * "Where is the nearest fishing zone" was being answered with the hazard
 * rating, the wave and wind forecast, the warnings, the zones, the sea
 * temperature, the tide and the maritime boundary — correct, and far too long
 * to read on a phone at sea. The hazard reading still leads every answer
 * (it is the headline, not a section), so dropping a section here removes
 * supporting detail, never the safety verdict. Everything dropped is still in
 * the Evidence tab, on the map and in the downloadable report.
 */
const SECTIONS_BY_INTENT: Readonly<Record<QueryIntent, readonly SectionKey[]>> = {
  safety: ['conditions', 'why', 'route'],
  fishing: ['pfz', 'route', 'why'],
  weather: ['conditions', 'why'],
  ocean: ['ocean', 'survey', 'conditions'],
  navigation: ['route', 'harbours', 'conditions'],
  // 'zone' means a maritime boundary here, but "zone" to a fisherman — and to
  // the planner reading "nearest fishing zone" — is the PFZ. Keep both: the
  // boundary section is in ALWAYS_KEEP, and dropping the advisories from a
  // question with "zone" in it answered the wrong question entirely.
  zone: ['pfz', 'harbours'],
  alerts: ['conditions'],
  explain: ['explain', 'ocean', 'pfz'],
  // No intent could be read from the question, so answer broadly.
  general: ['conditions', 'pfz', 'ocean', 'survey', 'harbours', 'route', 'why'],
};

function describeRisk(findings: AgentFindings): string | null {
  const risk = findings.risk;
  if (!risk || risk.level === 'unknown') {
    return null;
  }
  const qualifier = risk.incomplete ? ' (based on incomplete data)' : '';
  return `Overall hazard: ${risk.level.toUpperCase()}${qualifier}. ${risk.advice}`;
}

/**
 * Sort position for a section: what the question asked for first, in the
 * intent's own order, then the always-kept safety sections.
 */
function sectionRank(key: SectionKey, wanted: readonly SectionKey[]): number {
  const asked = wanted.indexOf(key);
  return asked === -1 ? wanted.length + (key === 'warnings' ? 0 : 1) : asked;
}

/** Builds the factual brief. Deterministic, and the only source of numbers. */
export function buildBrief(context: AgentContext, findings: AgentFindings): ResponseBrief {
  const sections: ResponseBrief['sections'] = [];
  const caveats: string[] = [];

  // --- Conditions ----------------------------------------------------------
  const conditionLines: string[] = [];
  const marine = findings.marine;
  const weather = findings.weather;

  if (marine?.summary.maxWaveHeightM != null) {
    const peak = marine.hours.find((hour) => hour.waveHeightM === marine.summary.maxWaveHeightM);
    conditionLines.push(
      `Waves peak near ${marine.summary.maxWaveHeightM.toFixed(1)} m${peak ? ` around ${formatIst(peak.time)}` : ''}.`,
    );
  }
  if (marine?.summary.maxSwellHeightM != null) {
    conditionLines.push(`Swell reaches about ${marine.summary.maxSwellHeightM.toFixed(1)} m.`);
  }
  if (weather?.summary.maxWindSpeedKmh != null) {
    const peak = weather.hours.find(
      (hour) => hour.windSpeedKmh === weather.summary.maxWindSpeedKmh,
    );
    const direction =
      peak?.windDirectionDeg != null ? ` from the ${compassLabel(peak.windDirectionDeg)}` : '';
    const gust =
      weather.summary.maxWindGustKmh != null
        ? `, gusting to ${weather.summary.maxWindGustKmh.toFixed(0)} km/h`
        : '';
    conditionLines.push(
      `Wind peaks near ${weather.summary.maxWindSpeedKmh.toFixed(0)} km/h${direction}${gust}.`,
    );
  }
  if (weather?.summary.totalPrecipitationMm != null && weather.summary.totalPrecipitationMm > 0.5) {
    conditionLines.push(
      `Rainfall totalling about ${weather.summary.totalPrecipitationMm.toFixed(1)} mm.`,
    );
  }
  if (weather?.summary.minVisibilityM != null && weather.summary.minVisibilityM < 5000) {
    conditionLines.push(
      `Visibility drops to about ${(weather.summary.minVisibilityM / 1000).toFixed(1)} km.`,
    );
  }

  if (conditionLines.length > 0) {
    sections.push({ key: 'conditions', heading: 'Conditions', lines: conditionLines });
  }

  // --- Official warnings ---------------------------------------------------
  const officialLines: string[] = [];
  for (const cyclone of findings.cyclones ?? []) {
    const latest = cyclone.observed.at(-1) ?? cyclone.forecast[0];
    officialLines.push(
      `IMD is tracking ${cyclone.name} (${latest?.category ?? 'system'})` +
        `${cyclone.nearestDistanceKm !== null ? `, nearest track point about ${cyclone.nearestDistanceKm.toFixed(0)} km from you` : ''}.`,
    );
  }
  for (const bulletin of (findings.bulletins ?? []).slice(0, 2)) {
    if (bulletin.warning) {
      officialLines.push(
        `IMD ${bulletin.kind.replace('_', ' ')} bulletin${bulletin.area ? ` for ${bulletin.area}` : ''}: ${bulletin.warning}`,
      );
    }
  }
  // One headline issued separately for several states is one warning to a
  // reader, not three; listing each copy pushed the real answer off screen.
  const alertsByHeadline = new Map<string, { alert: MarineAlert; areas: string[] }>();
  for (const alert of findings.alerts ?? []) {
    const key = `${alert.issuedBy}::${alert.headline}`;
    const entry = alertsByHeadline.get(key) ?? { alert, areas: [] };
    for (const area of alert.areas) {
      if (!entry.areas.includes(area)) {
        entry.areas.push(area);
      }
    }
    alertsByHeadline.set(key, entry);
  }
  // An alert that names its area has been matched against where the user
  // actually is, so it is quoted. One that names no area at all could not be
  // placed by anything — the feed gave neither geometry nor a region — and
  // quoting a district-by-district rain bulletin for somewhere else is how a
  // short answer turns into a page nobody reads. Those are counted, not read
  // out, and they stay on the Alerts layer in full.
  const entries = [...alertsByHeadline.values()];
  const placed = entries.filter((entry) => entry.areas.length > 0);
  const unplaced = entries.length - placed.length;

  for (const { alert, areas } of placed.slice(0, MAX_ALERTS_IN_ANSWER)) {
    const where = ` — ${areas.slice(0, 2).join(', ')}${areas.length > 2 ? ` and ${areas.length - 2} more` : ''}`;
    const headline = alert.headline.replace(/\.\s*$/, '');
    officialLines.push(`${alert.issuedBy} (${alert.severity}): ${headline}${where}.`);
  }

  if (unplaced > 0) {
    officialLines.push(
      `${unplaced} other official ${unplaced === 1 ? 'bulletin names' : 'bulletins name'} no area — ` +
        'open the Alerts layer to read them.',
    );
  }
  if (officialLines.length > 0) {
    sections.push({ key: 'warnings', heading: 'Official warnings in force', lines: officialLines });
  }

  // --- Fishing zones -------------------------------------------------------
  const pfz = findings.pfz ?? [];
  if (pfz.length > 0) {
    const located = pfz
      .filter((advisory) => advisory.distanceKm !== null)
      .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));

    if (located.length === 0) {
      // Without a position every advisory reads "distance unknown", and
      // printing that once per zone told the fisherman nothing at all. Ask
      // for the one thing that would make the answer useful instead.
      sections.push({
        key: 'pfz',
        heading: 'Fishing zones',
        lines: [
          `${pfz.length} INCOIS ${pfz.length === 1 ? 'advisory is' : 'advisories are'} shown on the map. ` +
            'Share your position, or name a harbour, and I can say which is nearest.',
        ],
      });
    } else {
      const lines = located.slice(0, MAX_ZONES_IN_ANSWER).map((advisory, index) => {
        const bearing =
          advisory.bearingDeg === null ? '' : ` to the ${compassLabel(advisory.bearingDeg)}`;
        // Freshness matters, but only once — repeating the date on every line
        // is the kind of padding that stops an answer being read at all.
        const dated = index === 0 && advisory.advisoryDate ? ` (${advisory.advisoryDate})` : '';
        const avoid = advisory.geofenceWarning ? ` Avoid: ${advisory.geofenceWarning}` : '';
        return `${advisory.distanceKm?.toFixed(0)} km${bearing}${dated}.${avoid}`;
      });
      if (located.length > MAX_ZONES_IN_ANSWER) {
        lines.push(`${located.length - MAX_ZONES_IN_ANSWER} more on the map.`);
      }
      sections.push({ key: 'pfz', heading: 'Nearest INCOIS fishing zones', lines });
    }
  }

  // --- Ocean ---------------------------------------------------------------
  const oceanLines: string[] = [];
  if (findings.ocean && findings.ocean.interpretation.length > 0) {
    oceanLines.push(findings.ocean.interpretation);
  }
  if (findings.tide) {
    // Never silently dropped — but the operator's version of "why not"
    // (env var names, a path into the repo) is no use to a fisherman and was
    // the longest line in the answer. The full note stays in the Evidence
    // tab, where whoever runs the platform will read it.
    oceanLines.push(
      findings.tide.status === 'live'
        ? `Tide: ${findings.tide.note}`
        : 'Tide: not available — no tide source is connected yet.',
    );
  }
  if (oceanLines.length > 0) {
    sections.push({ key: 'ocean', heading: 'Ocean conditions', lines: oceanLines });
  }

  // --- Regional survey (a "which areas/regions..." question) ---------------
  const survey = findings.oceanSurvey;
  if (survey && survey.points.length > 0) {
    const ranked = [...survey.points]
      .filter((point) => point.sstC !== null || point.waveHeightM !== null)
      .sort((a, b) => {
        const score = (point: typeof a): number => {
          const sstOk = point.sstC !== null && point.sstC >= 26 && point.sstC <= 30;
          const wave = point.waveHeightM ?? 1;
          return (sstOk ? 1 : 0) - wave * 0.2;
        };
        return score(b) - score(a);
      })
      .slice(0, 3);
    const lines = ranked.map((point) => {
      const distance = haversineKm(survey.center, point.point).toFixed(0);
      const bearing = compassLabel(bearingDeg(survey.center, point.point));
      const sst = point.sstC === null ? 'SST unknown' : `${point.sstC.toFixed(1)} °C`;
      const wave =
        point.waveHeightM === null ? 'wave unknown' : `${point.waveHeightM.toFixed(1)} m waves`;
      return `${distance} km to the ${bearing}: ${sst}, ${wave}.`;
    });
    lines.push(
      'Chlorophyll could not be surveyed regionally — only a single-point reading is possible, and that needs a configured chlorophyll source.',
    );
    sections.push({ key: 'survey', heading: 'Favourable sea areas nearby (sampled)', lines });
  }

  // --- Jurisdiction --------------------------------------------------------
  const zoneWarnings = (findings.geofence?.checks ?? [])
    .filter((check) => check.warning !== null)
    .map((check) => check.warning as string);
  if (zoneWarnings.length > 0) {
    sections.push({
      key: 'zones',
      heading: 'Boundaries and restricted areas',
      lines: zoneWarnings,
    });
    if (
      (findings.geofence?.checks ?? []).some((check) => check.zone.authority?.startsWith('Derived'))
    ) {
      caveats.push(
        'Boundary positions shown here are approximations derived from the coastline, not official maritime boundaries.',
      );
    }
  }

  // --- Nearby harbours -----------------------------------------------------
  // "New Mangalore Port — 0.0 km away" is not a nearby harbour, it is the
  // place the answer is already about.
  const harbours = (findings.nearbyHarbours ?? []).filter(
    (harbour) =>
      context.assumedPlace === null ||
      harbour.properties.name !== context.assumedPlace.split(',')[0]?.trim(),
  );
  if (harbours.length > 0) {
    sections.push({
      key: 'harbours',
      heading: 'Nearest harbours',
      lines: harbours.map((harbour) => {
        const distance = harbour.properties.distanceKm;
        const kind = harbour.properties.kind.replace(/_/g, ' ');
        return (
          `${harbour.properties.name}, ${harbour.properties.state} (${kind})` +
          `${distance === undefined ? '' : ` — ${distance.toFixed(1)} km away`}.`
        );
      }),
    });
  }

  // --- Route ---------------------------------------------------------------
  const route = findings.route;
  if (route) {
    const lines = [
      `Route to ${route.destinationName ?? 'your destination'}: about ${route.totalDistanceKm.toFixed(0)} km` +
        `${route.estimatedHours !== null ? `, roughly ${route.estimatedHours.toFixed(1)} hours at ${route.assumedSpeedKmh} km/h` : ''}.`,
    ];
    const first = route.legs[0];
    if (first) {
      lines.push(`Initial heading ${compassLabel(first.bearingDeg)} (${first.bearingDeg}°).`);
    }
    if (route.avoided.length > 0) {
      lines.push(`Routed around ${route.avoided.join('; ')}.`);
    }
    sections.push({ key: 'route', heading: 'Suggested route', lines });
    caveats.push(...route.caveats);
  }

  // --- Headline ------------------------------------------------------------
  const riskLine = describeRisk(findings);
  let headline: string;

  const placePrefix = context.assumedPlace ? `At ${context.assumedPlace}: ` : '';

  if (riskLine) {
    headline = `${placePrefix}${riskLine}`;
  } else if (harbours.length > 0) {
    const nearest = harbours[0];
    headline = nearest
      ? `The nearest harbour on file is ${nearest.properties.name}, ${nearest.properties.state}` +
        `${nearest.properties.distanceKm === undefined ? '' : `, about ${nearest.properties.distanceKm.toFixed(1)} km away`}.`
      : 'Here is what the current data shows for your position.';
  } else if (sections.length === 0) {
    headline = context.location
      ? 'No marine data could be retrieved for your position right now.'
      : 'Share your position and I can check conditions, fishing zones and hazards for that spot.';
  } else {
    headline = context.assumedPlace
      ? `Here is what the current data shows for ${context.assumedPlace}.`
      : 'Here is what the current data shows for your position.';
  }

  // Only the factors actually driving the rating, and without the threshold
  // arithmetic — a fisherman needs to know what is wrong, not how the score
  // was computed. Every factor, thresholds included, is in the Evidence tab.
  const drivingFactors = (findings.risk?.factors ?? []).filter(
    (factor) => factor.level !== 'low' && factor.level !== 'unknown',
  );
  if (drivingFactors.length > 0) {
    // A factor's `observed` is often the very sentence a section above
    // already printed — the boundary warning was appearing twice, word for
    // word. Say each thing once, and do not let a factor that ends in a full
    // stop pick up a second one.
    const alreadySaid = sections.flatMap((section) => section.lines);
    const whyLines = drivingFactors
      .map((factor) => ({ factor, text: factor.observed.replace(/\.\s*$/, '') }))
      .filter(({ text }) => !alreadySaid.some((line) => line.includes(text)))
      .slice(0, MAX_FACTORS_IN_ANSWER)
      .map(({ factor, text }) => `${factor.label}: ${text}.`);

    if (whyLines.length > 0) {
      sections.push({ key: 'why', heading: 'Why', lines: whyLines });
    }
  }

  // --- "Why has the catch fallen?" ----------------------------------------
  // The honest answer to a causal question. This platform holds today's
  // observations, not a historical baseline for this ground, so it lists what
  // it can actually see and says plainly that this is not an attribution.
  // Inventing a cause here would be the same failure as inventing a wave
  // height — it would just be harder for the user to catch.
  if (context.plan.intent === 'explain') {
    const observed: string[] = [];

    const ocean = findings.ocean;
    if (ocean?.seaSurfaceTemperatureC !== null && ocean?.seaSurfaceTemperatureC !== undefined) {
      observed.push(
        `Sea surface temperature here is ${ocean.seaSurfaceTemperatureC.toFixed(1)} °C` +
          `${ocean.sstGradientCPerDeg !== null ? `, varying ${ocean.sstGradientCPerDeg.toFixed(1)} °C across the window` : ''}.`,
      );
    }
    if (ocean?.chlorophyllMgM3 !== null && ocean?.chlorophyllMgM3 !== undefined) {
      observed.push(
        `Chlorophyll-a is ${ocean.chlorophyllMgM3.toFixed(2)} mg/m³ — the productivity signal INCOIS itself uses for fishing-zone advisories.`,
      );
    } else {
      observed.push(
        'Chlorophyll-a — the productivity signal that would matter most here — is not available, so the clearest indicator is missing.',
      );
    }

    const advisories = findings.pfz ?? [];
    if (advisories.length > 0) {
      const nearestPfz = advisories[0];
      observed.push(
        `The nearest INCOIS fishing-zone advisory is ${
          nearestPfz?.distanceKm === null || nearestPfz?.distanceKm === undefined
            ? 'at an unknown distance'
            : `${nearestPfz.distanceKm.toFixed(0)} km away`
        }${nearestPfz?.advisoryDate ? `, dated ${nearestPfz.advisoryDate}` : ''} — fronts move, so a ground that fished well last week may simply be off the current advisory.`,
      );
    } else {
      observed.push(
        'No INCOIS fishing-zone advisory is in force near here right now, which on its own means the advisory did not cover this water, not that the water is empty.',
      );
    }

    if (findings.risk && findings.risk.level !== 'unknown') {
      observed.push(
        `Conditions today are rated ${findings.risk.level}, which affects whether boats can work this ground at all.`,
      );
    }

    sections.push({ key: 'explain', heading: 'What can be observed', lines: observed });

    caveats.push(
      'These are observations, not a cause. SaagarDrishti holds current readings, not a ' +
        'historical baseline for this ground, so it cannot tell you why a catch changed. ' +
        'Fish stocks move with fishing effort, season, river outflow, currents and long-term ' +
        'stock health — attributing a decline needs CMFRI or state fisheries data this ' +
        'platform does not have.',
    );
  }

  // An answer about somewhere the user is not standing must say where it is for.
  if (context.assumedPlace) {
    caveats.unshift(
      `You did not share a position, so this is for ${context.assumedPlace} — the place named in your question. ` +
        'Turn on location sharing for an answer at your exact position.',
    );
  }

  if (!caveats.includes(SAFETY_DISCLAIMER)) {
    caveats.push(SAFETY_DISCLAIMER);
  }

  // Say what was asked, in the order the intent cares about, and leave the
  // rest to the Evidence tab and the map.
  const wanted = SECTIONS_BY_INTENT[context.plan.intent];
  const spoken = sections
    .filter((section) => ALWAYS_KEEP.has(section.key) || wanted.includes(section.key))
    .sort((a, b) => sectionRank(a.key, wanted) - sectionRank(b.key, wanted));

  return { headline, sections: spoken, caveats };
}

/** Renders the brief as the plain-English answer. */
export function renderBrief(brief: ResponseBrief): string {
  const parts: string[] = [brief.headline];

  for (const section of brief.sections) {
    if (section.lines.length === 0) {
      continue;
    }
    parts.push('', `${section.heading}:`, ...section.lines.map((line) => `• ${line}`));
  }

  if (brief.caveats.length > 0) {
    parts.push('', ...brief.caveats.map((caveat) => `⚠ ${caveat}`));
  }

  return parts.join('\n');
}

/**
 * Builds the rewrite instruction for one target language.
 *
 * The language requirement leads, and is repeated, deliberately. An earlier
 * version buried "Target language: Hindi" in the user message under a wall of
 * "never change anything" rules, and the model did the safe thing: it left the
 * text in English. Telling a model what NOT to do is not the same as telling
 * it what to do.
 */
function buildSystemPrompt(locale: string, languageName: string): string {
  const isEnglish = locale === 'en';

  const languageRule = isEnglish
    ? 'Write your reply in English.'
    : `Write your ENTIRE reply in ${languageName}. Every sentence, every bullet, ` +
      `every warning line must be in ${languageName}. Do not reply in English. ` +
      `Do not mix English sentences in. Use the words a fisherman would actually ` +
      `say, not formal or literary ${languageName}.\n` +
      `Keep these in the Latin alphabet, unchanged, because that is how they are ` +
      `printed on bulletins and charts: INCOIS, IMD, EEZ, NNW and the other ` +
      `compass abbreviations, km, m, nm, °C, and the hazard word in the brief's ` +
      `own brackets.\n` +
      `Do NOT add an English translation in brackets after your own words. An ` +
      `earlier version bracketed the English after nearly every term — ` +
      `"ದೋಣಿಗಳು [craft]", "ನಕ್ಷೆ [map]" — which made the answer twice as long ` +
      `and harder to read. Bracket the English only for a technical term that has ` +
      `no everyday ${languageName} word at all, and at most twice in the whole reply.`;

  return `You rewrite a marine advisory brief for a fisherman on the Indian coast.

LANGUAGE — this is your main job:
${languageRule}

ABSOLUTE RULES — breaking any of these puts lives at risk:
- Use ONLY the facts in the brief. Never add a number, a warning, a place, a time or a recommendation that is not there.
- Never change a number. Wave heights, wind speeds, distances and times must appear exactly as written.
- Keep digits as digits (0.9, 21, 14:00). Translate the words around them, not the figures themselves.
- Never change the hazard level, and never soften or strengthen a warning.
- Never tell the person it is safe to go to sea. The brief's own wording on that is final.
- Keep every caveat. They are mandatory. Translate them too.
- If the brief says data was missing or cached, say so too.

STYLE:
- Short sentences. Plain words a working fisherman reads quickly on a phone.
- Lead with the single most important thing.
- Keep the bullet structure. No headings beyond those given.
- No preamble, no sign-off, no emoji beyond the warning marker already present.

Reply with the rewritten brief only.`;
}

export const responseAgent: Agent = {
  name: 'response_agent',

  /**
   * Delegates to `composeAnswer` rather than rendering again.
   *
   * This used to make its own identical model call and throw the text away,
   * keeping only the status — so wiring this agent into the graph alongside
   * the `respond` node would have rendered every answer twice, doubling the
   * latency and the chance of a timeout on the call that matters.
   */
  async run(context): Promise<AgentOutput> {
    const targetLocale = context.locale;
    const needsTranslation = targetLocale !== 'en';
    const composed = await composeAnswer(context, context.findings);

    if (composed.fallbackReason) {
      return {
        findings: {},
        evidence: [],
        sources: [],
        status: 'degraded',
        summary: `Composed the answer deterministically; the language model was unavailable (${composed.fallbackReason}).`,
      };
    }

    if (!composed.usedModel) {
      return {
        findings: {},
        evidence: [],
        sources: [],
        status: needsTranslation ? 'degraded' : 'ok',
        summary: needsTranslation
          ? `Composed the answer deterministically in English; no language model is configured to translate to ${localeLabel(targetLocale)}.`
          : 'Composed the answer from the retrieved findings.',
      };
    }

    return {
      findings: {},
      evidence: [],
      sources: [],
      status: composed.shortened ? 'degraded' : 'ok',
      summary: composed.shortened
        ? `Rendered the answer in ${localeLabel(targetLocale)}, but it hit the output limit and its caveats were re-attached in English.`
        : `Composed and rendered the answer in ${localeLabel(targetLocale)}.`,
    };
  },
};

/**
 * Rendering is the one model call whose output the user actually reads, so it
 * gets a larger budget than the stages that can fall back to rules — and it
 * needs one: a full brief in an Indian script is several times more tokens
 * than the same text in English, and therefore takes correspondingly longer
 * to generate.
 */
const RENDER_TIMEOUT_MS = env.gemini.timeoutMs * 2;

/** Exposed so the graph can reuse the exact text the agent produced. */
export async function composeAnswer(
  context: AgentContext,
  findings: AgentFindings,
): Promise<{ text: string; usedModel: boolean; fallbackReason?: string; shortened?: boolean }> {
  const brief = buildBrief(context, findings);
  const baseline = renderBrief(brief);

  if (!isLlmEnabled()) {
    return { text: baseline, usedModel: false };
  }

  const languageName = localeLabel(context.locale);
  const result = await generateText(
    buildSystemPrompt(context.locale, languageName),
    `Rewrite the brief below in ${languageName}.\n\n` +
      `The fisherman asked: ${context.question}\n\n` +
      `BRIEF:\n${baseline}\n\n` +
      `Remember: your whole reply must be in ${languageName}, with every number unchanged.`,
    { timeoutMs: RENDER_TIMEOUT_MS, retryFastFailures: true },
  );

  if (!result.ok) {
    return { text: baseline, usedModel: false, fallbackReason: result.reason };
  }

  if (result.value.truncated) {
    // The caveats sit at the end of the brief, so a reply cut off at the
    // output cap loses them — SAFETY_DISCLAIMER included. Re-attaching them
    // in English is not elegant, but an advisory that silently drops its own
    // safety text is not an option; the raised cap should make this rare.
    return {
      text: `${result.value.text}\n\n${brief.caveats.map((caveat) => `⚠ ${caveat}`).join('\n')}`,
      usedModel: true,
      shortened: true,
    };
  }

  return { text: result.value.text, usedModel: true };
}

export function collectEvidence(findings: AgentFindings, evidence: Evidence[]): Evidence[] {
  // De-duplicate on label+value so two agents quoting the same figure collapse.
  const seen = new Set<string>();
  return evidence.filter((item) => {
    const key = `${item.label}::${item.value}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
