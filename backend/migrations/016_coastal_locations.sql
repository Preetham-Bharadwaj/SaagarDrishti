-- ---------------------------------------------------------------------------
-- The coastal location registry: places a fisherman may name.
--
-- `coastal_features` stays what it was: the harbours a trip may start from or
-- be planned to, with their ids. A row here is only a name and a position. It
-- becomes one of those harbours through `feature_id`, and only for a fishing
-- harbour or landing centre that two independent sources agree on. A village,
-- a beach, an island or a commercial port never does.
--
-- Filled by `npm run db:locations`, from files kept with the code. The names
-- are matched in memory from the same files, so the app also works before this
-- table exists.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS coastal_locations (
  -- The source's own id ("geonames:1265154", "osm:n123"), so a row is the same
  -- row after every import.
  id                    text PRIMARY KEY CHECK (id ~ '^[a-z]+:[A-Za-z0-9_-]+$'),
  feature_id            uuid REFERENCES coastal_features (id) ON DELETE SET NULL,
  name                  text NOT NULL CHECK (length(name) BETWEEN 2 AND 200),
  -- Every other name: local, regional, former, other spellings.
  names                 text[] NOT NULL DEFAULT '{}',
  state                 text NOT NULL,
  district              text,
  category              text NOT NULL CHECK (category IN (
                          'fishing_harbour', 'fish_landing_centre', 'commercial_port',
                          'coastal_fishing_village', 'coastal_village', 'coastal_town',
                          'beach', 'island', 'coastal_district', 'estuary', 'creek',
                          'maritime_region')),
  geom                  geography(Point, 4326) NOT NULL,
  -- How far the point may be from the place itself.
  precision_m           integer CHECK (precision_m > 0),
  coast_km              double precision CHECK (coast_km >= 0),
  verification          text NOT NULL CHECK (verification IN (
                          'cross_checked', 'single_source')),
  -- NULL is "not known", which is the case for nearly every row. It is never
  -- to be read as "yes".
  departure_eligible    boolean,
  landing_eligible      boolean,
  limitations           text,
  source_id             text NOT NULL,
  source_url            text NOT NULL,
  licence               text NOT NULL,
  -- When the source last changed the record, and when we last read it.
  source_updated        date,
  imported_at           timestamptz NOT NULL DEFAULT now(),
  -- A place nobody has checked against a second source is not sailed to.
  CONSTRAINT coastal_locations_eligible_checked CHECK (
    (departure_eligible IS NOT TRUE AND landing_eligible IS NOT TRUE)
    OR (verification = 'cross_checked'
        AND category IN ('fishing_harbour', 'fish_landing_centre'))
  )
);

CREATE INDEX IF NOT EXISTS coastal_locations_geom_idx ON coastal_locations USING gist (geom);
CREATE INDEX IF NOT EXISTS coastal_locations_state_idx
  ON coastal_locations (state, category);
CREATE UNIQUE INDEX IF NOT EXISTS coastal_locations_feature_idx
  ON coastal_locations (feature_id) WHERE feature_id IS NOT NULL;

-- Reached only through the API, like every table here (see migration 013).
ALTER TABLE coastal_locations ENABLE ROW LEVEL SECURITY;
