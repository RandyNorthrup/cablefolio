// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { BACKUP_MESSAGE_MAX_LENGTH } from '../../shared/constants.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  BackupDestination,
  BackupOutcome,
  BackupProvider,
  BackupRun,
} from '../../shared/schemas/backup.ts';

// Backup destinations and their runs (migration 0121). A destination row keeps
// its access key's secret and its passphrase sealed; `toDestination` is the
// only way a row leaves this module for a reply, and it carries neither. Runs
// are written when they start and closed when they end, so a run cut short by
// the Worker stopping is still on the list (and is closed as failed by
// `closeStaleRuns`).
//
// A destination is one organization's (0125): every read and write that finds
// destinations names the organization, so another organization's destination is
// answered as if it were not there, and a run is reached only through a
// destination already found that way. `listAllDestinations` alone reads every
// organization's, for re-sealing under a rotated platform key.

interface DestinationRow {
  id: string;
  name: string;
  provider: BackupProvider;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  access_key_id: string;
  secret_sealed: string;
  passphrase_sealed: string;
  keep: number;
  hour_utc: number;
  enabled: number;
  origin: string;
  scheduled_on: string | null;
  created_by_username: string;
  created_at: string;
  updated_at: string;
  organization_id: string;
}

interface RunRow {
  id: string;
  destination_id: string;
  trigger: BackupRun['trigger'];
  outcome: BackupOutcome;
  started_at: string;
  finished_at: string | null;
  archive_key: string;
  manifest_key: string;
  bytes: number;
  parts: number;
  files: number;
  message: string;
  pruned_at: string | null;
  username: string;
}

/**
 * A destination as stored: the public fields, its sealed values, where it was
 * saved from, and the organization whose data it backs up.
 */
export interface DestinationRecord extends Omit<BackupDestination, 'lastRun'> {
  readonly secretSealed: string;
  readonly passphraseSealed: string;
  readonly origin: string;
  readonly organizationId: string;
}

const DESTINATION_COLUMNS = `id, name, provider, endpoint, region, bucket, prefix, access_key_id,
  secret_sealed, passphrase_sealed, keep, hour_utc, enabled, origin, scheduled_on,
  created_by_username, created_at, updated_at, organization_id`;
const RUN_COLUMNS = `id, destination_id, trigger, outcome, started_at, finished_at, archive_key,
  manifest_key, bytes, parts, files, message, pruned_at, username`;

function toRecord(row: DestinationRow): DestinationRecord {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    endpoint: row.endpoint,
    region: row.region,
    bucket: row.bucket,
    prefix: row.prefix,
    accessKeyId: row.access_key_id,
    keep: row.keep,
    hourUtc: row.hour_utc,
    enabled: row.enabled === 1,
    createdByUsername: row.created_by_username,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    secretSealed: row.secret_sealed,
    passphraseSealed: row.passphrase_sealed,
    origin: row.origin,
    organizationId: row.organization_id,
  };
}

function toRun(row: RunRow): BackupRun {
  return {
    id: row.id,
    destinationId: row.destination_id,
    trigger: row.trigger,
    outcome: row.outcome,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    archiveKey: row.archive_key,
    manifestKey: row.manifest_key,
    bytes: row.bytes,
    parts: row.parts,
    files: row.files,
    message: row.message,
    prunedAt: row.pruned_at,
    username: row.username,
  };
}

/** The destination as a reply carries it: never a sealed value, always its newest run. */
export function toDestination(
  record: DestinationRecord,
  lastRun: BackupRun | null,
): BackupDestination {
  return {
    id: record.id,
    name: record.name,
    provider: record.provider,
    endpoint: record.endpoint,
    region: record.region,
    bucket: record.bucket,
    prefix: record.prefix,
    accessKeyId: record.accessKeyId,
    keep: record.keep,
    hourUtc: record.hourUtc,
    enabled: record.enabled,
    createdByUsername: record.createdByUsername,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastRun,
  };
}

/** The organization's destinations, by name. */
export async function listDestinations(
  db: D1Database,
  organizationId: string,
): Promise<DestinationRecord[]> {
  const rows = await selectAll<DestinationRow>(
    db
      .prepare(
        `SELECT ${DESTINATION_COLUMNS} FROM backup_destinations WHERE organization_id = ?1
         ORDER BY name COLLATE NOCASE, id`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => toRecord(row));
}

/** Every organization's destinations: what a rotation of the platform's credential key re-seals. */
export async function listAllDestinations(db: D1Database): Promise<DestinationRecord[]> {
  const rows = await selectAll<DestinationRow>(
    db.prepare(`SELECT ${DESTINATION_COLUMNS} FROM backup_destinations ORDER BY id`),
  );
  return rows.map((row) => toRecord(row));
}

/** One of the organization's destinations; null for another organization's, as for none. */
export async function getDestination(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<DestinationRecord | null> {
  const row = await selectOne<DestinationRow>(
    db
      .prepare(
        `SELECT ${DESTINATION_COLUMNS} FROM backup_destinations WHERE id = ?1 AND organization_id = ?2`,
      )
      .bind(id, organizationId),
  );
  return row === null ? null : toRecord(row);
}

/** Everything a new destination is stored with; the two secrets already sealed under its id. */
export interface NewDestination {
  readonly id: string;
  readonly name: string;
  readonly provider: BackupProvider;
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly prefix: string;
  readonly accessKeyId: string;
  readonly secretSealed: string;
  readonly passphraseSealed: string;
  readonly keep: number;
  readonly hourUtc: number;
  readonly enabled: boolean;
  readonly origin: string;
  readonly createdBy: string;
  readonly createdByUsername: string;
}

export async function createDestination(
  db: D1Database,
  organizationId: string,
  input: NewDestination,
): Promise<DestinationRecord> {
  const at = nowIso();
  await db
    .prepare(
      `INSERT INTO backup_destinations (id, name, provider, endpoint, region, bucket, prefix,
         access_key_id, secret_sealed, passphrase_sealed, keep, hour_utc, enabled, origin,
         created_by, created_by_username, created_at, updated_at, organization_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17, ?18)`,
    )
    .bind(
      input.id,
      input.name,
      input.provider,
      input.endpoint,
      input.region,
      input.bucket,
      input.prefix,
      input.accessKeyId,
      input.secretSealed,
      input.passphraseSealed,
      input.keep,
      input.hourUtc,
      input.enabled ? 1 : 0,
      input.origin,
      input.createdBy,
      input.createdByUsername,
      at,
      organizationId,
    )
    .run();
  const created = await getDestination(db, organizationId, input.id);
  if (created === null) {
    throw new Error('The backup destination was not stored');
  }
  return created;
}

/** The stored fields a change may set, by their column; the secrets already sealed. */
export interface DestinationChange {
  readonly name?: string | undefined;
  readonly provider?: BackupProvider | undefined;
  readonly endpoint?: string | undefined;
  readonly region?: string | undefined;
  readonly bucket?: string | undefined;
  readonly prefix?: string | undefined;
  readonly accessKeyId?: string | undefined;
  readonly secretSealed?: string | undefined;
  readonly passphraseSealed?: string | undefined;
  readonly keep?: number | undefined;
  readonly hourUtc?: number | undefined;
  readonly enabled?: boolean | undefined;
  readonly origin?: string | undefined;
}

const CHANGE_COLUMNS: Readonly<Record<keyof DestinationChange, string>> = {
  name: 'name',
  provider: 'provider',
  endpoint: 'endpoint',
  region: 'region',
  bucket: 'bucket',
  prefix: 'prefix',
  accessKeyId: 'access_key_id',
  secretSealed: 'secret_sealed',
  passphraseSealed: 'passphrase_sealed',
  keep: 'keep',
  hourUtc: 'hour_utc',
  enabled: 'enabled',
  origin: 'origin',
};

/** Change one of the organization's destinations; null when it has none by that id. */
export async function updateDestination(
  db: D1Database,
  organizationId: string,
  id: string,
  change: DestinationChange,
): Promise<DestinationRecord | null> {
  if ((await getDestination(db, organizationId, id)) === null) {
    return null;
  }
  const patch: Record<string, unknown> = { ...change };
  if (change.enabled !== undefined) {
    patch['enabled'] = change.enabled ? 1 : 0;
  }
  await updateRow(db, 'backup_destinations', id, patch, CHANGE_COLUMNS);
  return await getDestination(db, organizationId, id);
}

/** Remove one of the organization's destinations and its runs; another organization's is untouched. */
export async function deleteDestination(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<void> {
  await db
    .prepare('DELETE FROM backup_destinations WHERE id = ?1 AND organization_id = ?2')
    .bind(id, organizationId)
    .run();
}

/**
 * Re-seal a destination's two secrets (key rotation) while it still holds the
 * two that `was` read; nothing else changes, not even `updated_at`.
 */
export async function resealDestination(
  db: D1Database,
  was: Pick<DestinationRecord, 'id' | 'secretSealed' | 'passphraseSealed'>,
  secretSealed: string,
  passphraseSealed: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE backup_destinations SET secret_sealed = ?1, passphrase_sealed = ?2
       WHERE id = ?3 AND secret_sealed = ?4 AND passphrase_sealed = ?5`,
    )
    .bind(secretSealed, passphraseSealed, was.id, was.secretSealed, was.passphraseSealed)
    .run();
}

/**
 * Claim tonight's scheduled run of a destination: true for exactly one caller
 * per UTC day, because the update only matches while `scheduled_on` is not
 * already `day`.
 */
export async function claimScheduledRun(db: D1Database, id: string, day: string): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE backup_destinations SET scheduled_on = ?1
       WHERE id = ?2 AND enabled = 1 AND (scheduled_on IS NULL OR scheduled_on <> ?1)`,
    )
    .bind(day, id)
    .run();
  return result.meta.changes === 1;
}

/** Where a destination writes, as a run remembers it. */
function targetOf(destination: Pick<DestinationRecord, 'endpoint' | 'bucket'>): string {
  return `${destination.endpoint}/${destination.bucket}`;
}

export interface NewRun {
  readonly destination: DestinationRecord;
  readonly trigger: BackupRun['trigger'];
  readonly userId: string | null;
  readonly username: string;
}

export async function startRun(db: D1Database, input: NewRun): Promise<BackupRun> {
  const id = newId();
  await db
    .prepare(
      `INSERT INTO backup_runs (id, destination_id, trigger, outcome, started_at, user_id, username, target)
       VALUES (?1, ?2, ?3, 'running', ?4, ?5, ?6, ?7)`,
    )
    .bind(
      id,
      input.destination.id,
      input.trigger,
      nowIso(),
      input.userId,
      input.username,
      targetOf(input.destination),
    )
    .run();
  const run = await getRun(db, id);
  if (run === null) {
    throw new Error('The backup run was not stored');
  }
  return run;
}

export async function getRun(db: D1Database, id: string): Promise<BackupRun | null> {
  const row = await selectOne<RunRow>(
    db.prepare(`SELECT ${RUN_COLUMNS} FROM backup_runs WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toRun(row);
}

/** How a run ended. */
export interface RunEnd {
  readonly outcome: 'succeeded' | 'failed';
  readonly archiveKey: string;
  readonly manifestKey: string;
  readonly bytes: number;
  readonly parts: number;
  readonly files: number;
  readonly message: string;
}

export async function finishRun(db: D1Database, id: string, end: RunEnd): Promise<BackupRun> {
  await db
    .prepare(
      `UPDATE backup_runs SET outcome = ?1, finished_at = ?2, archive_key = ?3, manifest_key = ?4,
         bytes = ?5, parts = ?6, files = ?7, message = ?8
       WHERE id = ?9`,
    )
    .bind(
      end.outcome,
      nowIso(),
      end.archiveKey,
      end.manifestKey,
      end.bytes,
      end.parts,
      end.files,
      end.message.slice(0, BACKUP_MESSAGE_MAX_LENGTH),
      id,
    )
    .run();
  const run = await getRun(db, id);
  if (run === null) {
    throw new Error('The backup run disappeared before it ended');
  }
  return run;
}

/** Add a sentence to a finished run's message (retention's note after a success). */
export async function noteOnRun(db: D1Database, id: string, note: string): Promise<BackupRun> {
  await db
    .prepare('UPDATE backup_runs SET message = substr(message || ?1, 1, ?2) WHERE id = ?3')
    .bind(note, BACKUP_MESSAGE_MAX_LENGTH, id)
    .run();
  const run = await getRun(db, id);
  if (run === null) {
    throw new Error('The backup run disappeared');
  }
  return run;
}

export async function listRuns(
  db: D1Database,
  destinationId: string,
  limit: number,
): Promise<BackupRun[]> {
  const rows = await selectAll<RunRow>(
    db
      .prepare(
        `SELECT ${RUN_COLUMNS} FROM backup_runs WHERE destination_id = ?1
         ORDER BY started_at DESC, id DESC LIMIT ?2`,
      )
      .bind(destinationId, limit),
  );
  return rows.map((row) => toRun(row));
}

/** Each of the organization's destinations' newest run, by destination id. */
export async function latestRuns(
  db: D1Database,
  organizationId: string,
): Promise<Map<string, BackupRun>> {
  const rows = await selectAll<RunRow>(
    db
      .prepare(
        `SELECT ${RUN_COLUMNS} FROM backup_runs r
         WHERE r.destination_id IN (SELECT id FROM backup_destinations WHERE organization_id = ?1)
           AND r.id = (SELECT id FROM backup_runs x WHERE x.destination_id = r.destination_id
                       ORDER BY x.started_at DESC, x.id DESC LIMIT 1)`,
      )
      .bind(organizationId),
  );
  return new Map(rows.map((row) => [row.destination_id, toRun(row)]));
}

/**
 * The successful runs past the newest `keep` whose objects are still in the
 * bucket the destination writes to, oldest first. What it wrote to a bucket it
 * has since left is not deleted from there, nor said to be.
 */
export async function runsBeyondRetention(
  db: D1Database,
  destination: DestinationRecord,
): Promise<BackupRun[]> {
  const rows = await selectAll<RunRow>(
    db
      .prepare(
        `SELECT ${RUN_COLUMNS} FROM backup_runs
         WHERE destination_id = ?1 AND outcome = 'succeeded' AND pruned_at IS NULL
           AND target IN ('', ?3)
           AND id NOT IN (SELECT id FROM backup_runs WHERE destination_id = ?1 AND outcome = 'succeeded'
                          ORDER BY started_at DESC, id DESC LIMIT ?2)
         ORDER BY started_at, id`,
      )
      .bind(destination.id, destination.keep, targetOf(destination)),
  );
  return rows.map((row) => toRun(row));
}

export async function markPruned(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE backup_runs SET pruned_at = ?1 WHERE id = ?2').bind(nowIso(), id).run();
}

/**
 * The organization's runs still marked running that started before `before`:
 * the Worker stopped under them.
 */
export async function staleRuns(
  db: D1Database,
  organizationId: string,
  before: string,
): Promise<BackupRun[]> {
  const rows = await selectAll<RunRow>(
    db
      .prepare(
        `SELECT ${RUN_COLUMNS} FROM backup_runs WHERE outcome = 'running' AND started_at < ?1
           AND destination_id IN (SELECT id FROM backup_destinations WHERE organization_id = ?2)`,
      )
      .bind(before, organizationId),
  );
  return rows.map((row) => toRun(row));
}
