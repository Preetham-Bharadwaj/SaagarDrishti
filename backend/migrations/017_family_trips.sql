-- ---------------------------------------------------------------------------
-- 017_family_trips
-- "Tell my family": a trip a fisherman shares by link, until he says he is back.
--
-- Two keys open a row. The one in the shared link can only read; the other stays
-- on the fisherman's phone and can say "back safe". Both are stored as SHA-256,
-- so a copy of this table opens nobody's trip. It never holds the boat's position:
-- only the harbour, and the fishing zone if he chose to show it.
--
-- Additive, and does not depend on any other table. The app hides the feature
-- until this table exists.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS family_trips (
  view_hash  bytea       PRIMARY KEY CHECK (octet_length(view_hash) = 32),
  owner_hash bytea       NOT NULL UNIQUE CHECK (octet_length(owner_hash) = 32),
  name       text        CHECK (length(name) BETWEEN 1 AND 40),
  harbour    text        NOT NULL CHECK (length(harbour) BETWEEN 1 AND 80),
  zone_lat   double precision CHECK (zone_lat BETWEEN -90 AND 90),
  zone_lon   double precision CHECK (zone_lon BETWEEN -180 AND 180),
  back_by    timestamptz NOT NULL,
  home_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT family_trips_zone_whole CHECK ((zone_lat IS NULL) = (zone_lon IS NULL))
);

CREATE INDEX IF NOT EXISTS family_trips_back_by_idx ON family_trips (back_by);

-- Closed to Supabase's Data API like every other table (see 013).
ALTER TABLE family_trips ENABLE ROW LEVEL SECURITY;
