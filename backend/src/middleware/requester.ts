import type { CookieOptions, NextFunction, Request, Response } from 'express';

import { env } from '../config/env';
import {
  findVisitor,
  issueVisitor,
  revokeVisitor,
  VISITOR_TTL_DAYS,
} from '../services/visitorService';
import { HttpError } from '../utils/httpError';

/**
 * Who is asking: an account, or a browser holding an anonymous credential.
 * Both come from something the server issued, never from a request body.
 */
export interface Requester {
  userId: string | null;
  /** Set only when signed out: an account never reaches anonymous chats. */
  visitorHash: Buffer | null;
}

export const NOBODY: Requester = { userId: null, visitorHash: null };

// `__Host-` makes the browser itself refuse the cookie unless it is Secure and
// set by this very host, so a neighbouring subdomain cannot plant one.
const COOKIE = env.cookies.secure ? '__Host-sd_visitor' : 'sd_visitor';

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.cookies.secure,
  sameSite: env.cookies.sameSite,
  path: '/',
};

function readCookie(req: Request): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === COOKIE) {
      return part.slice(at + 1).trim();
    }
  }
  return null;
}

export async function requesterOf(req: Request): Promise<Requester> {
  return req.user
    ? { userId: req.user.id, visitorHash: null }
    : { userId: null, visitorHash: await findVisitor(readCookie(req)) };
}

/** The same, issuing a credential to a browser that has none yet. */
export async function requesterForNewSession(req: Request, res: Response): Promise<Requester> {
  const requester = await requesterOf(req);
  if (requester.userId !== null || requester.visitorHash !== null) {
    return requester;
  }
  const { credential, hash } = await issueVisitor();
  res.cookie(COOKIE, credential, { ...cookieOptions, maxAge: VISITOR_TTL_DAYS * 86_400_000 });
  return { userId: null, visitorHash: hash };
}

/**
 * On signing in or out, the anonymous credential ends. Phones are shared in a
 * harbour: what was asked before signing in may be somebody else's, so it is
 * neither moved into the account nor left open to the next person.
 */
export async function endVisitor(req: Request, res: Response): Promise<void> {
  await revokeVisitor(readCookie(req));
  res.clearCookie(COOKIE, cookieOptions);
}

/**
 * Cookies are sent by the browser whoever wrote the page, so a request that
 * changes something must come from an origin we serve. Callers without an
 * Origin header are not browsers acting for a signed-in visitor.
 */
export function sameOriginWrites(req: Request, _res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  const reads = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  if (reads || !origin || env.corsOrigins.includes('*') || env.corsOrigins.includes(origin)) {
    next();
    return;
  }
  next(new HttpError(403, 'FORBIDDEN', 'This site may not make changes here'));
}
