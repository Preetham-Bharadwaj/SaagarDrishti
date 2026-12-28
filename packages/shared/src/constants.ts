import type { BoundingBox, GeoPoint } from './geo';

/** Rough bounding box of the Indian mainland + island territories. */
export const INDIA_BBOX: BoundingBox = [68.0, 6.0, 97.5, 37.5];

/** Centred on the peninsula so both coastlines are visible. */
export const DEFAULT_MAP_CENTER: GeoPoint = { latitude: 15.3, longitude: 78.0 };
export const DEFAULT_MAP_ZOOM = 5;

export const DEFAULT_SEARCH_RADIUS_KM = 100;
export const MAX_SEARCH_RADIUS_KM = 500;

export const MAX_MESSAGE_LENGTH = 2000;

/** Longest voyage the Route Agent will plan, in km. */
export const MAX_ROUTE_DISTANCE_KM = 400;
/** Assumed cruising speed of a mechanised fishing boat. */
export const DEFAULT_VESSEL_SPEED_KMH = 15;

/**
 * Sea-state thresholds, in metres of significant wave height.
 * Aligned with the Douglas sea-state scale, which INCOIS Ocean State Forecast
 * bulletins also use when describing conditions as slight / moderate / rough.
 */
export const WAVE_THRESHOLDS_M = {
  slight: 1.25,
  moderate: 2.5,
  rough: 4.0,
} as const;

/**
 * Wind thresholds in km/h. IMD issues fishermen warnings around 40-50 km/h
 * and squally-weather warnings above that; gale force begins near 62 km/h.
 */
export const WIND_THRESHOLDS_KMH = {
  fresh: 30,
  strong: 45,
  gale: 62,
} as const;

/** Distance from a zone boundary at which the user is warned, in km. */
export const ZONE_PROXIMITY_WARNING_KM = 20;

/** Languages the response layer targets. Detection may return others. */
export const SUPPORTED_LOCALES = [
  { code: 'en', label: 'English', endonym: 'English' },
  { code: 'hi', label: 'Hindi', endonym: 'हिन्दी' },
  { code: 'bn', label: 'Bengali', endonym: 'বাংলা' },
  { code: 'ta', label: 'Tamil', endonym: 'தமிழ்' },
  { code: 'te', label: 'Telugu', endonym: 'తెలుగు' },
  { code: 'ml', label: 'Malayalam', endonym: 'മലയാളം' },
  { code: 'kn', label: 'Kannada', endonym: 'ಕನ್ನಡ' },
  { code: 'mr', label: 'Marathi', endonym: 'मराठी' },
  { code: 'gu', label: 'Gujarati', endonym: 'ગુજરાતી' },
  { code: 'or', label: 'Odia', endonym: 'ଓଡ଼ିଆ' },
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number]['code'];

/** Single source of truth for API paths, imported by the web client. */
export const API_ROUTES = {
  health: '/health',

  familyReady: '/api/v1/family/ready',
  familyTrips: '/api/v1/family/trips',
  familyView: '/api/v1/family/view',
  familyHome: '/api/v1/family/home',
  familyLater: '/api/v1/family/later',
  familyPlace: '/api/v1/family/place',
  familyAnswer: '/api/v1/family/answer',
  familyRecord: '/api/v1/family/record',
  familyEnd: '/api/v1/family/end',

  authOptions: '/api/v1/auth/options',
  authRegister: '/api/v1/auth/register',
  authLogin: '/api/v1/auth/login',
  authLogout: '/api/v1/auth/logout',
  authGoogle: '/api/v1/auth/google',
  authVerifyEmail: '/api/v1/auth/verify-email',
  authResendVerification: '/api/v1/auth/resend-verification',
  authForgotPassword: '/api/v1/auth/forgot-password',
  authResetPassword: '/api/v1/auth/reset-password',
  authMe: '/api/v1/auth/me',
  authMeLocale: '/api/v1/auth/me/locale',

  sessions: '/api/v1/chat/sessions',
  session: (id: string) => `/api/v1/chat/sessions/${id}`,
  sessionMessages: (id: string) => `/api/v1/chat/sessions/${id}/messages`,
  messages: '/api/v1/chat/messages',

  features: '/api/v1/geo/features',
  nearbyFeatures: '/api/v1/geo/features/nearby',
  places: '/api/v1/geo/places',
  zones: '/api/v1/geo/zones',
  geofence: '/api/v1/geo/geofence',
  geoDatasets: '/api/v1/geo/datasets',

  alerts: '/api/v1/alerts',
  alertsNearby: '/api/v1/alerts/nearby',
  alertsRefresh: '/api/v1/alerts/refresh',

  pfz: '/api/v1/marine/pfz',
  forecast: '/api/v1/marine/forecast',
  ocean: '/api/v1/marine/ocean',
  marineField: '/api/v1/marine/field',
  marineWind: '/api/v1/marine/wind',

  route: '/api/v1/route/plan',

  communityReports: '/api/v1/community/reports',
  communityReport: (id: string) => `/api/v1/community/reports/${id}`,
  communityReportsNearby: '/api/v1/community/reports/nearby',
  communitySharing: '/api/v1/community/sharing',
  communitySharingLocation: '/api/v1/community/sharing/location',
  communityActivityNearby: '/api/v1/community/activity/nearby',
  communitySummary: '/api/v1/community/summary',

  safetyCheck: '/api/v1/safety/check',
  safetyStatus: (monitorId: string) => `/api/v1/safety/monitors/${monitorId}`,
  safetyAlerts: (monitorId: string) => `/api/v1/safety/monitors/${monitorId}/alerts`,
  safetyAcknowledge: (monitorId: string, alertId: string) =>
    `/api/v1/safety/monitors/${monitorId}/alerts/${encodeURIComponent(alertId)}/acknowledge`,

  /** Served by a development API only; production has no such path. */
  geofenceSimulation: '/api/v1/simulation/geofence',
  zoneSimulation: '/api/v1/simulation/zones',

  dashboard: '/api/v1/dashboard',
  sourceHealth: '/api/v1/dashboard/sources',
  providers: '/api/v1/dashboard/providers',
} as const;

/** Safety text the UI must show wherever a route or go/no-go reading appears. */
export const SAFETY_DISCLAIMER =
  'Advice only, not a navigation system. Check the official INCOIS and IMD bulletins ' +
  'and ask your harbour before you go.';
