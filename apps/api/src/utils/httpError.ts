import type { ApiErrorCode } from '@saagardrishti/shared';

export interface ErrorDetail {
  path: string;
  message: string;
}

/** An error that carries the HTTP status and machine-readable code to return. */
export class HttpError extends Error {
  public readonly status: number;
  public readonly code: ApiErrorCode;
  public readonly details?: ErrorDetail[];

  constructor(status: number, code: ApiErrorCode, message: string, details?: ErrorDetail[]) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
    Error.captureStackTrace?.(this, HttpError);
  }

  static badRequest(message: string, details?: ErrorDetail[]): HttpError {
    return new HttpError(400, 'VALIDATION_ERROR', message, details);
  }

  static notFound(message = 'Resource not found'): HttpError {
    return new HttpError(404, 'NOT_FOUND', message);
  }

  static databaseUnavailable(message = 'The database is not reachable'): HttpError {
    return new HttpError(503, 'DATABASE_UNAVAILABLE', message);
  }

  static internal(message = 'Something went wrong'): HttpError {
    return new HttpError(500, 'INTERNAL_ERROR', message);
  }
}
