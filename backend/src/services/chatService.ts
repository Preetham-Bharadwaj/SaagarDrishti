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
import { logger } from '../utils/logger';
import { graphOrchestrator, type Orchestrator } from './agentOrchestrator';
import { loadContext, saveContext, type ConversationContext } from './conversationContext';
import { monitoringEvidence } from './safetyMonitor';
import type { ProgressListener } from '../orchestrator/graph';
import { HttpError } from '../utils/httpError';

interface SessionRow {
  id: string;
  title: string;
  locale: string;
  user_id: string | null;
  created_at: Date;
  updated_at: Date;
}

const SESSION_COLUMNS = 'id, title, locale, user_id, created_at, updated_at';

/**
 * A conversation that belongs to an account is readable only by that account.
 * An anonymous conversation (user_id IS NULL) stays reachable by anyone
 * holding its id, which is how signed-out use works.
 *
 * Denial is a 404, not a 403: telling a stranger "this exists but is not
 * yours" leaks which session ids are real.
 */
function assertCanAccess(row: SessionRow, requesterId: string | null): void {
  if (row.user_id !== null && row.user_id !== requesterId) {
    throw HttpError.notFound(`Chat session ${row.id} was not found`);
  }
}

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
  userId?: string | null;
}): Promise<ChatSession> {
  const { rows } = await query<SessionRow>(
    `INSERT INTO chat_sessions (title, locale, user_id)
     VALUES ($1, $2, $3)
     RETURNING ${SESSION_COLUMNS}`,
    [
      input.title ?? DEFAULT_SESSION_TITLE,
      input.locale ?? DEFAULT_SESSION_LOCALE,
      input.userId ?? null,
    ],
  );

  const row = rows[0];
  if (!row) {
    throw HttpError.internal('Failed to create chat session');
  }
  return toSession(row);
}

/**
 * Signed in: that account's conversations. Signed out: only anonymous ones,
 * so a visitor never sees a list of other people's chats.
 */
export async function listSessions(limit: number, userId: string | null): Promise<ChatSession[]> {
  const { rows } = await query<SessionRow>(
    `SELECT ${SESSION_COLUMNS}
       FROM chat_sessions
      WHERE user_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY updated_at DESC
      LIMIT $1`,
    [limit, userId],
  );
  return rows.map(toSession);
}

export async function getSession(
  id: string,
  requesterId: string | null = null,
): Promise<ChatSession> {
  const { rows } = await query<SessionRow>(
    `SELECT ${SESSION_COLUMNS} FROM chat_sessions WHERE id = $1`,
    [id],
  );

  const row = rows[0];
  if (!row) {
    throw HttpError.notFound(`Chat session ${id} was not found`);
  }
  assertCanAccess(row, requesterId);
  return toSession(row);
}

export async function listMessages(
  sessionId: string,
  limit: number,
  requesterId: string | null = null,
): Promise<ChatMessage[]> {
  // Confirms the session exists and belongs to the caller, so an unknown or
  // someone else's id is a 404 rather than an empty list.
  await getSession(sessionId, requesterId);

  const { rows } = await query<MessageRow>(
    `SELECT ${MESSAGE_COLUMNS}
       FROM chat_messages
      WHERE session_id = $1
      ORDER BY seq ASC
      LIMIT $2`,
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
  },
): Promise<ChatMessage> {
  const { rows } = await client.query<MessageRow>(
    `INSERT INTO chat_messages (session_id, role, content, location, metadata)
     VALUES (
       $1,
       $2,
       $3,
       CASE
         WHEN $4::double precision IS NULL OR $5::double precision IS NULL THEN NULL
         ELSE ST_SetSRID(ST_MakePoint($4::double precision, $5::double precision), 4326)::geography
       END,
       $6::jsonb
     )
     RETURNING ${MESSAGE_COLUMNS}`,
    [
      input.sessionId,
      input.role,
      input.content,
      input.location?.longitude ?? null,
      input.location?.latitude ?? null,
      JSON.stringify(input.metadata),
    ],
  );

  const row = rows[0];
  if (!row) {
    throw HttpError.internal('Failed to store chat message');
  }
  return toMessage(row);
}

/**
 * Stores the user's turn, asks the orchestrator for a reply, stores that too,
 * and returns both. The whole exchange is one transaction, so a failure part
 * way through never leaves a dangling half-conversation.
 */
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

export async function sendMessage(
  input: {
    sessionId: string;
    content: string;
    location?: GeoPoint;
    requesterId?: string | null;
    context?: ChatClientContext;
    onProgress?: ProgressListener;
  },
  orchestrator: Orchestrator = graphOrchestrator,
): Promise<SendMessageResponse> {
  const session = await getSession(input.sessionId, input.requesterId ?? null);
  const location = input.location ?? null;
  // After the access check above, so one person's memory is never read for
  // another, and outside the transaction, so a problem with it cannot lose
  // the exchange.
  const conversation = await loadContext(session.id);
  // Null unless the watch belongs to the person asking.
  const monitoring = await monitoringEvidence(input.context?.monitorId, input.requesterId ?? null);
  let remembered: ConversationContext | undefined;

  const response = await withTransaction(async (client) => {
    // Read the thread BEFORE this turn is written, so "history" means the
    // turns that came before this question — not the question itself. Reading
    // it afterwards made every follow-up ("and what about there?") look back
    // at its own text and resolve nothing.
    const priorTurns = await client.query<{ role: ChatRole; content: string }>(
      `SELECT role, content
         FROM chat_messages
        WHERE session_id = $1
        ORDER BY seq DESC
        LIMIT 6`,
      [session.id],
    );

    const userMessage = await insertMessage(client, {
      sessionId: session.id,
      role: 'user',
      content: input.content,
      location,
      metadata: {},
    });

    const reply = await orchestrator.handle({
      content: input.content,
      location,
      locale: session.locale,
      history: priorTurns.rows.reverse().map((row) => ({ role: row.role, content: row.content })),
      viewerId: input.requesterId ?? null,
      conversation,
      ...(input.context ? { client: input.context } : {}),
      ...(monitoring ? { monitoring } : {}),
      ...(input.onProgress ? { onProgress: input.onProgress } : {}),
    });
    remembered = reply.context;

    const assistantMessage = await insertMessage(client, {
      sessionId: session.id,
      role: 'assistant',
      content: reply.content,
      location: null,
      // AssistantMetadata is a closed shape; the column stores arbitrary jsonb.
      metadata: withoutCommunityRecords(reply.metadata) as unknown as Record<string, unknown>,
    });

    // Agent telemetry: one row per agent run, for the dashboard.
    for (const entry of reply.metadata.trace) {
      try {
        await client.query(
          `INSERT INTO agent_runs (session_id, message_id, agent, status, duration_ms, summary)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            session.id,
            assistantMessage.id,
            entry.agent,
            entry.status,
            Math.max(0, Math.round(entry.durationMs)),
            entry.summary.slice(0, 500),
          ],
        );
      } catch (error) {
        // Telemetry is never allowed to cost the user their answer.
        logger.debug({ err: error, agent: entry.agent }, 'Could not record an agent run');
      }
    }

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

  if (remembered) {
    await saveContext(session.id, remembered);
  }
  return response;
}
