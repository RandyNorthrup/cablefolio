// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { ATTACHMENT_UPLOAD_OVERHEAD_BYTES, HTTP_STATUS } from '../../shared/constants.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import {
  ATTACHMENT_ANY_MAX_BYTES,
  ATTACHMENT_KIND_LABELS,
  attachmentMaxBytes,
  mediaKindOf,
} from '../../shared/schemas/attachment.ts';
import { type NodeType, nodeTypeSchema } from '../../shared/schemas/common.ts';
import {
  type MigrationOutcome,
  migrationFileQuerySchema,
} from '../../shared/schemas/import-batch.ts';
import { inspectAttachment, safeFilename } from '../attachments/inspect.ts';
import { listAttachments } from '../db/attachments.ts';
import { archivedAbove } from '../db/clients.ts';
import { newId } from '../db/ids.ts';
import {
  type BatchRecord,
  insertQueueRows,
  type NewQueueRow,
  refTarget,
  rowsAtPositions,
} from '../db/imports.ts';
import { pathFor } from '../db/paths.ts';
import { AppError } from '../http/errors.ts';
import { readRequestBytes } from '../http/validate.ts';
import { storeAttachment } from './attachments.ts';
import { skippedRow } from './import.ts';
import type { AppEnv } from '../app-env.ts';
import type { RouteNode } from './history.ts';
import type { Context } from 'hono';

// POST /api/imports/:id/files?parent=&name=&position=  one file of a
// migration (an IT Glue export's attachments), its bytes as the
// request body. The browser reads each file out of the export and sends it
// alone, so no request carries more than one file's bytes. The file is
// checked the way an upload is (worker/attachments/inspect.ts: what the bytes
// are, never what the name claims) and stored the same way on the node its
// parent ref names, or on the batch's client. A file the app does not store
// (a .docx, an .exe) or one past the size limit is a skipped row with the
// reason; a file that node already has, by name and size, is already
// recorded. `tooLarge` stands in for the body when the browser already knows
// a file is past the limit, so the reason is kept without sending the bytes.

class FileSkip extends Error {}

/** The node a file belongs on: its parent row's record, or the batch's client. */
async function fileNode(db: D1Database, batch: BatchRecord, parent: string): Promise<RouteNode> {
  let type: NodeType;
  let id: string;
  if (parent === '') {
    if (batch.clientId === null) {
      throw new FileSkip('The file names nothing to sit on, and the import is not into one client');
    }
    type = 'client';
    id = batch.clientId;
  } else {
    const target = await refTarget(db, batch.id, parent);
    const node = z.safeParse(nodeTypeSchema, target?.kind);
    if (target === null || target.action === 'skip' || !node.success || node.data === 'drop') {
      throw new FileSkip(
        target === null
          ? `Nothing earlier in the file is ${parent}`
          : `${target.label} was not imported, so its file has nowhere to go`,
      );
    }
    type = node.data;
    id = target.targetId;
  }
  const path = await pathFor(db, type, id);
  const clientId = path?.[0]?.id;
  if (path === null || clientId === undefined) {
    throw new FileSkip('What the file belongs to has been removed since');
  }
  if (batch.clientId !== null && clientId !== batch.clientId) {
    throw new FileSkip('The file belongs to another client than the one this import is into');
  }
  const propertyId = path[1]?.type === 'property' ? path[1].id : null;
  const archived = await archivedAbove(db, { clientId, propertyId });
  if (archived !== null) {
    throw new FileSkip(`${archived.name} is archived; unarchive it to import into it`);
  }
  return { type, id, path };
}

/** "12.4 MB": a size as a person reads it. */
function megabytes(bytes: number): string {
  const MEGABYTE = 1_000_000;
  return `${(bytes / MEGABYTE).toFixed(1)} MB`;
}

async function storeFile(
  c: Context<AppEnv>,
  node: RouteNode,
  filename: string,
  position: number,
): Promise<NewQueueRow> {
  const declared = Number(c.req.header('Content-Length') ?? '0');
  if (declared > ATTACHMENT_ANY_MAX_BYTES + ATTACHMENT_UPLOAD_OVERHEAD_BYTES) {
    throw new FileSkip(`The file is ${megabytes(declared)}, past the largest file the app keeps`);
  }
  // Counted as it is read: a body sent in chunks declares no length.
  const body = new Blob([await readRequestBytes(c, 'form')]);
  // The ceiling is the widest kind's until the bytes say which kind they are.
  const file = await inspectAttachment(body, filename, ATTACHMENT_ANY_MAX_BYTES);
  const kind = mediaKindOf(file.contentType) ?? 'other';
  if (file.bytes.byteLength > attachmentMaxBytes(kind)) {
    throw new FileSkip(
      `The file is ${megabytes(file.bytes.byteLength)}; a ${midSentence(ATTACHMENT_KIND_LABELS[kind])} is at most ${megabytes(attachmentMaxBytes(kind))}`,
    );
  }
  const where = node.path.at(-1)?.name ?? '';
  const current = await listAttachments(c.env.DB, node.type, node.id, false);
  const already = current.find(
    (attachment) =>
      attachment.filename === filename && attachment.sizeBytes === file.bytes.byteLength,
  );
  if (already !== undefined) {
    return {
      position,
      ref: '',
      kind: 'attachment',
      action: 'same',
      targetId: already.id,
      label: filename,
      detail: `Already on ${where}`,
      changes: [],
      sealed: null,
    };
  }
  const attachment = await storeAttachment(c, node, newId(), {
    file,
    filename,
    kind,
    title: '',
    durationSeconds: null,
  });
  return {
    position,
    ref: '',
    kind: 'attachment',
    action: 'create',
    targetId: attachment.id,
    label: filename,
    detail: `On ${where} · ${megabytes(file.bytes.byteLength)}`,
    changes: [],
    sealed: null,
  };
}

/** Store one file of a migration, or skip it with the reason; what became of it. */
export async function importedFile(
  c: Context<AppEnv>,
  batch: BatchRecord,
): Promise<MigrationOutcome> {
  const query = z.parse(migrationFileQuerySchema, {
    parent: c.req.query('parent') ?? '',
    name: c.req.query('name') ?? '',
    position: c.req.query('position') ?? '',
  });
  const position = Number(query.position);
  const [done] = await rowsAtPositions(c.env.DB, batch.id, position, position + 1);
  if (done !== undefined) {
    return done;
  }
  const filename = safeFilename(query.name);
  const tooLarge = c.req.query('tooLarge');
  let row: NewQueueRow;
  try {
    if (tooLarge !== undefined) {
      throw new FileSkip(
        `The file is ${megabytes(Number(tooLarge))}, past the largest file the app keeps`,
      );
    }
    row = await storeFile(c, await fileNode(c.env.DB, batch, query.parent), filename, position);
  } catch (error) {
    // A file the app does not keep, or one too large, is a reason, not a failure.
    const known =
      error instanceof FileSkip ||
      (error instanceof AppError && error.status < HTTP_STATUS.INTERNAL_SERVER_ERROR);
    if (!known) {
      throw error;
    }
    row = skippedRow(position, 'attachment', filename, error.message);
  }
  await insertQueueRows(c.env.DB, batch.id, [row]);
  return { position, action: row.action, label: row.label, detail: row.detail };
}
