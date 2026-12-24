// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { showValue } from '../../shared/history.ts';
import { canRemoveNote } from '../../shared/roles.ts';
import {
  type Note,
  NOTE_LEVEL_LABELS,
  noteHeadline,
  noteInputSchema,
  notePatchSchema,
  type NodeFlags,
  orderFlags,
} from '../../shared/schemas/note.ts';
import { archivedAbove } from '../db/clients.ts';
import {
  createNote,
  deleteNote,
  getNote,
  listNotes,
  listPinnedOn,
  updateNoteFlag,
} from '../db/notes.ts';
import { placeOfPath } from '../db/ownership.ts';
import { forbidden, notFound } from '../http/errors.ts';
import { replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange, nodeFromParams } from './history.ts';
import type { FieldChange } from '../../shared/schemas/history.ts';
import type { AppEnv } from '../app-env.ts';

// The notes log of a node:
//   GET    /api/{clients,…,drops}/:id/notes   newest first
//   POST   /api/{clients,…,drops}/:id/notes   { body, level?, pinned? } → { note }
//   PATCH  /api/notes/:id                     { level?, pinned? } → { note }
//   DELETE /api/notes/:id                     by the author or a manager
//   GET    /api/{clients,…,drops}/:id/flags   the pinned notes on the node and above it,
//                                             and the archived client or property above it
// Each write is also a change-history entry carrying the note's opening
// line, so what was said stays readable from the node and every ancestor
// even after the node — and its notes — are gone. A note's words never
// change; its level and pin may, by anyone who may write to the map (a flag
// is cleared by whoever finds the gate code fixed), and each change is a
// field-level history row like any other edit.

export const noteRoutes = new Hono<AppEnv>();

const NODE_PATH = '/:kind{clients|properties|rooms|racks|items|drops}/:id/notes';

noteRoutes.get(NODE_PATH, async (c) => {
  const node = await nodeFromParams(c);
  return c.json({ notes: await listNotes(c.env.DB, node.type, node.id) });
});

noteRoutes.post(NODE_PATH, async (c) => {
  const { input, id: given } = await parseCreateBody(c, noteInputSchema);
  const node = await nodeFromParams(c);
  const replay = await replayedCreate(given, input, async (at) => await getNote(c.env.DB, at), {
    nodeType: node.type,
    nodeId: node.id,
    userId: c.get('user').id,
  });
  if (replay !== null) {
    return c.json({ note: replay });
  }
  const user = c.get('user');
  const note = await createNote(
    c.env.DB,
    {
      nodeType: node.type,
      nodeId: node.id,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      body: input.body,
      level: input.level,
      pinned: input.pinned,
      ticketRef: input.ticketRef,
      ticketUrl: input.ticketUrl,
    },
    given ?? undefined,
  );
  const fields = flagFields({ level: 'info', pinned: false }, note);
  if (note.ticketRef !== '') {
    fields.push({ label: 'Ticket', before: '', after: note.ticketRef });
  }
  if (note.ticketUrl !== '') {
    fields.push({ label: 'Ticket URL', before: '', after: note.ticketUrl });
  }
  await logChange(c, {
    action: 'note_added',
    type: node.type,
    id: node.id,
    path: node.path,
    summary: showValue(note.body),
    fields,
  });
  return c.json({ note }, HTTP_STATUS.CREATED);
});

/** The flag fields a change moved, labeled as the notes log shows them. */
function flagFields(
  before: Pick<Note, 'level' | 'pinned'>,
  after: Pick<Note, 'level' | 'pinned'>,
): FieldChange[] {
  const fields: FieldChange[] = [];
  if (before.level !== after.level) {
    fields.push({
      label: 'Level',
      before: NOTE_LEVEL_LABELS[before.level],
      after: NOTE_LEVEL_LABELS[after.level],
    });
  }
  if (before.pinned !== after.pinned) {
    fields.push({
      label: 'Pinned',
      before: showValue(before.pinned),
      after: showValue(after.pinned),
    });
  }
  return fields;
}

noteRoutes.patch('/notes/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const patch = await parseJsonBody(c, notePatchSchema);
  const existing = await getNote(c.env.DB, id);
  if (existing === null) {
    throw notFound('Note');
  }
  const note = await updateNoteFlag(c.env.DB, id, patch);
  if (note === null) {
    throw notFound('Note');
  }
  const fields = flagFields(existing, note);
  if (fields.length > 0) {
    await logChange(c, {
      action: 'note_flagged',
      type: note.nodeType,
      id: note.nodeId,
      summary: showValue(noteHeadline(note.body)),
      fields,
    });
  }
  return c.json({ note });
});

noteRoutes.get('/:kind{clients|properties|rooms|racks|items|drops}/:id/flags', async (c) => {
  const node = await nodeFromParams(c);
  const place = placeOfPath(node.path);
  const body: NodeFlags = {
    flags: orderFlags(
      await listPinnedOn(
        c.env.DB,
        node.path.map((entry) => entry.id),
      ),
    ),
    // The archived client or property above the page, for its banner.
    archived: place === null ? null : await archivedAbove(c.env.DB, place),
  };
  return c.json(body);
});

noteRoutes.delete('/notes/:id', async (c) => {
  const id = z.parse(z.string(), c.req.param('id'));
  const existing = await getNote(c.env.DB, id);
  if (existing === null) {
    throw notFound('Note');
  }
  if (!canRemoveNote(c.get('user'), existing.userId)) {
    throw forbidden('Only the note’s author or an admin can remove it');
  }
  const note = await deleteNote(c.env.DB, id);
  if (note === null) {
    throw notFound('Note');
  }
  await logChange(c, {
    action: 'note_removed',
    type: note.nodeType,
    id: note.nodeId,
    summary: showValue(note.body),
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
