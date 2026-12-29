import { createHash, randomBytes } from 'node:crypto';

import { env } from '../config/env';
import { query } from '../db/pool';
import { logger } from '../utils/logger';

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

/** Ends access at once. The conversations stay, with no owner left, until `clearOldChats`. */
export async function revokeVisitor(credential: string | null): Promise<void> {
  if (credential && CREDENTIAL.test(credential)) {
    await query('DELETE FROM anonymous_visitors WHERE credential_hash = $1', [hashOf(credential)]);
  }
}

export async function purgeExpiredCredentials(): Promise<void> {
  await query('DELETE FROM anonymous_visitors WHERE expires_at < now()');
  await query('DELETE FROM revoked_tokens WHERE expires_at < now()');
}

/**
 * Chats without an owner: signed out, and the browser's credential has ended. Nobody
 * can open them again, the person who wrote them included, and they hold positions.
 * A month without a message as well, so that nothing recent goes. The age is that of the
 * messages: `updated_at` jumps to the day the owner was lost.
 */
const OLD_CHATS = `
  FROM chat_sessions s
 WHERE s.user_id IS NULL AND s.visitor_hash IS NULL
   AND s.created_at < now() - make_interval(days => $1)
   AND NOT EXISTS (SELECT 1 FROM chat_messages m
                    WHERE m.session_id = s.id AND m.created_at >= now() - make_interval(days => $1))`;

/** A few at a time: this runs beside the reading of the warnings. */
const CHATS_AT_ONCE = 100;
let countedOn = '';

/**
 * Deletes the chats nobody can open, with their messages. Unless DELETE_OLD_CHATS is on
 * it only counts them, once a day, in the log.
 */
export async function clearOldChats(
  mayDelete = env.deleteOldChats,
): Promise<{ counted: number; deleted: number }> {
  if (mayDelete) {
    const { rowCount } = await query(
      `DELETE FROM chat_sessions
        WHERE id IN (SELECT s.id ${OLD_CHATS} ORDER BY s.created_at LIMIT $2)`,
      [VISITOR_TTL_DAYS, CHATS_AT_ONCE],
    );
    const deleted = rowCount ?? 0;
    if (deleted > 0) logger.info({ deleted }, 'Old chats that nobody can open: deleted');
    return { counted: 0, deleted };
  }

  const today = new Date().toISOString().slice(0, 10);
  if (countedOn === today) return { counted: 0, deleted: 0 };
  const { rows } = await query<{ n: string }>(`SELECT count(*) AS n ${OLD_CHATS}`, [
    VISITOR_TTL_DAYS,
  ]);
  countedOn = today;
  const counted = Number(rows[0]?.n ?? 0);
  logger.info(
    { counted },
    'Old chats that nobody can open: counted, none deleted (DELETE_OLD_CHATS is off)',
  );
  return { counted, deleted: 0 };
}
