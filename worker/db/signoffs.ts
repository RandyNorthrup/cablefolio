// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { photoContentTypeSchema, type PhotoContentType } from '../../shared/schemas/photo.ts';
import { type Signoff, signoffMethodSchema } from '../../shared/schemas/signoff.ts';
import { organizationKey } from '../photos/image-keys.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte } from './scope.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Customer sign-offs on checklists and work orders (migration 0095). A sign-off
// names exactly one checklist or one work order; the one with no `reopened_at`
// is the one that stands and locks its record. Re-opening stamps the row
// instead of deleting it, so every sign-off a record has had is read back here,
// the standing one first and the re-opened ones newest first. A drawn
// signature's bytes are in the photos bucket under `image_key`, which never
// leaves the Worker.

/** What a sign-off signs: a checklist or a work order, by id. */
export interface SignoffSubject {
  readonly kind: 'checklist' | 'work_order';
  readonly id: string;
}

const SUBJECT_COLUMN: Readonly<Record<SignoffSubject['kind'], string>> = {
  checklist: 'checklist_id',
  work_order: 'work_order_id',
};

interface SignoffRow {
  id: string;
  checklist_id: string | null;
  work_order_id: string | null;
  signer_name: string;
  signer_role: string;
  method: string;
  image_key: string | null;
  content_type: string | null;
  width: number | null;
  height: number | null;
  signed_at: string;
  user_id: string | null;
  username: string;
  display_name: string;
  reopened_at: string | null;
  reopened_by: string | null;
  reopened_by_username: string;
  reopened_by_display_name: string;
  reopen_reason: string;
}

/** A sign-off with the object key of its drawn signature, which stays in the Worker. */
export interface StoredSignoff {
  readonly signoff: Signoff;
  readonly imageKey: string | null;
}

/** The drawn signature's bytes as inspected, ready to be named in a row. */
export interface SignatureImage {
  readonly key: string;
  readonly contentType: PhotoContentType;
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
}

export interface NewSignoff {
  readonly subject: SignoffSubject;
  readonly signerName: string;
  readonly signerRole: string;
  /** The image of a drawn signature; null for a typed one. */
  readonly image: SignatureImage | null;
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
}

/** Who re-opened a signed record, and why. */
export interface Reopening {
  readonly userId: string;
  readonly username: string;
  readonly reason: string;
}

const COLUMNS = `id, checklist_id, work_order_id, signer_name, signer_role, method, image_key,
  content_type, width, height, signed_at, user_id, username, display_name,
  reopened_at, reopened_by, reopened_by_username, reopen_reason,
  ${displayNameColumn('signoffs.reopened_by', 'reopened_by_display_name')}`;
/** The standing sign-off first, then the re-opened ones newest first. */
const ORDER = 'ORDER BY reopened_at IS NOT NULL, signed_at DESC, id';

const EXTENSIONS: Readonly<Record<PhotoContentType, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function toStored(row: SignoffRow): StoredSignoff {
  return {
    imageKey: row.image_key,
    signoff: {
      id: row.id,
      checklistId: row.checklist_id,
      workOrderId: row.work_order_id,
      signerName: row.signer_name,
      signerRole: row.signer_role,
      method: z.parse(signoffMethodSchema, row.method),
      contentType:
        row.content_type === null ? null : z.parse(photoContentTypeSchema, row.content_type),
      width: row.width,
      height: row.height,
      signedAt: row.signed_at,
      userId: row.user_id,
      username: row.username,
      displayName: row.display_name,
      reopenedAt: row.reopened_at,
      reopenedBy: row.reopened_by,
      reopenedByUsername: row.reopened_by_username,
      reopenedByDisplayName: row.reopened_by_display_name,
      reopenReason: row.reopen_reason,
    },
  };
}

/** The checklist or work order a sign-off signs; the table's CHECK says it names exactly one. */
export function subjectOf(signoff: Signoff): SignoffSubject {
  if (signoff.checklistId !== null) {
    return { kind: 'checklist', id: signoff.checklistId };
  }
  if (signoff.workOrderId !== null) {
    return { kind: 'work_order', id: signoff.workOrderId };
  }
  throw new Error(`Sign-off ${signoff.id} signs nothing`);
}

/** Where a new drawn signature's bytes go in the photos bucket, under its organization. */
export function signatureKey(
  organizationId: string,
  subject: SignoffSubject,
  id: string,
  contentType: PhotoContentType,
): string {
  return organizationKey(
    organizationId,
    `signatures/${subject.kind}/${subject.id}/${id}.${EXTENSIONS[contentType]}`,
  );
}

/** Every sign-off a checklist or work order has had, the standing one first. */
export async function listSignoffs(db: D1Database, subject: SignoffSubject): Promise<Signoff[]> {
  const rows = await selectAll<SignoffRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM signoffs WHERE ${SUBJECT_COLUMN[subject.kind]} = ?1 ${ORDER}`,
      )
      .bind(subject.id),
  );
  return rows.map((row) => toStored(row).signoff);
}

/** The sign-off that stands on a record and locks it, or null while it is unsigned. */
export async function standingSignoffOf(
  db: D1Database,
  subject: SignoffSubject,
): Promise<Signoff | null> {
  const row = await selectOne<SignoffRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM signoffs
         WHERE ${SUBJECT_COLUMN[subject.kind]} = ?1 AND reopened_at IS NULL`,
      )
      .bind(subject.id),
  );
  return row === null ? null : toStored(row).signoff;
}

export async function getSignoff(db: D1Database, id: string): Promise<StoredSignoff | null> {
  const row = await selectOne<SignoffRow>(
    db.prepare(`SELECT ${COLUMNS} FROM signoffs WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toStored(row);
}

/**
 * Record a sign-off, standing from now. Null when another one already stands
 * on the record: the partial unique index is what decides, so two devices
 * signing at once cannot both win.
 */
export async function createSignoff(
  db: D1Database,
  input: NewSignoff,
  id: string = newId(),
): Promise<Signoff | null> {
  const { image } = input;
  const result = await db
    .prepare(
      `INSERT INTO signoffs (id, ${SUBJECT_COLUMN[input.subject.kind]}, signer_name, signer_role, method,
         image_key, content_type, size_bytes, width, height, signed_at, user_id, username, display_name)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
       ON CONFLICT DO NOTHING`,
    )
    .bind(
      id,
      input.subject.id,
      input.signerName,
      input.signerRole,
      image === null ? 'typed' : 'drawn',
      image?.key ?? null,
      image?.contentType ?? null,
      image?.sizeBytes ?? null,
      image?.width ?? null,
      image?.height ?? null,
      nowIso(),
      input.userId,
      input.username,
      input.displayName,
    )
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const stored = await getSignoff(db, id);
  if (stored === null) {
    throw new Error(`Sign-off ${id} vanished after insert`);
  }
  return stored.signoff;
}

/** Re-open what a standing sign-off signed; null when it no longer stands. */
export async function reopenSignoff(
  db: D1Database,
  id: string,
  by: Reopening,
): Promise<Signoff | null> {
  const result = await db
    .prepare(
      `UPDATE signoffs SET reopened_at = ?2, reopened_by = ?3, reopened_by_username = ?4, reopen_reason = ?5
       WHERE id = ?1 AND reopened_at IS NULL`,
    )
    .bind(id, nowIso(), by.userId, by.username, by.reason)
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const stored = await getSignoff(db, id);
  return stored?.signoff ?? null;
}

/** The object keys of every drawn signature a record has had, for removing their bytes with it. */
export async function signatureKeysOf(db: D1Database, subject: SignoffSubject): Promise<string[]> {
  const rows = await selectAll<{ image_key: string }>(
    db
      .prepare(
        `SELECT image_key FROM signoffs
         WHERE ${SUBJECT_COLUMN[subject.kind]} = ?1 AND image_key IS NOT NULL`,
      )
      .bind(subject.id),
  );
  return rows.map((row) => row.image_key);
}

/**
 * Every sign-off of the checklists and work orders on the properties under a
 * node, standing first then newest first within each record.
 */
export async function listSignoffsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<StoredSignoff[]> {
  const inScope = 'property_id IN (SELECT id FROM property_set)';
  const rows = await selectAll<SignoffRow>(
    db
      .prepare(
        `${subtreeCte(type)} SELECT ${COLUMNS} FROM signoffs
         WHERE checklist_id IN (SELECT id FROM checklists WHERE ${inScope})
            OR work_order_id IN (SELECT id FROM work_orders WHERE ${inScope})
         ${ORDER}`,
      )
      .bind(id),
  );
  return rows.map((row) => toStored(row));
}
