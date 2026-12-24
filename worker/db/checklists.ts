// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { checklistAnswerKindSchema } from '../../shared/schemas/checklist.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte } from './scope.ts';
import { buildUpdate, selectAll, selectOne, updateUnstamped } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  Checklist,
  ChecklistItem,
  ChecklistItemPatch,
  ChecklistSummary,
  ChecklistTemplate,
  TemplateStep,
} from '../../shared/schemas/checklist.ts';

// Checklists on a property and their steps. A list is made from one of the
// account's templates (its steps copied in one batch, rules and all — see
// worker/db/checklist-templates.ts) or from scratch, then edited a step at a
// time: check, uncheck, mark N/A, answer, attach a photo, note, reword, move,
// add, remove. A step's `done` means resolved — checked or N/A — so every step
// change settles the list's `completed_at` afterwards the same way: set when
// the last open step is resolved, cleared when one is reopened or a new one
// added — and says which way it went, so the route can record "checklist
// completed" once. The rules themselves (a photo before the check, N/A only
// where allowed, an answer of the right kind) are the route's to check before
// it writes; this module stores what it is given.
// Both tables hang off `properties` by foreign key; a property or client
// delete takes them in the same statement, no cascade code needed.

interface ChecklistRow {
  id: string;
  property_id: string;
  name: string;
  template: string;
  template_name: string;
  user_id: string | null;
  username: string;
  display_name: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  due_on: string | null;
}

interface SummaryRow extends ChecklistRow {
  done: number;
  na: number;
  total: number;
  signed_off_at: string | null;
}

interface ItemRow {
  id: string;
  checklist_id: string;
  position: number;
  text: string;
  done: number;
  done_by: string | null;
  done_by_username: string;
  done_by_display_name: string;
  done_at: string | null;
  note: string;
  na: number;
  requires_photo: number;
  allow_na: number;
  answer_kind: string;
  unit: string;
  hint: string;
  answer: string;
  photo_id: string | null;
  created_at: string;
}

/** Who is making the list or checking a step: the account and its names as they are now. */
export interface ChecklistActor {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
}

/**
 * What a list's steps are copied from: one of the organization's templates, or
 * a gallery checklist's steps kept in no template (on a plan without
 * `checklist_templates`), whose id is empty and whose name the list still
 * shows.
 */
export type ChecklistSource = Pick<ChecklistTemplate, 'id' | 'name' | 'steps'>;

export interface NewChecklist extends ChecklistActor {
  readonly propertyId: string;
  readonly name: string;
  /** What the list's steps are copied from; null for a custom list written from scratch. */
  readonly template: ChecklistSource | null;
  /** The day it should be done by; null for none. */
  readonly dueOn: string | null;
}

/** What a step change did to its list. */
export type Completion = 'completed' | 'reopened' | 'unchanged';

export interface ItemChange {
  readonly item: ChecklistItem;
  readonly completion: Completion;
}

const COLUMNS =
  'id, property_id, name, template, template_name, user_id, username, display_name, created_at, updated_at, completed_at, due_on';
const ITEM_COLUMNS =
  'id, checklist_id, position, text, done, done_by, done_by_username, done_by_display_name, done_at, note, na, requires_photo, allow_na, answer_kind, unit, hint, answer, photo_id, created_at';
const ITEM_ORDER = 'ORDER BY position, created_at, id';

function toChecklist(row: ChecklistRow): Checklist {
  return {
    id: row.id,
    propertyId: row.property_id,
    name: row.name,
    template: row.template,
    templateName: row.template_name,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    dueOn: row.due_on,
  };
}

function toItem(row: ItemRow): ChecklistItem {
  return {
    id: row.id,
    checklistId: row.checklist_id,
    position: row.position,
    text: row.text,
    done: row.done === 1,
    na: row.na === 1,
    doneBy: row.done_by,
    doneByUsername: row.done_by_username,
    doneByDisplayName: row.done_by_display_name,
    doneAt: row.done_at,
    note: row.note,
    requiresPhoto: row.requires_photo === 1,
    allowNa: row.allow_na === 1,
    answerKind: z.parse(checklistAnswerKindSchema, row.answer_kind),
    unit: row.unit,
    hint: row.hint,
    answer: row.answer,
    photoId: row.photo_id,
    createdAt: row.created_at,
  };
}

/** A property's checklists oldest first, each with how many steps are resolved and how many are N/A. */
export async function listChecklists(
  db: D1Database,
  propertyId: string,
): Promise<ChecklistSummary[]> {
  const rows = await selectAll<SummaryRow>(
    db
      .prepare(
        `SELECT ${COLUMNS},
           (SELECT count(*) FROM checklist_items i WHERE i.checklist_id = checklists.id AND i.done = 1) AS done,
           (SELECT count(*) FROM checklist_items i WHERE i.checklist_id = checklists.id AND i.na = 1) AS na,
           (SELECT count(*) FROM checklist_items i WHERE i.checklist_id = checklists.id) AS total,
           (SELECT s.signed_at FROM signoffs s
              WHERE s.checklist_id = checklists.id AND s.reopened_at IS NULL) AS signed_off_at
         FROM checklists WHERE property_id = ?1 ORDER BY created_at, id`,
      )
      .bind(propertyId),
  );
  return rows.map((row) => ({
    ...toChecklist(row),
    done: row.done,
    na: row.na,
    total: row.total,
    signedOffAt: row.signed_off_at,
  }));
}

/** A step written on the list itself: plain text, no rules. */
const PLAIN_STEP: Omit<TemplateStep, 'text'> = {
  requiresPhoto: false,
  allowNa: false,
  answerKind: 'none',
  unit: '',
  hint: '',
};

/** Statement adding one open, unanswered step with its rules. */
function insertItem(
  db: D1Database,
  id: string,
  checklistId: string,
  position: number,
  step: TemplateStep,
  createdAt: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO checklist_items (id, checklist_id, position, text, done, done_by, done_by_username, done_by_display_name, done_at, note,
         na, requires_photo, allow_na, answer_kind, unit, hint, answer, photo_id, created_at)
       VALUES (?1, ?2, ?3, ?4, 0, NULL, '', '', NULL, '', 0, ?5, ?6, ?7, ?8, ?9, '', NULL, ?10)`,
    )
    .bind(
      id,
      checklistId,
      position,
      step.text,
      step.requiresPhoto ? 1 : 0,
      step.allowNa ? 1 : 0,
      step.answerKind,
      step.unit,
      step.hint,
      createdAt,
    );
}

/**
 * A new list with the template's steps copied in, rules and all, every one
 * open, in one batch; a custom list starts empty. `id` is the list's id; a
 * replayed create passes the one the client already used. The template's
 * steps keep server-generated ids: the client never names them, so a replay
 * finding the list already there answers with it and never reaches this.
 */
export async function createChecklist(
  db: D1Database,
  input: NewChecklist,
  id: string = newId(),
): Promise<Checklist> {
  const now = nowIso();
  const template = input.template?.id ?? '';
  const templateName = input.template?.name ?? '';
  await db.batch([
    db
      .prepare(
        `INSERT INTO checklists (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, NULL, ?10)`,
      )
      .bind(
        id,
        input.propertyId,
        input.name,
        template,
        templateName,
        input.userId,
        input.username,
        input.displayName,
        now,
        input.dueOn,
      ),
    ...(input.template?.steps ?? []).map((step, position) =>
      insertItem(db, newId(), id, position, step, now),
    ),
  ]);
  return {
    id,
    propertyId: input.propertyId,
    name: input.name,
    template,
    templateName,
    userId: input.userId,
    username: input.username,
    displayName: input.displayName,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    dueOn: input.dueOn,
  };
}

export async function getChecklist(db: D1Database, id: string): Promise<Checklist | null> {
  const row = await selectOne<ChecklistRow>(
    db.prepare(`SELECT ${COLUMNS} FROM checklists WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toChecklist(row);
}

/** The list's steps in order. */
export async function listChecklistItems(
  db: D1Database,
  checklistId: string,
): Promise<ChecklistItem[]> {
  const rows = await selectAll<ItemRow>(
    db
      .prepare(`SELECT ${ITEM_COLUMNS} FROM checklist_items WHERE checklist_id = ?1 ${ITEM_ORDER}`)
      .bind(checklistId),
  );
  return rows.map((row) => toItem(row));
}

/**
 * Rename a list, give it a due date (null clears it), or both; null when no
 * row matched, which `ifMatch` makes mean "stale".
 */
export async function updateChecklist(
  db: D1Database,
  id: string,
  patch: { readonly name?: string | undefined; readonly dueOn?: string | null | undefined },
  ifMatch: string | null = null,
): Promise<Checklist | null> {
  const { assignments, where, values } = buildUpdate(
    patch,
    { name: 'name', dueOn: 'due_on' },
    nowIso(),
    id,
    ifMatch,
  );
  const result = await db
    .prepare(`UPDATE checklists SET ${assignments} WHERE ${where}`)
    .bind(...values)
    .run();
  return result.meta.changes > 0 ? await getChecklist(db, id) : null;
}

/** Remove a list and its steps; false when there was none. */
export async function deleteChecklist(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM checklists WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}

export async function getChecklistItem(db: D1Database, id: string): Promise<ChecklistItem | null> {
  const row = await selectOne<ItemRow>(
    db.prepare(`SELECT ${ITEM_COLUMNS} FROM checklist_items WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toItem(row);
}

/**
 * Bring the list's completed_at into line with its steps: every step done
 * (and at least one step) means complete. Stamps updated_at either way.
 */
async function settleCompletion(
  db: D1Database,
  checklistId: string,
  now: string,
): Promise<Completion> {
  const state = await selectOne<{ total: number; done: number; completed_at: string | null }>(
    db
      .prepare(
        `SELECT
           (SELECT count(*) FROM checklist_items WHERE checklist_id = ?1) AS total,
           (SELECT count(*) FROM checklist_items WHERE checklist_id = ?1 AND done = 1) AS done,
           completed_at
         FROM checklists WHERE id = ?1`,
      )
      .bind(checklistId),
  );
  if (state === null) {
    throw new Error(`Checklist ${checklistId} vanished while its steps were being changed`);
  }
  const complete = state.total > 0 && state.done === state.total;
  const completion: Completion =
    complete && state.completed_at === null
      ? 'completed'
      : !complete && state.completed_at !== null
        ? 'reopened'
        : 'unchanged';
  await db
    .prepare('UPDATE checklists SET completed_at = ?2, updated_at = ?3 WHERE id = ?1')
    .bind(checklistId, complete ? (state.completed_at ?? now) : null, now)
    .run();
  return completion;
}

/**
 * Add a step at the end; an open step reopens a list that was complete.
 * `stepId` is the step's id; a replayed create passes the one the client
 * already used.
 */
export async function addChecklistItem(
  db: D1Database,
  checklistId: string,
  text: string,
  stepId: string = newId(),
): Promise<ItemChange> {
  const now = nowIso();
  const next = await selectOne<{ position: number }>(
    db
      .prepare(
        'SELECT coalesce(max(position), -1) + 1 AS position FROM checklist_items WHERE checklist_id = ?1',
      )
      .bind(checklistId),
  );
  const id = stepId;
  await insertItem(db, id, checklistId, next?.position ?? 0, { ...PLAIN_STEP, text }, now).run();
  const completion = await settleCompletion(db, checklistId, now);
  const item = await getChecklistItem(db, id);
  if (item === null) {
    throw new Error(`The step just added to checklist ${checklistId} is not in its list`);
  }
  return { item, completion };
}

/** Put a step at a 0-based place among its siblings, renumbering the rest. */
async function moveItem(
  db: D1Database,
  checklistId: string,
  id: string,
  position: number,
): Promise<void> {
  const rows = await selectAll<{ id: string }>(
    db
      .prepare(`SELECT id FROM checklist_items WHERE checklist_id = ?1 ${ITEM_ORDER}`)
      .bind(checklistId),
  );
  const order = rows.map((row) => row.id).filter((other) => other !== id);
  order.splice(Math.min(position, order.length), 0, id);
  await db.batch(
    order.map((itemId, at) =>
      db.prepare('UPDATE checklist_items SET position = ?2 WHERE id = ?1').bind(itemId, at),
    ),
  );
}

/**
 * The columns a step's patch writes: its own fields, and the six a check, an
 * N/A, or a reopen settles together. `position` is not among them — moving a
 * step renumbers its siblings, which is `moveItem`'s batch rather than a
 * column.
 */
const PATCH_COLUMNS = {
  text: 'text',
  note: 'note',
  answer: 'answer',
  photoId: 'photo_id',
  done: 'done',
  na: 'na',
  doneBy: 'done_by',
  doneByUsername: 'done_by_username',
  doneByDisplayName: 'done_by_display_name',
  doneAt: 'done_at',
} as const;

/** Where a step stands: open, checked, or marked not applicable. */
export type StepState = 'open' | 'done' | 'na';

export function stepState(item: Pick<ChecklistItem, 'done' | 'na'>): StepState {
  if (item.na) {
    return 'na';
  }
  return item.done ? 'done' : 'open';
}

/**
 * Where a patch leaves a step. The schema refuses a patch carrying both a
 * check and an N/A; `done: false` reopens whatever the step was; `na: false`
 * takes back an N/A and leaves a checked step checked.
 */
export function targetState(current: StepState, patch: ChecklistItemPatch): StepState {
  if (patch.na === true) {
    return 'na';
  }
  if (patch.done === true) {
    return 'done';
  }
  if (patch.done === false) {
    return 'open';
  }
  if (patch.na === false && current === 'na') {
    return 'open';
  }
  return current;
}

/**
 * Change a step: its text, note, answer, photo, where it sits, and whether it
 * is resolved. A check or an N/A records who and when; reopening clears them;
 * a patch that leaves the step where it stands leaves the record alone, so
 * the first answer stands. Null when there is no such step.
 */
export async function updateChecklistItem(
  db: D1Database,
  id: string,
  patch: ChecklistItemPatch,
  actor: ChecklistActor,
): Promise<ItemChange | null> {
  const existing = await getChecklistItem(db, id);
  if (existing === null) {
    return null;
  }
  const now = nowIso();
  const stored: Record<string, unknown> = {
    text: patch.text,
    note: patch.note,
    answer: patch.answer,
    photoId: patch.photoId,
  };
  const before = stepState(existing);
  const after = targetState(before, patch);
  if (after !== before) {
    const resolved = after !== 'open';
    stored['done'] = resolved ? 1 : 0;
    stored['na'] = after === 'na' ? 1 : 0;
    stored['doneBy'] = resolved ? actor.userId : null;
    stored['doneByUsername'] = resolved ? actor.username : '';
    stored['doneByDisplayName'] = resolved ? actor.displayName : '';
    stored['doneAt'] = resolved ? now : null;
  }
  await updateUnstamped(db, 'checklist_items', id, stored, PATCH_COLUMNS);
  if (patch.position !== undefined) {
    await moveItem(db, existing.checklistId, id, patch.position);
  }
  const completion = await settleCompletion(db, existing.checklistId, now);
  const item = await getChecklistItem(db, id);
  if (item === null) {
    throw new Error(`Checklist step ${id} vanished while it was being changed`);
  }
  return { item, completion };
}

/** Remove a step; the list may become complete without it. Null when there was none. */
export async function deleteChecklistItem(db: D1Database, id: string): Promise<ItemChange | null> {
  const item = await getChecklistItem(db, id);
  if (item === null) {
    return null;
  }
  await db.prepare('DELETE FROM checklist_items WHERE id = ?1').bind(id).run();
  const completion = await settleCompletion(db, item.checklistId, nowIso());
  return { item, completion };
}

/** A list with its steps, as the report prints it. */
export interface ChecklistWithItems {
  readonly checklist: Checklist;
  readonly items: readonly ChecklistItem[];
}

/** Every checklist on the properties under a node, oldest first, each with its steps in order. */
export async function listChecklistsUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<ChecklistWithItems[]> {
  const inScope = 'property_id IN (SELECT id FROM property_set)';
  const lists = await selectAll<ChecklistRow>(
    db
      .prepare(
        `${subtreeCte(type)} SELECT ${COLUMNS} FROM checklists WHERE ${inScope} ORDER BY created_at, id`,
      )
      .bind(id),
  );
  const steps = await selectAll<ItemRow>(
    db
      .prepare(
        `${subtreeCte(type)} SELECT ${ITEM_COLUMNS} FROM checklist_items
         WHERE checklist_id IN (SELECT id FROM checklists WHERE ${inScope}) ${ITEM_ORDER}`,
      )
      .bind(id),
  );
  const byList = new Map<string, ChecklistItem[]>();
  for (const row of steps) {
    const item = toItem(row);
    byList.set(item.checklistId, [...(byList.get(item.checklistId) ?? []), item]);
  }
  return lists.map((row) => {
    const checklist = toChecklist(row);
    return { checklist, items: byList.get(checklist.id) ?? [] };
  });
}
