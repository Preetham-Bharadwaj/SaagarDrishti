-- ---------------------------------------------------------------------------
-- 008_community
-- Community Insights: observations and positions that fishermen CHOSE to
-- share. Nothing in these tables is official, and nothing is kept longer than
-- it is useful.
--
-- Privacy by construction:
--   * Both tables need an account (user_id NOT NULL); anonymous users can read
--     the public, approximate view but cannot write.
--   * community_location_shares holds ONE row per user. An update overwrites
--     the position in place, so no track of a boat's movements accumulates,
--     and stopping sharing deletes the row outright.
--   * Every row carries an expires_at; public queries filter on it and the
--     service purges expired rows on each write.
--   * Exact coordinates never leave the service: reports are snapped to
--     ~1 km and shared positions are published only as ~5 km cell counts.
-- ---------------------------------------------------------------------------

CREATE TABLE community_reports (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Deleting an account removes everything that person reported.
  user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category    text        NOT NULL,
  description text,
  position    geography(Point, 4326) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  -- 'hidden' is for moderation. A withdrawn report is deleted, not hidden:
  -- the author asked for it to be gone.
  status      text        NOT NULL DEFAULT 'visible',
  CONSTRAINT community_reports_category_valid CHECK (
    category IN (
      'GOOD_CATCH', 'LOW_CATCH', 'CROWDED_AREA', 'ROUGH_SEA',
      'FLOATING_OBSTACLE', 'LOCAL_HAZARD', 'GENERAL_OBSERVATION'
    )
  ),
  CONSTRAINT community_reports_status_valid CHECK (status IN ('visible', 'hidden')),
  CONSTRAINT community_reports_description_length CHECK (
    description IS NULL OR length(description) BETWEEN 1 AND 200
  ),
  -- A report always fades, and within two days at the most.
  CONSTRAINT community_reports_expiry_window CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '48 hours'
  )
);

CREATE INDEX community_reports_position_idx ON community_reports USING GIST (position);
CREATE INDEX community_reports_expires_idx ON community_reports (expires_at);
CREATE INDEX community_reports_user_created_idx ON community_reports (user_id, created_at DESC);

CREATE TABLE community_location_shares (
  -- One row per person: the latest position only, never a history.
  user_id      uuid        PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  position     geography(Point, 4326) NOT NULL,
  accuracy_m   real        NOT NULL,
  -- Explicit opt-in: the row cannot exist without a recorded consent time.
  consented_at timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  CONSTRAINT community_location_shares_accuracy_valid CHECK (
    accuracy_m >= 0 AND accuracy_m <= 10000
  ),
  CONSTRAINT community_location_shares_expiry_window CHECK (
    expires_at > consented_at AND expires_at <= consented_at + interval '12 hours'
  )
);

CREATE INDEX community_location_shares_position_idx
  ON community_location_shares USING GIST (position);
CREATE INDEX community_location_shares_expires_idx ON community_location_shares (expires_at);
