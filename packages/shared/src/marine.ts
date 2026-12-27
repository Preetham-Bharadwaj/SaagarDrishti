import type { ZoneActivity } from './zoneActivity';
import type { PfzRestriction } from './geofence';
import type { GeoPoint, Position } from './geo';
import type { RiskLevel } from './risk';

// --- Weather / marine conditions -------------------------------------------

export interface MarineHour {
  /** ISO timestamp. */
  time: string;
  waveHeightM: number | null;
  waveDirectionDeg: number | null;
  wavePeriodS: number | null;
  windWaveHeightM: number | null;
  swellWaveHeightM: number | null;
  /** Seconds between swell crests. Absent on forecasts cached before it was read. */
  swellPeriodS?: number | null;
  seaSurfaceTemperatureC: number | null;
  currentVelocityKmh: number | null;
  currentDirectionDeg: number | null;
}

export interface WeatherHour {
  time: string;
  temperatureC: number | null;
  windSpeedKmh: number | null;
  windGustKmh: number | null;
  windDirectionDeg: number | null;
  precipitationMm: number | null;
  visibilityM: number | null;
  weatherCode: number | null;
}

export interface MarineForecast {
  location: GeoPoint;
  timezone: string;
  hours: MarineHour[];
  /** Aggregates over the requested window, for quick summaries. */
  summary: {
    maxWaveHeightM: number | null;
    maxSwellHeightM: number | null;
    meanSeaSurfaceTemperatureC: number | null;
  };
}

export interface WeatherForecast {
  /** Who gave it. Absent: Open-Meteo, the first choice. */
  sourceId?: string;
  /** When the gusts were read, if that was in an earlier forecast than the newest. */
  gustsReadAt?: string;
  location: GeoPoint;
  timezone: string;
  hours: WeatherHour[];
  summary: {
    maxWindSpeedKmh: number | null;
    maxWindGustKmh: number | null;
    totalPrecipitationMm: number | null;
    minVisibilityM: number | null;
  };
}

// --- Cyclones (IMD) ---------------------------------------------------------

/**
 * A wind as the issuer gave it. Agencies average over different times (JTWC one
 * minute, IMD three), so one is never turned into the other: it is shown as given.
 */
export interface IssuedWind {
  /** The value, or the lower end of a range ("60-70 km/h" gives 60). */
  value: number;
  /** The upper end of a range, when one was given. */
  upTo?: number | null;
  gust?: number | null;
  unit: 'kt' | 'km/h';
  /** Minutes the wind is averaged over: JTWC 1, IMD 3. Null when not stated. */
  averagingMinutes: number | null;
}

export interface CycloneFix {
  name: string;
  observedAt: string | null;
  position: GeoPoint;
  category: string;
  /** IMD's own sustained wind in km/h. Never filled from another agency's figure. */
  meanWindKmh: number | null;
  /** The wind in the issuer's own terms, when the issuer gave one. */
  wind?: IssuedWind | null;
}

/** One agency's report of a storm, kept when reports are merged. */
export interface CycloneReport {
  sourceId: string;
  /** Who first issued it: JTWC's figures stay JTWC's when GDACS or NASA pass them on. */
  issuedBy: string;
  issuedAt: string | null;
  position: GeoPoint | null;
}

export interface CycloneTrack {
  name: string;
  observed: CycloneFix[];
  forecast: CycloneFix[];
  /** Distance from the user's position to the nearest fix, when a position is known. */
  nearestDistanceKm: number | null;
  /** Which feed reported it ('imd-cyclone', or 'gdacs-cyclone' as fallback). */
  sourceId?: string;
  /** The issuer's own identifier, such as JTWC's "06B". */
  stormId?: string | null;
  /** When the report it comes from was issued. */
  issuedAt?: string | null;
  /** Who first issued it, when that is not who served it. */
  issuedBy?: string | null;
  /** Movement over the past hours, as reported. */
  movement?: { towardDeg: number; speed: number; unit: 'kt' | 'km/h' } | null;
  /** The issuer's own statement of how well the centre is placed, in km. */
  positionAccuracyKm?: number | null;
  /** Every report that was merged into this one, the deciding one first. */
  reportedBy?: CycloneReport[];
  /** How far apart the reports' latest positions are, when more than one gave one. */
  spreadKm?: number | null;
}

// --- IMD tropical weather outlook ------------------------------------------

/** IMD's own bands. NIL 0 %, LOW 1-33 %, MOD 34-67 %, HIGH 68-100 %. */
export type GenesisChance = 'nil' | 'low' | 'moderate' | 'high';

export interface GenesisPeriod {
  from: string;
  to: string;
  /** Null for "-": IMD's sign that a depression has already formed. */
  chance: GenesisChance | null;
}

/** The two seas IMD's tropical outlook is written for. */
export type SeaBasin = 'bay_of_bengal' | 'arabian_sea';
/** What a whole-sea question is about: one sea, or both of them. */
export type SeaScope = SeaBasin | 'both';

/**
 * A box to frame each sea on the map, in degrees. Only for where the map looks:
 * never drawn, and never a boundary (IHO's limits are not straight lines).
 */
export const SEA_FRAMES: Readonly<
  Record<SeaScope, { south: number; west: number; north: number; east: number }>
> = {
  bay_of_bengal: { south: 4, west: 78, north: 23, east: 95 },
  arabian_sea: { south: 4, west: 56, north: 25.5, east: 77.5 },
  both: { south: 4, west: 56, north: 25.5, east: 95 },
};

/** The sea a point is over, by the longitude of Kanyakumari. Rough, and only for wording. */
export const seaOfPoint = (point: { longitude: number }): SeaBasin =>
  point.longitude < 77.4 ? 'arabian_sea' : 'bay_of_bengal';

/** The seas a scope stands for. */
export const seasIn = (scope: SeaScope): SeaBasin[] =>
  scope === 'both' ? ['bay_of_bengal', 'arabian_sea'] : [scope];

export interface OutlookBasin {
  basin: SeaBasin;
  /** IMD's own sentences about systems there, shortened, or null when it names none. */
  systems: string | null;
  /** The strongest system it names now: "low pressure area", "depression"... */
  strongest: string | null;
  /** Chance of a depression forming, by day, as issued. */
  genesis: GenesisPeriod[];
}

/**
 * IMD's Tropical Weather Outlook for the North Indian Ocean (WTIN20 DEMS), as
 * relayed by the US National Weather Service. An outlook, not a warning: it
 * never stands for the coastal bulletin or a port warning.
 */
export interface TropicalOutlook {
  id: string;
  issuedBy: string;
  issuedAt: string;
  /** The observation time it is based on. Its days are counted from this. */
  basedOn: string;
  /** Our own limit for using it at all: 36 hours after issue. */
  usableUntil: string;
  basins: OutlookBasin[];
  /** The wind and sea warnings as issued, shortened. */
  windWarning: string | null;
  seaWarning: string | null;
}

// --- Official bulletins (IMD) ----------------------------------------------

export interface MarineBulletin {
  id: string;
  kind: 'sea_area' | 'coastal' | 'port';
  issuedBy: string;
  validFrom: string | null;
  validity: string | null;
  area: string | null;
  warning: string | null;
  wind: string | null;
  seaCondition: string | null;
  weather: string | null;
  visibility: string | null;
  /** When IMD last changed it, as IMD writes it. The newer of two copies is kept. */
  updatedAt?: string | null;
}

/** One sea area's forecast in the high-seas bulletin, in the issuer's own words. */
export interface HighSeasArea {
  code: 'ARB A1' | 'ARB A2' | 'BOB A3' | 'BOB A4';
  validFrom: string;
  validTo: string;
  wind: string;
  waveHeight: string;
  weather: string;
  visibility: string;
}

/**
 * IMD's forecast for ships on the open sea (METAREA VIII North).
 *
 * A type of its own, and not a `MarineBulletin`, so that it can never be
 * counted as the coastal bulletin or the port warning: it may add a warning,
 * and it never takes away the need for either of them.
 */
export interface HighSeasBulletin {
  /** The message's own heading, e.g. "FQIN01 DEMS 191200". */
  id: string;
  number: string | null;
  issuedBy: string;
  /** Null when the bulletin does not say, as some do not. Its validity it always gives. */
  issuedAt: string | null;
  validFrom: string;
  validTo: string;
  /** The storm warning as issued. Null when the bulletin says "NIL". */
  stormWarning: string | null;
  areas: HighSeasArea[];
}

/** What the high-seas bulletin says where the boat is, while it is in force. */
export interface HighSeasReading {
  bulletinId: string;
  issuedAt: string | null;
  validTo: string;
  /** Null when this area's own lines could not be read. */
  area: HighSeasArea | null;
  /** Set only when the warning may concern this side of India. */
  stormWarning: string | null;
}

// --- PFZ (INCOIS) -----------------------------------------------------------

export interface PfzAdvisory {
  id: string;
  /** Advisory date as published by INCOIS, if derivable. */
  advisoryDate: string | null;
  /** Validity as INCOIS states it. Null or absent when it states none. */
  validFrom?: string | null;
  validTo?: string | null;
  /** The fishing time this advisory was checked for, set by the PFZ agent. */
  checkedFor?: { from: string; to: string };
  /** PFZ line geometry: INCOIS publishes these as multi-line strings. */
  lines: Position[][];
  /** Representative point used for distance calculations. */
  nearestPoint: GeoPoint | null;
  /** In a straight line. Never a distance to sail, nor a source of hours or fuel. */
  distanceKm: number | null;
  /**
   * Set only when land lies in the straight line to this zone: the shortest
   * way around it by sea, or null when there is none within reach. Absent when
   * nothing is in the way, or when it was not looked at.
   */
  seaDistanceKm?: number | null;
  bearingDeg: number | null;
  description: string | null;
  /**
   * Set when any part of this advisory's published line touches an area that
   * is closed or whose rules are not known, or comes close to a maritime
   * boundary, or lies beyond one. Null when no concern was found. Never guessed: this
   * only ever reflects a real PostGIS containment/distance check.
   */
  geofenceWarning: string | null;
  /** The same concern as data, so that it can be said in the user's own language. */
  restriction?: PfzRestriction;
  /** Conditions at the zone itself, when an answer compared zones. */
  conditions?: ZoneConditions;
  /** What fishermen share about this zone beside the others. Never part of its safety. */
  activity?: ZoneActivity;
  /**
   * The number this zone had in the list the fisherman was shown. Kept while the
   * talk is about that list, so that "the second one" stays the second one.
   */
  shownAs?: number;
}

/** Forecast for a fishing zone's own water, not for where the user is. */
export interface ZoneConditions {
  windowLabel: string;
  maxWaveHeightM: number | null;
  maxWindKmh: number | null;
  /** Worst of waves and wind; `unknown` when neither could be read. */
  level: RiskLevel;
  /** Headline of an official alert whose area covers the zone. */
  officialWarning: string | null;
  /** False when the alerts could not be read in full, so null says nothing. */
  warningsChecked: boolean;
}

// --- Ocean fields (sampled overlays) ---------------------------------------

/** One sampled sea point for the map overlays. Every value is nullable: the
 * source genuinely returns null where a model does not cover the point. */
export interface OceanFieldPoint {
  point: GeoPoint;
  /** Sea surface temperature, °C. */
  sstC: number | null;
  /** Surface current speed, km/h. */
  currentKmh: number | null;
  /** Surface current heading, degrees (direction the current flows toward). */
  currentDirectionDeg: number | null;
  /** Significant wave height, m. */
  waveHeightM: number | null;
  /** Satellite chlorophyll-a near the point, mg/m³. Absent when not looked for. */
  chlorophyllMgM3?: number | null;
}

/** A coarse grid of sampled sea points around a centre, for map overlays. */
export interface OceanField {
  center: GeoPoint;
  radiusKm: number;
  /** ISO timestamp the field was sampled. */
  generatedAt: string;
  /** The forecast hour the figures are for. Null when nothing was read. */
  forecastFor?: string | null;
  points: OceanFieldPoint[];
  /** Sea points asked about that could not be read: a gap, never a calm sea. */
  unread?: GeoPoint[];
  /** The satellite images the chlorophyll figures come from. */
  chlorophyllFrom?: SatellitePeriod;
  /** The satellite server did not answer, as in `OceanSnapshot`. */
  chlorophyllUnread?: boolean;
}

/** One forecast point of a `WindField`. */
export interface WindCell {
  speedKmh: number;
  gustKmh: number | null;
  /** Where the wind comes FROM, degrees, as weather services state it. */
  directionDeg: number;
}

/**
 * Forecast wind on a regular grid around one place, for the map. Every cell is
 * its own Open-Meteo forecast point; null where that point could not be read.
 * Rows run south to north, columns west to east. Nothing is known outside it.
 */
export interface WindField {
  south: number;
  west: number;
  stepDeg: number;
  rows: number;
  cols: number;
  /** The forecast hour the figures are for. Null when nothing was read. */
  forecastFor: string | null;
  /** Row by row from the south-west corner; `rows * cols` long. */
  cells: Array<WindCell | null>;
}

/** The days a satellite value is taken from. These are past images, not "now". */
export interface SatellitePeriod {
  from: string;
  to: string;
  /** Images that had any clear water in them. */
  images: number;
}

/** One measurement now, against the same weeks of earlier years. */
export interface OceanComparison {
  measure: 'chlorophyll' | 'sst';
  unit: 'mg/m³' | '°C';
  current: SatellitePeriod & { value: number };
  /** Years that could not be read are left out. */
  past: Array<{ year: number; value: number }>;
}

// --- Tide --------------------------------------------------------------------

export interface TideEvent {
  /** ISO timestamp. */
  time: string;
  heightM: number;
}

/**
 * High and low water from a sea-level model. An estimate, never an official
 * tide table: the API and every screen have to say so.
 */
export interface TideReading {
  location: GeoPoint;
  status: 'live' | 'unavailable';
  /** Every turn of the tide in the forecast. Heights are above mean sea level. */
  events: Array<TideEvent & { kind: 'high' | 'low' }>;
  nextHigh: TideEvent | null;
  nextLow: TideEvent | null;
  /** Always present: what the figures are, or why there are none. */
  note: string;
}

// --- Ocean data -------------------------------------------------------------

export interface OceanSnapshot {
  location: GeoPoint;
  seaSurfaceTemperatureC: number | null;
  /** mg/m^3. Null whenever no ocean-colour source could be read. */
  chlorophyllMgM3: number | null;
  /** The images that value comes from, when the source says. */
  chlorophyllFrom?: SatellitePeriod | null;
  /** The satellite server did not answer. Absent, a missing value is cloud, land or not asked. */
  chlorophyllUnread?: boolean;
  /** Change in SST over the recent window, a crude front indicator. */
  sstGradientCPerDeg: number | null;
  /** Plain-language reading of productivity, never stated more precisely than the data allows. */
  interpretation: string;
}
