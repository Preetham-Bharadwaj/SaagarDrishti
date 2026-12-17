import { randomUUID } from 'node:crypto';

import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';

import { env } from '../config/env';
import { query } from '../db/pool';
import { HttpError } from '../utils/httpError';

/**
 * Accounts and session tokens.
 *
 * Passwords are hashed with bcrypt at cost 12 — slow enough that a leaked
 * table is not a password list, fast enough that signing in feels instant.
 * The plaintext is never logged, never stored and never returned.
 */

/** bcrypt truncates silently past 72 bytes, so longer passwords are rejected. */
const MAX_PASSWORD_BYTES = 72;
const BCRYPT_COST = 12;

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  locale: string;
  createdAt: string;
  lastLoginAt: string | null;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  locale: string;
  created_at: Date;
  last_login_at: Date | null;
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    locale: row.locale,
    createdAt: row.created_at.toISOString(),
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
  };
}

export interface TokenPayload {
  /** Lets this one sign-in be ended before it expires. */
  jti: string;
  expiresAt: Date;
  sub: string;
  email: string;
}

export function issueToken(user: PublicUser): { token: string; expiresIn: string } {
  const payload = { sub: user.id, email: user.email };
  const options: SignOptions = {
    expiresIn: env.auth.expiresIn as SignOptions['expiresIn'],
    jwtid: randomUUID(),
  };
  return { token: jwt.sign(payload, env.auth.jwtSecret, options), expiresIn: env.auth.expiresIn };
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.auth.jwtSecret, { algorithms: ['HS256'] });
    if (
      typeof decoded === 'object' &&
      decoded !== null &&
      typeof decoded.sub === 'string' &&
      typeof (decoded as { email?: unknown }).email === 'string' &&
      typeof decoded.jti === 'string' &&
      typeof decoded.exp === 'number'
    ) {
      return {
        sub: decoded.sub,
        email: (decoded as { email: string }).email,
        jti: decoded.jti,
        expiresAt: new Date(decoded.exp * 1000),
      };
    }
    return null;
  } catch {
    // Expired, tampered with, or signed by a different secret — all the same
    // to the caller: not a valid session.
    return null;
  }
}

/** Signs this one device out: the token stops working at once. */
export async function revokeToken(payload: TokenPayload): Promise<void> {
  await query(
    `INSERT INTO revoked_tokens (token_id, expires_at) VALUES ($1, $2)
     ON CONFLICT (token_id) DO NOTHING`,
    [payload.jti, payload.expiresAt.toISOString()],
  );
}

/** The account behind a valid token, unless it was signed out or deleted. */
export async function findUserByToken(payload: TokenPayload): Promise<PublicUser | null> {
  const { rows } = await query<UserRow>(
    `SELECT id, email, password_hash, display_name, locale, created_at, last_login_at
       FROM users
      WHERE id = $1
        AND NOT EXISTS (SELECT 1 FROM revoked_tokens WHERE token_id = $2::uuid)`,
    [payload.sub, payload.jti],
  );
  const row = rows[0];
  return row ? toPublicUser(row) : null;
}

/**
 * A real hash of a password nobody has. It has to be a valid one: bcrypt gives
 * up at once on a malformed hash, and that speed is what gives accounts away.
 */
const NO_ACCOUNT_HASH = bcrypt.hash(randomUUID(), BCRYPT_COST);

export async function registerUser(input: {
  email: string;
  password: string;
  displayName: string;
  locale?: string;
}): Promise<PublicUser> {
  if (Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw HttpError.badRequest(
      `Password must be at most ${MAX_PASSWORD_BYTES} bytes. Longer passwords are silently truncated by bcrypt, so they are rejected rather than accepted misleadingly.`,
    );
  }

  const email = input.email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);

  try {
    const { rows } = await query<UserRow>(
      `INSERT INTO users (email, password_hash, display_name, locale)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, password_hash, display_name, locale, created_at, last_login_at`,
      [email, passwordHash, input.displayName.trim(), input.locale ?? 'en'],
    );
    const row = rows[0];
    if (!row) {
      throw HttpError.internal('Failed to create the account');
    }
    return toPublicUser(row);
  } catch (error) {
    // 23505 = unique_violation on users_email_unique.
    if (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === '23505'
    ) {
      throw new HttpError(409, 'VALIDATION_ERROR', 'An account with that email already exists');
    }
    throw error;
  }
}

export async function authenticate(email: string, password: string): Promise<PublicUser> {
  const { rows } = await query<UserRow>(
    `SELECT id, email, password_hash, display_name, locale, created_at, last_login_at
       FROM users
      WHERE lower(email) = lower($1)`,
    [email.trim()],
  );

  const row = rows[0];

  /*
   * Compare against a dummy hash when the account does not exist, so a missing
   * account and a wrong password take the same time. Otherwise the response
   * time alone tells an attacker which emails are registered.
   */
  const hash = row?.password_hash ?? (await NO_ACCOUNT_HASH);
  const ok = await bcrypt.compare(password, hash);

  if (!row || !ok) {
    // One message for both cases, for the same reason.
    throw new HttpError(401, 'VALIDATION_ERROR', 'Email or password is incorrect');
  }

  await query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);

  return toPublicUser({ ...row, last_login_at: new Date() });
}

export async function updateLocale(userId: string, locale: string): Promise<PublicUser> {
  const { rows } = await query<UserRow>(
    `UPDATE users SET locale = $2
      WHERE id = $1
      RETURNING id, email, password_hash, display_name, locale, created_at, last_login_at`,
    [userId, locale],
  );
  const row = rows[0];
  if (!row) {
    throw HttpError.notFound('Account not found');
  }
  return toPublicUser(row);
}
