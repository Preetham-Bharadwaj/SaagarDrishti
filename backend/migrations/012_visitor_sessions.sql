-- ---------------------------------------------------------------------------
-- 012_visitor_sessions
-- Who an anonymous conversation belongs to.
--
-- Until now a conversation without an account was open to anyone: its id was
-- enough to read it, exact positions included, and the ids were listed. Each
-- browser now holds a random credential in an HttpOnly cookie, and only its
-- SHA-256 hash is kept here.
--
-- Conversations from before this migration have neither an account nor a
-- credential. Nobody can show they are theirs, so nobody can open them. They
-- are kept, not deleted and not handed to anyone.
-- ---------------------------------------------------------------------------

CREATE TABLE anonymous_visitors (
  credential_hash bytea       PRIMARY KEY,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  CONSTRAINT anonymous_visitors_is_sha256 CHECK (octet_length(credential_hash) = 32)
);

CREATE INDEX anonymous_visitors_expires_idx ON anonymous_visitors (expires_at);

ALTER TABLE chat_sessions
  ADD COLUMN visitor_hash bytea REFERENCES anonymous_visitors (credential_hash) ON DELETE SET NULL,
  ADD CONSTRAINT chat_sessions_one_owner CHECK (user_id IS NULL OR visitor_hash IS NULL);

CREATE INDEX chat_sessions_visitor_idx ON chat_sessions (visitor_hash, updated_at DESC);

-- Signed out before they expired. Rows go once the token would have expired.
CREATE TABLE revoked_tokens (
  token_id   uuid        PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
