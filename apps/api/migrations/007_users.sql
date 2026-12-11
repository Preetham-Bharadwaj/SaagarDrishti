-- ---------------------------------------------------------------------------
-- 007_users
-- Accounts, and the link from a conversation to the person who had it.
--
-- Anonymous use stays supported: chat_sessions.user_id is nullable, so a
-- fisherman can ask about the weather without making an account first. Signing
-- in is what makes history durable and private to them.
-- ---------------------------------------------------------------------------

CREATE TABLE users (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stored lowercase; the unique index is what actually enforces one account
  -- per address, case-insensitively.
  email         text        NOT NULL,
  password_hash text        NOT NULL,
  display_name  text        NOT NULL,
  -- Preferred answer language, applied to new conversations.
  locale        text        NOT NULL DEFAULT 'en',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  CONSTRAINT users_email_not_blank CHECK (length(btrim(email)) > 0),
  CONSTRAINT users_email_shape CHECK (email LIKE '%_@_%._%'),
  CONSTRAINT users_display_name_not_blank CHECK (length(btrim(display_name)) > 0)
);

CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- A conversation may belong to an account, or to nobody (anonymous use).
-- ON DELETE CASCADE: deleting an account removes that person's chat history.
ALTER TABLE chat_sessions
  ADD COLUMN user_id uuid REFERENCES users (id) ON DELETE CASCADE;

CREATE INDEX chat_sessions_user_updated_idx
  ON chat_sessions (user_id, updated_at DESC);
