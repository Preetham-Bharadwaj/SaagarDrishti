import { createHash, timingSafeEqual } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

import { env } from '../config/env';
import {
  findUserByToken,
  verifyToken,
  type PublicUser,
  type TokenPayload,
} from '../services/authService';
import { HttpError } from '../utils/httpError';

/**
 * Authentication middleware.
 *
 * `optionalAuth` runs everywhere: it attaches the user when a valid token is
 * present and does nothing otherwise, so anonymous use keeps working. A
 * fisherman checking the weather should not need an account first.
 *
 * `requireAuth` guards the routes that expose one person's own data.
 */

declare module 'express-serve-static-core' {
  interface Request {
    user?: PublicUser;
    /** The token `user` came from, so signing out can end it. */
    token?: TokenPayload;
  }
}

function readToken(req: Request): string | null {
  const header = req.header('authorization');
  if (header?.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    return token.length > 0 ? token : null;
  }
  return null;
}

export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = readToken(req);
  if (!token) {
    next();
    return;
  }

  const payload = verifyToken(token);
  if (!payload) {
    // An invalid token on an optional route is simply treated as anonymous.
    next();
    return;
  }

  try {
    // Look the user up rather than trusting the token's claims: this way a
    // deleted account's token stops working immediately.
    const user = await findUserByToken(payload);
    if (user) {
      req.user = user;
      req.token = payload;
    }
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new HttpError(401, 'VALIDATION_ERROR', 'Sign in to use this'));
    return;
  }
  next();
}

/**
 * For the person running the server: the `X-Admin-Token` header must match
 * ADMIN_TOKEN. Without one set, open in development and closed in production.
 */
export function requireOperator(req: Request, _res: Response, next: NextFunction): void {
  const expected = env.adminToken;
  const given = req.header('x-admin-token') ?? '';
  const digest = (text: string): Buffer => createHash('sha256').update(text).digest();
  const allowed = expected ? timingSafeEqual(digest(given), digest(expected)) : !env.isProduction;
  next(allowed ? undefined : HttpError.notFound());
}
