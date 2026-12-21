import { referenceQuery } from './referenceQuery';

/**
 * The boundary tables as every reader sees them: each shape beside what its
 * source may decide. One place, so that no query can forget the difference.
 *
 * A database that has not had migration 015 yet is read as it was before: the
 * API starts ahead of its migration on a developer's machine, and no boundary
 * at all would be a worse answer than the older ones.
 */

const CLOSED = (rule: string): string =>
  `(z.${rule} = 'prohibited' OR (z.${rule} = 'unknown' AND z.kind = 'restricted_area'))`;

/** Today, as a fisherman in India has it. */
export const TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;

const NEW_ZONES = `(
  SELECT z.id, z.name, z.kind, z.official, z.authority, z.description, z.source, z.source_version,
         z.source_updated_at, z.restrictions, z.usage_note, z.geom, z.fishing_rule, z.transit_rule,
         z.valid_from, z.valid_to, z.season_from, z.season_to, d.source_url,
         coalesce(d.authority, CASE WHEN z.official THEN 'authoritative_operational'
                                    ELSE 'derived_approximation' END) AS data_class,
         coalesce(d.expires_on < ${TODAY}, false) AS out_of_date,
         coalesce(d.can_enforce, z.official) AND ${CLOSED('transit_rule')} AS no_entry,
         coalesce(d.can_decide_route, z.official) AND ${CLOSED('transit_rule')} AS no_route,
         coalesce(d.can_decide_pfz, z.official) AND ${CLOSED('fishing_rule')} AS no_fishing
    FROM maritime_zones z LEFT JOIN geo_datasets d ON d.id = z.dataset_id
   -- Circles stand in for outlines only until there are outlines.
   WHERE NOT (z.dataset_id IS NOT DISTINCT FROM 'derived-coastline' AND z.kind = 'marine_protected_area'
              AND EXISTS (SELECT 1 FROM maritime_zones o WHERE o.dataset_id = 'osm-protected-areas')))`;

const OLD_ZONES = `(
  SELECT z.id, z.name, z.kind, z.official, z.authority, z.description, z.source, z.source_version,
         z.source_updated_at, z.restrictions, z.usage_note, z.geom,
         'unknown' AS fishing_rule, 'unknown' AS transit_rule,
         NULL::date AS valid_from, NULL::date AS valid_to, NULL AS season_from, NULL AS season_to,
         NULL AS source_url,
         CASE WHEN z.official THEN 'authoritative_operational' ELSE 'derived_approximation' END AS data_class,
         false AS out_of_date,
         z.official AND z.kind = 'restricted_area' AS no_entry,
         z.official AND z.kind = 'restricted_area' AS no_route,
         z.official AND z.kind = 'restricted_area' AS no_fishing
    FROM maritime_zones z)`;

const NEW_LINES = `(
  SELECT l.id, l.segment_key, l.name, l.kind, l.neighbour, l.legal_status, l.source_document,
         coalesce(l.source_url, d.source_url) AS source_url, l.effective_on, l.note, l.geom,
         d.name AS dataset, d.source_version, d.authority AS data_class,
         coalesce(d.expires_on < ${TODAY}, false) AS out_of_date
    FROM maritime_lines l JOIN geo_datasets d ON d.id = l.dataset_id
   WHERE d.can_warn_proximity)`;

const OLD_LINES = `(
  SELECT NULL::uuid AS id, NULL AS segment_key, NULL AS name, NULL AS kind, NULL AS neighbour,
         NULL AS legal_status, NULL AS source_document, NULL AS source_url, NULL::date AS effective_on,
         NULL AS note, NULL::geography AS geom, NULL AS dataset, NULL AS source_version,
         NULL AS data_class, false AS out_of_date
   WHERE false)`;

export interface BoundaryTables {
  migrated: boolean;
  /** To stand after FROM, with an alias. */
  zones: string;
  lines: string;
  /** Whether the rules of zone `alias` hold on any day from one to another. */
  inForce: (alias: string, firstDay: string, lastDay: string) => string;
}

export async function boundaryTables(): Promise<BoundaryTables> {
  const { rows } = await referenceQuery<{ there: boolean }>(
    `SELECT to_regclass('geo_datasets') IS NOT NULL AS there`,
    [],
    // Asked again soon after: a migration may be on its way.
    60_000,
  );
  // Only a plain "no" means an older database; a test's stand-in has no answer.
  return rows[0]?.there === false
    ? {
        migrated: false,
        zones: OLD_ZONES,
        lines: OLD_LINES,
        inForce: (_z, first, last) => `(${first} <= ${last})`,
      }
    : {
        migrated: true,
        zones: NEW_ZONES,
        lines: NEW_LINES,
        inForce: (z, first, last) =>
          `zone_rule_in_force(${z}.valid_from, ${z}.valid_to, ${z}.season_from, ${z}.season_to, ${first}, ${last})`,
      };
}

/**
 * Changes when any boundary that could change an answer does. A trip carries
 * the one it was checked against.
 */
export async function boundaryVersion(): Promise<string | null> {
  const { migrated } = await boundaryTables();
  if (!migrated) return null;
  const { rows } = await referenceQuery<{ version: string }>(
    `SELECT md5(
              coalesce((SELECT string_agg(id || coalesce(checksum, '') || authority
                                          || can_enforce || can_decide_route || can_decide_pfz
                                          || coalesce(expires_on::text, ''), ',' ORDER BY id)
                          FROM geo_datasets), '')
              || coalesce((SELECT string_agg(name || kind || fishing_rule || transit_rule
                                             || coalesce(valid_from::text, '') || coalesce(valid_to::text, '')
                                             || coalesce(season_from, '') || coalesce(season_to, '')
                                             || md5(ST_AsBinary(geom)), ',' ORDER BY name)
                             FROM maritime_zones
                            WHERE dataset_id IS DISTINCT FROM 'derived-coastline'), '')) AS version`,
    [],
    60_000,
  );
  return rows[0]?.version?.slice(0, 12) ?? null;
}
