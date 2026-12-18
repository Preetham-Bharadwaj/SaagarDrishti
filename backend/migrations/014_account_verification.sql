-- ---------------------------------------------------------------------------
-- 014_account_verification
-- Proving an email address, signing in with Google, resetting a password.
--
-- A password sign-up waits in pending_signups until the link sent to the
-- address is opened; only then does an account exist. Two sign-ups for one
-- address before either is confirmed are both refused at the link, so a
-- stranger who signs up with someone else's address cannot set the password
-- that person later confirms.
--
-- Every link is stored as the SHA-256 of its token, never the token itself:
-- a copy of this table cannot be turned into a working link.
--
-- Accounts from before this migration keep email_verified_at NULL. Nobody
-- proved those addresses, and they are not marked as proven here.
-- ---------------------------------------------------------------------------

ALTER TABLE users
  ALTER COLUMN password_hash DROP NOT NULL,
  ADD COLUMN email_verified_at    timestamptz,
  -- Google's stable account id ("sub"), not the address, which can change.
  ADD COLUMN google_sub           text,
  -- Sign-ins issued before this moment stop working (set by a password reset).
  ADD COLUMN sessions_valid_after timestamptz,
  ADD CONSTRAINT users_has_a_way_in CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL);

CREATE UNIQUE INDEX users_google_sub_unique ON users (google_sub) WHERE google_sub IS NOT NULL;

CREATE TABLE pending_signups (
  token_hash    bytea       PRIMARY KEY,
  email         text        NOT NULL,
  password_hash text        NOT NULL,
  display_name  text        NOT NULL,
  locale        text        NOT NULL DEFAULT 'en',
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  CONSTRAINT pending_signups_is_sha256 CHECK (octet_length(token_hash) = 32)
);

CREATE INDEX pending_signups_email_idx ON pending_signups (lower(email), expires_at);

CREATE TABLE account_tokens (
  token_hash bytea       PRIMARY KEY,
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose    text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT account_tokens_is_sha256 CHECK (octet_length(token_hash) = 32),
  CONSTRAINT account_tokens_purpose CHECK (purpose IN ('verify_email', 'reset_password'))
);

CREATE INDEX account_tokens_user_idx ON account_tokens (user_id, purpose, created_at DESC);

-- Closed to Supabase's Data API like every other table (see 013).
ALTER TABLE pending_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_tokens ENABLE ROW LEVEL SECURITY;
