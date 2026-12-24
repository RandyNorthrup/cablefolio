// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  ATTACHMENT_UPLOAD_OVERHEAD_BYTES,
  ATTACHMENT_UPLOADS_PER_HOUR,
  HTTP_STATUS,
  PLAN_REVISION_MAX,
  QUOTA_WINDOW_SECONDS,
} from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  type Attachment,
  ATTACHMENT_ANY_MAX_BYTES,
  ATTACHMENT_FORM_FIELDS,
  ATTACHMENT_KIND_LABELS,
  attachmentKindSchema,
  attachmentLabel,
  attachmentMaxBytes,
  attachmentPatchSchema,
  attachmentTitleSchema,
  durationFieldSchema,
  formatDuration,
  isViewableInline,
} from '../../shared/schemas/attachment.ts';
import { archiveInputSchema } from '../../shared/schemas/photo.ts';
import {
  assertKindMatchesBytes,
  contentDisposition,
  inspectAttachment,
  safeFilename,
} from '../attachments/inspect.ts';
import {
  archiveAttachment,
  attachmentKey,
  createAttachment,
  deleteAttachment,
  getAttachment,
  listAttachments,
  listRevisionsOf,
  restoreAttachment,
  type StoredAttachment,
  supersederOf,
  updateAttachment,
} from '../db/attachments.ts';
import { newId } from '../db/ids.ts';
import { pathFor } from '../db/paths.ts';
import { repointUnderlay } from '../db/plan-floors.ts';
import { copyPins } from '../db/plan-pins.ts';
import { conflict, forbidden, invalid, notFound, tooLarge } from '../http/errors.ts';
import { assertSameUpload, uploadId } from '../http/preconditions.ts';
import { perAccountQuota } from '../http/quota.ts';
import { serveObject } from '../http/serve-object.ts';
import { parseFormBody, parseJsonBody } from '../http/validate.ts';
import { logChange, nodeFromParams, type RouteNode } from './history.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Files hang off clients, properties, rooms, racks, items, and cable runs:
//   GET  /api/{clients|…|drops}/:id/attachments    current files (?archived=1: the archived ones)
//   POST /api/{clients|…|drops}/:id/attachments    upload (multipart: file, kind, title)
//   GET  /api/attachments/:id/file                 the bytes, session required (archived ones too)
//   PATCH /api/attachments/:id                     title, kind
//   POST /api/attachments/:id/archive { reason }   archive: who, when, why, and the node's name and path
//   POST /api/attachments/:id/restore              back to current, while the node still exists
//   POST /api/attachments/:id/revision             a new revision of a plan, pins carried over
//   GET  /api/attachments/:id/revisions            the revisions this plan replaced, newest first
//   DELETE /api/attachments/:id                    for good; managers only, archived files only
// The bytes live in R2 under keys the client never sees. A PDF or an image
// is served inline (a browser shows it in a tab); everything else is a
// download named as it was uploaded, under the type the Worker found in
// the bytes, with nosniff, so nothing stored here ever runs as a page.

export const attachmentRoutes = new Hono<AppEnv>();

const NODE_PATH = '/:kind{clients|properties|rooms|racks|items|drops}/:id/attachments';
/** `?archived=1` lists a node's archived files instead of its current ones. */
const ARCHIVED_QUERY = 'archived';

/** Cache policy for file bytes: an attachment id never changes its content. */
const ATTACHMENT_CACHE_CONTROL = 'private, max-age=31536000, immutable';

function attachmentId(c: Context<AppEnv>): string {
  return z.parse(z.string(), c.req.param()['id']);
}

async function storedAttachment(c: Context<AppEnv>): Promise<StoredAttachment> {
  const stored = await getAttachment(c.env.DB, attachmentId(c));
  if (stored === null) {
    throw notFound('File');
  }
  return stored;
}

/** "File archived (Switch manual.pdf): reason". */
function withName(what: string, attachment: Attachment, detail = ''): string {
  const subject = `${what} (${attachmentLabel(attachment)})`;
  return detail === '' ? subject : `${subject}: ${detail}`;
}

/** "Video memo added (Riser) · 0:42": how long a memo runs, when its length was read. */
function withLength(what: string, attachment: Attachment): string {
  const length = formatDuration(attachment.durationSeconds);
  return length === '' ? what : `${what} · ${length}`;
}

attachmentRoutes.get(NODE_PATH, async (c) => {
  const node = await nodeFromParams(c);
  const archived = c.req.query(ARCHIVED_QUERY) === '1';
  return c.json({ attachments: await listAttachments(c.env.DB, node.type, node.id, archived) });
});

attachmentRoutes.post(
  NODE_PATH,
  perAccountQuota({
    kind: 'attachment_upload',
    max: ATTACHMENT_UPLOADS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'file uploads',
  }),
);

/** An upload's parts, read once from the multipart body and checked. */
interface UploadParts {
  readonly file: Awaited<ReturnType<typeof inspectAttachment>>;
  readonly filename: string;
  readonly kind: Attachment['kind'];
  readonly title: string;
  readonly durationSeconds: number | null;
  /** The id a queued upload already filed the file under, or null. */
  readonly given: string | null;
}

/**
 * Read and check one multipart upload: the bytes, the kind the person chose,
 * the title, a memo's run time, and the id a replayed offline upload carries.
 * Both the node upload and the plan revision go through this, so there is one
 * place that decides what an upload is allowed to be.
 */
async function readUpload(c: Context<AppEnv>): Promise<UploadParts> {
  // Refuse a clearly oversized body before buffering any of it. This is the
  // widest kind's ceiling, because the kind is inside the body; the kind's own
  // limit is checked below, once it has been read.
  const declared = Number(c.req.header('Content-Length') ?? '0');
  if (declared > ATTACHMENT_ANY_MAX_BYTES + ATTACHMENT_UPLOAD_OVERHEAD_BYTES) {
    throw tooLarge('The upload is larger than the file limit');
  }
  const form = await parseFormBody(c);
  const part = form.get(ATTACHMENT_FORM_FIELDS.file);
  if (!(part instanceof File)) {
    throw invalid('The file is missing');
  }
  const rawKind = form.get(ATTACHMENT_FORM_FIELDS.kind);
  const kind = z.parse(attachmentKindSchema, typeof rawKind === 'string' ? rawKind : '');
  const filename = safeFilename(part.name);
  // A memo is allowed more bytes than a manual, so the ceiling is the chosen
  // kind's; the bytes are then checked to be that kind, so the wider ceiling
  // cannot be claimed for something that is not a memo.
  const file = await inspectAttachment(part, filename, attachmentMaxBytes(kind));
  assertKindMatchesBytes(kind, file.contentType);
  const rawDuration = form.get(ATTACHMENT_FORM_FIELDS.duration);
  const durationSeconds = z.parse(
    durationFieldSchema,
    typeof rawDuration === 'string' && rawDuration !== '' ? Number(rawDuration) : null,
  );
  const rawTitle = form.get(ATTACHMENT_FORM_FIELDS.title);
  const title = z.parse(attachmentTitleSchema, typeof rawTitle === 'string' ? rawTitle : '');
  return {
    file,
    filename,
    kind,
    title,
    durationSeconds,
    given: uploadId(form, ATTACHMENT_FORM_FIELDS.id),
  };
}

attachmentRoutes.post(NODE_PATH, async (c) => {
  const node = await nodeFromParams(c);
  const parts = await readUpload(c);
  const { file, filename, kind, title, durationSeconds, given } = parts;

  // A queued upload carries the id its offline copy already filed the file
  // under; replaying it answers with that row instead of storing the bytes
  // twice, and an id belonging to another node is a 409.
  const already = given === null ? null : await getAttachment(c.env.DB, given);
  if (already !== null) {
    assertSameUpload(already.attachment, node);
    return c.json({ attachment: already.attachment });
  }
  const attachment = await storeAttachment(c, node, given ?? newId(), {
    file,
    filename,
    kind,
    title,
    durationSeconds,
  });
  return c.json({ attachment }, HTTP_STATUS.CREATED);
});

/**
 * A new file on a node: its bytes put in R2, its row recorded, and the history
 * line every added file gets. The upload above and an import's files
 * (worker/routes/import-files.ts) both store a file through here.
 */
export async function storeAttachment(
  c: Context<AppEnv>,
  node: RouteNode,
  id: string,
  upload: Omit<UploadParts, 'given'>,
): Promise<Attachment> {
  const { file, filename, kind, title, durationSeconds } = upload;
  const r2Key = attachmentKey(c.get('organizationId'), node.type, node.id, id, file.extension);
  await c.env.PHOTOS.put(r2Key, file.bytes, { httpMetadata: { contentType: file.contentType } });
  const user = c.get('user');
  const attachment = await createAttachment(c.env.DB, id, {
    nodeType: node.type,
    nodeId: node.id,
    kind,
    title,
    filename,
    r2Key,
    contentType: file.contentType,
    sizeBytes: file.bytes.byteLength,
    durationSeconds,
    supersedesAttachmentId: null,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
  });
  await logChange(c, {
    action: 'attachment_added',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: withLength(withName(`${ATTACHMENT_KIND_LABELS[kind]} added`, attachment), attachment),
  });
  return attachment;
}

/**
 * A new revision of a plan. The bytes are stored like any other upload, on the
 * same node, and the new row says which file it replaces — so the node's list
 * shows the new sheet alone, the old one reads under it and still opens, and
 * the report draws the current one. Every pin on the old revision is copied
 * onto the new one at the same position, so the devices are already placed on
 * the sheet that has just arrived, and any floor that traced the old sheet as
 * its underlay follows to the new one.
 *
 * Only a plan takes a revision: a manual or an invoice that is reissued is a
 * new file, not a new version of the same drawing.
 */
attachmentRoutes.post(
  '/attachments/:id/revision',
  perAccountQuota({
    kind: 'attachment_upload',
    max: ATTACHMENT_UPLOADS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'file uploads',
  }),
);

attachmentRoutes.post('/attachments/:id/revision', async (c) => {
  const previous = await storedAttachment(c);
  if (previous.attachment.kind !== 'plan') {
    throw invalid('Only a plan takes a revision; anything else is a new file');
  }
  if (previous.attachment.archivedAt !== null) {
    throw conflict('An archived plan cannot take a revision; restore it first');
  }
  const superseded = await supersederOf(c.env.DB, previous.attachment.id);
  if (superseded !== null) {
    throw conflict('That revision has already been replaced; upload onto the current one');
  }
  const { file, filename, kind, title, durationSeconds, given } = await readUpload(c);
  if (kind !== 'plan') {
    throw invalid('A revision of a plan is a plan');
  }
  const already = given === null ? null : await getAttachment(c.env.DB, given);
  const { nodeType, nodeId } = previous.attachment;
  if (already !== null) {
    // A replay is of a revision on this plan's own node; an id something else
    // holds — another node's file, another organization's — is taken, never
    // answered with that file.
    assertSameUpload(already.attachment, { type: nodeType, id: nodeId });
    return c.json({ attachment: already.attachment });
  }
  const id = given ?? newId();
  const r2Key = attachmentKey(c.get('organizationId'), nodeType, nodeId, id, file.extension);
  await c.env.PHOTOS.put(r2Key, file.bytes, { httpMetadata: { contentType: file.contentType } });
  const user = c.get('user');
  const attachment = await createAttachment(c.env.DB, id, {
    nodeType,
    nodeId,
    kind,
    title,
    filename,
    r2Key,
    contentType: file.contentType,
    sizeBytes: file.bytes.byteLength,
    durationSeconds,
    supersedesAttachmentId: previous.attachment.id,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
  });
  const carried = await copyPins(c.env.DB, previous.attachment.id, id);
  await repointUnderlay(c.env.DB, previous.attachment.id, id);
  await logChange(c, {
    action: 'attachment_added',
    type: nodeType,
    id: nodeId,
    summary: withName(
      'Plan revision added',
      attachment,
      `replaces ${attachmentLabel(previous.attachment)}; ${String(carried)} ${carried === 1 ? 'pin' : 'pins'} carried over`,
    ),
  });
  return c.json({ attachment }, HTTP_STATUS.CREATED);
});

/** The older revisions of one plan, newest first; the head itself is left out. */
attachmentRoutes.get('/attachments/:id/revisions', async (c) => {
  const stored = await storedAttachment(c);
  return c.json({
    revisions: await listRevisionsOf(c.env.DB, stored.attachment.id, PLAN_REVISION_MAX),
  });
});

attachmentRoutes.get('/attachments/:id/file', async (c) => {
  const stored = await storedAttachment(c);
  const { contentType, filename } = stored.attachment;
  return await serveObject(
    c,
    stored.r2Key,
    contentType,
    ATTACHMENT_CACHE_CONTROL,
    'The file',
    contentDisposition(isViewableInline(contentType) ? 'inline' : 'attachment', filename),
  );
});

attachmentRoutes.patch('/attachments/:id', async (c) => {
  const patch = await parseJsonBody(c, attachmentPatchSchema);
  const before = await storedAttachment(c);
  const attachment = await updateAttachment(c.env.DB, before.attachment.id, patch);
  if (attachment === null) {
    throw notFound('File');
  }
  const fields = [
    ...(before.attachment.title === attachment.title
      ? []
      : [{ label: 'Title', before: before.attachment.title, after: attachment.title }]),
    ...(before.attachment.kind === attachment.kind
      ? []
      : [
          {
            label: 'Kind',
            before: ATTACHMENT_KIND_LABELS[before.attachment.kind],
            after: ATTACHMENT_KIND_LABELS[attachment.kind],
          },
        ]),
  ];
  if (fields.length > 0) {
    await logChange(c, {
      action: 'attachment_edited',
      type: attachment.nodeType,
      id: attachment.nodeId,
      // An archived file's node may be gone; its captured path is the record.
      path: attachment.archivedAt === null ? null : attachment.path,
      summary: withName('File changed', attachment, fields.map((field) => field.label).join(', ')),
      fields,
    });
  }
  return c.json({ attachment });
});

attachmentRoutes.post('/attachments/:id/archive', async (c) => {
  const { reason } = await parseJsonBody(c, archiveInputSchema);
  const before = await storedAttachment(c);
  if (before.attachment.archivedAt !== null) {
    throw conflict('The file is already archived');
  }
  const path = await pathFor(c.env.DB, before.attachment.nodeType, before.attachment.nodeId);
  const node = path?.at(-1);
  if (path === null || node === undefined) {
    throw conflict(`The ${before.attachment.nodeType} this file belongs to no longer exists`);
  }
  const user = c.get('user');
  const attachment = await archiveAttachment(c.env.DB, before.attachment.id, {
    userId: user.id,
    username: user.username,
    reason,
    nodeName: node.name,
    path,
  });
  if (attachment === null) {
    throw conflict('The file is already archived');
  }
  await logChange(c, {
    action: 'attachment_archived',
    type: attachment.nodeType,
    id: attachment.nodeId,
    path,
    summary: withName('File archived', attachment, reason),
  });
  return c.json({ attachment });
});

attachmentRoutes.post('/attachments/:id/restore', async (c) => {
  const before = await storedAttachment(c);
  if (before.attachment.archivedAt === null) {
    throw conflict('The file is not archived');
  }
  if ((await pathFor(c.env.DB, before.attachment.nodeType, before.attachment.nodeId)) === null) {
    throw conflict(
      `The ${before.attachment.nodeType} this file belonged to no longer exists, so the file cannot be restored`,
    );
  }
  const attachment = await restoreAttachment(c.env.DB, before.attachment.id);
  if (attachment === null) {
    throw conflict('The file is not archived');
  }
  await logChange(c, {
    action: 'attachment_restored',
    type: attachment.nodeType,
    id: attachment.nodeId,
    summary: withName('File restored', attachment),
  });
  return c.json({ attachment });
});

attachmentRoutes.delete('/attachments/:id', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner can delete a file for good');
  }
  const before = await storedAttachment(c);
  if (before.attachment.archivedAt === null) {
    throw conflict('Archive the file first; only an archived file can be deleted for good');
  }
  const stored = await deleteAttachment(c.env.DB, before.attachment.id);
  if (stored === null) {
    throw notFound('File');
  }
  await c.env.PHOTOS.delete(stored.r2Key);
  await logChange(c, {
    action: 'attachment_removed',
    type: stored.attachment.nodeType,
    id: stored.attachment.nodeId,
    path: stored.attachment.path,
    summary: withName('File deleted for good', stored.attachment),
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
