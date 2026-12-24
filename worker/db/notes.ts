// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  type Note,
  type NoteLevel,
  noteLevelSchema,
  type NoteNodeType,
  noteNodeTypeSchema,
  type NotePatch,
} from '../../shared/schemas/note.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte, subtreeNodes } from './scope.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// The notes log: one row per note, keyed by the node it is about. A note's
// words are written once and never updated; its level and pin may change. A
// node's page lists them newest first, the report oldest first. Notes have no
// foreign key to their node (the key is polymorphic, like photos), so the
// cascade removes them with the subtree in the same batch — see
// deleteNotesUnder.

interface NoteRow {
  id: string;
  node_type: string;
  node_id: string;
  user_id: string | null;
  username: string;
  display_name: string;
  body: string;
  level: string;
  pinned: number;
  ticket_ref: string;
  ticket_url: string;
  created_at: string;
}

export interface NewNote {
  readonly nodeType: NoteNodeType;
  readonly nodeId: string;
  readonly userId: string | null;
  readonly username: string;
  readonly displayName: string;
  readonly body: string;
  readonly level: NoteLevel;
  readonly pinned: boolean;
  readonly ticketRef?: string | undefined;
  readonly ticketUrl?: string | undefined;
}

const COLUMNS =
  'id, node_type, node_id, user_id, username, display_name, body, level, pinned, ticket_ref, ticket_url, created_at';

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    nodeType: z.parse(noteNodeTypeSchema, row.node_type),
    nodeId: row.node_id,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    body: row.body,
    level: z.parse(noteLevelSchema, row.level),
    pinned: row.pinned === 1,
    ticketRef: row.ticket_ref,
    ticketUrl: row.ticket_url,
    createdAt: row.created_at,
  };
}

/** A node's notes, newest first. */
export async function listNotes(
  db: D1Database,
  nodeType: NoteNodeType,
  nodeId: string,
): Promise<Note[]> {
  const rows = await selectAll<NoteRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM notes WHERE node_type = ?1 AND node_id = ?2
         ORDER BY created_at DESC, id DESC`,
      )
      .bind(nodeType, nodeId),
  );
  return rows.map((row) => toNote(row));
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createNote(
  db: D1Database,
  input: NewNote,
  id: string = newId(),
): Promise<Note> {
  const createdAt = nowIso();
  const ticketRef = input.ticketRef ?? '';
  const ticketUrl = input.ticketUrl ?? '';
  await db
    .prepare(
      `INSERT INTO notes (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    )
    .bind(
      id,
      input.nodeType,
      input.nodeId,
      input.userId,
      input.username,
      input.displayName,
      input.body,
      input.level,
      input.pinned ? 1 : 0,
      ticketRef,
      ticketUrl,
      createdAt,
    )
    .run();
  return {
    id,
    nodeType: input.nodeType,
    nodeId: input.nodeId,
    userId: input.userId,
    username: input.username,
    displayName: input.displayName,
    body: input.body,
    level: input.level,
    pinned: input.pinned,
    ticketRef,
    ticketUrl,
    createdAt,
  };
}

export async function getNote(db: D1Database, id: string): Promise<Note | null> {
  const row = await selectOne<NoteRow>(
    db.prepare(`SELECT ${COLUMNS} FROM notes WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toNote(row);
}

/**
 * Change a note's level or pin; its words never change. The note as it now
 * stands, or null when there was none.
 */
export async function updateNoteFlag(
  db: D1Database,
  id: string,
  patch: NotePatch,
): Promise<Note | null> {
  const existing = await getNote(db, id);
  if (existing === null) {
    return null;
  }
  const level = patch.level ?? existing.level;
  const pinned = patch.pinned ?? existing.pinned;
  await db
    .prepare('UPDATE notes SET level = ?2, pinned = ?3 WHERE id = ?1')
    .bind(id, level, pinned ? 1 : 0)
    .run();
  return { ...existing, level, pinned };
}

/**
 * The pinned notes on any of `nodeIds` — a page's own node and every node
 * above it — for the banners at the top of the page. Node ids are UUIDs
 * unique across the map, so the id alone names the node.
 */
export async function listPinnedOn(db: D1Database, nodeIds: readonly string[]): Promise<Note[]> {
  if (nodeIds.length === 0) {
    return [];
  }
  const rows = await selectAll<NoteRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM notes
         WHERE pinned = 1 AND node_id IN (SELECT value FROM json_each(?1))
         ORDER BY created_at DESC, id DESC`,
      )
      .bind(JSON.stringify(nodeIds)),
  );
  return rows.map((row) => toNote(row));
}

/** Remove one note; the row as it was, or null when there was none. */
export async function deleteNote(db: D1Database, id: string): Promise<Note | null> {
  const note = await getNote(db, id);
  if (note === null) {
    return null;
  }
  await db.prepare('DELETE FROM notes WHERE id = ?1').bind(id).run();
  return note;
}

/** Statement removing one node's notes, for the batch that removes the node. */
export function deleteNotesOf(
  db: D1Database,
  nodeType: NoteNodeType,
  nodeId: string,
): D1PreparedStatement {
  return db
    .prepare('DELETE FROM notes WHERE node_type = ?1 AND node_id = ?2')
    .bind(nodeType, nodeId);
}

/** Notes on the node and everything under it, oldest first, for the report. */
export async function listNotesUnder(db: D1Database, type: ScopeType, id: string): Promise<Note[]> {
  const rows = await selectAll<NoteRow>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT ${COLUMNS} FROM notes WHERE ${subtreeNodes(type)}
         ORDER BY created_at, id`,
      )
      .bind(id),
  );
  return rows.map((row) => toNote(row));
}

/** Statement removing every note under a node, for the cascade's transactional batch. */
export function deleteNotesUnder(db: D1Database, type: ScopeType, id: string): D1PreparedStatement {
  return db.prepare(`${subtreeCte(type)} DELETE FROM notes WHERE ${subtreeNodes(type)}`).bind(id);
}

/** A note on the node with exactly this text, or null: an import never writes the same note twice. */
export async function noteIdWithBody(
  db: D1Database,
  nodeType: NoteNodeType,
  nodeId: string,
  body: string,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare('SELECT id FROM notes WHERE node_type = ?1 AND node_id = ?2 AND body = ?3 LIMIT 1')
      .bind(nodeType, nodeId, body),
  );
  return row?.id ?? null;
}
