-- ---------------------------------------------------------------------------
-- 004_alerts
-- Normalised official alerts (NDMA SACHET CAP, IMD). Nothing is written here
-- that did not come from an official feed.
-- ---------------------------------------------------------------------------

CREATE TABLE alerts (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stable identifier from the upstream feed, used for de-duplication.
  external_id    text        NOT NULL,
  source_id      text        NOT NULL,
  kind           text        NOT NULL,
  severity       text        NOT NULL,
  headline       text        NOT NULL,
  description    text,
  areas          text[]      NOT NULL DEFAULT '{}',
  issued_by      text        NOT NULL,
  issued_at      timestamptz,
  effective_from timestamptz,
  expires_at     timestamptz,
  source_url     text,
  -- Affected area when the feed supplies one; centroid is always derivable.
  polygon        geography(Polygon, 4326),
  centroid       geography(Point, 4326),
  raw            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at  timestamptz NOT NULL DEFAULT now(),
  last_seen_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT alerts_external_unique UNIQUE (source_id, external_id),
  CONSTRAINT alerts_kind_valid CHECK (
    kind IN ('cyclone', 'high_wave', 'wind', 'rain', 'thunderstorm', 'tsunami', 'other')
  ),
  CONSTRAINT alerts_severity_valid CHECK (
    severity IN ('extreme', 'severe', 'moderate', 'minor', 'unknown')
  )
);

CREATE INDEX alerts_centroid_idx ON alerts USING GIST (centroid);
CREATE INDEX alerts_polygon_idx ON alerts USING GIST (polygon);
CREATE INDEX alerts_expires_idx ON alerts (expires_at DESC NULLS LAST);
CREATE INDEX alerts_severity_idx ON alerts (severity);
