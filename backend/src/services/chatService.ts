import type {
  AssistantMetadata,
  ChatClientContext,
  ChatMessage,
  ChatRole,
  ChatSession,
  GeoPoint,
  SendMessageResponse,
} from '@saagardrishti/shared';
import type { PoolClient } from 'pg';

import { query, withTransaction } from '../db/pool';
import { NOBODY, type Requester } from '../middleware/requester';
import { logger } from '../utils/logger';
import { graphOrchestrator, type Orchestrator } from './agentOrchestrator';
import { loadContext, saveContext } from './conversationContext';
import { monitoringEvidence } from './safetyMonitor';
import type { ProgressListener } from '../orchestrator/graph';
import { HttpError } from '../utils/httpError';

interface SessionRow {
  id: string;
  title: string;
  locale: string;
  created_at: Date;
  updated_at: Date;
}

const SESSION_COLUMNS = 'id, title, locale, created_at, updated_at';

/**
 * A conversation is open to its owner and to nobody else: the account, or the
 * browser holding the anonymous credential it was started with. Knowing its id
 * is not enough. One with no owner at all (from before credentials existed, or
 * after the credential expired) is open to nobody.
 *
 * Part of the query rather than a check afterwards, so a row that is not the
 * caller's is never even read. `$2` is the account, `$3` the credential hash.
 */
const OWNED = `CASE WHEN $2::uuid IS NOT NULL THEN user_id = $2::uuid
                    ELSE user_id IS NULL AND visitor_hash = $3::bytea END`;

interface MessageRow {
  id: string;
  session_id: string;
  role: ChatRole;
  content: string;
  longitude: number | null;
  latitude: number | null;
  metadata: Record<string, unknown>;
  created_at: Date;
}

const MESSAGE_COLUMNS = `
  id,
  session_id,
  role,
  content,
  ST_X(location::geometry) AS longitude,
  ST_Y(location::geometry) AS latitude,
  metadata,
  created_at
`;

function toSession(row: SessionRow): ChatSession {
  return {
    id: row.id,
    title: row.title,
    locale: row.locale,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    location:
      row.longitude === null || row.latitude === null
        ? null
        : { latitude: row.latitude, longitude: row.longitude },
    metadata: row.metadata ?? {},
    createdAt: row.created_at.toISOString(),
  };
}

/** Builds a readable session title from the user's opening question. */
function deriveTitle(content: string): string {
  const normalised = content.replace(/\s+/g, ' ').trim();
  return normalised.length <= 60 ? normalised : `${normalised.slice(0, 57)}...`;
}

/** Mirrors the column defaults declared in migration 001. */
const DEFAULT_SESSION_TITLE = 'New conversation';
const DEFAULT_SESSION_LOCALE = 'en';

export async function createSession(input: {
  title?: string;
  locale?: string;
  owner: Requester;
}): Promise<ChatSession> {
  const { owner } = input;
  if (owner.userId === null && owner.visitorHash === null) {
    throw HttpError.internal('A conversation needs an owner');
  }
  const { rows } = await query<SessionRow>(
    `INSERT INTO chat_sessions (title, locale, user_id, visitor_hash)
     VALUES ($1, $2, $3, $4)
     RETURNING ${SESSION_COLUMNS}`,
    [
      input.title ?? DEFAULT_SESSION_TITLE,
      input.locale ?? DEFAULT_SESSION_LOCALE,
      owner.userId,
      owner.visitorHash,
    ],
  );

  const row = rows[0];
  if (!row) {
    throw HttpError.internal('Failed to create chat session');
  }
  return toSession(row);
}

/** The caller's own conversations; none for a caller who owns nothing. */
export async function listSessions(limit: number, requester: Requester): Promise<ChatSession[]> {
  const { rows } = await query<SessionRow>(
    `SELECT ${SESSION_COLUMNS}
       FROM chat_sessions
      WHERE ${OWNED}
      ORDER BY updated_at DESC
      LIMIT $1`,
    [limit, requester.userId, requester.visitorHash],
  );
  return rows.map(toSession);
}

export async function getSession(id: string, requester: Requester = NOBODY): Promise<ChatSession> {
  const { rows } = await query<SessionRow>(
    `SELECT ${SESSION_COLUMNS} FROM chat_sessions WHERE id = $1 AND ${OWNED}`,
    [id, requester.userId, requester.visitorHash],
  );

  const row = rows[0];
  if (!row) {
    // The same answer whether it does not exist or is not theirs: telling a
    // stranger which would reveal that the id is real.
    throw HttpError.notFound(`Chat session ${id} was not found`);
  }
  return toSession(row);
}

export async function listMessages(
  sessionId: string,
  limit: number,
  requester: Requester = NOBODY,
): Promise<ChatMessage[]> {
  // Confirms the session exists and belongs to the caller, so an unknown or
  // someone else's id is a 404 rather than an empty list.
  await getSession(sessionId, requester);

  const { rows } = await query<MessageRow>(
    // The newest ones, oldest first: a long chat used to show only its start.
    `SELECT * FROM (
       SELECT ${MESSAGE_COLUMNS}, seq
         FROM chat_messages
        WHERE session_id = $1
        ORDER BY seq DESC
        LIMIT $2
     ) newest ORDER BY seq ASC`,
    [sessionId, limit],
  );
  return rows.map(toMessage);
}

async function insertMessage(
  client: PoolClient,
  input: {
    sessionId: string;
    role: ChatRole;
    content: string;
    location: GeoPoint | null;
    metadata: Record<string, unknown>;
    at: Date;
  },
): Promise<ChatMessage> {
  const { rows } = await client.query<MessageRow>(
    `INSERT INTO chat_messages (session_id, role, content, location, metadata, created_at)
     VALUES (
       $1,
       $2,
       $3,
       CASE
         WHEN $4::double precision IS NULL OR $5::double precision IS NULL THEN NULL
         ELSE ST_SetSRID(ST_MakePoint($4::double precision, $5::double precision), 4326)::geography
       END,
       $6::jsonb,
       $7::timestamptz
     )
     RETURNING ${MESSAGE_COLUMNS}`,
    [
      input.sessionId,
      input.role,
      input.content,
      input.location?.longitude ?? null,
      input.location?.latitude ?? null,
      JSON.stringify(input.metadata),
      input.at.toISOString(),
    ],
  );

  const row = rows[0];
  if (!row) {
    throw HttpError.internal('Failed to store chat message');
  }
  return toMessage(row);
}

/**
 * Community reports and positions expire and can be withdrawn, so a chat
 * transcript must not become a permanent copy of them. The counts stay; the
 * individual records are dropped, and the map re-reads the live ones.
 */
export function withoutCommunityRecords(metadata: AssistantMetadata): AssistantMetadata {
  const community = metadata.layers?.community;
  if (!metadata.layers || !community) {
    return metadata;
  }
  return {
    ...metadata,
    layers: { ...metadata.layers, community: { ...community, reports: [], activity: [] } },
  };
}

/** One row per agent run, for the dashboard. Never allowed to cost the answer. */
async function recordAgentRuns(
  sessionId: string,
  messageId: string,
  trace: AssistantMetadata['trace'],
): Promise<void> {
  for (const entry of trace) {
    try {
      await query(
        `INSERT INTO agent_runs (session_id, message_id, agent, status, duration_ms, summary)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          sessionId,
          messageId,
          entry.agent,
          entry.status,
          Math.max(0, Math.round(entry.durationMs)),
          entry.summary.slice(0, 500),
        ],
      );
    } catch (error) {
      logger.debug({ err: error, agent: entry.agent }, 'Could not record an agent run');
    }
  }
}

/**
 * Asks the orchestrator for a reply, then stores the question and the answer
 * together and returns both. Storing is one short transaction at the end, so a
 * failure part way through never leaves a dangling half-conversation, and no
 * database connection is held while slow providers are waited for: ten people
 * asking at once used to be enough to stop the whole API.
 */
export async function sendMessage(
  input: {
    sessionId: string;
    content: string;
    location?: GeoPoint;
    requester?: Requester;
    context?: ChatClientContext;
    onProgress?: ProgressListener;
  },
  orchestrator: Orchestrator = graphOrchestrator,
): Promise<SendMessageResponse> {
  const askedAt = new Date();
  const requester = input.requester ?? NOBODY;
  const session = await getSession(input.sessionId, requester);
  const location = input.location ?? null;
  // After the access check above, so one person's memory is never read for
  // another.
  const conversation = await loadContext(session.id);
  // Null unless the watch belongs to the person asking.
  const monitoring = await monitoringEvidence(input.context?.monitorId, requester.userId);

  // This turn is not stored yet, so "history" means the turns before this
  // question. Reading it afterwards made every follow-up ("and what about
  // there?") look back at its own text and resolve nothing.
  const priorTurns = await query<{ role: ChatRole; content: string }>(
    `SELECT role, content
       FROM chat_messages
      WHERE session_id = $1
      ORDER BY seq DESC
      LIMIT 6`,
    [session.id],
  );

  const reply = await orchestrator.handle({
    content: input.content,
    location,
    locale: session.locale,
    history: priorTurns.rows.reverse().map((row) => ({ role: row.role, content: row.content })),
    viewerId: requester.userId,
    conversation,
    ...(input.context ? { client: input.context } : {}),
    ...(monitoring ? { monitoring } : {}),
    ...(input.onProgress ? { onProgress: input.onProgress } : {}),
  });

  const response = await withTransaction(async (client) => {
    const userMessage = await insertMessage(client, {
      sessionId: session.id,
      role: 'user',
      content: input.content,
      location,
      metadata: {},
      at: askedAt,
    });

    const assistantMessage = await insertMessage(client, {
      sessionId: session.id,
      role: 'assistant',
      content: reply.content,
      location: null,
      // AssistantMetadata is a closed shape; the column stores arbitrary jsonb.
      metadata: withoutCommunityRecords(reply.metadata) as unknown as Record<string, unknown>,
      at: new Date(),
    });

    // First user turn names the conversation; the trigger refreshes updated_at.
    await client.query(
      `UPDATE chat_sessions
          SET title = CASE
                        WHEN title = $3 THEN $2
                        ELSE title
                      END,
              updated_at = now()
        WHERE id = $1`,
      [session.id, deriveTitle(input.content), DEFAULT_SESSION_TITLE],
    );

    // The live reply still carries the map features; only the stored copy does not.
    return {
      userMessage,
      assistantMessage: { ...assistantMessage, metadata: { ...reply.metadata } },
    };
  });

  if (reply.context) {
    await saveContext(session.id, reply.context);
  }
  await recordAgentRuns(session.id, response.assistantMessage.id, reply.metadata.trace);
  return response;
}
