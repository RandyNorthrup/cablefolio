// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { IMAGE_CONTENT_TYPE_PREFIX } from '../../shared/constants.ts';
import {
  type Attachment,
  attachmentContentTypeSchema,
  attachmentKindSchema,
  type AttachmentNodeType,
  attachmentNodeTypeSchema,
  type AttachmentPatch,
} from '../../shared/schemas/attachment.ts';
import { organizationKey } from '../photos/image-keys.ts';
import {
  ARCHIVE_SET,
  type ArchiveRecord,
  type ArchiveRow,
  archiveBindings,
  archiveState,
  type PhotoNode,
  UNARCHIVED,
} from './photos.ts';
import { type ScopeType, subtreeCte, subtreeNodes } from './scope.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// One repository for the attachments table. A file is "current" while
// archived_at is null and "archived" afterwards; an archived row keeps its
// bytes in R2 and a copy of the node's name and path, so it still reads
// once the node has been deleted (which is what archives most files). The
// archive columns and their semantics are the photos table's.

interface AttachmentRow extends ArchiveRow {
  id: string;
  node_type: string;
  node_id: string;
  kind: string;
  title: string;
  filename: string;
  r2_key: string;
  content_type: string;
  size_bytes: number;
  duration_seconds: number | null;
  supersedes_attachment_id: string | null;
  user_id: string | null;
  username: string;
  display_name: string;
  created_at: string;
}

/** An attachment row plus the R2 key of its bytes, which never leaves the Worker. */
export interface StoredAttachment {
  readonly attachment: Attachment;
  readonly r2Key: string;
}

export interface NewAttachment {
  readonly nodeType: AttachmentNodeType;
  readonly nodeId: string;
  readonly kind: Attachment['kind'];
  readonly title: string;
  readonly filename: string;
  readonly r2Key: string;
  readonly contentType: Attachment['contentType'];
  readonly sizeBytes: number;
  /** How long a memo runs, read by the browser; null for anything that is not one. */
  readonly durationSeconds: number | null;
  /** The plan revision this one replaces; null for a first upload. */
  readonly supersedesAttachmentId?: string | null;
  readonly userId: string | null;
  readonly username: string;
  readonly displayName: string;
}

const COLUMNS = `id, node_type, node_id, kind, title, filename, r2_key, content_type, size_bytes, duration_seconds, supersedes_attachment_id, user_id, username, display_name, created_at, archived_at, archived_by, archived_by_username, archive_reason, node_name, path,
  ${displayNameColumn('attachments.archived_by', 'archived_by_display_name')}`;
/**
 * A file nothing else supersedes: the current revision of its chain. Older
 * revisions are not listed beside their successor; they read under it, through
 * `listRevisionsOf`.
 */
const HEAD =
  'NOT EXISTS (SELECT 1 FROM attachments newer WHERE newer.supersedes_attachment_id = attachments.id)';
const ORDER = 'ORDER BY created_at, id';
/** Archived lists read newest archive first. */
const ARCHIVED_ORDER = 'ORDER BY archived_at DESC, id';
const CURRENT = 'archived_at IS NULL';
const ARCHIVED = 'archived_at IS NOT NULL';

/** Object key for a new file's bytes, in the photos bucket beside them, under its organization. */
export function attachmentKey(
  organizationId: string,
  nodeType: AttachmentNodeType,
  nodeId: string,
  id: string,
  extension: string,
): string {
  return organizationKey(organizationId, `attachments/${nodeType}/${nodeId}/${id}.${extension}`);
}

function rowToStored(row: AttachmentRow): StoredAttachment {
  return {
    attachment: {
      id: row.id,
      nodeType: z.parse(attachmentNodeTypeSchema, row.node_type),
      nodeId: row.node_id,
      kind: z.parse(attachmentKindSchema, row.kind),
      title: row.title,
      filename: row.filename,
      contentType: z.parse(attachmentContentTypeSchema, row.content_type),
      sizeBytes: row.size_bytes,
      durationSeconds: row.duration_seconds,
      supersedesAttachmentId: row.supersedes_attachment_id,
      userId: row.user_id,
      username: row.username,
      displayName: row.display_name,
      createdAt: row.created_at,
      ...archiveState(row),
    },
    r2Key: row.r2_key,
  };
}

/** A node's files: the current ones oldest first, or its archived ones newest archive first. */
export async function listAttachments(
  db: D1Database,
  nodeType: AttachmentNodeType,
  nodeId: string,
  archived: boolean,
): Promise<Attachment[]> {
  const rows = await selectAll<AttachmentRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM attachments WHERE node_type = ?1 AND node_id = ?2 AND ${archived ? ARCHIVED : CURRENT} AND ${HEAD} ${archived ? ARCHIVED_ORDER : ORDER}`,
      )
      .bind(nodeType, nodeId),
  );
  return rows.map((row) => rowToStored(row).attachment);
}

export async function getAttachment(db: D1Database, id: string): Promise<StoredAttachment | null> {
  const row = await selectOne<AttachmentRow>(
    db.prepare(`SELECT ${COLUMNS} FROM attachments WHERE id = ?1`).bind(id),
  );
  return row === null ? null : rowToStored(row);
}

export async function createAttachment(
  db: D1Database,
  id: string,
  input: NewAttachment,
): Promise<Attachment> {
  const createdAt = nowIso();
  await db
    .prepare(
      `INSERT INTO attachments (id, node_type, node_id, kind, title, filename, r2_key, content_type, size_bytes, duration_seconds, supersedes_attachment_id, user_id, username, display_name, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`,
    )
    .bind(
      id,
      input.nodeType,
      input.nodeId,
      input.kind,
      input.title,
      input.filename,
      input.r2Key,
      input.contentType,
      input.sizeBytes,
      input.durationSeconds,
      input.supersedesAttachmentId ?? null,
      input.userId,
      input.username,
      input.displayName,
      createdAt,
    )
    .run();
  const { r2Key: _r2Key, ...attachment } = input;
  return {
    id,
    ...attachment,
    supersedesAttachmentId: input.supersedesAttachmentId ?? null,
    createdAt,
    ...UNARCHIVED,
  };
}

/** Change the title, the kind, or both; null when there is no such file. */
export async function updateAttachment(
  db: D1Database,
  id: string,
  patch: AttachmentPatch,
): Promise<Attachment | null> {
  const before = await getAttachment(db, id);
  if (before === null) {
    return null;
  }
  await db
    .prepare('UPDATE attachments SET title = ?2, kind = ?3 WHERE id = ?1')
    .bind(id, patch.title ?? before.attachment.title, patch.kind ?? before.attachment.kind)
    .run();
  const stored = await getAttachment(db, id);
  return stored?.attachment ?? null;
}

/** Archive one current file; null when there is no such file or it is archived already. */
export async function archiveAttachment(
  db: D1Database,
  id: string,
  record: ArchiveRecord,
): Promise<Attachment | null> {
  const result = await db
    .prepare(`UPDATE attachments SET ${ARCHIVE_SET} WHERE id = ?7 AND ${CURRENT}`)
    .bind(...archiveBindings(record), id)
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const stored = await getAttachment(db, id);
  return stored?.attachment ?? null;
}

/** Make an archived file current again; null when there is no such file or it is not archived. */
export async function restoreAttachment(db: D1Database, id: string): Promise<Attachment | null> {
  const result = await db
    .prepare(
      `UPDATE attachments SET archived_at = NULL, archived_by = NULL, archived_by_username = '', archive_reason = '', node_name = '', path = '[]'
       WHERE id = ?1 AND ${ARCHIVED}`,
    )
    .bind(id)
    .run();
  if (result.meta.changes === 0) {
    return null;
  }
  const stored = await getAttachment(db, id);
  return stored?.attachment ?? null;
}

/** Remove the row for good; the caller deletes the returned key from R2. */
export async function deleteAttachment(
  db: D1Database,
  id: string,
): Promise<StoredAttachment | null> {
  const stored = await getAttachment(db, id);
  if (stored === null) {
    return null;
  }
  await db.prepare('DELETE FROM attachments WHERE id = ?1').bind(id).run();
  return stored;
}

/** The file that replaced this one, or null while it is the current revision. */
export async function supersederOf(db: D1Database, id: string): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db.prepare('SELECT id FROM attachments WHERE supersedes_attachment_id = ?1 LIMIT 1').bind(id),
  );
  return row?.id ?? null;
}

/**
 * The revisions a plan replaced, newest first: the chain walked back from `id`
 * through `supersedes_attachment_id`, the head itself left out. Bounded by
 * `limit` so a chain that somehow loops cannot spin here.
 */
export async function listRevisionsOf(
  db: D1Database,
  id: string,
  limit: number,
): Promise<Attachment[]> {
  const rows = await selectAll<AttachmentRow>(
    db
      .prepare(
        `WITH RECURSIVE chain(id, depth) AS (
           SELECT supersedes_attachment_id, 1 FROM attachments WHERE id = ?1
           UNION ALL
           SELECT a.supersedes_attachment_id, chain.depth + 1
           FROM attachments a JOIN chain ON a.id = chain.id
           WHERE chain.id IS NOT NULL AND chain.depth < ?2
         )
         SELECT ${COLUMNS} FROM attachments
         WHERE id IN (SELECT id FROM chain WHERE id IS NOT NULL)
         ORDER BY created_at DESC, id`,
      )
      .bind(id, limit),
  );
  return rows.map((row) => rowToStored(row).attachment);
}

/** What the report lists for one file: never its bytes or a link. */
export interface SubtreeAttachment {
  readonly nodeId: string;
  readonly kind: Attachment['kind'];
  readonly title: string;
  readonly filename: string;
}

/** Current files on anything under a node, oldest first; archived ones stay out of the report. */
export async function listAttachmentsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<SubtreeAttachment[]> {
  const rows = await selectAll<{ node_id: string; kind: string; title: string; filename: string }>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT node_id, kind, title, filename FROM attachments
         WHERE ${subtreeNodes(type)} AND ${CURRENT} AND ${HEAD} ${ORDER}`,
      )
      .bind(id),
  );
  return rows.map((row) => ({
    nodeId: row.node_id,
    kind: z.parse(attachmentKindSchema, row.kind),
    title: row.title,
    filename: row.filename,
  }));
}

/**
 * Every current file on anything under a node, whole rows and oldest first,
 * bounded by `limit`. The report's `listAttachmentsUnder` reads the few
 * columns a printed line needs; an offline copy needs the same rows the
 * per-node list answers with.
 */
export async function listCurrentAttachmentsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
  limit: number,
): Promise<Attachment[]> {
  const stored = await listStoredAttachmentsUnder(db, type, id, limit);
  return stored.map((entry) => entry.attachment);
}

/**
 * As `listCurrentAttachmentsUnder`, with each file's object key: what a zip of
 * a property's photos and files reads its bytes by. The key never leaves the
 * Worker.
 */
export async function listStoredAttachmentsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
  limit: number,
): Promise<StoredAttachment[]> {
  const rows = await selectAll<AttachmentRow>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT ${COLUMNS} FROM attachments WHERE ${subtreeNodes(type)} AND ${CURRENT} AND ${HEAD} ${ORDER} LIMIT ?2`,
      )
      .bind(id, limit),
  );
  return rows.map((row) => rowToStored(row));
}

/** A floor plan the report can draw: a current attachment of kind `plan` whose bytes are an image. */
export interface SubtreePlan {
  readonly id: string;
  readonly nodeId: string;
  readonly title: string;
  readonly filename: string;
  readonly contentType: Attachment['contentType'];
  readonly sizeBytes: number;
  readonly r2Key: string;
}

/** Current plan images on anything under a node, oldest first; archived ones stay out of the report. */
export async function listPlanImagesUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<SubtreePlan[]> {
  const rows = await selectAll<{
    id: string;
    node_id: string;
    title: string;
    filename: string;
    content_type: string;
    size_bytes: number;
    r2_key: string;
  }>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT id, node_id, title, filename, content_type, size_bytes, r2_key FROM attachments
         WHERE ${subtreeNodes(type)} AND ${CURRENT} AND ${HEAD} AND kind = 'plan' AND content_type LIKE ?2 ${ORDER}`,
      )
      .bind(id, `${IMAGE_CONTENT_TYPE_PREFIX}%`),
  );
  return rows.map((row) => ({
    id: row.id,
    nodeId: row.node_id,
    title: row.title,
    filename: row.filename,
    contentType: z.parse(attachmentContentTypeSchema, row.content_type),
    sizeBytes: row.size_bytes,
    r2Key: row.r2_key,
  }));
}

/** The distinct nodes under a root that carry current files, so each can be archived with its path. */
export async function attachmentNodesUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<PhotoNode[]> {
  const rows = await selectAll<{ node_type: string; node_id: string }>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT DISTINCT node_type, node_id FROM attachments WHERE ${subtreeNodes(type)} AND ${CURRENT}`,
      )
      .bind(id),
  );
  return rows.map((row) => ({
    type: z.parse(attachmentNodeTypeSchema, row.node_type),
    id: row.node_id,
  }));
}

/** Statement archiving every current file of one node, for a transactional batch. */
export function archiveNodeAttachments(
  db: D1Database,
  node: PhotoNode,
  record: ArchiveRecord,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE attachments SET ${ARCHIVE_SET} WHERE node_type = ?7 AND node_id = ?8 AND ${CURRENT}`,
    )
    .bind(...archiveBindings(record), node.type, node.id);
}
