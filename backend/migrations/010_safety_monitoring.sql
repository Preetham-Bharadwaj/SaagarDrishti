-- ---------------------------------------------------------------------------
-- 010_safety_monitoring
-- What a running safety watch has to remember between two checks: which
-- hazards were already announced, which were acknowledged, and how far each
-- boundary was. Nothing else.
--
-- Privacy by construction:
--   * No position is stored, exact or approximate, and no track accumulates:
--     one row per watch, overwritten in place.
--   * Stopping the watch deletes the row. A watch that is simply abandoned
--     expires, and expired rows are purged.
--   * A watch started while signed in is readable only by that account. An
--     anonymous one is reachable only by its random id, as chat sessions are.
--   * Unrelated to community_location_shares, which is the separate, public,
--     opt-in sharing.
-- ---------------------------------------------------------------------------

CREATE TABLE safety_monitors (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid        REFERENCES users (id) ON DELETE CASCADE,
  state      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  expires_at timestamptz NOT NULL,
  CONSTRAINT safety_monitors_state_is_object CHECK (jsonb_typeof(state) = 'object')
);

CREATE INDEX safety_monitors_expires_idx ON safety_monitors (expires_at);

-- Where a boundary came from and what it restricts, as its dataset states it.
-- NULL means the dataset did not say, which the application reports as such.
ALTER TABLE maritime_zones
  ADD COLUMN source            text,
  ADD COLUMN source_version    text,
  ADD COLUMN source_updated_at date,
  ADD COLUMN restrictions      text,
  ADD COLUMN usage_note        text;
