import type { NextFunction, Request, Response } from 'express';

import { HttpError } from '../utils/httpError';

/** Converts any unmatched route into a structured 404. */
export function notFound(req: Request, _res: Response, next: NextFunction): void {
  next(HttpError.notFound(`No route matches ${req.method} ${req.path}`));
}
