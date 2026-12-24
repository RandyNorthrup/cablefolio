// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  BACKUP_ACCESS_KEY_MAX_LENGTH,
  BACKUP_BUCKET_MAX_LENGTH,
  BACKUP_BUCKET_MIN_LENGTH,
  BACKUP_ENDPOINT_MAX_LENGTH,
  BACKUP_FORMAT,
  BACKUP_HOURS_PER_DAY,
  BACKUP_KEEP_MAX,
  BACKUP_NAME_MAX_LENGTH,
  BACKUP_PASSPHRASE_MAX_LENGTH,
  BACKUP_PASSPHRASE_MIN_LENGTH,
  BACKUP_PREFIX_MAX_LENGTH,
  BACKUP_REGION_MAX_LENGTH,
  BACKUP_SECRET_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';
import { webhookUrlProblem } from './webhook.ts';

// Scheduled backup to the customer's own storage (migration 0121). A
// destination is an S3-compatible bucket — AWS S3, Cloudflare R2, or any
// service that speaks the S3 API — with an access key and a passphrase. The
// access key's secret and the passphrase go in once and are sealed under
// CREDENTIAL_KEY; nothing ever sends either back, so the form says only that
// each is set. The manifest below is the archive's own description, written
// beside every archive and read by the restore script
// (scripts/backup-restore.ts); docs/backup-format.md is its specification.

export const BACKUP_PROVIDERS = ['r2', 's3', 'other'] as const;
export type BackupProvider = (typeof BACKUP_PROVIDERS)[number];
export const BACKUP_PROVIDER_LABELS: Readonly<Record<BackupProvider, string>> = commonRecord({
  r2: 'label.backup_provider.r2',
  s3: 'label.backup_provider.s3',
  other: 'label.backup_provider.other',
});
/** The region each provider's form starts with: R2 names none, so it signs for 'auto'. */
export const BACKUP_PROVIDER_REGIONS: Readonly<Record<BackupProvider, string>> = {
  r2: 'auto',
  s3: 'us-east-1',
  other: 'us-east-1',
};

/** S3's bucket rule: lower-case letters, digits, dots, and hyphens, starting and ending with a letter or digit. */
const BUCKET_NAME = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/u;
/** A region as the S3 API names one: 'auto', 'us-east-1', 'eu-central-003'. */
const REGION_NAME = /^[a-z0-9-]+$/u;
/** A key prefix: path-like, no leading slash, no '..' segment, and only characters safe in any key. */
const PREFIX_TEXT = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[\w ./+=@,-]*$/u;

/**
 * Why a URL cannot be an S3 endpoint, or null when it can: the outbound rule
 * webhooks follow (https, no credentials in it, no private or local literal),
 * and nothing after the host, because the bucket and key are added to it.
 */
export function endpointProblem(value: string): string | null {
  const outbound = webhookUrlProblem(value);
  if (outbound !== null) {
    return outbound;
  }
  const url = new URL(value);
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    return 'Just the address, with nothing after the host (the bucket goes in its own field)';
  }
  return null;
}

/** The endpoint as it is stored and signed: the origin alone, no trailing slash. */
export function endpointOrigin(value: string): string {
  return new URL(value).origin;
}

/** A prefix as it is stored: '' or a path ending in '/'. */
export function normalisedPrefix(value: string): string {
  const trimmed = value.trim();
  return trimmed === '' || trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

const nameSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(BACKUP_NAME_MAX_LENGTH));
const endpointSchema = z.string().check(
  z.trim(),
  z.minLength(1, 'Required'),
  z.maxLength(BACKUP_ENDPOINT_MAX_LENGTH),
  z.refine((value) => endpointProblem(value) === null, {
    error: (issue) => endpointProblem(String(issue.input)) ?? 'Not an endpoint',
  }),
);
const regionSchema = z
  .string()
  .check(
    z.trim(),
    z.minLength(1, 'Required'),
    z.maxLength(BACKUP_REGION_MAX_LENGTH),
    z.regex(REGION_NAME, 'Lower-case letters, digits, and hyphens, such as auto or us-east-1'),
  );
const bucketSchema = z
  .string()
  .check(
    z.trim(),
    z.minLength(
      BACKUP_BUCKET_MIN_LENGTH,
      `At least ${String(BACKUP_BUCKET_MIN_LENGTH)} characters`,
    ),
    z.maxLength(BACKUP_BUCKET_MAX_LENGTH),
    z.regex(BUCKET_NAME, 'Lower-case letters, digits, dots, and hyphens'),
  );
const prefixSchema = z
  .string()
  .check(
    z.trim(),
    z.maxLength(BACKUP_PREFIX_MAX_LENGTH),
    z.regex(PREFIX_TEXT, 'A folder path such as backups/, with no leading slash and no ..'),
  );
const accessKeySchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(BACKUP_ACCESS_KEY_MAX_LENGTH));
const secretSchema = z
  .string()
  .check(z.minLength(1, 'Required'), z.maxLength(BACKUP_SECRET_MAX_LENGTH));
export const backupPassphraseSchema = z
  .string()
  .check(
    z.minLength(
      BACKUP_PASSPHRASE_MIN_LENGTH,
      `At least ${String(BACKUP_PASSPHRASE_MIN_LENGTH)} characters; a sentence of a few words is easiest to keep`,
    ),
    z.maxLength(BACKUP_PASSPHRASE_MAX_LENGTH),
  );
const keepSchema = z.int().check(z.gte(1), z.lte(BACKUP_KEEP_MAX));
const hourSchema = z.int().check(z.gte(0), z.lte(BACKUP_HOURS_PER_DAY - 1));

export const backupDestinationInputSchema = z.strictObject({
  name: nameSchema,
  provider: z.enum(BACKUP_PROVIDERS),
  endpoint: endpointSchema,
  region: regionSchema,
  bucket: bucketSchema,
  prefix: prefixSchema,
  accessKeyId: accessKeySchema,
  secretAccessKey: secretSchema,
  passphrase: backupPassphraseSchema,
  keep: keepSchema,
  hourUtc: hourSchema,
  enabled: z._default(z.boolean(), true),
});
export type BackupDestinationInput = z.infer<typeof backupDestinationInputSchema>;

/** A change to a destination: any field; the secret and the passphrase only to replace them. */
export const backupDestinationPatchSchema = z.strictObject({
  name: z.optional(nameSchema),
  provider: z.optional(z.enum(BACKUP_PROVIDERS)),
  endpoint: z.optional(endpointSchema),
  region: z.optional(regionSchema),
  bucket: z.optional(bucketSchema),
  prefix: z.optional(prefixSchema),
  accessKeyId: z.optional(accessKeySchema),
  secretAccessKey: z.optional(secretSchema),
  passphrase: z.optional(backupPassphraseSchema),
  keep: z.optional(keepSchema),
  hourUtc: z.optional(hourSchema),
  enabled: z.optional(z.boolean()),
});
export type BackupDestinationPatch = z.infer<typeof backupDestinationPatchSchema>;

export const BACKUP_TRIGGERS = ['scheduled', 'manual'] as const;
export const BACKUP_OUTCOMES = ['running', 'succeeded', 'failed'] as const;
export type BackupOutcome = (typeof BACKUP_OUTCOMES)[number];
export const BACKUP_OUTCOME_LABELS: Readonly<Record<BackupOutcome, string>> = commonRecord({
  running: 'label.backup_outcome.running',
  succeeded: 'label.backup_outcome.succeeded',
  failed: 'label.backup_outcome.failed',
});

export const backupRunSchema = z.object({
  id: idSchema,
  destinationId: idSchema,
  trigger: z.enum(BACKUP_TRIGGERS),
  outcome: z.enum(BACKUP_OUTCOMES),
  startedAt: timestampSchema,
  finishedAt: z.nullable(timestampSchema),
  /** The archive and its manifest, as written in the bucket; '' until written. */
  archiveKey: z.string(),
  manifestKey: z.string(),
  bytes: z.int(),
  parts: z.int(),
  files: z.int(),
  /** What happened, in a sentence: the reason for a failure, or a note on a success. */
  message: z.string(),
  /** When retention deleted its objects; null while they are kept. */
  prunedAt: z.nullable(timestampSchema),
  /** Who pressed Back up now; '' for a scheduled run. */
  username: z.string(),
});
export type BackupRun = z.infer<typeof backupRunSchema>;

export const backupDestinationSchema = z.object({
  id: idSchema,
  name: z.string(),
  provider: z.enum(BACKUP_PROVIDERS),
  endpoint: z.string(),
  region: z.string(),
  bucket: z.string(),
  prefix: z.string(),
  accessKeyId: z.string(),
  keep: z.int(),
  hourUtc: z.int(),
  enabled: z.boolean(),
  createdByUsername: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  /** The newest run, or null before the first. */
  lastRun: z.nullable(backupRunSchema),
});
export type BackupDestination = z.infer<typeof backupDestinationSchema>;

export const backupListSchema = z.object({
  destinations: z.array(backupDestinationSchema),
  /** CREDENTIAL_KEY is set, so a destination's secrets can be sealed. */
  credentials: z.boolean(),
  /** Mail is set up, so a failed nightly run is emailed to the managers. */
  mail: z.boolean(),
});
export const backupDestinationEnvelopeSchema = z.object({ destination: backupDestinationSchema });
export const backupRunListSchema = z.object({ runs: z.array(backupRunSchema) });
export const backupRunEnvelopeSchema = z.object({ run: backupRunSchema });
/** What testing a destination found: the probe object it wrote and deleted. */
export const backupTestResultSchema = z.object({ probeKey: z.string(), message: z.string() });
export type BackupTestResult = z.infer<typeof backupTestResultSchema>;

// --- The archive's manifest --------------------------------------------------

const hexDigestSchema = z.string().check(z.regex(/^[0-9a-f]{64}$/u, 'A SHA-256 in hex'));

export const backupManifestSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  /** Random per archive; bound into every segment so segments of two archives never mix. */
  archiveId: idSchema,
  createdAt: timestampSchema,
  /** The deployment's name (APP_NAME) when the archive was written. */
  app: z.string(),
  /**
   * The organization whose data the archive holds, and nobody else's: its id
   * and its name when the archive was written.
   */
  organization: z.object({ id: idSchema, name: z.string() }),
  /** The encrypted archive's key in the bucket and its size. */
  archive: z.object({ key: z.string(), bytes: z.int() }),
  kdf: z.object({
    name: z.literal('PBKDF2'),
    hash: z.literal('SHA-256'),
    iterations: z.int().check(z.positive()),
    /** base64url. */
    salt: z.string(),
  }),
  cipher: z.object({
    name: z.literal('AES-256-GCM'),
    /** base64url; each segment's nonce is these eight bytes and its number as four, big-endian. */
    noncePrefix: z.string(),
    /** Plain bytes per segment; the last may be shorter. */
    segmentBytes: z.int().check(z.positive()),
    tagBytes: z.int().check(z.positive()),
  }),
  /** One per segment, which is one multipart part, in order: its size and the SHA-256 of its bytes. */
  parts: z.array(
    z.object({ number: z.int().check(z.positive()), bytes: z.int(), sha256: hexDigestSchema }),
  ),
  /** The plain archive (a stored ZIP) once decrypted: its size. */
  plain: z.object({ bytes: z.int() }),
  contents: z.object({
    /** EXPORT_FORMAT_VERSION of the export.json inside. */
    exportFormat: z.int(),
    tables: z.int(),
    rows: z.int(),
    files: z.int(),
    fileBytes: z.int(),
    /** Object keys the export names whose bytes were not in storage, so are not in the archive. */
    missing: z.array(z.string()),
  }),
});
export type BackupManifest = z.infer<typeof backupManifestSchema>;
