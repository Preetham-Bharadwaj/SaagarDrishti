import { createHash, randomBytes } from 'node:crypto';

import { query } from '../db/pool';

/**
 * The owner of an anonymous conversation.
 *
 * A fisherman should not need an account to ask about the weather, but the
 * answer carries the boat's position, so "no account" cannot mean "no owner".
 * The credential is random, issued only by the server, and stored only as a
 * hash: a copy of the database opens nobody's chats.
 */

export const VISITOR_TTL_DAYS = 30;
/** 32 random bytes in base64url. */
const CREDENTIAL = /^[A-Za-z0-9_-]{43}$/;

const hashOf = (credential: string): Buffer => createHash('sha256').update(credential).digest();

export interface Visitor {
  /** For the cookie. Never logged, never put in a URL or a reply body. */
  credential: string;
  hash: Buffer;
}

export async function issueVisitor(): Promise<Visitor> {
  const credential = randomBytes(32).toString('base64url');
  const hash = hashOf(credential);
  await query(
    `INSERT INTO anonymous_visitors (credential_hash, expires_at)
     VALUES ($1, now() + make_interval(days => $2))`,
    [hash, VISITOR_TTL_DAYS],
  );
  return { credential, hash };
}

/**
 * The hash, when this server issued the credential and it has not expired. A
 * value somebody else made up is not adopted, so one cannot be planted.
 */
export async function findVisitor(credential: string | null): Promise<Buffer | null> {
  if (!credential || !CREDENTIAL.test(credential)) {
    return null;
  }
  const hash = hashOf(credential);
  const { rows } = await query<{ ok: boolean }>(
    `SELECT true AS ok FROM anonymous_visitors
      WHERE credential_hash = $1 AND expires_at > now()`,
    [hash],
  );
  return rows.length > 0 ? hash : null;
}

/** Ends access at once. The conversations stay, with no owner left. */
export async function revokeVisitor(credential: string | null): Promise<void> {
  if (credential && CREDENTIAL.test(credential)) {
    await query('DELETE FROM anonymous_visitors WHERE credential_hash = $1', [hashOf(credential)]);
  }
}

export async function purgeExpiredCredentials(): Promise<void> {
  await query('DELETE FROM anonymous_visitors WHERE expires_at < now()');
  await query('DELETE FROM revoked_tokens WHERE expires_at < now()');
}
