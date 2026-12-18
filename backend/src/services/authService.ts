import { createHash, randomBytes, randomUUID } from 'node:crypto';

import bcrypt from 'bcryptjs';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import jwt, { type SignOptions } from 'jsonwebtoken';
import type { PoolClient } from 'pg';

import { env } from '../config/env';
import { query, withTransaction } from '../db/pool';
import { HttpError } from '../utils/httpError';
import { logger } from '../utils/logger';
import {
  mailEnabled,
  sendAlreadyRegisteredEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from './mailer';

/**
 * Accounts, sign-in and the links sent by email.
 *
 * Passwords are hashed with bcrypt at cost 12, each with its own salt: slow
 * enough that a leaked table is not a password list, fast enough that signing
 * in feels instant. The plaintext is never logged, stored or returned.
 *
 * Email links carry a 256-bit random token. Only its SHA-256 is stored, each
 * works once, and each expires (a day to confirm, an hour to reset). A token
 * is long and random, so a fast hash is enough: unlike a password it cannot be
 * guessed from a list.
 *
 * No answer here says whether an address has an account. "Send me a link" and
 * "create an account" reply the same either way; the email that arrives is
 * what differs, and only the owner of the address reads it.
 */

/** bcrypt truncates silently past 72 bytes, so longer passwords are rejected. */
const MAX_PASSWORD_BYTES = 72;
const BCRYPT_COST = 12;

const VERIFY_HOURS = 24;
const RESET_MINUTES = 60;
/** At most one email of a kind per address in this time, whoever asks. */
const RESEND_GAP_SECONDS = 60;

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
  password_hash: string | null;
  display_name: string;
  locale: string;
  created_at: Date;
  last_login_at: Date | null;
  email_verified_at: Date | null;
  google_sub: string | null;
}

const USER_COLUMNS =
  'id, email, password_hash, display_name, locale, created_at, last_login_at, email_verified_at, google_sub';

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

// --- Session tokens -----------------------------------------------------------

export interface TokenPayload {
  /** Lets this one sign-in be ended before it expires. */
  jti: string;
  expiresAt: Date;
  /** Compared with the account's sessions_valid_after (a password reset). */
  issuedAt: Date;
  sub: string;
  email: string;
}

export function issueToken(user: PublicUser): { token: string; expiresIn: string } {
  // `iat` is whole seconds; `ia` is the millisecond, so a reset cuts off every
  // sign-in before it, even one from the same second. Both are the API's own
  // clock, as is the reset time, so the database's clock never enters into it.
  const payload = { sub: user.id, email: user.email, ia: Date.now() };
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
      typeof decoded.exp === 'number' &&
      typeof decoded.iat === 'number'
    ) {
      return {
        sub: decoded.sub,
        email: (decoded as { email: string }).email,
        jti: decoded.jti,
        expiresAt: new Date(decoded.exp * 1000),
        issuedAt: new Date(
          typeof (decoded as { ia?: unknown }).ia === 'number'
            ? (decoded as { ia: number }).ia
            : decoded.iat * 1000,
        ),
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

/**
 * The account behind a valid token, unless it was signed out, deleted, or its
 * password was reset after the token was issued.
 */
export async function findUserByToken(payload: TokenPayload): Promise<PublicUser | null> {
  const { rows } = await query<UserRow>(
    `SELECT ${USER_COLUMNS}
       FROM users
      WHERE id = $1
        AND (sessions_valid_after IS NULL OR $3::timestamptz >= sessions_valid_after)
        AND NOT EXISTS (SELECT 1 FROM revoked_tokens WHERE token_id = $2::uuid)`,
    [payload.sub, payload.jti, payload.issuedAt.toISOString()],
  );
  const row = rows[0];
  return row ? toPublicUser(row) : null;
}

// --- Helpers -------------------------------------------------------------------

/**
 * A real hash of a password nobody has. It has to be a valid one: bcrypt gives
 * up at once on a malformed hash, and that speed is what gives accounts away.
 */
const NO_ACCOUNT_HASH = bcrypt.hash(randomUUID(), BCRYPT_COST);

function newLinkToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashLinkToken(token) };
}

function hashLinkToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

function checkPasswordLength(password: string): void {
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw HttpError.badRequest(
      `Password must be at most ${MAX_PASSWORD_BYTES} bytes. Longer passwords are silently truncated by bcrypt, so they are rejected rather than accepted misleadingly.`,
    );
  }
}

function requireMail(): void {
  if (!mailEnabled()) {
    throw new HttpError(
      503,
      'NOT_CONFIGURED',
      'Email is not set up on this server, so password accounts cannot be confirmed. Use Google sign-in.',
    );
  }
}

function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Only a well-formed token is looked up; anything else is simply not valid. */
function linkTokenHash(token: string): Buffer {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw invalidLink();
  }
  return hashLinkToken(token);
}

function invalidLink(): HttpError {
  return new HttpError(
    400,
    'LINK_INVALID',
    'This link has expired or was already used. Ask for a new one.',
  );
}

async function findUserByEmail(
  email: string,
  client?: PoolClient,
  lock = false,
): Promise<UserRow | null> {
  const sql = `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1)${lock ? ' FOR UPDATE' : ''}`;
  const result = client
    ? await client.query<UserRow>(sql, [email])
    : await query<UserRow>(sql, [email]);
  return result.rows[0] ?? null;
}

/** "Already registered" notices, per address, so the form cannot spam an inbox. */
const alreadyRegisteredSent = new Map<string, number>();

// --- Password sign-up ------------------------------------------------------------

/**
 * Starts a password sign-up. Nothing tells the caller whether the address
 * already had an account: the email that arrives does.
 */
export async function registerUser(input: {
  email: string;
  password: string;
  displayName: string;
  locale?: string;
}): Promise<void> {
  requireMail();
  checkPasswordLength(input.password);

  const email = normaliseEmail(input.email);
  const locale = input.locale ?? 'en';
  const displayName = input.displayName.trim();
  // Hashed whatever happens next, so both paths take the same time.
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);

  const existing = await findUserByEmail(email);
  if (existing) {
    const last = alreadyRegisteredSent.get(email) ?? 0;
    if (Date.now() - last > 10 * 60_000) {
      alreadyRegisteredSent.set(email, Date.now());
      sendAlreadyRegisteredEmail({
        to: existing.email,
        displayName: existing.display_name,
        usesGoogle: existing.google_sub !== null && existing.password_hash === null,
        locale,
      });
    }
    return;
  }

  const { rows: recent } = await query<{ n: string }>(
    `SELECT count(*) AS n FROM pending_signups
      WHERE lower(email) = $1 AND created_at > now() - make_interval(secs => $2)`,
    [email, RESEND_GAP_SECONDS],
  );
  if (Number(recent[0]?.n ?? 0) > 0) {
    // Same reply, no second email: one is already on its way.
    return;
  }

  const { token, hash } = newLinkToken();
  await query('DELETE FROM pending_signups WHERE expires_at <= now()');
  await query(
    `INSERT INTO pending_signups (token_hash, email, password_hash, display_name, locale, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(hours => $6))`,
    [hash, email, passwordHash, displayName, locale, VERIFY_HOURS],
  );
  sendVerificationEmail({ to: email, displayName, token, locale });
}

/** Sends the confirmation link again. Same reply whatever the address. */
export async function resendVerification(emailInput: string): Promise<void> {
  requireMail();
  const email = normaliseEmail(emailInput);

  const { rows: pending } = await query<{
    token_hash: Buffer;
    display_name: string;
    locale: string;
    created_at: Date;
  }>(
    `SELECT token_hash, display_name, locale, created_at FROM pending_signups
      WHERE lower(email) = $1 AND expires_at > now()
      ORDER BY created_at DESC`,
    [email],
  );
  const newest = pending[0];
  if (newest) {
    // Only the newest is renewed: a second pending sign-up would make the
    // link refuse (see verifyEmail), and this one is still a single sign-up.
    if (Date.now() - newest.created_at.getTime() < RESEND_GAP_SECONDS * 1000) {
      return;
    }
    const { token, hash } = newLinkToken();
    await query(
      `UPDATE pending_signups
          SET token_hash = $2, created_at = now(), expires_at = now() + make_interval(hours => $3)
        WHERE token_hash = $1`,
      [newest.token_hash, hash, VERIFY_HOURS],
    );
    sendVerificationEmail({
      to: email,
      displayName: newest.display_name,
      token,
      locale: newest.locale,
    });
    return;
  }

  // An account from before addresses were confirmed.
  const user = await findUserByEmail(email);
  if (user && user.email_verified_at === null) {
    const token = await issueAccountToken(user.id, 'verify_email', VERIFY_HOURS * 60);
    if (token) {
      sendVerificationEmail({
        to: user.email,
        displayName: user.display_name,
        token,
        locale: user.locale,
      });
    }
  }
}

/** A new single-use link, or null when one of this kind was sent moments ago. */
async function issueAccountToken(
  userId: string,
  purpose: 'verify_email' | 'reset_password',
  minutes: number,
): Promise<string | null> {
  const { rows } = await query<{ n: string }>(
    `SELECT count(*) AS n FROM account_tokens
      WHERE user_id = $1 AND purpose = $2 AND created_at > now() - make_interval(secs => $3)`,
    [userId, purpose, RESEND_GAP_SECONDS],
  );
  if (Number(rows[0]?.n ?? 0) > 0) {
    return null;
  }
  const { token, hash } = newLinkToken();
  // A new link replaces the old ones: only the latest email works.
  await query('DELETE FROM account_tokens WHERE user_id = $1 AND purpose = $2', [userId, purpose]);
  await query(
    `INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [hash, userId, purpose, minutes],
  );
  return token;
}

/**
 * Opens a confirmation link: the account is created now, and signed in.
 *
 * If more than one sign-up was waiting for the address, none is trusted. One
 * of them may have come from someone who does not own the address, and the
 * person opening the link cannot tell which email set which password. All are
 * dropped and the owner signs up once more.
 */
export async function verifyEmail(token: string): Promise<PublicUser> {
  const hash = linkTokenHash(token);

  return withTransaction(async (client) => {
    const { rows: pendingRows } = await client.query<{
      email: string;
      password_hash: string;
      display_name: string;
      locale: string;
    }>(
      `SELECT email, password_hash, display_name, locale FROM pending_signups
        WHERE token_hash = $1 AND expires_at > now()
        FOR UPDATE`,
      [hash],
    );
    const pending = pendingRows[0];

    if (pending) {
      const { rows: others } = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM pending_signups
          WHERE lower(email) = lower($1) AND expires_at > now() AND token_hash <> $2`,
        [pending.email, hash],
      );
      if (Number(others[0]?.n ?? 0) > 0) {
        await client.query('DELETE FROM pending_signups WHERE lower(email) = lower($1)', [
          pending.email,
        ]);
        // Committed on purpose: the refusal itself is the protection.
        return { conflict: true as const };
      }

      if (await findUserByEmail(pending.email, client, true)) {
        await client.query('DELETE FROM pending_signups WHERE lower(email) = lower($1)', [
          pending.email,
        ]);
        return { exists: true as const };
      }

      const { rows } = await client.query<UserRow>(
        `INSERT INTO users (email, password_hash, display_name, locale, email_verified_at, last_login_at)
         VALUES ($1, $2, $3, $4, now(), now())
         RETURNING ${USER_COLUMNS}`,
        [pending.email, pending.password_hash, pending.display_name, pending.locale],
      );
      await client.query('DELETE FROM pending_signups WHERE lower(email) = lower($1)', [
        pending.email,
      ]);
      return { user: toPublicUser(rows[0]!) };
    }

    const { rows: tokenRows } = await client.query<{ user_id: string }>(
      `DELETE FROM account_tokens
        WHERE token_hash = $1 AND purpose = 'verify_email' AND expires_at > now()
        RETURNING user_id`,
      [hash],
    );
    const userId = tokenRows[0]?.user_id;
    if (!userId) {
      return { invalid: true as const };
    }
    const { rows } = await client.query<UserRow>(
      `UPDATE users SET email_verified_at = coalesce(email_verified_at, now()), last_login_at = now()
        WHERE id = $1
        RETURNING ${USER_COLUMNS}`,
      [userId],
    );
    return rows[0] ? { user: toPublicUser(rows[0]) } : { invalid: true as const };
  }).then((outcome): PublicUser => {
    if ('user' in outcome && outcome.user) {
      return outcome.user;
    }
    if ('conflict' in outcome) {
      throw new HttpError(
        409,
        'SIGNUP_CONFLICT',
        'This address was used to sign up more than once, so for your safety none of those sign-ups was kept. Sign up again and open the email that arrives.',
      );
    }
    if ('exists' in outcome) {
      throw new HttpError(409, 'ACCOUNT_EXISTS', 'This address already has an account. Sign in.');
    }
    throw invalidLink();
  });
}

// --- Password sign-in --------------------------------------------------------------

export async function authenticate(email: string, password: string): Promise<PublicUser> {
  const row = await findUserByEmail(email.trim());

  /*
   * Compare against a dummy hash when the account does not exist or has no
   * password, so every failure takes the same time. Otherwise the response
   * time alone tells an attacker which emails are registered.
   */
  const ok = await bcrypt.compare(password, row?.password_hash ?? (await NO_ACCOUNT_HASH));

  if (row && row.password_hash && ok) {
    if (row.email_verified_at === null) {
      throw notVerified();
    }
    await query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
    return toPublicUser({ ...row, last_login_at: new Date() });
  }

  if (!row) {
    // Signed up but has not opened the link yet. Said only to someone who
    // knows the password they signed up with.
    const { rows: pending } = await query<{ password_hash: string }>(
      `SELECT password_hash FROM pending_signups
        WHERE lower(email) = lower($1) AND expires_at > now()
        ORDER BY created_at DESC LIMIT 3`,
      [email.trim()],
    );
    for (const candidate of pending) {
      if (await bcrypt.compare(password, candidate.password_hash)) {
        throw notVerified();
      }
    }
  }

  // One message for every case, for the same reason.
  throw new HttpError(
    401,
    'VALIDATION_ERROR',
    'Email or password is incorrect. If you signed up with Google, use the Google button.',
  );
}

function notVerified(): HttpError {
  return new HttpError(
    403,
    'EMAIL_NOT_VERIFIED',
    'Confirm your email first: open the link we sent you, or ask for a new one.',
  );
}

// --- Password reset -----------------------------------------------------------------

/** Sends a reset link if the address has an account. Same reply either way. */
export async function requestPasswordReset(emailInput: string): Promise<void> {
  requireMail();
  const user = await findUserByEmail(normaliseEmail(emailInput));
  if (!user) {
    return;
  }
  const token = await issueAccountToken(user.id, 'reset_password', RESET_MINUTES);
  if (token) {
    sendPasswordResetEmail({
      to: user.email,
      displayName: user.display_name,
      token,
      locale: user.locale,
    });
  }
}

/**
 * Sets a new password from a reset link and signs in. Every earlier sign-in
 * stops working: whoever knew the old password is now out.
 */
export async function resetPassword(token: string, password: string): Promise<PublicUser> {
  checkPasswordLength(password);
  const hash = linkTokenHash(token);
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

  const user = await withTransaction(async (client) => {
    const { rows: tokenRows } = await client.query<{ user_id: string }>(
      `DELETE FROM account_tokens
        WHERE token_hash = $1 AND purpose = 'reset_password' AND expires_at > now()
        RETURNING user_id`,
      [hash],
    );
    const userId = tokenRows[0]?.user_id;
    if (!userId) {
      return null;
    }
    const { rows } = await client.query<UserRow>(
      `UPDATE users
          SET password_hash = $2,
              email_verified_at = coalesce(email_verified_at, now()),
              sessions_valid_after = $3,
              last_login_at = now()
        WHERE id = $1
        RETURNING ${USER_COLUMNS}`,
      [userId, passwordHash, new Date().toISOString()],
    );
    const row = rows[0];
    if (!row) {
      return null;
    }
    await client.query('DELETE FROM account_tokens WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM pending_signups WHERE lower(email) = lower($1)', [row.email]);
    return toPublicUser(row);
  });

  if (!user) {
    throw invalidLink();
  }
  return user;
}

// --- Google ---------------------------------------------------------------------------

let googleKeys: JWTVerifyGetKey | null = null;

/** Tests sign their own Google-shaped tokens; this swaps in their key. */
export function setGoogleKeysForTests(keys: JWTVerifyGetKey | null): void {
  googleKeys = keys;
}

function keys(): JWTVerifyGetKey {
  googleKeys ??= createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  return googleKeys;
}

/**
 * Signs in with the ID token Google's button hands the page. The token is
 * checked here, against Google's published keys, for this app's client id:
 * nothing the browser says about who it is counts until then.
 */
export async function signInWithGoogle(credential: string, locale?: string): Promise<PublicUser> {
  const clientId = env.auth.googleClientId;
  if (!clientId) {
    throw new HttpError(503, 'NOT_CONFIGURED', 'Google sign-in is not set up on this server.');
  }

  let claims: Record<string, unknown>;
  try {
    const { payload } = await jwtVerify(credential, keys(), {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: clientId,
      algorithms: ['RS256'],
    });
    claims = payload;
  } catch (error) {
    logger.info(
      { reason: error instanceof Error ? error.name : 'unknown' },
      'Google sign-in token rejected',
    );
    throw new HttpError(
      401,
      'VALIDATION_ERROR',
      'Google sign-in could not be confirmed. Try again.',
    );
  }

  const sub = typeof claims.sub === 'string' ? claims.sub : null;
  const email = typeof claims.email === 'string' ? normaliseEmail(claims.email) : null;
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  if (!sub || !email || !verified) {
    throw new HttpError(
      401,
      'VALIDATION_ERROR',
      'Google did not confirm an email address for this account.',
    );
  }
  const name =
    (typeof claims.name === 'string' && claims.name.trim().slice(0, 80)) ||
    email.split('@')[0]!.slice(0, 80);

  const outcome = await withTransaction(async (client) => {
    const bySub = await client.query<UserRow>(
      `UPDATE users SET last_login_at = now() WHERE google_sub = $1 RETURNING ${USER_COLUMNS}`,
      [sub],
    );
    if (bySub.rows[0]) {
      return { user: bySub.rows[0] };
    }

    const existing = await findUserByEmail(email, client, true);
    if (existing) {
      if (existing.google_sub !== null) {
        // The address belongs to an account joined to a different Google login.
        return { clash: true as const };
      }
      // Google has confirmed the address. A password set before anyone had
      // confirmed it may have been set by someone else, so it is dropped.
      const { rows } = await client.query<UserRow>(
        `UPDATE users
            SET google_sub = $2,
                password_hash = CASE WHEN email_verified_at IS NULL THEN NULL ELSE password_hash END,
                email_verified_at = coalesce(email_verified_at, now()),
                last_login_at = now()
          WHERE id = $1
          RETURNING ${USER_COLUMNS}`,
        [existing.id, sub],
      );
      await client.query('DELETE FROM pending_signups WHERE lower(email) = lower($1)', [email]);
      return { user: rows[0]! };
    }

    const { rows } = await client.query<UserRow>(
      `INSERT INTO users (email, password_hash, google_sub, display_name, locale, email_verified_at, last_login_at)
       VALUES ($1, NULL, $2, $3, $4, now(), now())
       RETURNING ${USER_COLUMNS}`,
      [email, sub, name, locale ?? 'en'],
    );
    // Password sign-ups nobody confirmed are not left waiting for this address.
    await client.query('DELETE FROM pending_signups WHERE lower(email) = lower($1)', [email]);
    return { user: rows[0]! };
  });

  if ('clash' in outcome) {
    throw new HttpError(
      409,
      'ACCOUNT_EXISTS',
      'This address already has an account linked to a different Google login. Sign in with your password.',
    );
  }
  return toPublicUser(outcome.user);
}

// --- Account settings -------------------------------------------------------------------

export async function updateLocale(userId: string, locale: string): Promise<PublicUser> {
  const { rows } = await query<UserRow>(
    `UPDATE users SET locale = $2
      WHERE id = $1
      RETURNING ${USER_COLUMNS}`,
    [userId, locale],
  );
  const row = rows[0];
  if (!row) {
    throw HttpError.notFound('Account not found');
  }
  return toPublicUser(row);
}

/** What the sign-in page may offer. The Google client id is public by design. */
export function authOptions(): { googleClientId: string | null; emailSignup: boolean } {
  return { googleClientId: env.auth.googleClientId, emailSignup: mailEnabled() };
}
