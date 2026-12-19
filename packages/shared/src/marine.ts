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

export interface CycloneFix {
  name: string;
  observedAt: string | null;
  position: GeoPoint;
  category: string;
  meanWindKmh: number | null;
}

export interface CycloneTrack {
  name: string;
  observed: CycloneFix[];
  forecast: CycloneFix[];
  /** Distance from the user's position to the nearest fix, when a position is known. */
  nearestDistanceKm: number | null;
  /** Which feed reported it ('imd-cyclone', or 'gdacs-cyclone' as fallback). */
  sourceId?: string;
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
  distanceKm: number | null;
  bearingDeg: number | null;
  description: string | null;
  /**
   * Set when this advisory's own point falls inside a restricted area or
   * marine protected area, or close to a maritime boundary — computed by
   * checking the advisory's point against the same geofence used for the
   * user's own position. Null when no concern was found. Never guessed: this
   * only ever reflects a real PostGIS containment/distance check.
   */
  geofenceWarning: string | null;
  /** Conditions at the zone itself, when an answer compared zones. */
  conditions?: ZoneConditions;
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
  points: OceanFieldPoint[];
  /** The satellite images the chlorophyll figures come from. */
  chlorophyllFrom?: SatellitePeriod;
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
  /** Change in SST over the recent window, a crude front indicator. */
  sstGradientCPerDeg: number | null;
  /** Plain-language reading of productivity, never stated more precisely than the data allows. */
  interpretation: string;
}
