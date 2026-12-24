// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BACKUP_CATCH_UP_HOURS,
  BACKUP_FORMAT,
  BACKUP_HOURS_PER_DAY,
  BACKUP_MAX_OBJECTS,
  BACKUP_RUN_OBJECTS,
  BACKUP_RUN_STALE_MINUTES,
  EXPORT_FORMAT_VERSION,
  MILLISECONDS_PER_SECOND,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
} from '../../shared/constants.ts';
import { plural } from '../../shared/plural.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import { recordAuditEvent } from '../db/audit.ts';
import {
  claimScheduledRun,
  type DestinationRecord,
  finishRun,
  listDestinations,
  markPruned,
  noteOnRun,
  runsBeyondRetention,
  staleRuns,
  startRun,
} from '../db/backups.ts';
import { exportTableColumns, loadExport } from '../db/export.ts';
import { getOrganization } from '../db/organizations.ts';
import { listManagerEmails } from '../db/users.ts';
import { sendMail } from '../email/send.ts';
import { backupFailedMail } from '../email/templates.ts';
import { featuresOf } from '../http/plan.ts';
import { logEvent } from '../log.ts';
import { chunksOf, zipStoredStream, type ZipStreamEntry } from '../office/zip.ts';
import { openOrgSealed } from '../routes/sealed.ts';
import { cipherFields, freshArchiveParameters, deriveArchiveKey, sealStream } from './archive.ts';
import {
  type ArchivedFile,
  EXPORT_ENTRY,
  exportCounts,
  FILES_FOLDER,
  FILES_INDEX_ENTRY,
  objectKeysOf,
  TABLES_ENTRY,
} from './contents.ts';
import { type Fetcher, S3Client, type UploadedPart } from './s3.ts';
import { amzDate } from './sigv4.ts';
import type { BackupManifest, BackupRun, BackupTestResult } from '../../shared/schemas/backup.ts';
import type { AppConfig, CredentialKeys } from '../env.ts';

// One backup, start to finish: open the destination's secrets, read the full
// export in one consistent snapshot, stream it and every object it names
// through a stored ZIP, seal the ZIP segment by segment
// (worker/backup/archive.ts), send each sealed segment as one part of a
// multipart upload, write the manifest beside it, then delete the backups past
// the destination's retention. Every run is a row from the moment it starts
// (worker/db/backups.ts), so a run the Worker cut short is still seen.
//
// A destination is one organization's (migration 0125), and so is everything a
// run does: the export it reads is that organization's alone (`loadExport`
// under the organization's estate scope: its clients and everything under them,
// its own settings and libraries, its members), so the photos and files it
// carries are only the ones that export names; the manifest names the
// organization; the audit row lands in its log; and a failure is mailed to its
// managers alone. The scheduled handler (worker/index.ts) calls `runDueBackups`
// and `closeStaleRuns` once per organization every five minutes: on a plan with
// scheduled backups, each of its enabled destinations whose hour it is, or was
// within the last few, and that has not run for that day, is claimed for the
// day and backed up. A failure is recorded on the run, written to the audit
// log, shown on the attention list (worker/db/overview.ts reads the newest
// run), and mailed to every manager of the organization with an email address
// when mail is set up. A run started by hand answers the person who started it
// directly, so it is not mailed.
//
// This module only ever runs against D1, R2, and the outbound fetch, so it is
// verified by the workerd tests (test/backups.test.ts) against a fake S3 that
// checks every signature, not by a coverage figure; the pure parts it calls —
// the signer, the S3 client, the archive — are counted in the node project.

const ARCHIVE_TYPE = 'application/octet-stream';
const MANIFEST_TYPE = 'application/json';
const PROBE_TYPE = 'text/plain; charset=utf-8';
/** How much of the run's id the object names carry: enough that two runs in one second never collide. */
const RUN_ID_IN_NAME = 8;
const encoder = new TextEncoder();

/** What a backup needs from the Worker. */
export interface BackupDeps {
  readonly db: D1Database;
  readonly bucket: R2Bucket;
  readonly config: AppConfig;
  readonly fetcher: Fetcher;
}

/** Who started a run by hand; null for the scheduled handler. */
export interface RunActor {
  readonly id: string;
  readonly username: string;
}

/**
 * The AES-GCM associated data binding each sealed value to its destination
 * (worker/crypto/aead.ts). A destination id is one row's, and the row never
 * leaves its organization (0125), so a sealed value copied into another
 * organization's destination does not open there.
 */
export function backupSecretContext(id: string): string {
  return `backup-secret:${id}`;
}
export function backupPassphraseContext(id: string): string {
  return `backup-passphrase:${id}`;
}

function keysOrThrow(config: AppConfig): CredentialKeys {
  if (config.credentialKeys === null) {
    throw new Error(
      'CREDENTIAL_KEY is not set on the Worker, so the destination’s secret and passphrase cannot be opened',
    );
  }
  return config.credentialKeys;
}

/** The destination's S3 client and passphrase, opened from their sealed forms. */
async function openTarget(
  deps: BackupDeps,
  destination: DestinationRecord,
): Promise<{ client: S3Client; passphrase: string }> {
  const keys = keysOrThrow(deps.config);
  const secret = await openOrgSealed(
    deps.db,
    keys,
    destination.organizationId,
    destination.secretSealed,
    backupSecretContext(destination.id),
  );
  const passphrase = await openOrgSealed(
    deps.db,
    keys,
    destination.organizationId,
    destination.passphraseSealed,
    backupPassphraseContext(destination.id),
  );
  const client = new S3Client(
    {
      endpoint: destination.endpoint,
      region: destination.region,
      bucket: destination.bucket,
      accessKeyId: destination.accessKeyId,
      secretAccessKey: secret,
    },
    deps.fetcher,
  );
  return { client, passphrase };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Write a small object under the prefix and delete it again: the destination's keys reach the bucket. */
export async function testDestination(
  deps: BackupDeps,
  destination: DestinationRecord,
): Promise<BackupTestResult> {
  const { client } = await openTarget(deps, destination);
  const probeKey = `${destination.prefix}probe-${crypto.randomUUID()}.txt`;
  await client.putObject(
    probeKey,
    encoder.encode(
      `Written by ${deps.config.appName} to test this backup destination; safe to delete.\n`,
    ),
    PROBE_TYPE,
  );
  await client.deleteObject(probeKey);
  return {
    probeKey,
    message: `Wrote and deleted ${probeKey} in ${destination.bucket}: the keys can write and delete there.`,
  };
}

/** What the plain archive held, filled in as the ZIP is streamed. */
export interface ArchiveTally {
  readonly files: ArchivedFile[];
  readonly missing: string[];
}

/** The plain archive's entries: the export and its tables' columns, each object as it is read from R2, then the files index. */
export async function* archiveEntries(
  bucket: R2Bucket,
  exportBytes: Uint8Array,
  keys: readonly string[],
  made: Date,
  tally: ArchiveTally,
): AsyncGenerator<ZipStreamEntry> {
  yield { name: EXPORT_ENTRY, modified: made, data: exportBytes };
  yield {
    name: TABLES_ENTRY,
    modified: made,
    data: encoder.encode(JSON.stringify(exportTableColumns())),
  };
  for (const key of keys) {
    const object = await bucket.get(key);
    if (object === null) {
      tally.missing.push(key);
      continue;
    }
    tally.files.push({
      key,
      // An object stored without a type is bytes of no stated kind, which is what this type says.
      contentType: object.httpMetadata?.contentType ?? ARCHIVE_TYPE,
      bytes: object.size,
    });
    yield { name: `${FILES_FOLDER}${key}`, modified: object.uploaded, data: object.body };
  }
  yield {
    name: FILES_INDEX_ENTRY,
    modified: made,
    data: encoder.encode(JSON.stringify(tally.files)),
  };
}

/** The archive's and the manifest's keys: the prefix, the moment in UTC, and the run, so two never collide. */
function objectNames(
  prefix: string,
  made: Date,
  runId: string,
): { archive: string; manifest: string } {
  const stem = `${prefix}backup-${amzDate(made)}-${runId.slice(0, RUN_ID_IN_NAME)}`;
  return { archive: `${stem}.enc`, manifest: `${stem}.manifest.json` };
}

/** Delete the backups past the destination's retention; a note on any it could not, or ''. */
async function prune(
  deps: BackupDeps,
  client: S3Client,
  destination: DestinationRecord,
): Promise<string> {
  const failed: string[] = [];
  for (const old of await runsBeyondRetention(deps.db, destination)) {
    try {
      await client.deleteObject(old.archiveKey);
      await client.deleteObject(old.manifestKey);
      await markPruned(deps.db, old.id);
    } catch (error) {
      failed.push(`${old.archiveKey} (${messageOf(error)})`);
    }
  }
  return failed.length === 0
    ? ''
    : ` Retention could not delete ${failed.join('; ')}; it tries again after the next backup.`;
}

/** The sentence a successful run keeps. */
function successMessage(rows: number, tally: ArchiveTally, bytes: number, parts: number): string {
  const fileBytes = tally.files.reduce((sum, file) => sum + file.bytes, 0);
  const missing =
    tally.missing.length === 0
      ? ''
      : ` ${plural(tally.missing.length, 'file the export names was', 'files the export names were')} not in storage; the manifest lists them.`;
  return (
    `Backed up ${plural(rows, 'row', 'rows')} and ${plural(tally.files.length, 'file', 'files')} ` +
    `(${formatFileSize(fileBytes)}) as ${formatFileSize(bytes)} in ${plural(parts, 'part', 'parts')}.${missing}`
  );
}

/**
 * Back up to one destination now. Answers the finished run, succeeded or
 * failed; only a failure to write the run row itself throws.
 */
export async function runBackup(
  deps: BackupDeps,
  destination: DestinationRecord,
  trigger: BackupRun['trigger'],
  actor: RunActor | null,
): Promise<BackupRun> {
  const run = await startRun(deps.db, {
    destination,
    trigger,
    userId: actor?.id ?? null,
    username: actor?.username ?? '',
  });
  const made = new Date();
  const names = objectNames(destination.prefix, made, run.id);
  let upload: { client: S3Client; id: string } | null = null;
  // An archive that is in the bucket and has no manifest yet, so opens for nobody.
  let unlisted: S3Client | null = null;
  const parts: (UploadedPart & { bytes: number; sha256: string })[] = [];
  try {
    const { client, passphrase } = await openTarget(deps, destination);
    const organization = await getOrganization(deps.db, destination.organizationId);
    if (organization === null) {
      throw new Error('The organization this destination backs up is gone');
    }
    // The organization's own export: every client of it and nothing of
    // another's.
    const body = await loadExport(deps.db, deps.config.appName, {
      organizationId: organization.id,
      clientId: null,
    });
    const keys = objectKeysOf(body);
    if (keys.length > BACKUP_MAX_OBJECTS) {
      throw new Error(
        `The export names ${String(keys.length)} photos and files; one backup carries at most ${String(BACKUP_MAX_OBJECTS)}`,
      );
    }
    const { salt, noncePrefix } = freshArchiveParameters();
    const archiveId = crypto.randomUUID();
    const cipher = { archiveId, key: await deriveArchiveKey(passphrase, salt), noncePrefix };
    const tally: ArchiveTally = { files: [], missing: [] };
    const plainStream = zipStoredStream(
      archiveEntries(deps.bucket, encoder.encode(JSON.stringify(body)), keys, made, tally),
    );
    upload = { client, id: await client.createMultipartUpload(names.archive, ARCHIVE_TYPE) };
    let plainBytes = 0;
    for await (const segment of sealStream(chunksOf(plainStream), cipher)) {
      const sent = await client.uploadPart(names.archive, upload.id, segment.number, segment.bytes);
      parts.push({ ...sent, bytes: segment.bytes.length, sha256: segment.sha256 });
      plainBytes += segment.plainBytes;
    }
    await client.completeMultipartUpload(names.archive, upload.id, parts);
    upload = null;
    unlisted = client;
    const counts = exportCounts(body);
    const archiveBytes = parts.reduce((sum, part) => sum + part.bytes, 0);
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      archiveId,
      createdAt: made.toISOString(),
      app: deps.config.appName,
      organization: { id: organization.id, name: organization.name },
      archive: { key: names.archive, bytes: archiveBytes },
      ...cipherFields(salt, noncePrefix),
      parts: parts.map((part) => ({
        number: part.partNumber,
        bytes: part.bytes,
        sha256: part.sha256,
      })),
      plain: { bytes: plainBytes },
      contents: {
        exportFormat: EXPORT_FORMAT_VERSION,
        tables: counts.tables,
        rows: counts.rows,
        files: tally.files.length,
        fileBytes: tally.files.reduce((sum, file) => sum + file.bytes, 0),
        missing: tally.missing,
      },
    };
    await client.putObject(
      names.manifest,
      encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`),
      MANIFEST_TYPE,
    );
    unlisted = null;
    const finished = await finishRun(deps.db, run.id, {
      outcome: 'succeeded',
      archiveKey: names.archive,
      manifestKey: names.manifest,
      bytes: archiveBytes,
      parts: parts.length,
      files: tally.files.length,
      message: successMessage(counts.rows, tally, archiveBytes, parts.length),
    });
    const pruneNote = await prune(deps, client, destination);
    return pruneNote === '' ? finished : await noteOnRun(deps.db, run.id, pruneNote);
  } catch (error) {
    let message = messageOf(error);
    if (upload !== null) {
      try {
        await upload.client.abortMultipartUpload(names.archive, upload.id);
      } catch (abortError) {
        message += ` The unfinished upload could not be abandoned (${messageOf(abortError)}); the bucket's lifecycle rules clear it.`;
      }
    }
    if (unlisted !== null) {
      try {
        await unlisted.deleteObject(names.archive);
      } catch (deleteError) {
        message += ` ${names.archive} was left without its manifest and could not be deleted (${messageOf(deleteError)}); delete it by hand.`;
      }
    }
    return await finishRun(deps.db, run.id, {
      outcome: 'failed',
      archiveKey: '',
      manifestKey: '',
      bytes: 0,
      parts: parts.length,
      files: 0,
      message,
    });
  }
}

/**
 * Tell the destination's organization's managers a scheduled backup failed,
 * when mail is set up; how many were told.
 */
async function mailFailure(
  deps: BackupDeps,
  destination: DestinationRecord,
  run: BackupRun,
): Promise<number> {
  const mail = deps.config.mail;
  const organization = await getOrganization(deps.db, destination.organizationId);
  // A destination goes with its organization (0125), so one with none has
  // nobody to tell.
  if (mail === null || organization === null) {
    return 0;
  }
  const link = destination.origin === '' ? '' : `${destination.origin}/backups`;
  let sent = 0;
  for (const to of await listManagerEmails(deps.db, destination.organizationId)) {
    try {
      await sendMail(
        mail,
        backupFailedMail('en', {
          to,
          app: deps.config.appName,
          organization: organization.name,
          destination: destination.name,
          startedAt: run.startedAt,
          why: run.message,
          link,
        }),
      );
      sent += 1;
    } catch (error) {
      logEvent({
        level: 'warn',
        event: 'mail',
        message: 'backup failure mail not sent',
        detail: messageOf(error),
      });
    }
  }
  return sent;
}

/** Audit a run's end as the app itself (a scheduled run) and tell the managers when it failed. */
async function recordScheduledEnd(
  deps: BackupDeps,
  destination: DestinationRecord,
  run: BackupRun,
): Promise<void> {
  await recordAuditEvent(deps.db, {
    organizationId: destination.organizationId,
    action: run.outcome === 'succeeded' ? 'backup_succeeded' : 'backup_failed',
    actorId: null,
    actorUsername: deps.config.appName,
    ip: '',
    userAgent: '',
    detail: `${destination.name}: ${run.message}`,
  });
  if (run.outcome === 'failed') {
    await mailFailure(deps, destination, run);
  }
}

/**
 * What one run of the scheduled job has spent on backups. They share one
 * Worker's requests, so after a large one, or one that failed (which may have
 * failed for want of them), the rest are left to the next run, minutes later.
 */
export class BackupAllowance {
  #objects = 0;
  #failed = false;

  get spent(): boolean {
    return this.#failed || this.#objects >= BACKUP_RUN_OBJECTS;
  }

  add(run: BackupRun): void {
    this.#objects += run.files + run.parts;
    this.#failed ||= run.outcome === 'failed';
  }
}

/**
 * The UTC day whose backup at `hourUtc` is due now, or null while none is: it
 * may start a few hours late, past midnight too, and is still that day's.
 */
function dueDay(now: Date, hourUtc: number): string | null {
  const hoursLate = (now.getUTCHours() - hourUtc + BACKUP_HOURS_PER_DAY) % BACKUP_HOURS_PER_DAY;
  if (hoursLate >= BACKUP_CATCH_UP_HOURS) {
    return null;
  }
  const due = new Date(now.getTime() - hoursLate * SECONDS_PER_HOUR * MILLISECONDS_PER_SECOND);
  return due.toISOString().slice(0, 'YYYY-MM-DD'.length);
}

/**
 * Back up every one of the organization's destinations whose hour it is, or was
 * within the last few, and that has not run today, while `allowance` lasts; how
 * many ran. Scheduled backups are a paid plan's, so an organization whose plan
 * lacks `scheduled_backups` — the Free plan, or one that moved down to it —
 * keeps its destinations to see and remove, and nothing is written to them
 * until the plan includes the feature again.
 */
export async function runDueBackups(
  deps: BackupDeps,
  organizationId: string,
  now: Date,
  allowance: BackupAllowance = new BackupAllowance(),
): Promise<number> {
  const organization = await getOrganization(deps.db, organizationId);
  if (
    organization !== null &&
    !featuresOf(organization, deps.config.tiers).includes('scheduled_backups')
  ) {
    return 0;
  }
  let ran = 0;
  for (const destination of await listDestinations(deps.db, organizationId)) {
    const day = dueDay(now, destination.hourUtc);
    if (!destination.enabled || day === null) {
      continue;
    }
    if (allowance.spent) {
      break;
    }
    if (!(await claimScheduledRun(deps.db, destination.id, day))) {
      continue;
    }
    const run = await runBackup(deps, destination, 'scheduled', null);
    allowance.add(run);
    await recordScheduledEnd(deps, destination, run);
    ran += 1;
  }
  return ran;
}

/** Close the organization's runs the Worker stopped under as failed, audited and mailed; how many. */
export async function closeStaleRuns(
  deps: BackupDeps,
  organizationId: string,
  now: Date,
): Promise<number> {
  const before = new Date(
    now.getTime() - BACKUP_RUN_STALE_MINUTES * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND,
  ).toISOString();
  const stale = await staleRuns(deps.db, organizationId, before);
  const all = await listDestinations(deps.db, organizationId);
  const destinations = new Map(all.map((destination) => [destination.id, destination]));
  for (const run of stale) {
    const closed = await finishRun(deps.db, run.id, {
      outcome: 'failed',
      archiveKey: '',
      manifestKey: '',
      bytes: run.bytes,
      parts: run.parts,
      files: run.files,
      message: `The backup did not finish within ${String(BACKUP_RUN_STALE_MINUTES)} minutes: the Worker stopped before it ended (most often its time ran out on a large estate).`,
    });
    const destination = destinations.get(run.destinationId);
    if (destination !== undefined) {
      await recordScheduledEnd(deps, destination, closed);
    }
  }
  return stale.length;
}
