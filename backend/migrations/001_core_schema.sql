-- ---------------------------------------------------------------------------
-- 001_core_schema
-- Extensions, shared helpers and the conversation tables.
-- ---------------------------------------------------------------------------

-- PostGIS powers every spatial feature of the platform (geofencing, PFZ
-- overlays, route planning). Ships with the PostGIS add-on for a local
-- PostgreSQL install (Stack Builder on Windows) and is available on Supabase.
CREATE EXTENSION IF NOT EXISTS postgis;

-- Keeps updated_at honest without the application having to remember.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- --- Conversations ---------------------------------------------------------

CREATE TABLE chat_sessions (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text        NOT NULL DEFAULT 'New conversation',
  -- BCP-47 tag; Phase 2 uses this to drive multilingual responses.
  locale     text        NOT NULL DEFAULT 'en',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_sessions_title_not_blank CHECK (length(btrim(title)) > 0),
  CONSTRAINT chat_sessions_locale_not_blank CHECK (length(btrim(locale)) > 0)
);

CREATE TRIGGER chat_sessions_set_updated_at
  BEFORE UPDATE ON chat_sessions
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

CREATE INDEX chat_sessions_updated_at_idx
  ON chat_sessions (updated_at DESC);

CREATE TABLE chat_messages (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid        NOT NULL REFERENCES chat_sessions (id) ON DELETE CASCADE,
  -- Strictly increasing insertion order. A question and its answer are written
  -- in one transaction, where now() returns the same instant for both, so
  -- created_at alone cannot order them. Threads are read by this column.
  seq        bigint      GENERATED ALWAYS AS IDENTITY,
  role       text        NOT NULL,
  content    text        NOT NULL,
  -- Where the user was when they asked. NULL for assistant turns.
  location   geography(Point, 4326),
  -- Reserved for Phase 2+ agent output: evidence, sources, map layers.
  metadata   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- clock_timestamp(), not now(): real wall-clock time per statement, so the
  -- two turns of one exchange carry distinct timestamps.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT chat_messages_role_valid CHECK (role IN ('user', 'assistant')),
  CONSTRAINT chat_messages_content_not_blank CHECK (length(btrim(content)) > 0)
);

-- Messages are always read as "the thread for one session, oldest first".
CREATE INDEX chat_messages_session_seq_idx
  ON chat_messages (session_id, seq);
