// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { SNAPSHOT_LIST_LIMIT } from '../../shared/constants.ts';
import { photoContentTypeSchema, type PhotoContentType } from '../../shared/schemas/photo.ts';
import { signoffMethodSchema } from '../../shared/schemas/signoff.ts';
import {
  type PropertySnapshot,
  snapshotManifestSchema,
  type SnapshotManifest,
  type SnapshotPurpose,
  snapshotPurposeSchema,
  snapshotSignedViaSchema,
} from '../../shared/schemas/snapshot.ts';
import { organizationKey } from '../photos/image-keys.ts';
import { newId } from './ids.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Immutable, SHA-256-sealed point-in-time property snapshots and client
// sign-offs for auditors and cyber-insurers (migration 0137, SaaS Business
// tier).
//
// Each row records the sealed ZIP archive in R2 (`r2_key`, never exposed by
// the API), its 64-character lower-case SHA-256 digest (`archive_sha256`), and
// the parsed per-file manifest (`manifest_json`). Once signed off, the
// signature binds `signed_sha256 = archive_sha256` atomically in SQL and
// `deleteUnsignedSnapshot` refuses to delete the row.

const SIGNATURE_EXTENSIONS: Readonly<Record<PhotoContentType, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

interface SnapshotRow {
  id: string;
  property_id: string;
  label: string;
  purpose: string;
  notes: string;
  captured_at: string;
  r2_key: string;
  size_bytes: number;
  archive_sha256: string;
  file_count: number;
  manifest_json: string;
  created_by: string | null;
  created_by_username: string;
  created_by_display_name: string;
  created_at: string;
  signed_at: string | null;
  signer_name: string;
  signer_role: string;
  signer_email: string;
  sign_method: string | null;
  signature_key: string | null;
  signature_content_type: string | null;
  attestation: string;
  signed_sha256: string | null;
  signed_by_user_id: string | null;
  signed_by_username: string;
  signed_via: string | null;
}

/** A snapshot alongside its R2 object keys, which stay inside the Worker. */
export interface StoredSnapshot {
  readonly snapshot: PropertySnapshot;
  readonly r2Key: string;
  readonly signatureKey: string | null;
  readonly signatureContentType: PhotoContentType | null;
}

export interface NewSnapshot {
  readonly id?: string;
  readonly propertyId: string;
  readonly label: string;
  readonly purpose: SnapshotPurpose;
  readonly notes: string;
  readonly capturedAt: string;
  readonly r2Key: string;
  readonly sizeBytes: number;
  readonly archiveSha256: string;
  readonly fileCount: number;
  readonly manifest: SnapshotManifest;
  readonly createdBy: string;
  readonly createdByUsername: string;
}

export interface RecordSnapshotSignoff {
  readonly signerName: string;
  readonly signerRole: string;
  readonly signerEmail: string;
  readonly method: 'typed' | 'drawn';
  readonly signatureKey: string | null;
  readonly signatureContentType: PhotoContentType | null;
  readonly attestation: string;
  readonly signedByUserId: string;
  readonly signedByUsername: string;
  readonly signedVia: 'staff' | 'portal';
  readonly signedAt?: string;
}

const COLUMNS = `id, property_id, label, purpose, notes, captured_at, r2_key, size_bytes,
  archive_sha256, file_count, manifest_json, created_by, created_by_username, created_at,
  ${displayNameColumn('property_snapshots.created_by', 'created_by_display_name')},
  signed_at, signer_name, signer_role, signer_email, sign_method, signature_key,
  signature_content_type, attestation, signed_sha256, signed_by_user_id,
  signed_by_username, signed_via`;

/** R2 object key for a sealed snapshot ZIP archive, scoped under its organization prefix. */
export function snapshotArchiveKey(organizationId: string, propertyId: string, id: string): string {
  return organizationKey(organizationId, `snapshots/${propertyId}/${id}.zip`);
}

/** R2 object key for a snapshot's drawn client signature image, scoped under its organization prefix. */
export function snapshotSignatureKey(
  organizationId: string,
  propertyId: string,
  id: string,
  contentType: PhotoContentType,
): string {
  return organizationKey(
    organizationId,
    `snapshots/${propertyId}/${id}-sig.${SIGNATURE_EXTENSIONS[contentType]}`,
  );
}

function parseManifest(row: SnapshotRow): SnapshotManifest {
  const raw: unknown = JSON.parse(row.manifest_json);
  const parsed = z.safeParse(snapshotManifestSchema, raw);
  if (!parsed.success) {
    throw new Error(`Snapshot ${row.id} has an invalid stored manifest`);
  }
  return parsed.data;
}

function toStored(row: SnapshotRow): StoredSnapshot {
  const signatureContentType =
    row.signature_content_type === null
      ? null
      : z.parse(photoContentTypeSchema, row.signature_content_type);
  const signoff =
    row.signed_at === null ||
    row.signed_sha256 === null ||
    row.sign_method === null ||
    row.signed_via === null
      ? null
      : {
          signedAt: row.signed_at,
          signerName: row.signer_name,
          signerRole: row.signer_role,
          signerEmail: row.signer_email,
          method: z.parse(signoffMethodSchema, row.sign_method),
          hasImage: row.signature_key !== null && signatureContentType !== null,
          attestation: row.attestation,
          signedSha256: row.signed_sha256,
          signedByUserId: row.signed_by_user_id,
          signedByUsername: row.signed_by_username,
          signedVia: z.parse(snapshotSignedViaSchema, row.signed_via),
        };
  return {
    r2Key: row.r2_key,
    signatureKey: row.signature_key,
    signatureContentType,
    snapshot: {
      id: row.id,
      propertyId: row.property_id,
      label: row.label,
      purpose: z.parse(snapshotPurposeSchema, row.purpose),
      notes: row.notes,
      capturedAt: row.captured_at,
      sizeBytes: row.size_bytes,
      archiveSha256: row.archive_sha256,
      fileCount: row.file_count,
      createdBy: row.created_by,
      createdByUsername: row.created_by_username,
      createdByDisplayName: row.created_by_display_name,
      createdAt: row.created_at,
      signoff,
      manifest: parseManifest(row),
    },
  };
}

/** A property's sealed snapshots, newest captured first, capped at `SNAPSHOT_LIST_LIMIT`. */
export async function listSnapshots(
  db: D1Database,
  propertyId: string,
): Promise<PropertySnapshot[]> {
  const rows = await selectAll<SnapshotRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM property_snapshots
         WHERE property_id = ?1
         ORDER BY captured_at DESC, id DESC
         LIMIT ?2`,
      )
      .bind(propertyId, SNAPSHOT_LIST_LIMIT),
  );
  return rows.map((row) => toStored(row).snapshot);
}

/** One snapshot with its R2 object keys, or null when missing. */
export async function getSnapshot(db: D1Database, id: string): Promise<StoredSnapshot | null> {
  const row = await selectOne<SnapshotRow>(
    db.prepare(`SELECT ${COLUMNS} FROM property_snapshots WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toStored(row);
}

/** Insert a newly sealed point-in-time snapshot row. */
export async function createSnapshot(
  db: D1Database,
  input: NewSnapshot,
): Promise<PropertySnapshot> {
  const id = input.id ?? newId();
  const createdAt = nowIso();
  await db
    .prepare(
      `INSERT INTO property_snapshots (
         id, property_id, label, purpose, notes, captured_at, r2_key,
         size_bytes, archive_sha256, file_count, manifest_json,
         created_by, created_by_username, created_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
    )
    .bind(
      id,
      input.propertyId,
      input.label,
      input.purpose,
      input.notes,
      input.capturedAt,
      input.r2Key,
      input.sizeBytes,
      input.archiveSha256,
      input.fileCount,
      JSON.stringify(input.manifest),
      input.createdBy,
      input.createdByUsername,
      createdAt,
    )
    .run();
  const stored = await getSnapshot(db, id);
  if (stored === null) {
    throw new Error(`Snapshot ${id} vanished after insert`);
  }
  return stored.snapshot;
}

/**
 * Atomically sign off an unsigned snapshot, binding `signed_sha256` directly
 * to `archive_sha256`. Returns null if the snapshot does not exist or another
 * sign-off beat this write (`WHERE signed_at IS NULL`).
 */
export async function signOffSnapshot(
  db: D1Database,
  id: string,
  input: RecordSnapshotSignoff,
): Promise<PropertySnapshot | null> {
  const signedAt = input.signedAt ?? nowIso();
  const result = await db
    .prepare(
      `UPDATE property_snapshots
       SET signed_at = ?2,
           signer_name = ?3,
           signer_role = ?4,
           signer_email = ?5,
           sign_method = ?6,
           signature_key = ?7,
           signature_content_type = ?8,
           attestation = ?9,
           signed_sha256 = archive_sha256,
           signed_by_user_id = ?10,
           signed_by_username = ?11,
           signed_via = ?12
       WHERE id = ?1 AND signed_at IS NULL`,
    )
    .bind(
      id,
      signedAt,
      input.signerName,
      input.signerRole,
      input.signerEmail,
      input.method,
      input.signatureKey,
      input.signatureContentType,
      input.attestation,
      input.signedByUserId,
      input.signedByUsername,
      input.signedVia,
    )
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const stored = await getSnapshot(db, id);
  return stored?.snapshot ?? null;
}

/**
 * Delete an unsigned snapshot row. A signed audit snapshot is locked: the SQL
 * predicate guarantees `signed_at IS NULL`, returning false if already signed
 * or missing.
 */
export async function deleteUnsignedSnapshot(db: D1Database, id: string): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM property_snapshots WHERE id = ?1 AND signed_at IS NULL')
    .bind(id)
    .run();
  return result.meta.changes > 0;
}
