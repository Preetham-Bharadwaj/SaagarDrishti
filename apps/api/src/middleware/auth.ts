import type { NextFunction, Request, Response } from 'express';

import { findUserById, verifyToken, type PublicUser } from '../services/authService';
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
    const user = await findUserById(payload.sub);
    if (user) {
      req.user = user;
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
