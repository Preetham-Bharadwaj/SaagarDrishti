import type { AgentFindings, GeoPoint, RiskLevel, TripGap } from '@saagardrishti/shared';
import { WAVE_THRESHOLDS_M, WIND_THRESHOLDS_KMH } from '@saagardrishti/shared';

import { windowFor, type AgentContext } from './types';
import { THUNDERSTORM_CODE } from './weatherAgent';
import { talk, type TalkKey } from '../llm/talkText';
import type { TimeOption } from '../llm/timeExpressions';
import { levelFrom } from '../services/riskService';

/**
 * Answers about time: one hour, one time against another, when to be back. Every
 * figure is read from the hourly forecast. They speak about the sea, never about
 * when the fish are there, and never say that a time is safe.
 */

type Say = (key: TalkKey, values?: Record<string, string | number>) => string;

const HOUR = 3_600_000;
const IST_MS = 330 * 60_000;
/**
 * How far apart two times must be before one is called calmer. Smaller than this a
 * forecast cannot tell them apart. A rule for wording, not a safety limit.
 */
const APART = { waveM: 0.2, windKmh: 5 } as const;

/** One hour of the forecast: the sea and the air together. */
interface Hour {
  at: number;
  wave: number | null;
  wind: number | null;
  gust: number | null;
  rain: number | null;
  code: number | null;
}

export function hoursOf(findings: AgentFindings): Hour[] {
  const hours = new Map<number, Hour>();
  const at = (time: string): Hour => {
    const key = Date.parse(time);
    const known = hours.get(key);
    if (known) return known;
    const empty = { at: key, wave: null, wind: null, gust: null, rain: null, code: null };
    hours.set(key, empty);
    return empty;
  };
  for (const hour of findings.marine?.hours ?? []) at(hour.time).wave = hour.waveHeightM;
  for (const hour of findings.weather?.hours ?? []) {
    Object.assign(at(hour.time), {
      wind: hour.windSpeedKmh,
      gust: hour.windGustKmh,
      rain: hour.precipitationMm,
      code: hour.weatherCode,
    });
  }
  return [...hours.values()].sort((a, b) => a.at - b.at);
}

const LEVELS: readonly RiskLevel[] = ['low', 'moderate', 'high', 'severe'];
const top = (values: Array<number | null>): number | null => {
  const read = values.filter((value): value is number => value !== null);
  return read.length > 0 ? Math.max(...read) : null;
};

/** The platform's own bands, as a number: 0 low, 1 moderate, 2 and up rough. */
function harshness(wave: number | null, wind: number | null, gust: number | null): number {
  const strongest = Math.max(wind ?? 0, gust ?? 0);
  return Math.max(
    LEVELS.indexOf(
      levelFrom(wave ?? 0, [
        WAVE_THRESHOLDS_M.slight,
        WAVE_THRESHOLDS_M.moderate,
        WAVE_THRESHOLDS_M.rough,
      ]),
    ),
    LEVELS.indexOf(
      levelFrom(strongest, [
        WIND_THRESHOLDS_KMH.fresh,
        WIND_THRESHOLDS_KMH.strong,
        WIND_THRESHOLDS_KMH.gale,
      ]),
    ),
  );
}

// --- Words for a time ----------------------------------------------------------------

const istHour = (iso: string | number): number =>
  new Date(new Date(iso).getTime() + IST_MS).getUTCHours();
const istDate = (iso: string | number): number =>
  Math.floor((new Date(iso).getTime() + IST_MS) / (24 * HOUR));

/** Which part of the day a window is, by the hour it ends: see `timeExpressions`. */
function partKey(option: { fromIso: string; toIso: string }): TalkKey | null {
  const start = istHour(option.fromIso);
  const end = istHour(Date.parse(option.toIso) - 1);
  if (start >= 18 || start < 3) return 'partNight';
  if (end < 12) return 'partMorning';
  if (end < 17) return 'partAfternoon';
  return start >= 15 ? 'partEvening' : null;
}

/** "Tomorrow morning", "7 am", "Today", in the reader's language. */
export function timeName(
  option: { fromIso: string; toIso: string },
  locale: string,
  clock: (iso: string, locale: string) => string,
  { atHour = false, now = new Date() }: { atHour?: boolean; now?: Date } = {},
): string {
  const ahead = istDate(option.fromIso) - istDate(now.getTime());
  const hours = (Date.parse(option.toIso) - Date.parse(option.fromIso)) / HOUR;
  const day =
    ahead === 0
      ? talk(locale, 'whenToday')
      : ahead === 1
        ? talk(locale, 'whenTomorrow')
        : new Intl.DateTimeFormat(`${locale}-IN-u-nu-latn`, {
            timeZone: 'Asia/Kolkata',
            weekday: 'long',
          }).format(new Date(option.fromIso));
  const part = atHour || hours <= 1 ? null : hours < 14 ? partKey(option) : null;
  const name =
    atHour || hours <= 1
      ? clock(option.fromIso, locale)
      : part
        ? `${ahead === 0 ? '' : `${day} `}${talk(locale, part)}`
        : day;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

// --- One hour -------------------------------------------------------------------------

/** "Will it rain at 4 pm?" from that hour's own forecast, or that it was not read. */
export function atHourLines(
  context: AgentContext,
  findings: AgentFindings,
  say: Say,
  clock: (iso: string, locale: string) => string,
  wants: { waves: boolean; wind: boolean; rain: boolean },
): string[] {
  const { plan, locale } = context;
  const from = Date.parse(windowFor(plan).fromIso);
  const hour = hoursOf(findings).find(({ at }) => Math.abs(at - from) <= HOUR / 2);
  const t = clock(new Date(from).toISOString(), locale);
  const lines: string[] = plan.rolled ? [say('hourRolled')] : [];
  const read: string[] = [];
  if (hour) {
    if (wants.rain && hour.rain !== null) {
      read.push(say(hour.rain >= 0.2 ? 'atRain' : 'atNoRain', { t }));
    }
    if (wants.waves && hour.wave !== null)
      read.push(say('atWaves', { t, n: hour.wave.toFixed(1) }));
    if (wants.wind && hour.wind !== null) {
      read.push(say('atWind', { t, n: hour.wind.toFixed(0) }));
      if (hour.gust !== null && hour.gust > hour.wind) {
        read.push(say('atGust', { g: hour.gust.toFixed(0) }));
      }
    }
  }
  return [...(read.length > 0 ? read : [say('hourUnread', { t })]), ...lines];
}

// --- Rising and easing -------------------------------------------------------------------

/**
 * When the wind (or the waves) drop for good within the window, and when they are at
 * their strongest if that is still to come.
 */
export function windTurns(
  hours: Hour[],
  of: 'wind' | 'wave' = 'wind',
): { eases: number | null; peak: { at: number; value: number } | null } {
  const read = hours.flatMap((hour) => {
    const value = hour[of];
    return value === null ? [] : [{ at: hour.at, value }];
  });
  const first = read[0];
  if (!first) return { eases: null, peak: null };
  const step = of === 'wind' ? APART.windKmh : APART.waveM;
  const highest = read.reduce((a, b) => (b.value > a.value ? b : a));
  const drops = read.findIndex(
    (hour, index) =>
      hour.at > highest.at && read.slice(index).every(({ value }) => value <= highest.value - step),
  );
  return {
    eases: drops >= 0 ? (read[drops - 1]?.at ?? null) : null,
    peak: highest.value - first.value >= step ? highest : null,
  };
}

// --- One time against another ----------------------------------------------------------------

const DAY_PARTS = [
  [5, 12],
  [12, 17],
  [17, 21],
] as const;

/** "When should I go?" named no times: what is left of the day, part by part. */
function partsAhead(context: AgentContext, now: Date): TimeOption[] {
  const window = windowFor(context.plan, now);
  const [from, to] = [
    Math.max(Date.parse(window.fromIso), now.getTime()),
    Date.parse(window.toIso),
  ];
  const parts: TimeOption[] = [];
  for (let day = istDate(from); day <= istDate(to); day += 1) {
    const midnight = day * 24 * HOUR - IST_MS;
    for (const [start, end] of DAY_PARTS) {
      const a = Math.max(midnight + start * HOUR, from);
      const b = Math.min(midnight + end * HOUR, to);
      // Less than an hour of it left is no time to choose.
      if (b - a < HOUR) continue;
      parts.push({
        fromIso: new Date(a).toISOString(),
        toIso: new Date(b).toISOString(),
        label: '',
        passed: false,
      });
    }
  }
  return parts.length > 0
    ? parts.slice(0, 3)
    : [{ fromIso: window.fromIso, toIso: window.toIso, label: window.label, passed: false }];
}

/** `more`: whether to say what it is about, and ask how long the trip is. */
export function compareTimes(
  context: AgentContext,
  findings: AgentFindings,
  say: Say,
  clock: (iso: string, locale: string) => string,
  { stayAshore, now = new Date() }: { stayAshore: boolean; now?: Date },
): string[] {
  const { plan, locale } = context;
  const hours = hoursOf(findings);
  const about = plan.aspect ?? null;
  const onlyWind = about === 'wind' || about === 'gusts';
  const onlyWaves = about === 'waves' || about === 'swell';

  // "When will the wind drop?" is one hour, not a choice between times.
  if (plan.trend && !plan.options && (onlyWind || onlyWaves)) {
    const { eases, peak } = windTurns(hours, onlyWaves ? 'wave' : 'wind');
    if (hours.every((hour) => (onlyWaves ? hour.wave : hour.wind) === null)) {
      return [say('seaUnread')];
    }
    const at = (time: number): string => clock(new Date(time).toISOString(), locale);
    if (eases !== null) return [say(onlyWaves ? 'wavesEaseAt' : 'windEases', { t: at(eases) })];
    return [
      say(onlyWaves ? 'wavesNoEase' : 'windNoEase'),
      ...(peak && !onlyWaves
        ? [say('windRises', { t: at(peak.at), n: peak.value.toFixed(0) })]
        : []),
    ];
  }

  const options = plan.options ?? partsAhead(context, now);
  const named = options.map((option) => ({
    option,
    name: timeName(option, locale, clock, { now }),
    passed: option.passed || Date.parse(option.toIso) <= now.getTime(),
  }));
  const rows = named
    .filter(({ passed }) => !passed)
    .map(({ option, name }) => {
      const from = Math.max(Date.parse(option.fromIso), Math.floor(now.getTime() / HOUR) * HOUR);
      const end = plan.hoursOut ? from + plan.hoursOut * HOUR : Date.parse(option.toIso);
      const inside = hours.filter(({ at }) => at >= from && at < Math.max(end, from + HOUR));
      const wave = top(inside.map((hour) => hour.wave));
      const wind = top(inside.map((hour) => hour.wind));
      const gust = top(inside.map((hour) => hour.gust));
      const storm = inside.some(({ code }) => (code ?? 0) >= THUNDERSTORM_CODE);
      const rain = inside.some((hour) => (hour.rain ?? 0) >= 0.2);
      return { name, wave, wind, gust, rain, storm, read: inside.length > 0, from, end };
    });

  const lines = named
    .filter(({ passed }) => passed)
    .map(({ name }) => say('timePassed', { p: name }));
  if (about === 'rain') {
    return [
      ...lines,
      ...rows.map((row) =>
        row.read
          ? say(row.rain ? 'periodRain' : 'periodDry', { p: row.name })
          : say('hourUnread', { t: row.name }),
      ),
    ];
  }

  const usable = rows.filter((row) => row.wave !== null && row.wind !== null);
  const figures = rows.map((row) => {
    const values = {
      p: row.name,
      n: row.wave?.toFixed(1) ?? '',
      w: row.wind?.toFixed(0) ?? '',
      g: row.gust?.toFixed(0) ?? '',
    };
    if (row.wave !== null && row.wind !== null && !onlyWind && !onlyWaves) {
      return say(row.gust === null ? 'periodSeaNoGust' : 'periodSea', values);
    }
    if (row.wave !== null && !onlyWind) return say('periodWaves', values);
    if (row.wind !== null && !onlyWaves)
      return say(row.gust === null ? 'periodWindNoGust' : 'periodWind', values);
    return say('hourUnread', { t: row.name });
  });

  // Nothing read for any of them is one thing to say, not one for each.
  if (rows.length > 0 && rows.every(({ wave, wind }) => wave === null && wind === null)) {
    return [...lines, say('seaUnread')];
  }

  /** Negative when `a` is calmer than `b`; 0 when a forecast cannot tell. */
  const calmer = (a: (typeof usable)[number], b: (typeof usable)[number]): number => {
    const storms = Number(a.storm) - Number(b.storm);
    if (storms !== 0) return storms;
    const waves = (a.wave ?? 0) - (b.wave ?? 0);
    const wind = Math.max(a.wind ?? 0, a.gust ?? 0) - Math.max(b.wind ?? 0, b.gust ?? 0);
    if (!onlyWind && Math.abs(waves) >= APART.waveM) {
      // Lower waves with clearly more wind is no calmer.
      return !onlyWaves && Math.sign(wind) === -Math.sign(waves) && Math.abs(wind) >= APART.windKmh
        ? 0
        : waves;
    }
    return !onlyWaves && Math.abs(wind) >= APART.windKmh ? wind : 0;
  };
  /** The time put first, once it is known how long they stay out. */
  let chosen: (typeof usable)[number] | null = null;
  let calmest: (typeof usable)[number] | undefined;
  const harsh = usable.map(({ wave, wind, gust }) => harshness(wave, wind, gust));
  if (usable.length > 1) {
    const best = usable.find((row) =>
      usable.every((other) => other === row || calmer(row, other) < 0),
    );
    if (harsh.every((level) => level >= 2)) lines.push(say('allRough'));
    else if (best) {
      lines.push(say(usable.length > 2 ? 'calmest' : 'calmer', { p: best.name }));
      calmest = best;
      if (plan.hoursOut) chosen = best;
    } else lines.push(say('sameTimes'));
  } else if (harsh[0] !== undefined && harsh[0] >= 2) {
    lines.push(say('allRough'));
  }
  if (plan.why) lines.push(say('whyTimes'));
  // Of the times of a day: the calmest, and the hardest of the others. The rest is on the cards.
  const best = plan.options ? undefined : calmest;
  if (best && !plan.why && !onlyWind && !onlyWaves) {
    const others = rows.filter((row) => row !== best && usable.includes(row));
    const hardest = others.reduce((a, b) => (calmer(a, b) < 0 ? b : a), others[0]!);
    const values = (row: (typeof rows)[number]) => ({
      p: row.name,
      n: row.wave!.toFixed(1),
      w: row.wind!.toFixed(0),
      g: row.gust?.toFixed(0) ?? '',
    });
    // A gust is said when it makes the time a harder one than the wind alone would.
    const byGust = (row: (typeof rows)[number]): boolean =>
      row.gust !== null &&
      harshness(row.wave, row.wind, row.gust) > harshness(row.wave, row.wind, null);
    lines.push(
      byGust(best) ? say('periodSea', values(best)) : say('bestFigures', values(best)),
      say(byGust(hardest) ? 'periodSea' : 'periodSeaNoGust', values(hardest)),
      ...rows
        .filter((row) => !usable.includes(row))
        .map((row) => say('hourUnread', { t: row.name })),
    );
  } else if (!(stayAshore && !plan.options && lines.includes(say('allRough')))) {
    lines.push(...figures);
  }
  if (chosen && !stayAshore) lines.push(backBefore(hours, chosen, say, clock, locale));
  return lines;
}

// --- Coming back --------------------------------------------------------------------------------

/**
 * Sunset at a place, from the sun's position: within a couple of minutes for India.
 * Null where the sun does not set that day.
 */
export function sunsetAt(point: GeoPoint, day: Date): Date | null {
  const rad = Math.PI / 180;
  const noon = new Date(day);
  noon.setUTCHours(6, 0, 0, 0);
  const n = noon.getTime() / 86_400_000 + 2_440_587.5 - 2_451_545 + 0.0008;
  const mean = Math.round(n) - point.longitude / 360;
  const M = (357.5291 + 0.98560028 * mean) % 360;
  const C =
    1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const L = (M + C + 180 + 102.9372) % 360;
  const transit = 2_451_545 + mean + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * L * rad);
  const dec = Math.asin(Math.sin(L * rad) * Math.sin(23.4397 * rad));
  const cos =
    (Math.sin(-0.833 * rad) - Math.sin(point.latitude * rad) * Math.sin(dec)) /
    (Math.cos(point.latitude * rad) * Math.cos(dec));
  if (Math.abs(cos) > 1) return null;
  const set = transit + Math.acos(cos) / rad / 360;
  return new Date((set - 2_440_587.5) * 86_400_000);
}

const harshnessOf = (hour: Hour): number =>
  (hour.code ?? 0) >= THUNDERSTORM_CODE ? 2 : harshness(hour.wave, hour.wind, hour.gust);

/** The first hour of a trip in a harder band than its start, or that there is none. */
function backBefore(
  hours: Hour[],
  trip: { from: number; end: number },
  say: Say,
  clock: (iso: string, locale: string) => string,
  locale: string,
): string {
  const out = hours.filter(
    ({ at, wave, wind }) =>
      at >= trip.from - HOUR / 2 && at <= trip.end && wave !== null && wind !== null,
  );
  const start = out[0] ? harshnessOf(out[0]) : 0;
  const turn = out.find((hour) => harshnessOf(hour) > start);
  const at = (time: number): string => clock(new Date(time).toISOString(), locale);
  return turn
    ? say('returnBy', { t: at(turn.at) })
    : say('returnCalm', { t: at(out.at(-1)?.at ?? trip.end) });
}

/**
 * "When should I come back?": before the first hour whose waves, wind or storms are in
 * a harder band than when they leave. With no such hour, only that none is forecast.
 */
export function returnTime(
  context: AgentContext,
  findings: AgentFindings,
  say: Say,
  clock: (iso: string, locale: string, minutes?: boolean) => string,
): string[] {
  const { plan, locale } = context;
  const from = Date.parse(windowFor(plan).fromIso);
  const lines: string[] = [];
  const sunset =
    plan.sunset && context.location ? sunsetAt(context.location, new Date(from)) : null;
  if (sunset) lines.push(say('sunsetAt', { t: clock(sunset.toISOString(), locale, true) }));
  const until = plan.hoursOut ? from + plan.hoursOut * HOUR : Number.POSITIVE_INFINITY;
  const ahead = hoursOf(findings).filter(
    ({ at, wave, wind }) => at >= from - HOUR && at <= until && wave !== null && wind !== null,
  );
  const [first] = ahead;
  if (!first) return [...lines, say('seaUnread')];
  const start = harshnessOf(first);
  if (start >= 2) return [...lines, say('returnNow')];
  const turn = ahead.find((hour) => harshnessOf(hour) > start);
  const last = ahead.at(-1) ?? first;
  lines.push(
    turn
      ? say('returnBy', { t: clock(new Date(turn.at).toISOString(), locale) })
      : say('returnCalm', { t: clock(new Date(last.at).toISOString(), locale) }),
  );
  if (!plan.hoursOut && !plan.sunset && plan.kind === 'WHEN') lines.push(say('askHours'));
  return lines;
}

// --- Why -----------------------------------------------------------------------------------------

/** What each thing left unread is called in an answer. Unread zones do not decide it. */
export const GAP_SENTENCE: Readonly<Partial<Record<TripGap, TalkKey>>> = {
  bulletin: 'gapBulletin',
  route: 'gapRoute',
  forecast: 'seaPartly',
};

// --- What the app has no data on ---------------------------------------------------------------

export function limitLines(context: AgentContext, findings: AgentFindings, say: Say): string[] {
  switch (context.plan.limit) {
    case 'fuel':
      return [say('limitFuel')];
    case 'species':
      return [say('limitSpecies')];
    case 'guarantee':
      return [say('limitGuarantee')];
    case 'permission':
      return [say('limitPermission')];
    case 'boatSize':
      return [say('limitBoat')];
    case 'windUp': {
      const { maxWindSpeedKmh: wind, maxWindGustKmh: gust } = findings.weather?.summary ?? {};
      const strongest = top([wind ?? null, gust ?? null]);
      return [
        say('limitWind', { n: WIND_THRESHOLDS_KMH.strong }),
        ...(strongest === null ? [] : [say('limitWindNow', { m: strongest.toFixed(0) })]),
      ];
    }
    default:
      return [];
  }
}
