import {
  API_ROUTES,
  type AlertFeedReport,
  type ApiErrorBody,
  type ChatMessage,
  type ChatStreamEvent,
  type ChatSession,
  type CoastalFeature,
  type CoastalFeatureCollection,
  type CommunityEvidence,
  type CommunityReport,
  type CommunityReportCategory,
  type LocationShareStatus,
  type SharedActivityCell,
  type DashboardSummary,
  type DataClass,
  type FamilyTrip,
  type FamilyTripKeys,
  type ForecastRecord,
  type ProvidersResponse,
  type GeofenceReport,
  type GeofenceSimulation,
  type GeoPoint,
  type HealthResponse,
  type MarineAlert,
  type MarineForecast,
  type OceanField,
  type PfzAdvisory,
  type PfzAvailability,
  type ProgressStep,
  type SeaReading,
  type TurnFinding,
  type PlaceSearchResult,
  type RoutePlanResponse,
  type RouteRequest,
  type SafetyAlert,
  type SafetyCheckRequest,
  type SafetyCheckResult,
  type SendMessageRequest,
  type SendMessageResponse,
  type SimulationClearance,
  type SimulationGpsAccuracy,
  type SimulationScenarioId,
  type ZoneScenarioId,
  type ZoneSimulation,
  type SourceRef,
  type WeatherForecast,
  type WindField,
  type ZoneRule,
  type SeaAnswer,
} from '@saagardrishti/shared';

import { reportReach } from './reach';

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(
  /\/+$/,
  '',
);

/** An error carrying the API's machine-readable code, when there is one. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

/** The request never got an answer: no network, or nothing at the other end of it. */
export const isUnreachable = (error: unknown): boolean =>
  error instanceof TypeError || (error instanceof ApiRequestError && error.status === 0);

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return false;
  }
  const { error } = value as { error: unknown };
  return (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof (error as { message: unknown }).message === 'string'
  );
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  accept?: string;
  /** Used instead of the stored token, for a request made while signing out. */
  token?: string;
}

/**
 * The session token, held in module scope and mirrored to localStorage.
 *
 * localStorage is readable by any script on this origin, so a cross-site
 * scripting bug would expose the token. The safer arrangement is an
 * httpOnly cookie, which needs the API and the web app to share a site. This
 * project deploys them to different hosts (Render and Vercel), so the token
 * lives here instead, with a short expiry.
 */
const TOKEN_KEY = 'saagardrishti.token';
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Private browsing can refuse storage; the in-memory token still works
    // for this tab.
  }
}

export function loadAuthToken(): string | null {
  if (authToken) {
    return authToken;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    authToken = window.localStorage.getItem(TOKEN_KEY);
  } catch {
    authToken = null;
  }
  return authToken;
}

/** Sends the request, turning an unreachable API into one readable error. */
async function send(path: string, options: RequestOptions): Promise<Response> {
  const { method = 'GET', body, signal, accept } = options;
  try {
    const token = options.token ?? loadAuthToken();
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (accept) {
      headers.Accept = accept;
    }

    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      ...(signal ? { signal } : {}),
      cache: 'no-store',
      // Carries the HttpOnly cookie that makes a signed-out chat this
      // browser's own. Scripts, ours included, cannot read it.
      credentials: 'include',
    });
    reportReach(true);
    return response;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    reportReach(false);
    throw new ApiRequestError(
      `Cannot reach the API at ${API_BASE_URL}. Is it running?`,
      0,
      'NETWORK_ERROR',
    );
  }
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return readBody<T>(await send(path, options));
}

async function readBody<T>(response: Response): Promise<T> {
  const text = await response.text();
  const payload: unknown = text.length > 0 ? safeJsonParse(text) : null;

  if (!response.ok) {
    if (isApiErrorBody(payload)) {
      throw new ApiRequestError(payload.error.message, response.status, payload.error.code);
    }
    throw new ApiRequestError(
      `Request failed with status ${response.status}`,
      response.status,
      'UNKNOWN',
    );
  }

  return payload as T;
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return request<HealthResponse>(API_ROUTES.health, { ...(signal ? { signal } : {}) });
}

export async function createSession(signal?: AbortSignal): Promise<ChatSession> {
  const result = await request<{ session: ChatSession }>(API_ROUTES.sessions, {
    method: 'POST',
    body: {},
    ...(signal ? { signal } : {}),
  });
  return result.session;
}

export async function listMessages(
  sessionId: string,
  signal?: AbortSignal,
): Promise<ChatMessage[]> {
  const result = await request<{ messages: ChatMessage[] }>(API_ROUTES.sessionMessages(sessionId), {
    ...(signal ? { signal } : {}),
  });
  return result.messages;
}

export function createSessionWithLocale(
  locale: string,
  signal?: AbortSignal,
): Promise<{ session: ChatSession }> {
  return request<{ session: ChatSession }>(API_ROUTES.sessions, {
    method: 'POST',
    body: { locale },
    ...(signal ? { signal } : {}),
  });
}

/**
 * Sends a question and reports each step as the API starts it.
 *
 * The reply is one JSON object per line. An API that answers with plain JSON
 * (an error, or an older deployment) is read as before.
 */
export async function sendMessage(
  input: SendMessageRequest,
  onProgress?: (step: ProgressStep) => void,
  {
    signal,
    onReading,
    onFound,
  }: {
    signal?: AbortSignal;
    onReading?: (reading: SeaReading) => void;
    onFound?: (found: TurnFinding) => void;
  } = {},
): Promise<SendMessageResponse> {
  const response = await send(API_ROUTES.messages, {
    method: 'POST',
    body: input,
    ...(signal ? { signal } : {}),
    accept: 'application/x-ndjson, application/json',
  });
  const streamed = response.headers.get('content-type')?.includes('ndjson') ?? false;
  if (!streamed || !response.body) {
    return readBody<SendMessageResponse>(response);
  }

  let result: SendMessageResponse | null = null;
  const handle = (line: string): void => {
    if (line.trim().length === 0) {
      return;
    }
    const event = safeJsonParse(line) as ChatStreamEvent<SendMessageResponse> | null;
    if (event?.type === 'progress') {
      onProgress?.(event.step);
    } else if (event?.type === 'reading') {
      onReading?.(event.reading);
    } else if (event?.type === 'found') {
      onFound?.(event.found);
    } else if (event?.type === 'result') {
      result = event.result;
    } else if (event?.type === 'error') {
      throw new ApiRequestError(event.error.message, 500, event.error.code);
    }
  };

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffered += value;
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      lines.forEach(handle);
    }
    handle(buffered);
  } catch (error) {
    if (error instanceof ApiRequestError || signal?.aborted) {
      throw error;
    }
    throw new ApiRequestError(
      'The connection dropped before the answer arrived.',
      0,
      'NETWORK_ERROR',
    );
  }
  if (!result) {
    throw new ApiRequestError(
      'The connection dropped before the answer arrived.',
      0,
      'NETWORK_ERROR',
    );
  }
  return result;
}

export async function listFeatures(signal?: AbortSignal): Promise<CoastalFeature[]> {
  const result = await request<CoastalFeatureCollection>(API_ROUTES.features, {
    ...(signal ? { signal } : {}),
  });
  return result.features;
}

export async function listNearbyFeatures(
  input: { origin: GeoPoint; radiusKm: number },
  signal?: AbortSignal,
): Promise<CoastalFeature[]> {
  const params = new URLSearchParams({
    lat: String(input.origin.latitude),
    lon: String(input.origin.longitude),
    radiusKm: String(input.radiusKm),
  });
  const result = await request<CoastalFeatureCollection>(
    `${API_ROUTES.nearbyFeatures}?${params.toString()}`,
    { ...(signal ? { signal } : {}) },
  );
  return result.features;
}

// --- Phase 3-5 endpoints ----------------------------------------------------

export interface ZoneGeometry {
  id: string;
  name: string;
  kind: string;
  official: boolean;
  /** Outlines of an area; empty for a line. */
  rings: number[][][];
  /** The line itself, as published. Never closed and never filled. */
  paths: number[][][];
  /** Whose work it is: see `DATA_CLASSES`. */
  dataClass: DataClass;
  neighbour: string | null;
  fishing: ZoneRule | null;
  transit: ZoneRule | null;
  authority: string | null;
  source: string | null;
  sourceUrl: string | null;
  validFrom: string | null;
  validTo: string | null;
}

export async function listZones(signal?: AbortSignal): Promise<ZoneGeometry[]> {
  const result = await request<{ zones: ZoneGeometry[] }>(API_ROUTES.zones, {
    ...(signal ? { signal } : {}),
  });
  // An API from before the boundary lines sends outlines only.
  return result.zones.map((zone) => ({
    ...zone,
    rings: zone.rings ?? [],
    paths: zone.paths ?? [],
  }));
}

export function checkGeofence(origin: GeoPoint, signal?: AbortSignal): Promise<GeofenceReport> {
  const params = new URLSearchParams({
    lat: String(origin.latitude),
    lon: String(origin.longitude),
  });
  return request<GeofenceReport>(`${API_ROUTES.geofence}?${params.toString()}`, {
    ...(signal ? { signal } : {}),
  });
}

export interface AlertList {
  alerts: MarineAlert[];
  /** Whether the official feed was read recently; an empty list alone proves nothing. */
  feed: AlertFeedReport;
}

export function listAlerts(signal?: AbortSignal): Promise<AlertList> {
  return request<AlertList>(API_ROUTES.alerts, { ...(signal ? { signal } : {}) });
}

export function listAlertsNear(
  origin: GeoPoint,
  radiusKm = 250,
  signal?: AbortSignal,
): Promise<AlertList> {
  const params = new URLSearchParams({
    lat: String(origin.latitude),
    lon: String(origin.longitude),
    radiusKm: String(radiusKm),
  });
  return request<AlertList>(`${API_ROUTES.alertsNearby}?${params.toString()}`, {
    ...(signal ? { signal } : {}),
  });
}

export interface PfzResponse {
  advisories: PfzAdvisory[];
  source: SourceRef;
  availability: PfzAvailability;
}

export function listPfz(origin: GeoPoint | null, signal?: AbortSignal): Promise<PfzResponse> {
  const params = new URLSearchParams();
  if (origin) {
    params.set('lat', String(origin.latitude));
    params.set('lon', String(origin.longitude));
  }
  const suffix = params.toString();
  return request<PfzResponse>(suffix.length > 0 ? `${API_ROUTES.pfz}?${suffix}` : API_ROUTES.pfz, {
    ...(signal ? { signal } : {}),
  });
}

export async function planRoute(
  input: RouteRequest,
  signal?: AbortSignal,
): Promise<RoutePlanResponse> {
  return request<RoutePlanResponse>(API_ROUTES.route, {
    method: 'POST',
    body: input,
    ...(signal ? { signal } : {}),
  });
}

export interface ForecastResult {
  marine: MarineForecast | null;
  weather: WeatherForecast | null;
  sources: SourceRef[];
}

export function getForecast(
  origin: GeoPoint,
  days = 3,
  signal?: AbortSignal,
): Promise<ForecastResult> {
  const params = new URLSearchParams({
    lat: String(origin.latitude),
    lon: String(origin.longitude),
    days: String(days),
  });
  return request<ForecastResult>(`${API_ROUTES.forecast}?${params.toString()}`, {
    ...(signal ? { signal } : {}),
  });
}

export function getOceanField(
  origin: GeoPoint,
  radiusKm = 80,
  signal?: AbortSignal,
  /** The hour that was asked about. Null is now. */
  at: string | null = null,
): Promise<OceanField> {
  const params = new URLSearchParams({
    lat: String(origin.latitude),
    lon: String(origin.longitude),
    radiusKm: String(radiusKm),
    ...(at ? { at } : {}),
  });
  return request<OceanField>(`${API_ROUTES.marineField}?${params.toString()}`, {
    ...(signal ? { signal } : {}),
  });
}

/** Forecast wind on a grid around a place, for the map. */
export function getWindField(
  origin: GeoPoint,
  signal?: AbortSignal,
  at: string | null = null,
): Promise<WindField> {
  const params = new URLSearchParams({
    lat: String(origin.latitude),
    lon: String(origin.longitude),
    ...(at ? { at } : {}),
  });
  return request<WindField>(`${API_ROUTES.marineWind}?${params.toString()}`, {
    ...(signal ? { signal } : {}),
  });
}

export function getDashboard(signal?: AbortSignal): Promise<DashboardSummary> {
  return request<DashboardSummary>(API_ROUTES.dashboard, { ...(signal ? { signal } : {}) });
}

/** What each provider answers for, and how it last did. */
export function getProviders(signal?: AbortSignal): Promise<ProvidersResponse> {
  return request<ProvidersResponse>(API_ROUTES.providers, { ...(signal ? { signal } : {}) });
}

export interface HistoryEntry {
  id: string;
  title: string;
  locale: string;
  updatedAt: string;
  messageCount: number;
  agentRuns: number;
  failures: number;
}

export async function getHistory(signal?: AbortSignal): Promise<HistoryEntry[]> {
  const result = await request<{ sessions: HistoryEntry[] }>(`${API_ROUTES.dashboard}/history`, {
    ...(signal ? { signal } : {}),
  });
  return result.sessions;
}

// --- Authentication ---------------------------------------------------------

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  locale: string;
  createdAt: string;
  lastLoginAt: string | null;
}

interface AuthResponse {
  user: AuthUser;
  token: string;
  expiresIn: string;
}

export interface AuthOptions {
  /** Public OAuth client id; null when Google sign-in is not set up. */
  googleClientId: string | null;
  /** False when the server cannot send email, so password sign-up is off. */
  emailSignup: boolean;
}

export function fetchAuthOptions(): Promise<AuthOptions> {
  return request<AuthOptions>(API_ROUTES.authOptions);
}

/** Starts a sign-up. No account exists until the emailed link is opened. */
export async function register(input: {
  email: string;
  password: string;
  displayName: string;
  locale?: string;
}): Promise<void> {
  await request(API_ROUTES.authRegister, { method: 'POST', body: input });
}

async function signedIn(path: string, body: unknown): Promise<AuthUser> {
  const result = await request<AuthResponse>(path, { method: 'POST', body });
  setAuthToken(result.token);
  return result.user;
}

export function login(email: string, password: string): Promise<AuthUser> {
  return signedIn(API_ROUTES.authLogin, { email, password });
}

/** `credential` is the ID token Google's button hands the page. */
export function googleSignIn(credential: string, locale?: string): Promise<AuthUser> {
  return signedIn(API_ROUTES.authGoogle, { credential, ...(locale ? { locale } : {}) });
}

export function verifyEmail(token: string): Promise<AuthUser> {
  return signedIn(API_ROUTES.authVerifyEmail, { token });
}

export function resetPassword(token: string, password: string): Promise<AuthUser> {
  return signedIn(API_ROUTES.authResetPassword, { token, password });
}

export async function resendVerification(email: string): Promise<void> {
  await request(API_ROUTES.authResendVerification, { method: 'POST', body: { email } });
}

export async function forgotPassword(email: string): Promise<void> {
  await request(API_ROUTES.authForgotPassword, { method: 'POST', body: { email } });
}

/**
 * Signs out here at once, then on the server: location sharing is stopped
 * first, because that needs the sign-in that the second request ends.
 */
export async function logout(): Promise<void> {
  const token = loadAuthToken();
  setAuthToken(null);
  if (!token) {
    return;
  }
  await request(API_ROUTES.communitySharing, { method: 'DELETE', token }).catch(() => undefined);
  await request(API_ROUTES.authLogout, { method: 'POST', token }).catch(() => undefined);
}

/** Returns null when there is no token or it is no longer valid. */
export async function fetchCurrentUser(signal?: AbortSignal): Promise<AuthUser | null> {
  if (!loadAuthToken()) {
    return null;
  }
  try {
    const result = await request<{ user: AuthUser }>(API_ROUTES.authMe, {
      ...(signal ? { signal } : {}),
    });
    return result.user;
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 401) {
      // Expired or revoked: clear it rather than retrying forever.
      setAuthToken(null);
      return null;
    }
    throw error;
  }
}

export async function saveLocale(locale: string): Promise<AuthUser> {
  const result = await request<{ user: AuthUser }>(API_ROUTES.authMeLocale, {
    method: 'POST',
    body: { locale },
  });
  return result.user;
}

export { API_BASE_URL };

// --- Community Insights ---------------------------------------------------------

function areaParams(centre: GeoPoint, radiusKm: number): string {
  return new URLSearchParams({
    lat: String(centre.latitude),
    lon: String(centre.longitude),
    radiusKm: String(radiusKm),
  }).toString();
}

export async function listCommunityReportsNear(
  centre: GeoPoint,
  radiusKm = 25,
  signal?: AbortSignal,
): Promise<CommunityReport[]> {
  const result = await request<{ reports: CommunityReport[] }>(
    `${API_ROUTES.communityReportsNearby}?${areaParams(centre, radiusKm)}`,
    { ...(signal ? { signal } : {}) },
  );
  return result.reports;
}

export async function listCommunityActivityNear(
  centre: GeoPoint,
  radiusKm = 25,
  signal?: AbortSignal,
): Promise<SharedActivityCell[]> {
  const result = await request<{ activity: SharedActivityCell[] }>(
    `${API_ROUTES.communityActivityNearby}?${areaParams(centre, radiusKm)}`,
    { ...(signal ? { signal } : {}) },
  );
  return result.activity;
}

export async function getCommunitySummary(
  centre: GeoPoint,
  radiusKm = 25,
  signal?: AbortSignal,
): Promise<CommunityEvidence> {
  const result = await request<{ evidence: CommunityEvidence }>(
    `${API_ROUTES.communitySummary}?${areaParams(centre, radiusKm)}`,
    { ...(signal ? { signal } : {}) },
  );
  return result.evidence;
}

export async function createCommunityReport(input: {
  category: CommunityReportCategory;
  description: string | null;
  position: GeoPoint;
}): Promise<CommunityReport> {
  const result = await request<{ report: CommunityReport }>(API_ROUTES.communityReports, {
    method: 'POST',
    body: {
      category: input.category,
      description: input.description,
      latitude: input.position.latitude,
      longitude: input.position.longitude,
    },
  });
  return result.report;
}

export async function withdrawCommunityReport(id: string): Promise<void> {
  await request<null>(API_ROUTES.communityReport(id), { method: 'DELETE' });
}

export async function getSharingStatus(signal?: AbortSignal): Promise<LocationShareStatus> {
  const result = await request<{ sharing: LocationShareStatus }>(API_ROUTES.communitySharing, {
    ...(signal ? { signal } : {}),
  });
  return result.sharing;
}

/** `consent: true` is sent only from the explicit "I agree" button. */
export async function startSharing(input: {
  position: GeoPoint;
  accuracyM: number;
  durationMinutes: number;
}): Promise<LocationShareStatus> {
  const result = await request<{ sharing: LocationShareStatus }>(API_ROUTES.communitySharing, {
    method: 'POST',
    body: {
      consent: true,
      latitude: input.position.latitude,
      longitude: input.position.longitude,
      accuracyM: input.accuracyM,
      durationMinutes: input.durationMinutes,
    },
  });
  return result.sharing;
}

export async function updateSharedPosition(
  position: GeoPoint,
  accuracyM: number,
): Promise<LocationShareStatus> {
  const result = await request<{ sharing: LocationShareStatus }>(
    API_ROUTES.communitySharingLocation,
    {
      method: 'PUT',
      body: { latitude: position.latitude, longitude: position.longitude, accuracyM },
    },
  );
  return result.sharing;
}

export async function stopSharing(): Promise<void> {
  await request<null>(API_ROUTES.communitySharing, { method: 'DELETE' });
}

// --- Safety watch -----------------------------------------------------------
// Private: the position goes into one check and is not stored or shown to
// anyone. Sharing with other fishermen is a separate choice, above.

export function checkSafety(
  input: SafetyCheckRequest,
  signal?: AbortSignal,
): Promise<SafetyCheckResult> {
  return request<SafetyCheckResult>(API_ROUTES.safetyCheck, {
    method: 'POST',
    body: input,
    ...(signal ? { signal } : {}),
  });
}

export async function acknowledgeSafetyAlert(
  monitorId: string,
  alertId: string,
): Promise<SafetyAlert> {
  const result = await request<{ alert: SafetyAlert }>(
    API_ROUTES.safetyAcknowledge(monitorId, alertId),
    { method: 'POST', body: {} },
  );
  return result.alert;
}

export async function stopSafetyWatch(monitorId: string): Promise<void> {
  await request<null>(API_ROUTES.safetyStatus(monitorId), { method: 'DELETE' });
}

/** Places by name. The phone's position is not sent: distances are worked out here. */
export async function searchPlaces(
  query: string,
  signal?: AbortSignal,
): Promise<PlaceSearchResult> {
  return request<PlaceSearchResult>(
    `${API_ROUTES.places}?${new URLSearchParams({ q: query }).toString()}`,
    { ...(signal ? { signal } : {}) },
  );
}

/** Development only: the route does not exist in production. */
export async function simulateGeofence(
  scenario: SimulationScenarioId,
  clearanceM: SimulationClearance,
  gpsAccuracyM: SimulationGpsAccuracy,
  signal?: AbortSignal,
): Promise<GeofenceSimulation> {
  const { simulation } = await request<{ simulation: GeofenceSimulation }>(
    API_ROUTES.geofenceSimulation,
    {
      method: 'POST',
      body: { scenario, clearanceM, gpsAccuracyM },
      ...(signal ? { signal } : {}),
    },
  );
  return simulation;
}

/** Development only, like the one above. */
export async function simulateZones(
  scenario: ZoneScenarioId,
  locale: string,
  signal?: AbortSignal,
): Promise<ZoneSimulation> {
  const { simulation } = await request<{ simulation: ZoneSimulation }>(API_ROUTES.zoneSimulation, {
    method: 'POST',
    body: { scenario, locale },
    ...(signal ? { signal } : {}),
  });
  return simulation;
}

// --- "Tell my family" -----------------------------------------------------------

/** Off until the server's database has the table for it; unread counts as off. */
export async function familyReady(
  signal?: AbortSignal,
): Promise<{ ready: boolean; place: boolean; record: boolean }> {
  const found = await request<{ ready: boolean; place?: boolean; record?: boolean }>(
    API_ROUTES.familyReady,
    {
      ...(signal ? { signal } : {}),
    },
  );
  return {
    ready: found.ready === true,
    place: found.place === true,
    record: found.record === true,
  };
}

export function shareFamilyTrip(body: {
  name: string | null;
  harbour: string;
  zone: GeoPoint | null;
  backBy: string;
}): Promise<FamilyTripKeys & { trip: FamilyTrip }> {
  return request(API_ROUTES.familyTrips, { method: 'POST', body });
}

const familyTrip = async (path: string, body: object, signal?: AbortSignal): Promise<FamilyTrip> =>
  (
    await request<{ trip: FamilyTrip }>(path, {
      method: 'POST',
      body,
      ...(signal ? { signal } : {}),
    })
  ).trip;

export const viewFamilyTrip = (viewKey: string, signal?: AbortSignal): Promise<FamilyTrip> =>
  familyTrip(API_ROUTES.familyView, { viewKey }, signal);
export const sayHomeSafe = (ownerKey: string): Promise<FamilyTrip> =>
  familyTrip(API_ROUTES.familyHome, { ownerKey });
export const comeLater = (ownerKey: string, backBy: string): Promise<FamilyTrip> =>
  familyTrip(API_ROUTES.familyLater, { ownerKey, backBy });
/** Null stops showing the place, and erases what the family saw. */
export const showFamilyPlace = (
  ownerKey: string,
  fix: { point: GeoPoint; accuracyM: number; ageSeconds: number } | null,
): Promise<FamilyTrip> => familyTrip(API_ROUTES.familyPlace, { ownerKey, fix });
/** Whether the sea was as forecast, asked once after a trip. */
export async function answerForecast(ownerKey: string, answer: SeaAnswer): Promise<void> {
  await request(API_ROUTES.familyAnswer, { method: 'POST', body: { ownerKey, answer } });
}
export const forecastRecord = async (
  harbour: string,
  signal?: AbortSignal,
): Promise<ForecastRecord> =>
  (
    await request<{ record: ForecastRecord }>(
      `${API_ROUTES.familyRecord}?${new URLSearchParams({ harbour }).toString()}`,
      { ...(signal ? { signal } : {}) },
    )
  ).record;
export async function endFamilyTrip(ownerKey: string): Promise<void> {
  await request(API_ROUTES.familyEnd, { method: 'POST', body: { ownerKey } });
}
