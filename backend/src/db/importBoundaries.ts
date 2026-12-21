/**
 * Brings boundary data into the database.
 *
 *   npm run db:boundaries -- --list
 *   npm run db:boundaries -- un-treaty-lines
 *   npm run db:boundaries -- marine-regions-v12 --dry-run
 *   npm run db:boundaries -- marine-regions-v12 --file downloaded.geojson
 *   npm run db:boundaries -- marine-regions-v12 --rollback
 *
 * An import is stored whole first, checked by PostGIS, and only then put in the
 * place of the one in use, all in one transaction. One that fails any check
 * changes nothing. The earlier one is kept, so it can be gone back to. Shapes
 * are never repaired or simplified on the way in.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import type { PoolClient } from 'pg';

import {
  DATASET_SOURCES,
  featureProblems,
  type BoundaryFeature,
  type DatasetDefinition,
  type DatasetSource,
} from './boundarySources';
import { closePool, withTransaction } from './pool';
import { logger } from '../utils/logger';

/** Earlier imports kept beside the one in use. */
const KEPT = 3;
/** Points added along a line, so that it bends on a flat map as it does on the globe. */
const STEP_M = 10_000;
const DOWNLOAD_MS = 120_000;

/** Thrown to undo everything on purpose. */
class DryRun extends Error {}
/** The data is not fit to be used. What is in use stays in use. */
export class ImportRefused extends Error {
  constructor(readonly problems: string[]) {
    super(`Not imported: ${problems.join('; ')}`);
  }
}

export interface ImportReport {
  dataset: string;
  revision: number | null;
  lines: number;
  areas: number;
  checksum: string;
  /** True when this very data is already in use. */
  unchanged: boolean;
  dryRun: boolean;
  /** Worth a look, and no reason to refuse. */
  notes: string[];
}

export const checksumOf = (features: readonly BoundaryFeature[]): string =>
  createHash('sha256')
    .update(
      JSON.stringify([...features].sort((a, b) => (a.properties.key < b.properties.key ? -1 : 1))),
    )
    .digest('hex');

async function describe(client: PoolClient, dataset: DatasetDefinition, on: string): Promise<void> {
  const can = dataset.capabilities;
  await client.query(
    `INSERT INTO geo_datasets (
       id, name, issuer, authority, source_url, source_version, published_on, retrieved_on,
       effective_on, expires_on, source_crs, transformation, horizontal_accuracy_m, coverage,
       licence, attribution, permitted_use, restrictions, verification, legal_status,
       source_document, can_visualise, can_warn_proximity, can_enforce, can_decide_route,
       can_decide_pfz, can_classify_legal)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
             $22,$23,$24,$25,$26,$27)
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name, issuer = EXCLUDED.issuer, authority = EXCLUDED.authority,
       source_url = EXCLUDED.source_url, source_version = EXCLUDED.source_version,
       published_on = EXCLUDED.published_on, retrieved_on = EXCLUDED.retrieved_on,
       effective_on = EXCLUDED.effective_on, expires_on = EXCLUDED.expires_on,
       source_crs = EXCLUDED.source_crs, transformation = EXCLUDED.transformation,
       horizontal_accuracy_m = EXCLUDED.horizontal_accuracy_m, coverage = EXCLUDED.coverage,
       licence = EXCLUDED.licence, attribution = EXCLUDED.attribution,
       permitted_use = EXCLUDED.permitted_use, restrictions = EXCLUDED.restrictions,
       verification = EXCLUDED.verification, legal_status = EXCLUDED.legal_status,
       source_document = EXCLUDED.source_document,
       can_visualise = EXCLUDED.can_visualise, can_warn_proximity = EXCLUDED.can_warn_proximity,
       can_enforce = EXCLUDED.can_enforce, can_decide_route = EXCLUDED.can_decide_route,
       can_decide_pfz = EXCLUDED.can_decide_pfz, can_classify_legal = EXCLUDED.can_classify_legal`,
    [
      dataset.id,
      dataset.name,
      dataset.issuer,
      dataset.authority,
      dataset.sourceUrl,
      dataset.version,
      dataset.publishedOn,
      on,
      dataset.effectiveOn,
      dataset.expiresOn,
      dataset.sourceCrs,
      dataset.transformation,
      dataset.accuracyM,
      dataset.coverage,
      dataset.licence,
      dataset.attribution,
      dataset.permittedUse,
      dataset.restrictions,
      dataset.verification,
      dataset.legalStatus,
      dataset.sourceDocument,
      can.visualise === true,
      can.proximity === true,
      can.enforce === true,
      can.route === true,
      can.pfz === true,
      can.legal === true,
    ],
  );
}

const SHAPES = `SELECT f -> 'properties' ->> 'key' AS key,
                       f -> 'properties' ->> 'neighbour' AS neighbour,
                       ST_SetSRID(ST_GeomFromGeoJSON(f -> 'geometry'), 4326) AS g
                  FROM jsonb_array_elements($1::jsonb) AS f`;

/** What only PostGIS can see: crossed rings, lines that cut one another, loose ends. */
async function inspect(
  client: PoolClient,
  json: string,
): Promise<{ problems: string[]; notes: string[] }> {
  const { rows: shapes } = await client.query<{ key: string; valid: boolean; why: string }>(
    `SELECT key, NOT ST_IsEmpty(g) AND ST_IsValid(g) AND (ST_Dimension(g) = 2 OR ST_IsSimple(g)) AS valid,
            CASE WHEN ST_IsEmpty(g) THEN 'empty'
                 WHEN NOT ST_IsValid(g) THEN ST_IsValidReason(g)
                 ELSE 'it crosses itself' END AS why
       FROM (${SHAPES}) AS s`,
    [json],
  );
  const { rows: cuts } = await client.query<{ a: string; b: string }>(
    `WITH s AS (${SHAPES})
     SELECT a.key AS a, b.key AS b FROM s a JOIN s b ON a.key < b.key
      WHERE ST_Dimension(a.g) = 1 AND ST_Dimension(b.g) = 1 AND ST_Crosses(a.g, b.g)`,
    [json],
  );
  const { rows: loose } = await client.query<{ key: string }>(
    `WITH s AS (${SHAPES})
     SELECT a.key FROM s a
      WHERE ST_Dimension(a.g) = 1
        AND NOT EXISTS (SELECT 1 FROM s b WHERE b.key <> a.key AND ST_DWithin(a.g, b.g, 0.0001))`,
    [json],
  );
  return {
    problems: [
      ...shapes.filter(({ valid }) => !valid).map(({ key, why }) => `${key}: ${why}`),
      ...cuts.map(({ a, b }) => `${a} and ${b} cut across each other`),
    ],
    notes: loose.map(({ key }) => `${key} joins no other line of this dataset`),
  };
}

/** Puts one stored revision into the tables that are read, in place of any other. */
async function activate(client: PoolClient, id: string, revision: number): Promise<void> {
  await client.query('DELETE FROM maritime_lines WHERE dataset_id = $1', [id]);
  await client.query('DELETE FROM maritime_zones WHERE dataset_id = $1', [id]);
  const features = `SELECT f -> 'properties' AS p,
                           ST_SetSRID(ST_GeomFromGeoJSON(f -> 'geometry'), 4326) AS g
                      FROM geo_dataset_revisions r, jsonb_array_elements(r.features) AS f
                     WHERE r.dataset_id = $1 AND r.revision = $2`;
  await client.query(
    `INSERT INTO maritime_lines (dataset_id, segment_key, name, kind, neighbour, legal_status,
                                 source_document, source_url, effective_on, note, geom)
     SELECT $1, p ->> 'key', p ->> 'name', p ->> 'kind', p ->> 'neighbour', p ->> 'legalStatus',
            p ->> 'document', p ->> 'url', (p ->> 'effectiveOn')::date, p ->> 'note',
            ST_Multi(ST_Segmentize(g::geography, ${STEP_M})::geometry)::geography
       FROM (${features}) AS s WHERE ST_Dimension(g) = 1`,
    [id, revision],
  );
  await client.query(
    `INSERT INTO maritime_zones (dataset_id, name, kind, official, description, source,
                                 source_version, source_updated_at, usage_note, geom)
     SELECT $1, p ->> 'name', p ->> 'kind', false, p ->> 'description', d.name,
            d.source_version, d.retrieved_on, d.restrictions, ST_Multi(g)::geography
       FROM (${features}) AS s, geo_datasets d
      WHERE d.id = $1 AND ST_Dimension(g) = 2`,
    [id, revision],
  );
  await client.query(
    `UPDATE geo_dataset_revisions
        SET status = CASE WHEN revision = $2 THEN 'active' ELSE 'retired' END,
            activated_at = CASE WHEN revision = $2 THEN now() ELSE activated_at END
      WHERE dataset_id = $1`,
    [id, revision],
  );
  await client.query(
    `UPDATE geo_datasets d
        SET active_revision = $2, last_validated_at = now(), checksum = r.checksum
       FROM geo_dataset_revisions r
      WHERE d.id = $1 AND r.dataset_id = $1 AND r.revision = $2`,
    [id, revision],
  );
}

export async function importDataset(
  definition: DatasetDefinition,
  features: BoundaryFeature[],
  options: { dryRun?: boolean; allowFewer?: boolean; on?: string } = {},
): Promise<ImportReport> {
  const problems = featureProblems(features);
  if (problems.length > 0) throw new ImportRefused(problems);
  const json = JSON.stringify(features);
  const checksum = checksumOf(features);
  const lines = features.filter(({ geometry }) => /LineString$/.test(geometry.type)).length;
  const report: ImportReport = {
    dataset: definition.id,
    revision: null,
    lines,
    areas: features.length - lines,
    checksum,
    unchanged: false,
    dryRun: options.dryRun === true,
    notes: [],
  };

  try {
    await withTransaction(async (client) => {
      await describe(client, definition, options.on ?? definition.retrievedOn);
      // Two imports of one dataset at a time would both take the same number.
      const { rows } = await client.query<{
        active_revision: number | null;
        checksum: string | null;
      }>('SELECT active_revision, checksum FROM geo_datasets WHERE id = $1 FOR UPDATE', [
        definition.id,
      ]);
      const inspected = await inspect(client, json);
      report.notes.push(...inspected.notes);
      if (inspected.problems.length > 0) throw new ImportRefused(inspected.problems);

      const active = rows[0]?.active_revision ?? null;
      if (active !== null && rows[0]?.checksum === checksum) {
        report.unchanged = true;
        report.revision = active;
        await client.query('UPDATE geo_datasets SET last_validated_at = now() WHERE id = $1', [
          definition.id,
        ]);
      } else {
        const { rows: gone } = await client.query<{ key: string }>(
          `SELECT f -> 'properties' ->> 'key' AS key
             FROM geo_dataset_revisions r, jsonb_array_elements(r.features) AS f
            WHERE r.dataset_id = $1 AND r.revision = $2
              AND NOT f -> 'properties' ->> 'key' = ANY($3::text[])`,
          [definition.id, active, features.map(({ properties }) => properties.key)],
        );
        // Half a download looks just like a shorter list.
        if (gone.length > 0 && !options.allowFewer) {
          throw new ImportRefused([
            `${gone.map(({ key }) => key).join(', ')} would disappear (use --allow-fewer if that is right)`,
          ]);
        }
        const { rows: next } = await client.query<{ revision: number }>(
          `INSERT INTO geo_dataset_revisions (dataset_id, revision, status, checksum, feature_count, features)
           SELECT $1, coalesce(max(revision), 0) + 1, 'staged', $2, $3, $4::jsonb
             FROM geo_dataset_revisions WHERE dataset_id = $1
           RETURNING revision`,
          [definition.id, checksum, features.length, json],
        );
        report.revision = next[0]?.revision as number;
        await activate(client, definition.id, report.revision);
        await client.query(
          `DELETE FROM geo_dataset_revisions WHERE dataset_id = $1 AND revision <= $2`,
          [definition.id, report.revision - 1 - KEPT],
        );
      }
      if (options.dryRun) throw new DryRun();
    });
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
  }
  return report;
}

/** Back to the import before the one in use. Returns its number. */
export async function rollbackDataset(id: string): Promise<number> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<{ revision: number }>(
      `SELECT r.revision FROM geo_dataset_revisions r JOIN geo_datasets d ON d.id = r.dataset_id
        WHERE d.id = $1 AND r.revision < d.active_revision
        ORDER BY r.revision DESC LIMIT 1 FOR UPDATE OF d`,
      [id],
    );
    const revision = rows[0]?.revision;
    if (revision === undefined) throw new ImportRefused([`${id} has no earlier import`]);
    await activate(client, id, revision);
    return revision;
  });
}

/** The treaties and the award: in this repository, so no seed needs a network. */
export async function importBuiltIn(): Promise<ImportReport[]> {
  const reports: ImportReport[] = [];
  for (const { definition, builtIn } of DATASET_SOURCES) {
    if (builtIn) {
      reports.push(await importDataset(definition, builtIn(), { allowFewer: true }));
    }
  }
  return reports;
}

async function read(source: DatasetSource, file: string | null): Promise<BoundaryFeature[]> {
  if (source.builtIn) return source.builtIn();
  const { download } = source;
  if (!download) throw new Error('This dataset has no source to read');
  let text: string;
  if (file) text = readFileSync(file, 'utf8');
  else {
    const response = await fetch(download.url, {
      // Names the kind of program and nobody in particular.
      headers: { 'User-Agent': 'marine-research-prototype/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(DOWNLOAD_MS),
    });
    if (!response.ok) throw new Error(`The download failed with status ${response.status}`);
    text = await response.text();
  }
  const parsed = JSON.parse(text) as { features?: unknown };
  if (!Array.isArray(parsed.features)) throw new ImportRefused(['it is not a list of features']);
  return download.read(parsed.features as Parameters<typeof download.read>[0]);
}

async function main(args: string[]): Promise<void> {
  const after = (flag: string): string | null => {
    const at = args.indexOf(flag);
    return at < 0 ? null : (args[at + 1] ?? null);
  };
  const file = after('--file');
  const id = args.find((arg) => !arg.startsWith('--') && arg !== file);
  if (!id || args.includes('--list')) {
    for (const { definition, builtIn } of DATASET_SOURCES) {
      logger.info(
        { id: definition.id, authority: definition.authority, licence: definition.licence },
        `${definition.name} (${builtIn ? 'in this repository' : 'downloaded'})`,
      );
    }
    return;
  }
  if (args.includes('--rollback')) {
    logger.info(
      { dataset: id, revision: await rollbackDataset(id) },
      'Went back to an earlier import',
    );
    return;
  }
  const source = DATASET_SOURCES.find(({ definition }) => definition.id === id);
  if (!source) throw new Error(`There is no dataset "${id}". Use --list to see them.`);
  const report = await importDataset(source.definition, await read(source, file), {
    dryRun: args.includes('--dry-run'),
    allowFewer: args.includes('--allow-fewer'),
    ...(source.builtIn ? {} : { on: new Date().toISOString().slice(0, 10) }),
  });
  logger.info(
    report,
    report.dryRun
      ? 'Checked. Nothing was changed.'
      : report.unchanged
        ? 'Already in use'
        : 'Imported and in use',
  );
}

if (require.main === module) {
  main(process.argv.slice(2))
    .catch((error: unknown) => {
      logger.error({ err: error }, 'The boundary data was not changed');
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
