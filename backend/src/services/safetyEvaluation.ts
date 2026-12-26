import {
  bearsOnTrip,
  effectOf,
  COMMUNITY_HAZARD_CATEGORIES,
  RISK_ORDER,
  SAFETY_RULES,
  SEVERITY_RANK,
  waveTrend,
  WAVE_THRESHOLDS_M,
  WIND_THRESHOLDS_KMH,
  type AlertSeverity,
  type CommunityReport,
  type CycloneTrack,
  type GeoPoint,
  type MarineAlert,
  type HighSeasReading,
  type MarineBulletin,
  type MarineForecast,
  type RiskLevel,
  type SafetyForecast,
  type SafetyMapFeature,
  type WeatherForecast,
} from '@saagardrishti/shared';

import { bulletinConcerns, bulletinEnded, bulletinSpan } from './bulletinStanding';
import { levelFrom } from './riskService';
import { hazardSource, worded, type Hazard, type HazardFamily } from './safetyHazard';
import type { ZoneEvaluation } from './zoneProximity';
import { THUNDERSTORM_CODE } from '../agents/weatherAgent';
import { sliceHours, type SourceId } from '../datasources';
import { roundTo } from '../utils/geo';

/**
 * From retrieved evidence to hazards. Pure: no network, no database, no
 * clock of its own and no language model, so the same evidence always gives
 * the same alerts. What to tell the user about them is `alertLifecycle.ts`.
 */

const slug = (text: string, fallback: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60) || fallback;

// --- Official warnings ---------------------------------------------------------

export type WarningValidity = 'active' | 'upcoming' | 'expired' | 'unknown';

/** `unknown` when the issuer gave no end time: shown, and said to be so. */
export function warningValidity(
  warning: { from: string | null; to: string | null },
  now: Date,
): WarningValidity {
  const to = Date.parse(warning.to ?? '');
  const from = Date.parse(warning.from ?? '');
  if (!Number.isNaN(to) && to <= now.getTime()) return 'expired';
  if (!Number.isNaN(from) && from > now.getTime()) return 'upcoming';
  return Number.isNaN(to) ? 'unknown' : 'active';
}

const KIND_TITLE: Readonly<Record<MarineAlert['kind'], string>> = {
  cyclone: 'Cyclone',
  high_wave: 'High waves',
  wind: 'Strong wind',
  rain: 'Heavy rain',
  thunderstorm: 'Thunderstorm',
  tsunami: 'Tsunami',
  other: 'Official warning',
};

function officialHazards(alerts: readonly MarineAlert[], now: Date): Hazard[] {
  // One headline is often issued once per state or district. The lowest id
  // stands for all of them, so the alert keeps its identity between checks.
  const groups = new Map<string, MarineAlert[]>();
  for (const alert of alerts) {
    // The Safety tab lists the others below the watch, with the reason.
    if (!bearsOnTrip(alert)) continue;
    if (warningValidity({ from: alert.effectiveFrom, to: alert.expiresAt }, now) === 'expired') {
      continue;
    }
    const key = `${alert.issuedBy}::${alert.headline}`;
    groups.set(key, [...(groups.get(key) ?? []), alert]);
  }
  return [...groups.values()].map((group): Hazard => {
    const alert = group.reduce((a, b) => (b.id < a.id ? b : a));
    const severity = group
      .map((item) => item.severity)
      .reduce((a, b) => (SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a));
    const areas = [...new Set(group.flatMap((item) => item.areas))];
    const validity = warningValidity({ from: alert.effectiveFrom, to: alert.expiresAt }, now);

    const facts: Array<[string, string]> = [['Issued by', alert.issuedBy]];
    if (areas.length > 0) facts.push(['Areas named by the issuer', areas.slice(0, 12).join(', ')]);
    if (alert.event) facts.push(['Event', alert.event]);
    if (alert.description) facts.push(['Issuer text', alert.description.slice(0, 1500)]);
    if (alert.instruction) facts.push(['Instruction', alert.instruction.slice(0, 600)]);
    if (effectOf(alert) === 'withholds') {
      facts.push(['Relevance', 'It could not be confirmed whether this affects the sea here.']);
    }
    if (validity === 'unknown') facts.push(['Validity', 'The issuer gave no end time.']);
    if (validity === 'upcoming') facts.push(['Validity', 'Not in force yet.']);

    return {
      id: `official.${alert.id}`,
      family: 'sachet',
      code: 'official_warning',
      hazardClass: 'official_warning',
      severity,
      title: KIND_TITLE[alert.kind],
      description: alert.headline,
      params: { kind: alert.kind, issuer: alert.issuedBy },
      location: {
        label: areas.slice(0, 6).join(', ') || null,
        point: alert.centroid,
        // Named areas with no shape stay text: no polygon is made up for them.
        coverage: alert.polygon
          ? 'area'
          : alert.centroid
            ? 'point'
            : areas.length > 0
              ? 'region_text'
              : 'unknown',
      },
      distanceKm: alert.distanceKm ?? null,
      source: { id: alert.sourceId, name: alert.issuedBy, url: alert.sourceUrl, official: true },
      publishedAt: alert.issuedAt,
      validFrom: alert.effectiveFrom,
      validTo: alert.expiresAt,
      evidence: facts.map(([label, value]) => ({
        label,
        value,
        sourceId: alert.sourceId,
        retrievedAt: null,
      })),
      action: 'follow_issuer',
      materialKey: '',
    };
  });
}

/** IMD writes "Nil" into a bulletin that carries no warning. */
const NO_WARNING = /^(nil|none|no warnings?|n\/?a|-+)\.?$/i;

const isoOf = (at: number | undefined): string | null =>
  at === undefined ? null : new Date(at).toISOString();

function bulletinHazards(
  bulletins: readonly MarineBulletin[],
  coast: string | null,
  now: Date,
): Hazard[] {
  return bulletins
    .flatMap((bulletin): Hazard[] => {
      const text = bulletin.warning?.trim();
      const span = bulletinSpan(bulletin);
      const validFrom = isoOf(span.from?.earliest);
      const validTo = isoOf(span.to?.latest);
      if (
        !text ||
        NO_WARNING.test(text) ||
        bulletinEnded(bulletin, now) ||
        !bulletinConcerns(bulletin, coast)
      ) {
        return [];
      }
      const sourceId = bulletin.kind === 'port' ? 'imd-port-warning' : 'imd-marine-bulletin';
      return [
        {
          id: `bulletin.${slug(bulletin.id, 'imd')}`,
          family: 'bulletins',
          code: 'official_warning',
          hazardClass: 'official_warning',
          // As in `assessRisk`: an official bulletin warning is never rated lower.
          severity: 'severe',
          title: `IMD ${bulletin.kind.replace('_', ' ')} bulletin`,
          description: text.slice(0, 400),
          params: { kind: 'other', issuer: bulletin.issuedBy },
          location: {
            label: bulletin.area,
            point: null,
            coverage: bulletin.area ? 'region_text' : 'unknown',
          },
          distanceKm: null,
          source: hazardSource(sourceId, true),
          publishedAt: validFrom,
          validFrom,
          validTo,
          evidence: [
            {
              label: 'Validity',
              value: bulletin.validity ?? 'The bulletin gave no end time.',
              sourceId,
              retrievedAt: null,
            },
          ],
          action: 'follow_issuer',
          // An amended bulletin keeps its id; its new text is news.
          materialKey: text.slice(0, 200),
        },
      ];
    })
    .slice(0, 6);
}

/** IMD's storm warning for ships. It can warn; nothing it says resolves a warning. */
function openSeaHazards(reading: HighSeasReading | null): Hazard[] {
  const text = reading?.stormWarning;
  if (!reading || !text) return [];
  return [
    {
      id: 'bulletin.high-seas',
      family: 'bulletins',
      code: 'official_warning',
      hazardClass: 'official_warning',
      severity: 'severe',
      title: 'IMD storm warning for the open sea',
      description: text.slice(0, 400),
      params: { kind: 'other', issuer: 'India Meteorological Department' },
      location: { label: null, point: null, coverage: 'unknown' },
      distanceKm: null,
      source: hazardSource('imd-high-seas', true),
      publishedAt: reading.issuedAt,
      validFrom: reading.issuedAt,
      validTo: reading.validTo,
      evidence: [
        {
          label: 'Bulletin',
          value: reading.bulletinId,
          sourceId: 'imd-high-seas',
          retrievedAt: null,
        },
      ],
      action: 'follow_issuer',
      materialKey: text.slice(0, 200),
    },
  ];
}

function cycloneHazards(tracks: readonly CycloneTrack[]): Hazard[] {
  const [extreme, severe, moderate] = SAFETY_RULES.cycloneRingsKm;
  return tracks.flatMap((track): Hazard[] => {
    const distance = track.nearestDistanceKm;
    if (distance === null || distance > moderate) return [];
    const latest = track.observed.at(-1) ?? track.forecast[0];
    const isImd = track.sourceId !== 'gdacs-cyclone';
    const source = hazardSource(isImd ? 'imd-cyclone' : 'gdacs-cyclone', isImd);
    return [
      worded({
        id: `cyclone.${slug(track.name, 'unnamed')}`,
        family: 'cyclones',
        code: 'cyclone_near',
        hazardClass: isImd ? 'official_warning' : 'cyclone_feed',
        severity: distance <= extreme ? 'extreme' : distance <= severe ? 'severe' : 'moderate',
        title: 'Cyclone',
        params: {
          name: track.name,
          d: Math.round(distance),
          source: source.name,
          // GDACS watches storms; the authority to follow is still IMD.
          issuer: 'India Meteorological Department',
        },
        location: { label: track.name, point: latest?.position ?? null, coverage: 'point' },
        distanceKm: distance,
        source,
        publishedAt: latest?.observedAt ?? null,
        validFrom: null,
        validTo: null,
        evidence: [
          {
            label: 'Reported strength',
            value: latest?.category ?? 'not stated',
            sourceId: source.id,
            retrievedAt: null,
          },
        ],
        action: 'follow_issuer',
        materialKey: '',
      }),
    ];
  });
}

// --- Forecast --------------------------------------------------------------------

/** Highest value in the window and the hour it falls in. */
function peak<T extends { time: string }>(
  hours: readonly T[],
  read: (hour: T) => number | null,
): { value: number; at: string } | null {
  let best: { value: number; at: string } | null = null;
  for (const hour of hours) {
    const value = read(hour);
    if (value !== null && (best === null || value > best.value)) best = { value, at: hour.time };
  }
  return best;
}

export function summariseForecast(
  marine: MarineForecast | null,
  weather: WeatherForecast | null,
  now: Date,
  hoursAhead: number,
  retrievedAt: string | null,
): SafetyForecast {
  // The hour we are in counts: it is the sea the boat is on.
  const from = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000).toISOString();
  const to = new Date(now.getTime() + hoursAhead * 3_600_000).toISOString();
  const sea = marine ? sliceHours(marine.hours, from, to) : [];
  const air = weather ? sliceHours(weather.hours, from, to) : [];

  const waves = sea.map((hour) => hour.waveHeightM);
  const wave = peak(sea, (hour) => hour.waveHeightM);
  const swell = peak(sea, (hour) => hour.swellWaveHeightM);
  const wind = peak(air, (hour) => hour.windSpeedKmh);
  const gust = peak(air, (hour) => hour.windGustKmh);
  const murk = peak(air, (hour) => (hour.visibilityM === null ? null : -hour.visibilityM));
  const strongest = gust && (!wind || gust.value > wind.value) ? gust : wind;

  return {
    fromIso: from,
    toIso: to,
    waves: {
      nowM: waves[0] ?? null,
      maxM: wave?.value ?? null,
      maxAt: wave?.at ?? null,
      trend: waveTrend(
        waves[0] ?? null,
        waves.slice(1).filter((value): value is number => value !== null),
      ),
    },
    swell: {
      maxM: swell?.value ?? null,
      maxAt: swell?.at ?? null,
      periodS: sea.find((hour) => hour.time === swell?.at)?.swellPeriodS ?? null,
    },
    wind: {
      maxKmh: wind?.value ?? null,
      gustKmh: gust?.value ?? null,
      maxAt: strongest?.at ?? null,
    },
    ...(weather?.sourceId ? { windSourceId: weather.sourceId } : {}),
    visibilityMinM: murk ? -murk.value : null,
    visibilityMinAt: murk?.at ?? null,
    thunderstormAt: air.find((hour) => (hour.weatherCode ?? 0) >= THUNDERSTORM_CODE)?.time ?? null,
    retrievedAt,
  };
}

const SEVERITY_FOR: Readonly<Record<RiskLevel, AlertSeverity | null>> = {
  unknown: null,
  low: null,
  moderate: 'moderate',
  high: 'severe',
  severe: 'extreme',
};

const LEVELS = ['low', 'moderate', 'high', 'severe'] as const;
const oneStepWorse = (level: RiskLevel): RiskLevel =>
  LEVELS[Math.min(3, RISK_ORDER[level] + 1)] ?? level;

function forecastHazards(
  forecast: SafetyForecast,
  place: GeoPoint | null,
  atDestination: boolean,
): Hazard[] {
  const out: Hazard[] = [];
  const push = (hazard: {
    kind: 'waves' | 'swell' | 'wind' | 'thunderstorm' | 'visibility';
    level: RiskLevel;
    code: Hazard['code'];
    title: string;
    value: number | null;
    at: string | null;
    facts: Array<[string, string]>;
  }): void => {
    const severity = SEVERITY_FOR[hazard.level];
    if (severity === null || hazard.at === null) return;
    const sea = hazard.kind === 'waves' || hazard.kind === 'swell';
    const sourceId = sea
      ? 'open-meteo-marine'
      : ((forecast.windSourceId ?? 'open-meteo-forecast') as SourceId);
    const family = sea ? 'waves' : 'weather';
    const facts: Array<[string, string]> = [
      ...hazard.facts,
      [
        'Kind of evidence',
        'Computer forecast for one point. The levels are SaagarDrishti’s own, not an official limit.',
      ],
    ];
    out.push(
      worded({
        id: `${atDestination ? 'destination' : 'forecast'}.${hazard.kind}`,
        family: atDestination ? `destination_${family}` : family,
        code: hazard.code,
        hazardClass: 'forecast',
        severity,
        title: hazard.title,
        params: {
          ...(hazard.value === null ? {} : { v: hazard.value }),
          time: hazard.at,
          ...(atDestination ? { destination: 1 } : {}),
        },
        location: { label: null, point: place, coverage: 'point' },
        distanceKm: null,
        source: hazardSource(sourceId, false),
        publishedAt: null,
        validFrom: forecast.fromIso,
        validTo: forecast.toIso,
        evidence: facts.map(([label, value]) => ({
          label,
          value,
          sourceId,
          retrievedAt: forecast.retrievedAt,
        })),
        action: 'check_bulletin',
        materialKey: '',
      }),
    );
  };

  const { waves, swell, wind } = forecast;
  if (waves.maxM !== null) {
    const { slight, moderate, rough } = WAVE_THRESHOLDS_M;
    push({
      kind: 'waves',
      level: levelFrom(waves.maxM, [slight, moderate, rough]),
      code: 'waves_high',
      title: 'High waves in the forecast',
      value: roundTo(waves.maxM, 1),
      at: waves.maxAt,
      facts: [
        ['Waves now', waves.nowM === null ? 'not known' : `${waves.nowM.toFixed(1)} m`],
        ['Levels used', `${slight} / ${moderate} / ${rough} m`],
      ],
    });
  }
  if (swell.maxM !== null) {
    const base = levelFrom(swell.maxM, SAFETY_RULES.swellThresholdsM);
    const long = (swell.periodS ?? 0) >= SAFETY_RULES.longSwellPeriodS;
    push({
      kind: 'swell',
      level: long && base !== 'low' ? oneStepWorse(base) : base,
      code: 'swell_high',
      title: 'High swell in the forecast',
      value: roundTo(swell.maxM, 1),
      at: swell.maxAt,
      facts: [
        ['Swell period', swell.periodS === null ? 'not known' : `${swell.periodS.toFixed(0)} s`],
        ['Levels used', `${SAFETY_RULES.swellThresholdsM.join(' / ')} m`],
      ],
    });
  }
  const strongest = Math.max(wind.maxKmh ?? -1, wind.gustKmh ?? -1);
  if (strongest >= 0) {
    const { fresh, strong, gale } = WIND_THRESHOLDS_KMH;
    push({
      kind: 'wind',
      level: levelFrom(strongest, [fresh, strong, gale]),
      code: 'wind_high',
      title: 'Strong wind in the forecast',
      value: Math.round(strongest),
      at: wind.maxAt,
      facts: [
        ['Steady wind', wind.maxKmh === null ? 'not known' : `${wind.maxKmh.toFixed(0)} km/h`],
        ['Levels used', `${fresh} / ${strong} / ${gale} km/h`],
      ],
    });
  }
  if (forecast.thunderstormAt) {
    push({
      kind: 'thunderstorm',
      level: 'high',
      code: 'thunderstorm',
      title: 'Thunderstorm in the forecast',
      value: null,
      at: forecast.thunderstormAt,
      facts: [['Lightning', 'There is no live lightning feed; this is a forecast.']],
    });
  }
  if (forecast.visibilityMinM !== null) {
    const [moderate, severe] = SAFETY_RULES.visibilityThresholdsM;
    const metres = forecast.visibilityMinM;
    push({
      kind: 'visibility',
      level: metres < severe ? 'high' : metres < moderate ? 'moderate' : 'low',
      code: 'visibility_low',
      title: 'Poor visibility in the forecast',
      value: roundTo(metres / 1000, 1),
      at: forecast.visibilityMinAt,
      facts: [],
    });
  }
  return out;
}

// --- Community and route ----------------------------------------------------------

function communityHazards(reports: readonly CommunityReport[], now: Date): Hazard[] {
  const groups = new Map<string, CommunityReport[]>();
  for (const report of reports) {
    if (
      !COMMUNITY_HAZARD_CATEGORIES.has(report.category) ||
      Date.parse(report.expiresAt) <= now.getTime()
    ) {
      continue;
    }
    // Several people reporting one thing at one place is one hazard.
    const { latitude, longitude } = report.position;
    const key = `${report.category}.${latitude.toFixed(2)}_${longitude.toFixed(2)}`;
    groups.set(key, [...(groups.get(key) ?? []), report]);
  }
  return [...groups.entries()].slice(0, 10).map(([key, group]) => {
    const newest = group.reduce((a, b) => (a.createdAt >= b.createdAt ? a : b));
    const lastEnd = group.map((report) => report.expiresAt).reduce((a, b) => (a >= b ? a : b));
    return worded({
      id: `community.${key}`,
      family: 'community',
      code: 'community_hazard',
      hazardClass: 'community',
      // Unverified, so never louder than this, whatever it says.
      severity: 'moderate',
      title: 'Reported by fishermen',
      params: {
        category: newest.category,
        d: newest.distanceKm === null ? '?' : Math.round(newest.distanceKm),
        n: group.length,
      },
      location: { label: null, point: newest.position, coverage: 'point' },
      distanceKm: newest.distanceKm,
      source: hazardSource('saagardrishti-community', false, null),
      publishedAt: newest.createdAt,
      validFrom: newest.createdAt,
      validTo: lastEnd,
      // The reporter's own words stay on the map popup. They are untrusted
      // text, and this alert can reach a language model's brief.
      evidence: [
        {
          label: 'User-reported, not verified',
          value: `${group.length} report(s), position within about ${newest.positionPrecisionKm} km`,
          sourceId: 'saagardrishti-community',
          retrievedAt: null,
        },
      ],
      action: 'keep_lookout',
      materialKey: '',
    });
  });
}

function routeHazards(crossings: readonly string[]): Hazard[] {
  return crossings.map((name) =>
    worded({
      id: `route.${slug(name, 'area')}`,
      family: 'route',
      code: 'route_restricted',
      hazardClass: 'route',
      severity: 'moderate',
      title: 'Route crosses a restricted area',
      params: { name },
      location: { label: name, point: null, coverage: 'area' },
      distanceKm: null,
      source: hazardSource('saagardrishti-db', false, null),
      publishedAt: null,
      validFrom: null,
      validTo: null,
      evidence: [],
      action: 'replan_route',
      materialKey: '',
    }),
  );
}

// --- Everything together -------------------------------------------------------------

export interface PlaceForecast {
  forecast: SafetyForecast;
  /** The forecast model's own grid point. */
  point: GeoPoint | null;
}

/** What was retrieved. Null always means "could not be read", never "none". */
export interface GatheredEvidence {
  alerts: MarineAlert[] | null;
  /** The feed behind `alerts` was read recently, so one missing from it has ended. */
  alertsCurrent: boolean;
  bulletins: MarineBulletin[] | null;
  /** Every IMD bulletin feed was read just now, so a warning missing from them has ended. */
  bulletinsCurrent: boolean;
  /** IMD's open-sea forecast here, when it was read and is in force. */
  highSeas: HighSeasReading | null;
  /** State the boat is off, to leave out bulletins about another one. */
  coast: string | null;
  cyclones: CycloneTrack[] | null;
  here: PlaceForecast | null;
  /** `not_asked` when no fishing zone is selected. */
  destination: PlaceForecast | null | 'not_asked';
  zones: ZoneEvaluation | null;
  community: CommunityReport[] | null;
  routeCrossings: string[] | null;
}

export interface Evaluation {
  hazards: Hazard[];
  /** Families that were really read, so a hazard missing from them has ended. */
  evaluated: ReadonlySet<HazardFamily>;
  mapFeatures: SafetyMapFeature[];
}

export function evaluateEvidence(evidence: GatheredEvidence, now: Date): Evaluation {
  const hazards: Hazard[] = [];
  const evaluated = new Set<HazardFamily>();
  const add = (family: HazardFamily, found: readonly Hazard[]): void => {
    evaluated.add(family);
    hazards.push(...found.filter((hazard) => hazard.family === family));
  };

  if (evidence.alerts) {
    add('sachet', officialHazards(evidence.alerts, now));
    if (!evidence.alertsCurrent) evaluated.delete('sachet');
  }
  if (evidence.bulletins) {
    add('bulletins', bulletinHazards(evidence.bulletins, evidence.coast, now));
    if (!evidence.bulletinsCurrent) evaluated.delete('bulletins');
  }
  hazards.push(...openSeaHazards(evidence.highSeas));
  if (evidence.cyclones) add('cyclones', cycloneHazards(evidence.cyclones));

  const { here, destination } = evidence;
  if (here) {
    const found = forecastHazards(here.forecast, here.point, false);
    if (here.forecast.waves.maxM !== null) add('waves', found);
    if (here.forecast.wind.maxKmh !== null) add('weather', found);
  }
  if (destination === 'not_asked') {
    evaluated.add('destination_waves').add('destination_weather');
  } else if (destination) {
    const found = forecastHazards(destination.forecast, destination.point, true);
    if (destination.forecast.waves.maxM !== null) add('destination_waves', found);
    if (destination.forecast.wind.maxKmh !== null) add('destination_weather', found);
  }

  if (evidence.zones) add('zones', evidence.zones.hazards);
  if (evidence.community) add('community', communityHazards(evidence.community, now));
  if (evidence.routeCrossings) add('route', routeHazards(evidence.routeCrossings));

  return { hazards, evaluated, mapFeatures: mapFeaturesFor(hazards, evidence.alerts ?? []) };
}

function onEarth(point: GeoPoint | null): GeoPoint | null {
  return point && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180 ? point : null;
}

/**
 * What may be drawn. A shape only where the issuer published one; a forecast
 * is a point, because nobody published an area for it. Community reports are
 * drawn by the existing community layer.
 */
function mapFeaturesFor(
  hazards: readonly Hazard[],
  alerts: readonly MarineAlert[],
): SafetyMapFeature[] {
  const polygons = new Map(
    alerts.map((alert) => [
      `official.${alert.id}`,
      alert.polygons ?? (alert.polygon ? [alert.polygon] : []),
    ]),
  );
  const features: SafetyMapFeature[] = [];
  let forecastDrawn = false;

  for (const hazard of hazards) {
    const point = onEarth(hazard.location.point);
    const base = { alertId: hazard.id, severity: hazard.severity, point, ring: null };
    const rings = (polygons.get(hazard.id) ?? []).filter((ring) => ring.length >= 3);
    if (rings.length > 0) {
      for (const ring of rings) features.push({ ...base, kind: 'official_area', ring });
      continue;
    }
    if (!point) continue;
    if (hazard.family === 'sachet') {
      features.push({ ...base, kind: 'official_point' });
    } else if (hazard.family === 'cyclones') {
      features.push({ ...base, kind: 'cyclone' });
    } else if (hazard.family === 'zones') {
      features.push({ ...base, kind: 'boundary_point' });
    } else if (hazard.hazardClass === 'forecast') {
      // Waves, swell and wind share one grid point; one marker is enough.
      const here = hazard.family === 'waves' || hazard.family === 'weather';
      if (here && forecastDrawn) continue;
      forecastDrawn ||= here;
      features.push({ ...base, kind: 'forecast_point' });
    }
  }
  return features;
}
