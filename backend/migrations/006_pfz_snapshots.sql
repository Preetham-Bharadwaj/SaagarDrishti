-- ---------------------------------------------------------------------------
-- 006_pfz_snapshots
-- Durable snapshots of INCOIS PFZ advisories.
--
-- The INCOIS WFS is intermittently unavailable. Every successful fetch is
-- snapshotted here so the platform can still answer, clearly labelled as
-- cached with its true age. When no snapshot exists the PFZ Agent reports the
-- advisory as unavailable; it never fabricates fishing zones.
-- ---------------------------------------------------------------------------

CREATE TABLE pfz_snapshots (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id     text        NOT NULL,
  -- Advisory date as published by INCOIS, when derivable from the features.
  advisory_date date,
  feature_count integer     NOT NULL,
  -- The GeoJSON FeatureCollection exactly as retrieved.
  payload       jsonb       NOT NULL,
  fetched_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX pfz_snapshots_fetched_idx ON pfz_snapshots (fetched_at DESC);
