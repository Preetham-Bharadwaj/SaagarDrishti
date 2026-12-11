-- ---------------------------------------------------------------------------
-- 002_coastal_features
-- Reference points along the Indian coastline. In Phase 1 these prove the
-- PostGIS pipeline end to end and give the map something real to draw; later
-- phases layer PFZ advisories, hazard zones and routes on top of them.
-- ---------------------------------------------------------------------------

CREATE TABLE coastal_features (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text        NOT NULL,
  state      text        NOT NULL,
  kind       text        NOT NULL,
  geom       geography(Point, 4326) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coastal_features_kind_valid
    CHECK (kind IN ('fishing_harbour', 'major_port', 'landing_centre')),
  CONSTRAINT coastal_features_name_state_unique UNIQUE (name, state)
);

-- GiST index is what makes ST_DWithin and nearest-neighbour ordering fast.
CREATE INDEX coastal_features_geom_idx
  ON coastal_features USING GIST (geom);

CREATE INDEX coastal_features_kind_idx
  ON coastal_features (kind);
