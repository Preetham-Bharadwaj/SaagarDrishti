/** Machine-readable error codes returned by the API. */
export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'DATABASE_UNAVAILABLE'
  | 'UPSTREAM_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  /** Right password, but the address has not been confirmed yet. */
  | 'EMAIL_NOT_VERIFIED'
  /** The server was not set up for this (no mail server, no Google client). */
  | 'NOT_CONFIGURED'
  /** An email link that was already used, has expired, or never existed. */
  | 'LINK_INVALID'
  /** More than one sign-up was waiting for this address; none is trusted. */
  | 'SIGNUP_CONFLICT'
  /** The address already has an account: sign in instead. */
  | 'ACCOUNT_EXISTS';

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    /** Field-level detail for validation failures. */
    details?: Array<{ path: string; message: string }>;
  };
}

export type DependencyStatus = 'up' | 'down';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
  dependencies: {
    database: DependencyStatus;
    postgis: DependencyStatus;
    /** PostGIS version string when available. */
    postgisVersion: string | null;
  };
}
