// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { NOTE_MAX_LENGTH } from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { archivedMarkSchema } from './client.ts';
import {
  idSchema,
  NODE_TYPES,
  ticketRefSchema,
  ticketUrlSchema,
  timestampSchema,
} from './common.ts';
import { shownName } from './user.ts';

// A note is one entry in a node's running log: who wrote it, when, and what
// they wrote. A note's words are never edited — a correction is another
// note — so the log reads like a site diary. The author's username and
// display name are copied onto the row when it is written, so the entry
// still reads after the account is gone; an entry imported from the old
// free-text field has no author at all.
//
// A note can also be a flag: a level (info, warning, danger) and a pin. A
// pinned note is a banner on its node's page and on every page below it, and
// prints at the top of its node's report section; an open danger flag is a
// "Needs attention" row. The level and the pin are the one part of a note that
// changes after it is written, each change a field-level history row.

/** Every node a note can be about: the six kinds that had a notes field. */
export const NOTE_NODE_TYPES = NODE_TYPES;
export type NoteNodeType = (typeof NOTE_NODE_TYPES)[number];
export const noteNodeTypeSchema = z.enum(NOTE_NODE_TYPES);

/** How much a note matters, mildest first. */
export const NOTE_LEVELS = ['info', 'warning', 'danger'] as const;
export type NoteLevel = (typeof NOTE_LEVELS)[number];
export const noteLevelSchema = z.enum(NOTE_LEVELS);
export const NOTE_LEVEL_LABELS: Readonly<Record<NoteLevel, string>> = commonRecord({
  info: 'label.note_level.info',
  warning: 'label.note_level.warning',
  danger: 'label.note_level.danger',
});
/** A note's level when nobody chose one: the plain log entry every note was before S3. */
export const DEFAULT_NOTE_LEVEL: NoteLevel = 'info';

export const noteSchema = z.object({
  id: idSchema,
  nodeType: noteNodeTypeSchema,
  nodeId: idSchema,
  /** Null for an imported note, or once the author's account is removed. */
  userId: z.nullable(idSchema),
  /** '' for an imported note. */
  username: z.string(),
  /** The author's display name when the note was written; '' when they had none. */
  displayName: z.string(),
  body: z.string(),
  /** Absent only in a cache kept before migration 0096. */
  level: z._default(noteLevelSchema, DEFAULT_NOTE_LEVEL),
  /** A pinned note is a flag: a banner on its node's page and every page below it. */
  pinned: z._default(z.boolean(), false),
  /** Optional external PSA ticket code; '' when unlinked. */
  ticketRef: z._default(z.string(), ''),
  /** Optional http(s) deep link to the external PSA ticket; '' when absent. */
  ticketUrl: z._default(z.string(), ''),
  createdAt: timestampSchema,
});
export type Note = z.infer<typeof noteSchema>;

export const noteInputSchema = z.object({
  body: z
    .string()
    .check(z.trim(), z.minLength(1, 'Write something first'), z.maxLength(NOTE_MAX_LENGTH)),
  level: z._default(noteLevelSchema, DEFAULT_NOTE_LEVEL),
  pinned: z._default(z.boolean(), false),
  ticketRef: z._default(ticketRefSchema, ''),
  ticketUrl: z._default(ticketUrlSchema, ''),
});
export type NoteInput = z.infer<typeof noteInputSchema>;

/** What may change on a written note: its level and its pin, never its words. */
export const notePatchSchema = z.strictObject({
  level: z.optional(noteLevelSchema),
  pinned: z.optional(z.boolean()),
});
export type NotePatch = z.infer<typeof notePatchSchema>;

export const noteEnvelopeSchema = z.object({ note: noteSchema });

export const noteListSchema = z.object({
  /** Newest first. */
  notes: z.array(noteSchema),
});

/**
 * What a node's page shows at its top: the flags — the pinned notes on the node
 * and on every node above it, the most serious first and then the newest — and,
 * when the node is an archived client or property or under one, which one.
 */
export const nodeFlagsSchema = z.object({
  flags: z.array(noteSchema),
  /** Null when nothing above the page is archived; absent in an older cache. */
  archived: z._default(z.nullable(archivedMarkSchema), null),
});
export type NodeFlags = z.infer<typeof nodeFlagsSchema>;

const LEVEL_RANK: Readonly<Record<NoteLevel, number>> = { danger: 0, warning: 1, info: 2 };

/** Flags in the order a banner shows them: danger, warning, info; newest first within each. */
export function orderFlags<T extends Pick<Note, 'level' | 'createdAt' | 'id'>>(
  flags: readonly T[],
): T[] {
  return flags.toSorted(
    (a, b) =>
      LEVEL_RANK[a.level] - LEVEL_RANK[b.level] ||
      b.createdAt.localeCompare(a.createdAt) ||
      b.id.localeCompare(a.id),
  );
}

/** A note's opening line, for a history summary or an attention row. */
export function noteHeadline(body: string): string {
  return body.split('\n', 1)[0]?.trim() ?? '';
}

/** What an imported note (no author) is called where a name would go. */
const IMPORTED_NOTE_AUTHOR = 'earlier note';

/** The author as shown for an account (display name, else username), or the imported label. */
export function noteAuthor(note: Pick<Note, 'username' | 'displayName'>): string {
  return note.username === '' ? IMPORTED_NOTE_AUTHOR : shownName(note);
}
