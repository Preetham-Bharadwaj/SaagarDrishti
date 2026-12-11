-- ---------------------------------------------------------------------------
-- 005_cache_and_telemetry
-- Shared response cache (survives restarts and is shared across instances),
-- per-source health, and per-agent run telemetry for the dashboard.
-- ---------------------------------------------------------------------------

CREATE TABLE external_cache (
  cache_key   text        PRIMARY KEY,
  source_id   text        NOT NULL,
  payload     jsonb       NOT NULL,
  fetched_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);

CREATE INDEX external_cache_expires_idx ON external_cache (expires_at);
CREATE INDEX external_cache_source_idx ON external_cache (source_id);

CREATE TABLE source_health (
  source_id       text        PRIMARY KEY,
  name            text        NOT NULL,
  url             text        NOT NULL,
  last_success_at timestamptz,
  last_error_at   timestamptz,
  last_error      text,
  success_count   bigint      NOT NULL DEFAULT 0,
  failure_count   bigint      NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER source_health_set_updated_at
  BEFORE UPDATE ON source_health
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

CREATE TABLE agent_runs (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id  uuid        REFERENCES chat_sessions (id) ON DELETE CASCADE,
  message_id  uuid        REFERENCES chat_messages (id) ON DELETE CASCADE,
  agent       text        NOT NULL,
  status      text        NOT NULL,
  duration_ms integer     NOT NULL,
  summary     text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT agent_runs_status_valid CHECK (status IN ('ok', 'degraded', 'skipped', 'failed'))
);

CREATE INDEX agent_runs_agent_created_idx ON agent_runs (agent, created_at DESC);
CREATE INDEX agent_runs_message_idx ON agent_runs (message_id);
