import type {
  AssistantMetadata,
  ChatClientContext,
  ChatMessage,
  ChatRole,
  ChatSession,
  GeoPoint,
  SendMessageResponse,
} from '@saagardrishti/shared';

import { query } from '../db/pool';
import { NOBODY, type Requester } from '../middleware/requester';
import { logger } from '../utils/logger';
import { graphOrchestrator, type Orchestrator } from './agentOrchestrator';
import { loadContext, parseContext, type ConversationContext } from './conversationContext';
import { monitoringEvidence } from './safetyMonitor';
import type { ProgressListener, ReadingListener, FoundListener } from '../orchestrator/graph';
import { HttpError } from '../utils/httpError';
import { MEASURING, stage, timingSummary, withTiming } from '../utils/turnTiming';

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

/**
 * Stores the question, the answer, the chat's title and what it remembers in
 * one statement: all of it or none, and one short round trip instead of eight.
 */
async function storeTurn(input: {
  sessionId: string;
  question: string;
  location: GeoPoint | null;
  locale: string;
  askedAt: Date;
  answer: string;
  metadata: AssistantMetadata;
  context: ConversationContext | null;
}): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage }> {
  const { rows } = await query<Pick<MessageRow, 'id' | 'role' | 'created_at'>>(
    `WITH said AS (
       INSERT INTO chat_messages (session_id, role, content, location, metadata, created_at)
       SELECT $1::uuid, turn.role, turn.content,
              CASE WHEN turn.lon IS NULL OR turn.lat IS NULL THEN NULL
                   ELSE ST_SetSRID(ST_MakePoint(turn.lon, turn.lat), 4326)::geography END,
              turn.metadata, turn.at
         FROM (VALUES
                (1, 'user', $2::text, $3::double precision, $4::double precision, '{}'::jsonb, $5::timestamptz),
                (2, 'assistant', $6::text, NULL, NULL, $7::jsonb, $8::timestamptz)
              ) AS turn (n, role, content, lon, lat, metadata, at)
        ORDER BY turn.n
       RETURNING *
     ), named AS (
       UPDATE chat_sessions
          SET title = CASE WHEN title = $9 THEN $10 ELSE title END,
              context = COALESCE($11::jsonb, context),
              locale = $12,
              updated_at = now()
        WHERE id = $1::uuid
     )
     SELECT id, role, created_at FROM said ORDER BY seq`,
    [
      input.sessionId,
      input.question,
      input.location?.longitude ?? null,
      input.location?.latitude ?? null,
      input.askedAt.toISOString(),
      input.answer,
      // AssistantMetadata is a closed shape; the column stores arbitrary jsonb.
      JSON.stringify(withoutCommunityRecords(input.metadata)),
      new Date().toISOString(),
      DEFAULT_SESSION_TITLE,
      // The first question names the conversation.
      deriveTitle(input.question),
      input.context ? JSON.stringify(input.context) : null,
      input.locale,
    ],
  );
  const [asked, answered] = rows;
  if (!asked || !answered) {
    throw HttpError.internal('Failed to store chat message');
  }
  // Only what the database decided is read back. Reading the whole answer again
  // took half a minute on a slow line, with the answer ready all along.
  const common = { sessionId: input.sessionId };
  return {
    userMessage: {
      ...common,
      id: asked.id,
      role: 'user',
      content: input.question,
      location: input.location,
      metadata: {},
      createdAt: asked.created_at.toISOString(),
    },
    assistantMessage: {
      ...common,
      id: answered.id,
      role: 'assistant',
      content: input.answer,
      location: null,
      metadata: { ...input.metadata },
      createdAt: answered.created_at.toISOString(),
    },
  };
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
  if (trace.length === 0) return;
  try {
    await query(
      `INSERT INTO agent_runs (session_id, message_id, agent, status, duration_ms, summary)
       SELECT $1::uuid, $2::uuid, run.*
         FROM unnest($3::text[], $4::text[], $5::int[], $6::text[]) AS run`,
      [
        sessionId,
        messageId,
        trace.map((entry) => entry.agent),
        trace.map((entry) => entry.status),
        trace.map((entry) => Math.max(0, Math.round(entry.durationMs))),
        trace.map((entry) => entry.summary.slice(0, 500)),
      ],
    );
  } catch (error) {
    logger.debug({ err: error }, 'Could not record the agent runs');
  }
}

/**
 * Asks the orchestrator for a reply, then stores the question and the answer
 * together and returns both. Storing is one short transaction at the end, so a
 * failure part way through never leaves a dangling half-conversation, and no
 * database connection is held while slow providers are waited for: ten people
 * asking at once used to be enough to stop the whole API.
 */
export type SendInput = {
  sessionId: string;
  content: string;
  location?: GeoPoint;
  /** The language the app is in now. It changes the conversation's, never the conversation. */
  locale?: string;
  requester?: Requester;
  context?: ChatClientContext;
  onProgress?: ProgressListener;
  onReading?: ReadingListener;
  onFound?: FoundListener;
  /** Aborted when the asker has gone: nothing more is begun or stored. */
  signal?: AbortSignal;
};

/** The asker went away before the answer was ready. Nothing was stored. */
export class TurnCancelled extends Error {
  constructor() {
    super('The question was cancelled');
  }
}

export function sendMessage(
  input: SendInput,
  orchestrator: Orchestrator = graphOrchestrator,
): Promise<SendMessageResponse> {
  return withTiming(async () => {
    const startedAt = Date.now();
    try {
      return await answerTurn(input, orchestrator);
    } finally {
      if (MEASURING) {
        logger.info(
          {
            totalMs: Date.now() - startedAt,
            cancelled: input.signal?.aborted === true,
            ...timingSummary(),
          },
          'Question timing',
        );
      }
    }
  });
}

async function answerTurn(
  input: SendInput,
  orchestrator: Orchestrator,
): Promise<SendMessageResponse> {
  const askedAt = new Date();
  const requester = input.requester ?? NOBODY;
  const session = await stage('session', () => getSession(input.sessionId, requester));
  const location = input.location ?? null;
  const locale = input.locale ?? session.locale;
  // After the access check above, so one person's memory is never read for
  // another.
  //
  // This turn is not stored yet, so "history" means the turns before this
  // question. Reading it afterwards made every follow-up ("and what about
  // there?") look back at its own text and resolve nothing.
  const [conversation, monitoring, priorTurns] = await stage('conversation', () =>
    Promise.all([
      loadContext(session.id),
      // Null unless the watch belongs to the person asking.
      monitoringEvidence(input.context?.monitorId, requester.userId),
      query<{ role: ChatRole; content: string }>(
        `SELECT role, content
         FROM chat_messages
        WHERE session_id = $1
        ORDER BY seq DESC
        LIMIT 6`,
        [session.id],
      ),
    ]),
  );

  const reply = await orchestrator.handle({
    content: input.content,
    location,
    locale,
    history: priorTurns.rows.reverse().map((row) => ({ role: row.role, content: row.content })),
    viewerId: requester.userId,
    conversation,
    ...(input.context ? { client: input.context } : {}),
    ...(monitoring ? { monitoring } : {}),
    ...(input.onProgress ? { onProgress: input.onProgress } : {}),
    ...(input.onReading ? { onReading: input.onReading } : {}),
    ...(input.onFound ? { onFound: input.onFound } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });

  // The asker has gone, or has asked something else meanwhile: an answer nobody
  // saw must not become what the conversation remembers.
  if (input.signal?.aborted) throw new TurnCancelled();

  const stored = await stage('store', () =>
    storeTurn({
      sessionId: session.id,
      question: input.content,
      location,
      locale,
      askedAt,
      answer: reply.content,
      metadata: reply.metadata,
      context: reply.context ? parseContext(reply.context) : null,
    }),
  );
  // The live reply still carries the map features; only the stored copy does not.
  const response: SendMessageResponse = {
    userMessage: stored.userMessage,
    assistantMessage: { ...stored.assistantMessage, metadata: { ...reply.metadata } },
  };
  // For the dashboard only, so the answer does not wait for it.
  void recordAgentRuns(session.id, response.assistantMessage.id, reply.metadata.trace);
  return response;
}
