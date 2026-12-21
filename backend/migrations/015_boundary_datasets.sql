-- ---------------------------------------------------------------------------
-- 015_boundary_datasets
-- Where each boundary comes from, and what that source may be used for.
--
-- Until now a boundary was either "official" or not, and every one was a
-- polygon. A treaty line is neither: it is the agreed limit, published with
-- coordinates, and still not something to navigate by; and a line says how far
-- away it is, never which country a boat is in.
--
-- Additive: no existing row is removed and no existing column changes meaning.
-- ---------------------------------------------------------------------------

CREATE TABLE geo_datasets (
  id                    text PRIMARY KEY,
  name                  text NOT NULL,
  issuer                text NOT NULL,
  source_url            text,
  source_version        text,
  published_on          date,
  retrieved_on          date,
  effective_on          date,
  expires_on            date,
  source_crs            text,
  transformation        text,
  -- NULL is "not stated by the source", and stays so.
  horizontal_accuracy_m double precision,
  coverage              text,
  licence               text,
  attribution           text,
  permitted_use         text,
  restrictions          text,
  verification          text,
  legal_status          text,
  source_document       text,
  authority             text NOT NULL,
  checksum              text,
  active_revision       integer,
  last_validated_at     timestamptz,
  -- What it may be used for. Nothing, unless somebody says so.
  can_visualise         boolean NOT NULL DEFAULT false,
  can_warn_proximity    boolean NOT NULL DEFAULT false,
  can_enforce           boolean NOT NULL DEFAULT false,
  can_decide_route      boolean NOT NULL DEFAULT false,
  can_decide_pfz        boolean NOT NULL DEFAULT false,
  can_classify_legal    boolean NOT NULL DEFAULT false,
  CONSTRAINT geo_datasets_authority_valid CHECK (
    authority IN (
      'authoritative_operational',
      'official_documentary',
      'research_grade',
      'derived_approximation',
      'disputed_unresolved',
      'missing_coverage',
      'synthetic_fixture'
    )
  ),
  -- Not a matter of care in the code: the table refuses it.
  CONSTRAINT geo_datasets_only_operational_decides CHECK (
    authority IN ('authoritative_operational', 'synthetic_fixture')
    OR NOT (can_enforce OR can_decide_route OR can_decide_pfz OR can_classify_legal)
  ),
  CONSTRAINT geo_datasets_accuracy_positive CHECK (horizontal_accuracy_m > 0)
);

-- Every import, whole, before and after it is used. An import is staged here,
-- checked, and only then copied to the tables that are read, all in one
-- transaction; going back copies an earlier one again.
CREATE TABLE geo_dataset_revisions (
  dataset_id    text        NOT NULL REFERENCES geo_datasets (id) ON DELETE CASCADE,
  revision      integer     NOT NULL,
  status        text        NOT NULL,
  checksum      text        NOT NULL,
  feature_count integer     NOT NULL,
  features      jsonb       NOT NULL,
  imported_at   timestamptz NOT NULL DEFAULT now(),
  activated_at  timestamptz,
  PRIMARY KEY (dataset_id, revision),
  CONSTRAINT geo_dataset_revisions_status_valid CHECK (status IN ('staged', 'active', 'retired'))
);

CREATE TABLE maritime_lines (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id      text NOT NULL REFERENCES geo_datasets (id) ON DELETE CASCADE,
  segment_key     text NOT NULL,
  name            text NOT NULL,
  -- A boundary of the sea floor says nothing about who may fish above it.
  kind            text NOT NULL,
  -- ISO 3166-1 alpha-2 of the country on the other side. NULL: the high seas.
  neighbour       text,
  legal_status    text NOT NULL,
  source_document text,
  source_url      text,
  effective_on    date,
  note            text,
  geom            geography(MultiLineString, 4326) NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT maritime_lines_segment_unique UNIQUE (dataset_id, segment_key),
  CONSTRAINT maritime_lines_kind_valid CHECK (
    kind IN ('international_boundary', 'seabed_boundary', 'eez')
  ),
  CONSTRAINT maritime_lines_status_valid CHECK (
    legal_status IN ('agreed', 'adjudicated', 'computed', 'unresolved')
  )
);

CREATE INDEX maritime_lines_geom_idx ON maritime_lines USING GIST (geom);

-- The two datasets the app already had, now named.
INSERT INTO geo_datasets (id, name, issuer, authority, source_crs, licence, coverage, permitted_use,
                          can_visualise, can_warn_proximity,
                          can_enforce, can_decide_route, can_decide_pfz, can_classify_legal)
VALUES
  ('derived-coastline', 'Shapes worked out from the coastline', 'SaagarDrishti',
   'derived_approximation', 'EPSG:4326', 'Natural Earth: public domain',
   'The Indian coast and islands', 'Rough orientation only',
   true, true, false, false, false, false),
  ('official-zone-files', 'Zones published by the responsible authority', 'As named in each file',
   'authoritative_operational', 'EPSG:4326', 'As named in each file',
   'Only what has been loaded from backend/data/zones', 'As named in each file',
   true, true, true, true, true, true);

ALTER TABLE maritime_zones
  ADD COLUMN dataset_id   text REFERENCES geo_datasets (id),
  ADD COLUMN fishing_rule text NOT NULL DEFAULT 'unknown',
  ADD COLUMN transit_rule text NOT NULL DEFAULT 'unknown',
  ADD COLUMN valid_from   date,
  ADD COLUMN valid_to     date,
  -- A rule that holds every year from one day to another: 'MM-DD', both
  -- included. It may run over the new year.
  ADD COLUMN season_from  text,
  ADD COLUMN season_to    text,
  ADD CONSTRAINT maritime_zones_rules_valid CHECK (
    fishing_rule IN ('prohibited', 'restricted', 'permitted', 'unknown')
    AND transit_rule IN ('prohibited', 'restricted', 'permitted', 'unknown')
  ),
  ADD CONSTRAINT maritime_zones_season_valid CHECK (
    (season_from IS NULL) = (season_to IS NULL)
    AND (season_from IS NULL OR season_from ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
    AND (season_to IS NULL OR season_to ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
  );

UPDATE maritime_zones
   SET dataset_id = CASE WHEN official THEN 'official-zone-files' ELSE 'derived-coastline' END;
-- What an official restricted area already meant to the router.
UPDATE maritime_zones
   SET fishing_rule = 'prohibited', transit_rule = 'prohibited'
 WHERE official AND kind = 'restricted_area';

ALTER TABLE maritime_zones DROP CONSTRAINT maritime_zones_kind_valid;
ALTER TABLE maritime_zones ADD CONSTRAINT maritime_zones_kind_valid CHECK (
  kind IN (
    'eez',
    'territorial_waters',
    'contiguous_zone',
    'international_boundary',
    'restricted_area',
    'marine_protected_area',
    'port_restriction',
    'ecologically_sensitive',
    'disputed_area'
  )
);

-- Two sources may each know the same park by its name.
ALTER TABLE maritime_zones DROP CONSTRAINT maritime_zones_name_unique;
CREATE UNIQUE INDEX maritime_zones_name_unique
  ON maritime_zones (coalesce(dataset_id, ''), name);

-- Whether a rule holds on any day between two. Days, because that is how
-- notifications are written.
CREATE FUNCTION zone_rule_in_force(
  valid_from date, valid_to date, season_from text, season_to text, first_day date, last_day date
) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT (valid_from IS NULL OR valid_from <= last_day)
     AND (valid_to IS NULL OR valid_to >= first_day)
     AND (season_from IS NULL
          OR last_day - first_day >= 366
          OR EXISTS (
               SELECT 1
                 FROM generate_series(0, last_day - first_day) AS ahead,
                      LATERAL (SELECT to_char(first_day + ahead, 'MM-DD') AS today) AS day
                WHERE CASE WHEN season_from <= season_to
                           THEN today BETWEEN season_from AND season_to
                           ELSE today >= season_from OR today <= season_to END
             ));
$$;

-- As every public table (see 013): nothing reaches these but the API's own role.
ALTER TABLE geo_datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE geo_dataset_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE maritime_lines ENABLE ROW LEVEL SECURITY;
