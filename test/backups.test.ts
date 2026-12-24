// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import {
  BACKUP_RUN_OBJECTS,
  BACKUP_RUN_STALE_MINUTES,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
} from '../shared/constants.ts';
import {
  type BackupDestination,
  type BackupManifest,
  backupManifestSchema,
  type BackupRun,
} from '../shared/schemas/backup.ts';
import { customFieldsFixture } from '../shared/test-fixtures.ts';
import { ArchiveError, bytesSource, openArchive } from '../worker/backup/archive.ts';
import { OBJECT_KEY_COLUMNS } from '../worker/backup/contents.ts';
import { readPlainArchive, restoreStatements } from '../worker/backup/restore.ts';
import {
  BackupAllowance,
  type BackupDeps,
  closeStaleRuns,
  runDueBackups,
} from '../worker/backup/run.ts';
import { EXCLUDED_TABLES, exportTableColumns, loadExport } from '../worker/db/export.ts';
import { loadConfig } from '../worker/env.ts';
import { S3_ACCESS_KEY, S3_ORIGIN, S3_SECRET } from './backups/fake-s3.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  errorCode,
  login,
  schemaTables,
  signInAs,
  tableColumns,
} from './helpers.ts';
import { jpegHeader } from './images.ts';
import { attachmentForm, createSite, photoForm, type Site } from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { Overview } from '../shared/schemas/overview.ts';

// Scheduled backup to the customer's own storage against the real Worker, D1,
// and R2, and a fake S3 (test/backups/fake-s3.ts) that recomputes every SigV4
// signature on its own and enforces S3's multipart rules. Covered here: who may
// manage destinations; validation; secrets sealed and never sent back; the
// probe; a backup that opens with its passphrase to exactly the export and the
// stored objects; a multipart archive; retention; failures on the attention
// list, in the audit log, and in the managers' mail; the nightly claim; a run
// the Worker stopped under; and a restore of the archive into D1 that reads
// back as the same export.

const PASSPHRASE = 'a long passphrase for the test backups';
/** Written in two halves so no tool rewrites the scheme the test is about. */
const PLAIN_HTTP = 'http:';
const MANAGER_PASSWORD = 'manager-phrase-one-1';
const USER_PASSWORD = 'member-phrase-one-1';
const MULTIPART_BYTES = 9 * 1024 * 1024;
const PDF_HEAD = new TextEncoder().encode('%PDF-1.4\n');
/** The installation's own organization's whole estate, which these destinations back up. */
const OWN_ESTATE = { organizationId: DEFAULT_ORGANIZATION_ID, clientId: null };

let cookie = '';
let api: ApiClient;
let site: Site;

/** A destination at the fake S3 in `bucket`, with any field replaced. */
function destinationInput(bucket: string, overrides: Record<string, unknown> = {}) {
  return {
    name: `Backups ${bucket}`,
    provider: 'r2',
    endpoint: S3_ORIGIN,
    region: 'auto',
    bucket,
    prefix: 'nightly',
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET,
    passphrase: PASSPHRASE,
    keep: 7,
    hourUtc: 3,
    ...overrides,
  };
}

async function addDestination(bucket: string, overrides: Record<string, unknown> = {}) {
  const { destination } = await api<{ destination: BackupDestination }>(
    '/api/backups',
    { method: 'POST', json: destinationInput(bucket, overrides) },
    HTTP_STATUS.CREATED,
  );
  return destination;
}

async function runNow(id: string): Promise<BackupRun> {
  const { run } = await api<{ run: BackupRun }>(`/api/backups/${id}/run`, { method: 'POST' });
  return run;
}

interface FakeObject {
  readonly key: string;
  readonly bytes: number;
  readonly contentType: string;
}

async function bucketObjects(bucket: string): Promise<FakeObject[]> {
  const response = await fetch(`${S3_ORIGIN}/_s3/objects?bucket=${bucket}`);
  return await response.json<FakeObject[]>();
}

async function bucketObject(bucket: string, key: string): Promise<Uint8Array> {
  const response = await fetch(
    `${S3_ORIGIN}/_s3/object?bucket=${bucket}&key=${encodeURIComponent(key)}`,
  );
  expect(response.status, `${key} in ${bucket}`).toBe(HTTP_STATUS.OK);
  return new Uint8Array(await response.arrayBuffer());
}

async function openUploads(bucket: string): Promise<number> {
  const response = await fetch(`${S3_ORIGIN}/_s3/uploads?bucket=${bucket}`);
  return await response.json<number>();
}

async function manifestOf(bucket: string, run: BackupRun): Promise<BackupManifest> {
  const bytes = await bucketObject(bucket, run.manifestKey);
  return z.parse(backupManifestSchema, JSON.parse(new TextDecoder().decode(bytes)));
}

/** Leave only these destinations on, so the schedule has no others to run. */
async function onlyScheduled(...ids: readonly string[]): Promise<void> {
  await env.DB.prepare(
    'UPDATE backup_destinations SET enabled = id IN (SELECT value FROM json_each(?1))',
  )
    .bind(JSON.stringify(ids))
    .run();
}

async function runsOf(id: string): Promise<BackupRun[]> {
  const { runs } = await api<{ runs: BackupRun[] }>(`/api/backups/${id}/runs`);
  return runs;
}

/** How many backups the schedule starts at a moment. */
async function dueAt(moment: string, allowance = new BackupAllowance()): Promise<number> {
  return await runDueBackups(deps(), DEFAULT_ORGANIZATION_ID, new Date(moment), allowance);
}

async function auditDetails(action: string): Promise<string[]> {
  const { events } = await api<AuditList>('/api/audit');
  return events.filter((event) => event.action === action).map((event) => event.detail);
}

function deps(overrides: Partial<BackupDeps> = {}): BackupDeps {
  return {
    db: env.DB,
    bucket: env.PHOTOS,
    config: loadConfig(env),
    fetcher: async (request) => await fetch(request),
    ...overrides,
  };
}

beforeAll(async () => {
  cookie = await login();
  api = apiClient(cookie);
  site = await createSite(api, { client: 'Backup Co', property: 'Head office' });
  await api(
    `/api/items/${site.item}/photos`,
    {
      method: 'POST',
      body: photoForm(jpegHeader(640, 480), jpegHeader(160, 120), 'Rack front'),
    },
    HTTP_STATUS.CREATED,
  );
  await api(
    `/api/properties/${site.property}/attachments`,
    {
      method: 'POST',
      body: attachmentForm(
        new Uint8Array([...PDF_HEAD, ...new TextEncoder().encode('%%EOF\n')]),
        'as-built.pdf',
        'manual',
        'As-built',
        'application/pdf',
      ),
    },
    HTTP_STATUS.CREATED,
  );
});

describe('backup destinations: who and what', () => {
  it('lets only an owner or admin with every client manage them, and no API token', async () => {
    await addAccount(api, 'backup-user', USER_PASSWORD, 'user');
    const userCookie = await signInAs('backup-user', USER_PASSWORD);
    const userView = await call('/api/backups', { cookie: userCookie });
    expect(userView.status).toBe(HTTP_STATUS.FORBIDDEN);
    const admin = await addAccount(api, 'backup-scoped-admin', MANAGER_PASSWORD, 'admin');
    await api(`/api/users/${admin.id}`, { method: 'PATCH', json: { clientScope: site.client } });
    const scoped = await signInAs('backup-scoped-admin', MANAGER_PASSWORD);
    const refused = await call('/api/backups', {
      method: 'POST',
      cookie: scoped,
      json: destinationInput('scoped-bucket'),
    });
    expect(refused.status).toBe(HTTP_STATUS.FORBIDDEN);
    const { secret } = await api<{ secret: string }>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'backup token', scope: 'write', expiresInDays: null } },
      HTTP_STATUS.CREATED,
    );
    const viaToken = await call('/api/backups', { bearer: secret });
    expect(viaToken.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await errorCode(viaToken)).toBe('token_not_allowed');
  });

  it('refuses an endpoint that is not https, points inside a network, or carries a path', async () => {
    for (const endpoint of [
      `${PLAIN_HTTP}//s3.example.com`,
      'https://10.0.0.5',
      'https://localhost',
      `${S3_ORIGIN}/bucket`,
    ]) {
      const response = await call('/api/backups', {
        method: 'POST',
        cookie,
        json: destinationInput('valid-bucket', { endpoint }),
      });
      expect({ endpoint, status: response.status }).toEqual({
        endpoint,
        status: HTTP_STATUS.BAD_REQUEST,
      });
    }
    for (const [field, value] of [
      ['bucket', 'Upper_Case'],
      ['passphrase', 'too short'],
      ['prefix', '/leading'],
      ['prefix', 'a/../b'],
      ['keep', 0],
      ['hourUtc', 24],
    ] as const) {
      const response = await call('/api/backups', {
        method: 'POST',
        cookie,
        json: destinationInput('valid-bucket', { [field]: value }),
      });
      expect(response.status, `${field}=${String(value)}`).toBe(HTTP_STATUS.BAD_REQUEST);
    }
  });

  it('seals the secret and the passphrase, never sends either back, and keeps names unique', async () => {
    const destination = await addDestination('sealed-bucket');
    const body = JSON.stringify(await api('/api/backups'));
    expect(body).not.toContain(S3_SECRET);
    expect(body).not.toContain(PASSPHRASE);
    expect(destination).not.toHaveProperty('secretAccessKey');
    expect(destination.prefix).toBe('nightly/');
    const row = await env.DB.prepare(
      'SELECT secret_sealed, passphrase_sealed FROM backup_destinations WHERE id = ?1',
    )
      .bind(destination.id)
      .first<{ secret_sealed: string; passphrase_sealed: string }>();
    expect(row?.secret_sealed).toMatch(/^e1\.\d+\.v1\./u);
    expect(row?.secret_sealed).not.toContain(S3_SECRET);
    expect(row?.passphrase_sealed).not.toContain(PASSPHRASE);
    const clash = await call('/api/backups', {
      method: 'POST',
      cookie,
      json: destinationInput('other-bucket', { name: destination.name.toUpperCase() }),
    });
    expect(clash.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await auditDetails('backup_destination_added')).toContainEqual(
      expect.stringContaining('sealed-bucket'),
    );
  });

  it('changes a destination, re-seals a replaced secret, and removes it without touching the bucket', async () => {
    const destination = await addDestination('change-bucket');
    const before = await env.DB.prepare(
      'SELECT secret_sealed FROM backup_destinations WHERE id = ?1',
    )
      .bind(destination.id)
      .first<{ secret_sealed: string }>();
    const { destination: changed } = await api<{ destination: BackupDestination }>(
      `/api/backups/${destination.id}`,
      { method: 'PATCH', json: { keep: 3, secretAccessKey: S3_SECRET, prefix: '' } },
    );
    expect(changed.keep).toBe(3);
    expect(changed.prefix).toBe('');
    const after = await env.DB.prepare(
      'SELECT secret_sealed FROM backup_destinations WHERE id = ?1',
    )
      .bind(destination.id)
      .first<{ secret_sealed: string }>();
    expect(after?.secret_sealed).not.toBe(before?.secret_sealed);
    expect(await auditDetails('backup_destination_changed')).toContainEqual(
      `${destination.name}: prefix, secret, keep`,
    );
    await api(`/api/backups/${destination.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const gone = await call(`/api/backups/${destination.id}/runs`, { cookie });
    expect(gone.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

describe('testing a destination', () => {
  it('writes a probe object and deletes it, signed so the fake S3 accepts every request', async () => {
    const destination = await addDestination('probe-bucket');
    const result = await api<{ probeKey: string; message: string }>(
      `/api/backups/${destination.id}/test`,
      { method: 'POST' },
    );
    expect(result.probeKey.startsWith('nightly/probe-')).toBe(true);
    expect(await bucketObjects('probe-bucket')).toEqual([]);
    const response = await fetch(`${S3_ORIGIN}/_s3/requests?bucket=probe-bucket`);
    const requests = await response.json<{ method: string; key: string }[]>();
    expect(requests.map((entry) => entry.method)).toEqual(['PUT', 'DELETE']);
    expect(new Set(requests.map((entry) => entry.key))).toEqual(new Set([result.probeKey]));
  });

  it('answers 502 with what the bucket said when the keys are refused or wrong', async () => {
    const denied = await addDestination('deny-probe');
    const refused = await call(`/api/backups/${denied.id}/test`, { method: 'POST', cookie });
    expect(refused.status).toBe(HTTP_STATUS.BAD_GATEWAY);
    const refusal = await refused.json<{ message: string }>();
    expect(refusal.message).toContain('403 AccessDenied');
    const wrong = await addDestination('wrong-secret', { secretAccessKey: `${S3_SECRET}x` });
    const mismatch = await call(`/api/backups/${wrong.id}/test`, { method: 'POST', cookie });
    expect(mismatch.status).toBe(HTTP_STATUS.BAD_GATEWAY);
    const mismatchBody = await mismatch.json<{ message: string }>();
    expect(mismatchBody.message).toContain('SignatureDoesNotMatch');
    expect(await auditDetails('backup_destination_tested')).toContainEqual(
      expect.stringContaining('failed'),
    );
  });
});

describe('a backup run', () => {
  it('writes an archive that opens with the passphrase to the export and every stored object', async () => {
    const destination = await addDestination('full-bucket');
    const run = await runNow(destination.id);
    expect({ outcome: run.outcome, message: run.message }).toMatchObject({ outcome: 'succeeded' });
    expect(run.message).toMatch(/^Backed up \d+ rows and 3 files/u);
    const fullObjects = await bucketObjects('full-bucket');
    const keys = fullObjects.map((object) => object.key).toSorted();
    expect(keys).toEqual([run.archiveKey, run.manifestKey].toSorted());
    expect(run.archiveKey).toMatch(/^nightly\/backup-\d{8}T\d{6}Z-[0-9a-f]{8}\.enc$/u);
    const manifest = await manifestOf('full-bucket', run);
    expect(manifest.parts).toHaveLength(1);
    expect(manifest.contents.files).toBe(3);
    expect(manifest.contents.missing).toEqual([]);
    const archive = await bucketObject('full-bucket', run.archiveKey);
    const plain = await openArchive(manifest, bytesSource(archive), PASSPHRASE);
    const { body, files, tables } = readPlainArchive(plain);
    const live = await loadExport(env.DB, env.APP_NAME, OWN_ESTATE);
    expect(tables).toEqual(exportTableColumns());
    expect({ ...body, exportedAt: '' }).toEqual({ ...live, exportedAt: '' });
    for (const file of files) {
      const stored = await env.PHOTOS.get(file.key);
      expect(stored).not.toBeNull();
      expect(new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(
        file.data,
      );
      expect(file.contentType).toBe(stored?.httpMetadata?.contentType);
    }
    await expect(openArchive(manifest, bytesSource(archive), `${PASSPHRASE}!`)).rejects.toThrow(
      ArchiveError,
    );
    expect(await auditDetails('backup_succeeded')).toContainEqual(
      expect.stringContaining(destination.name),
    );
  });

  it('sends a large archive in parts of at least 5 MiB, each named by its SHA-256 in the manifest', async () => {
    const big = new Uint8Array(MULTIPART_BYTES);
    big.set(PDF_HEAD);
    for (let offset = PDF_HEAD.length; offset < big.length; offset += 65_536) {
      crypto.getRandomValues(big.subarray(offset, Math.min(offset + 65_536, big.length)));
    }
    await api(
      `/api/rooms/${site.room}/attachments`,
      {
        method: 'POST',
        body: attachmentForm(big, 'survey.pdf', 'manual', 'Survey', 'application/pdf'),
      },
      HTTP_STATUS.CREATED,
    );
    const destination = await addDestination('multipart-bucket');
    const run = await runNow(destination.id);
    expect({ outcome: run.outcome, message: run.message }).toMatchObject({ outcome: 'succeeded' });
    expect(run.parts).toBe(2);
    const manifest = await manifestOf('multipart-bucket', run);
    const archive = await bucketObject('multipart-bucket', run.archiveKey);
    expect(manifest.parts.map((part) => part.number)).toEqual([1, 2]);
    expect(manifest.archive.bytes).toBe(archive.length);
    const plain = await openArchive(manifest, bytesSource(archive), PASSPHRASE);
    expect(plain.length).toBe(manifest.plain.bytes);
    expect(readPlainArchive(plain).files.some((file) => file.data.length === MULTIPART_BYTES)).toBe(
      true,
    );
  });

  it('keeps the newest N backups and deletes the older ones it wrote', async () => {
    const destination = await addDestination('retention-bucket', { keep: 2 });
    const first = await runNow(destination.id);
    await runNow(destination.id);
    const third = await runNow(destination.id);
    const kept = await bucketObjects('retention-bucket');
    const keys = kept.map((object) => object.key);
    expect(keys).toHaveLength(4);
    expect(keys).not.toContain(first.archiveKey);
    expect(keys).toContain(third.archiveKey);
    const { runs } = await api<{ runs: BackupRun[] }>(`/api/backups/${destination.id}/runs`);
    expect(runs.find((run) => run.id === first.id)?.prunedAt).not.toBeNull();
    expect(runs.filter((run) => run.prunedAt === null)).toHaveLength(2);
  });

  it('notes a backup retention could not delete and tries it again later', async () => {
    const destination = await addDestination('nodelete-bucket', { keep: 1 });
    await runNow(destination.id);
    const second = await runNow(destination.id);
    expect(second.outcome).toBe('succeeded');
    expect(second.message).toContain('Retention could not delete');
    const undeleted = await bucketObjects('nodelete-bucket');
    expect(undeleted).toHaveLength(4);
  });

  it('leaves the backups in a bucket the destination no longer points at', async () => {
    const destination = await addDestination('moved-from', { keep: 1 });
    const first = await runNow(destination.id);
    await api(`/api/backups/${destination.id}`, {
      method: 'PATCH',
      json: { bucket: 'moved-to', secretAccessKey: S3_SECRET },
    });
    const second = await runNow(destination.id);
    const third = await runNow(destination.id);
    // The new bucket keeps one; the old one's is neither deleted nor marked as if it were.
    const kept = await bucketObjects('moved-to');
    expect(kept.map((object) => object.key).toSorted()).toEqual(
      [third.archiveKey, third.manifestKey].toSorted(),
    );
    const left = await bucketObjects('moved-from');
    expect(left.map((object) => object.key)).toContain(first.archiveKey);
    const runs = await runsOf(destination.id);
    expect(runs.find((run) => run.id === second.id)?.prunedAt).not.toBeNull();
    expect(runs.find((run) => run.id === first.id)?.prunedAt).toBeNull();
  });
});

describe('a failed backup', () => {
  it('is recorded, abandons its upload, and shows on the attention list for managers alone', async () => {
    const destination = await addDestination('failpart-bucket');
    const run = await runNow(destination.id);
    expect(run.outcome).toBe('failed');
    expect(run.message).toContain('500 InternalError');
    expect(await openUploads('failpart-bucket')).toBe(0);
    expect(await auditDetails('backup_failed')).toContainEqual(
      expect.stringContaining('InternalError'),
    );
    const attention = await api<Attention>('/api/attention');
    const row = attention.backupsFailed.rows.find((entry) => entry.id === destination.id);
    expect(row).toMatchObject({ type: 'backup', name: destination.name, href: '/backups' });
    const overview = await api<Overview>('/api/overview');
    expect(overview.gaps.backupsFailed).toBeGreaterThanOrEqual(1);
    await addAccount(api, 'attention-user', USER_PASSWORD, 'user');
    const userApi = apiClient(await signInAs('attention-user', USER_PASSWORD));
    const userAttention = await userApi<Attention>('/api/attention');
    const userOverview = await userApi<Overview>('/api/overview');
    expect(userAttention.backupsFailed.total).toBe(0);
    expect(userOverview.gaps.backupsFailed).toBe(0);
    await api(`/api/backups/${destination.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('takes its archive out of the bucket again when the manifest cannot be stored', async () => {
    const destination = await addDestination('nomanifest-bucket');
    const run = await runNow(destination.id);
    expect(run.outcome).toBe('failed');
    expect(run.message).toContain('500 InternalError');
    expect(await bucketObjects('nomanifest-bucket')).toEqual([]);
    await api(`/api/backups/${destination.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('runs at the destination’s hour once a day, and mails the managers when it fails', async () => {
    const destination = await addDestination('deny-nightly', { hourUtc: 5 });
    await onlyScheduled(destination.id);
    await env.DB.prepare("UPDATE users SET email = 'owner@example.com' WHERE role = 'owner'").run();
    const sent: { to: unknown; subject: string; text: string | undefined }[] = [];
    const mailed = deps({
      config: {
        ...loadConfig(env),
        mail: {
          from: 'Backups <no-reply@example.com>',
          sender: {
            send: async (message: EmailMessage | EmailMessageBuilder) => {
              if ('subject' in message) {
                sent.push({ to: message.to, subject: message.subject, text: message.text });
              }
              return await Promise.resolve({ messageId: 'm' });
            },
          },
        },
      },
    });
    expect(
      await runDueBackups(mailed, DEFAULT_ORGANIZATION_ID, new Date('2026-11-14T04:59:00Z')),
    ).toBe(0);
    expect(
      await runDueBackups(mailed, DEFAULT_ORGANIZATION_ID, new Date('2026-11-14T05:00:00Z')),
    ).toBeGreaterThanOrEqual(1);
    expect(
      await runDueBackups(mailed, DEFAULT_ORGANIZATION_ID, new Date('2026-11-14T05:05:00Z')),
    ).toBe(0);
    const { runs } = await api<{ runs: BackupRun[] }>(`/api/backups/${destination.id}/runs`);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger).toBe('scheduled');
    expect(sent.find((mail) => mail.subject.includes(destination.name))).toMatchObject({
      to: 'owner@example.com',
    });
    expect(sent.find((mail) => mail.subject.includes(destination.name))?.text).toContain(
      'http://localhost/backups',
    );
    await api(`/api/backups/${destination.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('starts up to a few hours late, past midnight too, and once for the day it was due', async () => {
    const destination = await addDestination('late-bucket', { hourUtc: 23 });
    await onlyScheduled(destination.id);
    expect(await dueAt('2026-11-20T22:55:00Z')).toBe(0);
    // Its hour went by while others were being written: it runs after midnight…
    expect(await dueAt('2026-11-21T00:30:00Z')).toBe(1);
    expect(await dueAt('2026-11-21T01:55:00Z')).toBe(0);
    // …and that was the night before's, so the next night has its own.
    expect(await dueAt('2026-11-21T23:00:00Z')).toBe(1);
    // Too long ago to catch up: it waits for its hour to come round.
    expect(await dueAt('2026-11-23T02:00:00Z')).toBe(0);
    expect(await runsOf(destination.id)).toHaveLength(2);
    await api(`/api/backups/${destination.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('leaves the rest to the next run once one has failed or moved its share', async () => {
    const failing = await addDestination('deny-first', { hourUtc: 6, name: 'A first' });
    const waiting = await addDestination('allowance-bucket', { hourUtc: 6, name: 'B second' });
    await onlyScheduled(failing.id, waiting.id);
    const allowance = new BackupAllowance();
    expect(await dueAt('2026-11-20T06:00:00Z', allowance)).toBe(1);
    expect(allowance.spent).toBe(true);
    expect(await runsOf(waiting.id)).toEqual([]);
    // Nothing was claimed for it, so the next run takes it up.
    expect(await dueAt('2026-11-20T06:05:00Z')).toBe(1);
    const [run] = await runsOf(waiting.id);
    expect(run).toMatchObject({ outcome: 'succeeded', trigger: 'scheduled' });
    const large = new BackupAllowance();
    large.add({ ...run!, files: BACKUP_RUN_OBJECTS });
    expect(large.spent).toBe(true);
    for (const { id } of [failing, waiting]) {
      await api(`/api/backups/${id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    }
  });

  it('gives up on a bucket that takes the request and never answers', async () => {
    const destination = await addDestination('stall-bucket');
    const limit = AbortSignal.timeout.bind(AbortSignal);
    const impatient = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => limit(50));
    const run = await runNow(destination.id);
    impatient.mockRestore();
    expect(run.outcome).toBe('failed');
    expect(run.message).toContain('did not answer within');
    await api(`/api/backups/${destination.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('closes a run the Worker stopped under as failed', async () => {
    const destination = await addDestination('stale-bucket');
    const startedAt = new Date(Date.now() - (BACKUP_RUN_STALE_MINUTES + 1) * 60_000).toISOString();
    await env.DB.prepare(
      "INSERT INTO backup_runs (id, destination_id, trigger, outcome, started_at) VALUES ('stale-run', ?1, 'scheduled', 'running', ?2)",
    )
      .bind(destination.id, startedAt)
      .run();
    expect(await closeStaleRuns(deps(), DEFAULT_ORGANIZATION_ID, new Date())).toBe(1);
    const { runs } = await api<{ runs: BackupRun[] }>(`/api/backups/${destination.id}/runs`);
    expect(runs[0]).toMatchObject({ id: 'stale-run', outcome: 'failed' });
    expect(runs[0]?.message).toContain('did not finish');
    expect(await closeStaleRuns(deps(), DEFAULT_ORGANIZATION_ID, new Date())).toBe(0);
  });
});

describe('what a backup carries', () => {
  it('reads an object key from every *_key column of every exported table', async () => {
    const named = new Set(
      OBJECT_KEY_COLUMNS.flatMap(([table, columns]) =>
        columns.map(
          (column) => `${table}.${column.replaceAll(/[A-Z]/gu, (c) => `_${c.toLowerCase()}`)}`,
        ),
      ),
    );
    const found: string[] = [];
    for (const table of await schemaTables()) {
      if (table in EXCLUDED_TABLES || table.startsWith('_')) {
        continue;
      }
      for (const column of await tableColumns(table)) {
        if (column.endsWith('_key') && column !== 'idempotency_key') {
          found.push(`${table}.${column}`);
        }
      }
    }
    expect(found.toSorted()).toEqual([...named].toSorted());
  });
});

describe('restoring a backup', () => {
  it('refuses, before emptying anything, a database that holds another organization', async () => {
    await env.DB.prepare(
      "INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES ('00000000-0000-4000-8000-0000000000bb', 'Someone else', 'someone-else', 'a', 'a')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO clients (id, organization_id, identifier, name, created_at, updated_at) VALUES ('theirs', '00000000-0000-4000-8000-0000000000bb', 'THR', 'Their client', 'a', 'a')",
    ).run();
    const destination = await addDestination('guard-bucket');
    const run = await runNow(destination.id);
    const manifest = await manifestOf('guard-bucket', run);
    const archive = await bucketObject('guard-bucket', run.archiveKey);
    const { body, tables } = readPlainArchive(
      await openArchive(manifest, bytesSource(archive), PASSPHRASE),
    );
    const hashes = new Map(
      (body.tables['users'] ?? []).map((user) => [String(user['id']), 'pbkdf2-sha256$restored']),
    );
    const before = await loadExport(env.DB, env.APP_NAME, OWN_ESTATE);
    const statements = restoreStatements(body, tables, hashes, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      organizationName: manifest.organization.name,
    });
    await expect(
      env.DB.batch(statements.map((statement) => env.DB.prepare(statement))),
    ).rejects.toThrow(/CHECK constraint failed/u);
    expect({ ...(await loadExport(env.DB, env.APP_NAME, OWN_ESTATE)), exportedAt: '' }).toEqual({
      ...before,
      exportedAt: '',
    });
    expect(
      await env.DB.prepare("SELECT name FROM clients WHERE id = 'theirs'").first<{
        name: string;
      }>(),
    ).toEqual({ name: 'Their client' });
    // The other organization goes again, so the round trip below runs on a
    // database of this organization alone.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM clients WHERE id = 'theirs'"),
      env.DB.prepare("DELETE FROM organizations WHERE id = '00000000-0000-4000-8000-0000000000bb'"),
    ]);
  });

  it('writes an archive back into D1 so the export reads exactly as it did', async () => {
    // A field seat with the reveal grant: the export carries the membership's
    // flag and grant, and the restore makes the account a field seat again,
    // never a staff seat.
    const { user: tech } = await api<{ user: { id: string } }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: 'restore-tech',
          email: '',
          role: 'field',
          password: USER_PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    await api(`/api/users/${tech.id}`, { method: 'PATCH', json: { revealGranted: true } });
    // A type of the organization's own: its table has a column the archive
    // leaves out and the restore fills again (0141).
    await api(
      '/api/custom-types',
      {
        method: 'POST',
        json: { name: 'Restored layout', target: 'item', fields: customFieldsFixture() },
      },
      HTTP_STATUS.CREATED,
    );
    const destination = await addDestination('restore-bucket');
    const run = await runNow(destination.id);
    expect({ outcome: run.outcome, message: run.message }).toMatchObject({ outcome: 'succeeded' });
    const manifest = await manifestOf('restore-bucket', run);
    const archive = await bucketObject('restore-bucket', run.archiveKey);
    const { body, tables } = readPlainArchive(
      await openArchive(manifest, bytesSource(archive), PASSPHRASE),
    );
    const before = await loadExport(env.DB, env.APP_NAME, OWN_ESTATE);
    const hashes = new Map(
      (body.tables['users'] ?? []).map((user) => [String(user['id']), 'pbkdf2-sha256$restored']),
    );
    // Something to be undone by the restore: a client the backup never saw.
    await env.DB.prepare(
      "INSERT INTO clients (id, organization_id, identifier, name, created_at, updated_at) VALUES ('after-backup', ?1, 'AFT', 'After the backup', '2026-11-14T00:00:00.000Z', '2026-11-14T00:00:00.000Z')",
    )
      .bind(DEFAULT_ORGANIZATION_ID)
      .run();
    const statements = restoreStatements(body, tables, hashes, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      organizationName: manifest.organization.name,
    });
    await env.DB.batch(statements.map((statement) => env.DB.prepare(statement)));
    const after = await loadExport(env.DB, env.APP_NAME, OWN_ESTATE);
    expect({ ...after, exportedAt: '' }).toEqual({ ...before, exportedAt: '' });
    const owner = await env.DB.prepare(
      "SELECT password_hash FROM users WHERE role = 'owner'",
    ).first<{
      password_hash: string;
    }>();
    expect(owner?.password_hash).toBe('pbkdf2-sha256$restored');
    const exported = (body.tables['users'] ?? []).find((user) => user['id'] === tech.id);
    expect(exported).toMatchObject({ role: 'user', field: 1, revealGranted: 1 });
    const membership = await env.DB.prepare(
      'SELECT role, field, reveal_granted FROM memberships WHERE organization_id = ?1 AND user_id = ?2',
    )
      .bind(DEFAULT_ORGANIZATION_ID, tech.id)
      .first();
    expect(membership).toEqual({ role: 'user', field: 1, reveal_granted: 1 });
    // The organization takes the archive's name, as a fresh database's would.
    const named = await env.DB.prepare('SELECT name FROM organizations WHERE id = ?1')
      .bind(DEFAULT_ORGANIZATION_ID)
      .first<{ name: string }>();
    expect(named?.name).toBe(manifest.organization.name);
  });
});
