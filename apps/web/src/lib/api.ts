import {
  API_ROUTES,
  type AlertSeverity,
  type ApiErrorBody,
  type ChatMessage,
  type ChatSession,
  type CoastalFeature,
  type CoastalFeatureCollection,
  type DashboardSummary,
  type GeofenceReport,
  type GeoPoint,
  type HealthResponse,
  type MarineAlert,
  type MarineForecast,
  type OceanField,
  type PfzAdvisory,
  type RoutePlan,
  type SendMessageResponse,
  type SourceRef,
  type WeatherForecast,
} from '@saagardrishti/shared';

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
  method?: 'GET' | 'POST';
  body?: unknown;
  signal?: AbortSignal;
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

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal } = options;

  let response: Response;
  try {
    const token = loadAuthToken();
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      ...(signal ? { signal } : {}),
      cache: 'no-store',
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new ApiRequestError(
      `Cannot reach the API at ${API_BASE_URL}. Is it running?`,
      0,
      'NETWORK_ERROR',
    );
  }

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

export function sendMessage(
  input: { sessionId: string; content: string; location?: GeoPoint },
  signal?: AbortSignal,
): Promise<SendMessageResponse> {
  return request<SendMessageResponse>(API_ROUTES.messages, {
    method: 'POST',
    body: input,
    ...(signal ? { signal } : {}),
  });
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
  rings: number[][][];
}

export async function listZones(signal?: AbortSignal): Promise<ZoneGeometry[]> {
  const result = await request<{ zones: ZoneGeometry[] }>(API_ROUTES.zones, {
    ...(signal ? { signal } : {}),
  });
  return result.zones;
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

export function listAlerts(
  signal?: AbortSignal,
): Promise<{ alerts: MarineAlert[]; bySeverity: Record<AlertSeverity, number> }> {
  return request<{ alerts: MarineAlert[]; bySeverity: Record<AlertSeverity, number> }>(
    API_ROUTES.alerts,
    { ...(signal ? { signal } : {}) },
  );
}

export async function listAlertsNear(
  origin: GeoPoint,
  radiusKm = 250,
  signal?: AbortSignal,
): Promise<MarineAlert[]> {
  const params = new URLSearchParams({
    lat: String(origin.latitude),
    lon: String(origin.longitude),
    radiusKm: String(radiusKm),
  });
  const result = await request<{ alerts: MarineAlert[] }>(
    `${API_ROUTES.alertsNearby}?${params.toString()}`,
    { ...(signal ? { signal } : {}) },
  );
  return result.alerts;
}

export function listPfz(
  origin: GeoPoint | null,
  signal?: AbortSignal,
): Promise<{ advisories: PfzAdvisory[]; source: SourceRef }> {
  const params = new URLSearchParams();
  if (origin) {
    params.set('lat', String(origin.latitude));
    params.set('lon', String(origin.longitude));
  }
  const suffix = params.toString();
  return request<{ advisories: PfzAdvisory[]; source: SourceRef }>(
    suffix.length > 0 ? `${API_ROUTES.pfz}?${suffix}` : API_ROUTES.pfz,
    { ...(signal ? { signal } : {}) },
  );
}

export async function planRoute(
  input: {
    origin: GeoPoint;
    destinationName?: string;
    destination?: GeoPoint;
    /** Bias the planner toward calmer seas instead of the shortest path. */
    preferCalm?: boolean;
  },
  signal?: AbortSignal,
): Promise<RoutePlan> {
  const result = await request<{ route: RoutePlan }>(API_ROUTES.route, {
    method: 'POST',
    body: input,
    ...(signal ? { signal } : {}),
  });
  return result.route;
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
): Promise<OceanField> {
  const params = new URLSearchParams({
    lat: String(origin.latitude),
    lon: String(origin.longitude),
    radiusKm: String(radiusKm),
  });
  return request<OceanField>(`${API_ROUTES.marineField}?${params.toString()}`, {
    ...(signal ? { signal } : {}),
  });
}

export function getDashboard(signal?: AbortSignal): Promise<DashboardSummary> {
  return request<DashboardSummary>(API_ROUTES.dashboard, { ...(signal ? { signal } : {}) });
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

export async function register(input: {
  email: string;
  password: string;
  displayName: string;
  locale?: string;
}): Promise<AuthUser> {
  const result = await request<AuthResponse>('/api/v1/auth/register', {
    method: 'POST',
    body: input,
  });
  setAuthToken(result.token);
  return result.user;
}

export async function login(email: string, password: string): Promise<AuthUser> {
  const result = await request<AuthResponse>('/api/v1/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  setAuthToken(result.token);
  return result.user;
}

export function logout(): void {
  setAuthToken(null);
}

/** Returns null when there is no token or it is no longer valid. */
export async function fetchCurrentUser(signal?: AbortSignal): Promise<AuthUser | null> {
  if (!loadAuthToken()) {
    return null;
  }
  try {
    const result = await request<{ user: AuthUser }>('/api/v1/auth/me', {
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
  const result = await request<{ user: AuthUser }>('/api/v1/auth/me/locale', {
    method: 'POST',
    body: { locale },
  });
  return result.user;
}

export { API_BASE_URL };
