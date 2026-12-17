-- ---------------------------------------------------------------------------
-- 011_alert_coverage
-- Every polygon of a warning, replaced and withdrawn warnings, and how much of
-- the official feed the last check really covered.
-- ---------------------------------------------------------------------------

ALTER TABLE alerts
  -- All affected polygons. `polygon` stays as the first one.
  ADD COLUMN area          geography(MultiPolygon, 4326),
  -- The later message from the same issuer that replaced or withdrew this one.
  ADD COLUMN superseded_by text;

UPDATE alerts SET area = ST_Multi(polygon::geometry)::geography WHERE polygon IS NOT NULL;

CREATE INDEX alerts_area_idx ON alerts USING GIST (area);

-- `source_health` records that a request succeeded. That is not the same as
-- every warning in the answer having been read and stored, so it is kept here,
-- written in the same transaction as the warnings themselves.
CREATE TABLE feed_coverage (
  source_id  text        PRIMARY KEY,
  -- When the feed behind the stored warnings was fetched from its provider.
  checked_at timestamptz NOT NULL,
  retrieved  integer     NOT NULL,
  valid      integer     NOT NULL,
  rejected   integer     NOT NULL,
  unresolved integer     NOT NULL,
  duplicates integer     NOT NULL DEFAULT 0,
  -- Reasons and positions only, never text from the feed.
  problems   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- Last time the feed did not reach back to the check before it.
  gap_at     timestamptz
);
