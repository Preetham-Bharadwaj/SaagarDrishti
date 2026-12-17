-- ---------------------------------------------------------------------------
-- 003_maritime_zones
-- Land areas (for routing) and maritime zones (for geofencing).
--
-- IMPORTANT: zone polygons seeded by this project are DERIVED APPROXIMATIONS,
-- computed as buffers around the Natural Earth coastline. They are useful for
-- "how far offshore am I" reasoning and are explicitly labelled as such in the
-- `authority` column. They are NOT official maritime boundaries and must never
-- be presented as legally authoritative. See docs/DATA_SOURCES.md for how to
-- load official GeoJSON in their place.
-- ---------------------------------------------------------------------------

CREATE TABLE land_areas (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text        NOT NULL,
  source     text        NOT NULL,
  geom       geography(MultiPolygon, 4326) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT land_areas_name_unique UNIQUE (name)
);

CREATE INDEX land_areas_geom_idx ON land_areas USING GIST (geom);

CREATE TABLE maritime_zones (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text        NOT NULL,
  kind        text        NOT NULL,
  -- NULL means "derived approximation"; a value names the issuing authority.
  authority   text,
  description text,
  -- True when the polygon came from an official dataset rather than a buffer.
  official    boolean     NOT NULL DEFAULT false,
  geom        geography(MultiPolygon, 4326) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT maritime_zones_kind_valid CHECK (
    kind IN (
      'eez',
      'territorial_waters',
      'contiguous_zone',
      'international_boundary',
      'restricted_area',
      'marine_protected_area'
    )
  ),
  CONSTRAINT maritime_zones_name_unique UNIQUE (name)
);

CREATE INDEX maritime_zones_geom_idx ON maritime_zones USING GIST (geom);
CREATE INDEX maritime_zones_kind_idx ON maritime_zones (kind);
