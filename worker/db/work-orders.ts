// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { materialList } from '../../shared/work-orders.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte } from './scope.ts';
import { selectAll, selectOne, updateUnstamped } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  MaterialRow,
  WorkOrder,
  WorkOrderInput,
  WorkOrderLineInput,
  WorkOrderLineKind,
  WorkOrderLinePatch,
  WorkOrderLineView,
  WorkOrderPatch,
  WorkOrderSubject,
  WorkOrderSummary,
} from '../../shared/schemas/work-order.ts';

// Work orders on a property and their lines (migration 0062). An order is made,
// changed a field at a time, and given lines that each name one subject already
// on the map — a device, a cable run, a checklist — through its own foreign
// key, so the line goes with its subject. The subject's own facts are read
// through a join whenever lines are listed, never copied, so the page and the
// report show the device as it is now. Completing an order marks every line
// done and installs the planned devices it lists in one batch.

interface OrderRow {
  id: string;
  property_id: string;
  title: string;
  state: WorkOrder['state'];
  scheduled_on: string | null;
  assignee: string;
  notes: string;
  user_id: string | null;
  username: string;
  display_name: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  close_reason: string;
  ticket_ref: string;
  ticket_url: string;
}

interface SummaryRow extends OrderRow {
  done: number;
  total: number;
  signed_off_at: string | null;
}

interface LineRow {
  id: string;
  work_order_id: string;
  position: number;
  item_id: string | null;
  drop_id: string | null;
  checklist_id: string | null;
  note: string;
  done: number;
  created_at: string;
  item_name: string | null;
  item_type: string | null;
  item_make: string | null;
  item_model: string | null;
  item_status: string | null;
  item_updated_at: string | null;
  item_verified_at: string | null;
  drop_cable_id: string | null;
  drop_label: string | null;
  drop_cable_type: string | null;
  drop_length_value: number | null;
  drop_length_unit: string | null;
  drop_status: string | null;
  drop_updated_at: string | null;
  drop_verified_at: string | null;
  checklist_name: string | null;
  checklist_updated_at: string | null;
  checklist_done: number | null;
  checklist_na: number | null;
  checklist_total: number | null;
}

/** Who is making the order: the account and its names as they are now. */
export interface WorkOrderActor {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
}

const COLUMNS =
  'id, property_id, title, state, scheduled_on, assignee, notes, user_id, username, display_name, created_at, updated_at, completed_at, close_reason, ticket_ref, ticket_url';
const ORDER = 'ORDER BY created_at, id';
const LINE_SELECT = `SELECT l.id, l.work_order_id, l.position, l.item_id, l.drop_id, l.checklist_id, l.note, l.done, l.created_at,
    i.name AS item_name, i.type AS item_type, i.make AS item_make, i.model AS item_model, i.status AS item_status,
    i.updated_at AS item_updated_at, i.verified_at AS item_verified_at,
    d.cable_id AS drop_cable_id, d.label AS drop_label, d.cable_type AS drop_cable_type,
    d.length_value AS drop_length_value, d.length_unit AS drop_length_unit, d.status AS drop_status,
    d.updated_at AS drop_updated_at, d.verified_at AS drop_verified_at,
    c.name AS checklist_name, c.updated_at AS checklist_updated_at,
    (SELECT count(*) FROM checklist_items s WHERE s.checklist_id = c.id AND s.done = 1) AS checklist_done,
    (SELECT count(*) FROM checklist_items s WHERE s.checklist_id = c.id AND s.na = 1) AS checklist_na,
    (SELECT count(*) FROM checklist_items s WHERE s.checklist_id = c.id) AS checklist_total
  FROM work_order_lines l
  LEFT JOIN items i ON i.id = l.item_id
  LEFT JOIN cable_drops d ON d.id = l.drop_id
  LEFT JOIN checklists c ON c.id = l.checklist_id`;
const LINE_ORDER = 'ORDER BY l.position, l.created_at, l.id';

function toWorkOrder(row: OrderRow): WorkOrder {
  return {
    id: row.id,
    propertyId: row.property_id,
    title: row.title,
    state: row.state,
    scheduledOn: row.scheduled_on,
    assignee: row.assignee,
    notes: row.notes,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    closeReason: row.close_reason,
    ticketRef: row.ticket_ref,
    ticketUrl: row.ticket_url,
  };
}

function subjectOf(row: LineRow): WorkOrderSubject {
  if (row.item_id !== null) {
    return {
      kind: 'item',
      id: row.item_id,
      name: row.item_name ?? '',
      status: row.item_status ?? '',
      item: { type: row.item_type ?? '', make: row.item_make ?? '', model: row.item_model ?? '' },
      updatedAt: row.item_updated_at,
      verifiedAt: row.item_verified_at,
    };
  }
  if (row.drop_id !== null) {
    const cableId = row.drop_cable_id ?? '';
    return {
      kind: 'drop',
      id: row.drop_id,
      name: cableId === '' ? (row.drop_label ?? '') : cableId,
      status: row.drop_status ?? '',
      drop: {
        cableType: row.drop_cable_type ?? '',
        lengthValue: row.drop_length_value,
        lengthUnit: row.drop_length_unit ?? '',
      },
      updatedAt: row.drop_updated_at,
      verifiedAt: row.drop_verified_at,
    };
  }
  return {
    kind: 'checklist',
    id: row.checklist_id ?? '',
    name: row.checklist_name ?? '',
    status: '',
    checklist: {
      done: row.checklist_done ?? 0,
      na: row.checklist_na ?? 0,
      total: row.checklist_total ?? 0,
    },
    updatedAt: row.checklist_updated_at,
    verifiedAt: null,
  };
}

function toLine(row: LineRow): WorkOrderLineView {
  const subject = subjectOf(row);
  return {
    id: row.id,
    workOrderId: row.work_order_id,
    position: row.position,
    kind: subject.kind,
    subjectId: subject.id,
    note: row.note,
    done: row.done === 1,
    createdAt: row.created_at,
    subject,
  };
}

/** A property's work orders oldest first, each with how many lines are done. */
export async function listWorkOrders(
  db: D1Database,
  propertyId: string,
): Promise<WorkOrderSummary[]> {
  const rows = await selectAll<SummaryRow>(
    db
      .prepare(
        `SELECT ${COLUMNS},
           (SELECT count(*) FROM work_order_lines l WHERE l.work_order_id = work_orders.id AND l.done = 1) AS done,
           (SELECT count(*) FROM work_order_lines l WHERE l.work_order_id = work_orders.id) AS total,
           (SELECT s.signed_at FROM signoffs s
              WHERE s.work_order_id = work_orders.id AND s.reopened_at IS NULL) AS signed_off_at
         FROM work_orders WHERE property_id = ?1 ${ORDER}`,
      )
      .bind(propertyId),
  );
  return rows.map((row) => ({
    ...toWorkOrder(row),
    done: row.done,
    total: row.total,
    signedOffAt: row.signed_off_at,
  }));
}

export interface NewWorkOrder extends WorkOrderActor {
  readonly propertyId: string;
  readonly input: WorkOrderInput;
}

/** A new order with no lines; `id` is the one a replayed create already used. */
export async function createWorkOrder(
  db: D1Database,
  order: NewWorkOrder,
  id: string = newId(),
): Promise<WorkOrder> {
  const now = nowIso();
  const { input } = order;
  await db
    .prepare(
      `INSERT INTO work_orders (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11, NULL, '', ?12, ?13)`,
    )
    .bind(
      id,
      order.propertyId,
      input.title,
      input.state,
      input.scheduledOn,
      input.assignee,
      input.notes,
      order.userId,
      order.username,
      order.displayName,
      now,
      input.ticketRef,
      input.ticketUrl,
    )
    .run();
  const created = await getWorkOrder(db, id);
  if (created === null) {
    throw new Error('work order vanished after insert');
  }
  return created;
}

export async function getWorkOrder(db: D1Database, id: string): Promise<WorkOrder | null> {
  const row = await selectOne<OrderRow>(
    db.prepare(`SELECT ${COLUMNS} FROM work_orders WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toWorkOrder(row);
}

/**
 * Change an order's fields. Setting the state to done stamps `completed_at`
 * (once); any other state clears it. Null when no row matched, which
 * `ifMatch` makes mean "stale".
 */
export async function updateWorkOrder(
  db: D1Database,
  id: string,
  patch: WorkOrderPatch,
  ifMatch: string | null = null,
): Promise<WorkOrder | null> {
  const existing = await getWorkOrder(db, id);
  if (existing === null) {
    return null;
  }
  const now = nowIso();
  const state = patch.state ?? existing.state;
  const completedAt =
    state === 'done' ? (existing.completedAt ?? now) : patch.state === undefined ? null : null;
  const closeReason = state === 'done' ? (patch.closeReason ?? existing.closeReason) : '';
  const guard = ifMatch === null ? '' : ' AND updated_at = ?12';
  const result = await db
    .prepare(
      `UPDATE work_orders SET title = ?2, state = ?3, scheduled_on = ?4, assignee = ?5, notes = ?6, completed_at = ?7, close_reason = ?8, ticket_ref = ?9, ticket_url = ?10, updated_at = ?11 WHERE id = ?1${guard}`,
    )
    .bind(
      id,
      patch.title ?? existing.title,
      state,
      patch.scheduledOn === undefined ? existing.scheduledOn : patch.scheduledOn,
      patch.assignee ?? existing.assignee,
      patch.notes ?? existing.notes,
      state === 'done' ? completedAt : null,
      closeReason,
      patch.ticketRef ?? existing.ticketRef,
      patch.ticketUrl ?? existing.ticketUrl,
      now,
      ...(ifMatch === null ? [] : [ifMatch]),
    )
    .run();
  return result.meta.changes > 0 ? await getWorkOrder(db, id) : null;
}

/** Remove an order and its lines; false when there was none. */
export async function deleteWorkOrder(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM work_orders WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}

/** The order's lines in order, each with its subject as it is now. */
export async function listWorkOrderLines(
  db: D1Database,
  workOrderId: string,
): Promise<WorkOrderLineView[]> {
  const rows = await selectAll<LineRow>(
    db.prepare(`${LINE_SELECT} WHERE l.work_order_id = ?1 ${LINE_ORDER}`).bind(workOrderId),
  );
  return rows.map((row) => toLine(row));
}

export async function getWorkOrderLine(
  db: D1Database,
  id: string,
): Promise<WorkOrderLineView | null> {
  const row = await selectOne<LineRow>(db.prepare(`${LINE_SELECT} WHERE l.id = ?1`).bind(id));
  return row === null ? null : toLine(row);
}

/** The property a would-be subject sits under, or null when there is no such subject. */
export async function subjectPropertyId(
  db: D1Database,
  kind: WorkOrderLineKind,
  subjectId: string,
): Promise<string | null> {
  const sql = {
    item: 'SELECT property_id FROM items WHERE id = ?1',
    drop: 'SELECT r.property_id FROM cable_drops d JOIN rooms r ON r.id = d.room_id WHERE d.id = ?1',
    checklist: 'SELECT property_id FROM checklists WHERE id = ?1',
  }[kind];
  const row = await selectOne<{ property_id: string }>(db.prepare(sql).bind(subjectId));
  return row?.property_id ?? null;
}

const SUBJECT_COLUMN: Readonly<Record<WorkOrderLineKind, string>> = {
  item: 'item_id',
  drop: 'drop_id',
  checklist: 'checklist_id',
};

/** Whether the order already lists this subject. */
export async function workOrderListsSubject(
  db: D1Database,
  workOrderId: string,
  kind: WorkOrderLineKind,
  subjectId: string,
): Promise<boolean> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        `SELECT id FROM work_order_lines WHERE work_order_id = ?1 AND ${SUBJECT_COLUMN[kind]} = ?2`,
      )
      .bind(workOrderId, subjectId),
  );
  return row !== null;
}

/** Add a line at the end, naming one subject; `id` is the one a replayed create already used. */
export async function addWorkOrderLine(
  db: D1Database,
  workOrderId: string,
  input: WorkOrderLineInput,
  id: string = newId(),
): Promise<WorkOrderLineView> {
  const now = nowIso();
  const next = await selectOne<{ position: number }>(
    db
      .prepare(
        'SELECT coalesce(max(position), -1) + 1 AS position FROM work_order_lines WHERE work_order_id = ?1',
      )
      .bind(workOrderId),
  );
  await db
    .prepare(
      `INSERT INTO work_order_lines (id, work_order_id, position, item_id, drop_id, checklist_id, note, done, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)`,
    )
    .bind(
      id,
      workOrderId,
      next?.position ?? 0,
      input.kind === 'item' ? input.subjectId : null,
      input.kind === 'drop' ? input.subjectId : null,
      input.kind === 'checklist' ? input.subjectId : null,
      input.note,
      now,
    )
    .run();
  await touch(db, workOrderId, now);
  const line = await getWorkOrderLine(db, id);
  if (line === null) {
    throw new Error(`The line just added to work order ${workOrderId} is not in its list`);
  }
  return line;
}

/** Stamp the order as changed, so the page's version moves with its lines. */
async function touch(db: D1Database, workOrderId: string, now: string): Promise<void> {
  await db
    .prepare('UPDATE work_orders SET updated_at = ?2 WHERE id = ?1')
    .bind(workOrderId, now)
    .run();
}

/** Put a line at a 0-based place among its siblings, renumbering the rest. */
async function moveLine(
  db: D1Database,
  workOrderId: string,
  id: string,
  position: number,
): Promise<void> {
  const rows = await selectAll<{ id: string }>(
    db
      .prepare(
        'SELECT id FROM work_order_lines WHERE work_order_id = ?1 ORDER BY position, created_at, id',
      )
      .bind(workOrderId),
  );
  const order = rows.map((row) => row.id).filter((other) => other !== id);
  order.splice(Math.min(position, order.length), 0, id);
  await db.batch(
    order.map((lineId, at) =>
      db.prepare('UPDATE work_order_lines SET position = ?2 WHERE id = ?1').bind(lineId, at),
    ),
  );
}

/**
 * The columns a line's patch writes. `position` is not among them — moving a
 * line renumbers its siblings, which is `moveLine`'s batch rather than a
 * column.
 */
const LINE_PATCH_COLUMNS = { done: 'done', note: 'note' } as const;

/** Change a line: done, its note, where it sits. Null when there is no such line. */
export async function updateWorkOrderLine(
  db: D1Database,
  id: string,
  patch: WorkOrderLinePatch,
): Promise<WorkOrderLineView | null> {
  const existing = await getWorkOrderLine(db, id);
  if (existing === null) {
    return null;
  }
  const now = nowIso();
  // `done` is an integer column; the boolean in the patch is stored 0/1.
  const stored: Record<string, unknown> =
    patch.done === undefined ? { ...patch } : { ...patch, done: patch.done ? 1 : 0 };
  await updateUnstamped(db, 'work_order_lines', id, stored, LINE_PATCH_COLUMNS);
  if (patch.position !== undefined) {
    await moveLine(db, existing.workOrderId, id, patch.position);
  }
  await touch(db, existing.workOrderId, now);
  return await getWorkOrderLine(db, id);
}

/** Remove a line; false when there was none. */
export async function deleteWorkOrderLine(db: D1Database, id: string): Promise<boolean> {
  const existing = await getWorkOrderLine(db, id);
  if (existing === null) {
    return false;
  }
  await db.prepare('DELETE FROM work_order_lines WHERE id = ?1').bind(id).run();
  await touch(db, existing.workOrderId, nowIso());
  return true;
}

/** The devices an order would install on completion: its planned devices, by id. */
export function plannedItemIds(lines: readonly WorkOrderLineView[]): string[] {
  return lines
    .filter((line) => line.subject.kind === 'item' && line.subject.status === 'planned')
    .map((line) => line.subjectId);
}

/**
 * Complete an order in one batch: every line done, the order done and
 * stamped, and each planned device it lists installed as of `today`
 * (keeping an installed-on date a device already has). Answers the order
 * as it stands and the ids of the devices installed.
 */
/** Options recorded when closing a work order through the V11 close gate. */
export interface CompleteWorkOrderOptions {
  /** Verified work-order line IDs (already validated against the order's items and cable runs). */
  readonly verifyLineIds?: readonly string[];
  /** The shown name stamped onto `verified_by` of every verified record, as the audit walk's is. */
  readonly verifiedBy?: string;
  /** Recorded explanation when closing with any unaddressed record remaining. */
  readonly closeReason?: string;
}

/**
 * Complete an order in one batch: every line done, the order done and stamped,
 * verified devices/runs stamped with `verified_at`/`verified_by`, and each
 * planned device it lists installed as of `today` (keeping an installed-on date
 * a device already has). Answers the order as it stands, the ids of the devices
 * installed, and the ids of subjects verified on close.
 */
export async function completeWorkOrder(
  db: D1Database,
  id: string,
  today: string,
  options: CompleteWorkOrderOptions = {},
): Promise<{
  readonly workOrder: WorkOrder;
  readonly installed: string[];
  readonly verified: string[];
} | null> {
  const existing = await getWorkOrder(db, id);
  if (existing === null) {
    return null;
  }
  const now = nowIso();
  const lines = await listWorkOrderLines(db, id);
  const installed = plannedItemIds(lines);
  const verifySet = new Set(options.verifyLineIds);
  const toVerify = lines.filter(
    (line) => verifySet.has(line.id) && (line.kind === 'item' || line.kind === 'drop'),
  );
  const verifiedBy = options.verifiedBy ?? '';
  const closeReason = options.closeReason ?? '';
  await db.batch([
    ...installed.map((itemId) =>
      db
        .prepare(
          "UPDATE items SET status = 'installed', installed_on = coalesce(installed_on, ?2), updated_at = ?3 WHERE id = ?1",
        )
        .bind(itemId, today, now),
    ),
    ...toVerify.map((line) => {
      const table = line.kind === 'item' ? 'items' : 'cable_drops';
      return db
        .prepare(
          `UPDATE ${table} SET verified_at = ?2, verified_by = ?3 WHERE id = ?1 AND (verified_at IS NULL OR verified_at < ?2)`,
        )
        .bind(line.subjectId, now, verifiedBy);
    }),
    db.prepare('UPDATE work_order_lines SET done = 1 WHERE work_order_id = ?1').bind(id),
    db
      .prepare(
        "UPDATE work_orders SET state = 'done', completed_at = coalesce(completed_at, ?2), close_reason = ?3, updated_at = ?2 WHERE id = ?1",
      )
      .bind(id, now, closeReason),
  ]);
  const workOrder = await getWorkOrder(db, id);
  if (workOrder === null) {
    throw new Error(`Work order ${id} vanished while it was being completed`);
  }
  return { workOrder, installed, verified: toVerify.map((line) => line.subjectId) };
}

/** The material list for the order's lines. */
export function materialsOf(lines: readonly WorkOrderLineView[]): MaterialRow[] {
  return materialList(lines);
}

/** An order with its lines, as the report prints it. */
export interface WorkOrderWithLines {
  readonly workOrder: WorkOrder;
  readonly lines: readonly WorkOrderLineView[];
}

/** Every work order on the properties under a node, oldest first, each with its lines in order. */
export async function listWorkOrdersUnder(
  db: D1Database,
  type: ScopeType,
  id: string,
): Promise<WorkOrderWithLines[]> {
  const inScope = 'property_id IN (SELECT id FROM property_set)';
  const orders = await selectAll<OrderRow>(
    db
      .prepare(`${subtreeCte(type)} SELECT ${COLUMNS} FROM work_orders WHERE ${inScope} ${ORDER}`)
      .bind(id),
  );
  const lines = await selectAll<LineRow>(
    db
      .prepare(
        `${subtreeCte(type)} ${LINE_SELECT}
         WHERE l.work_order_id IN (SELECT id FROM work_orders WHERE ${inScope}) ${LINE_ORDER}`,
      )
      .bind(id),
  );
  const byOrder = new Map<string, WorkOrderLineView[]>();
  for (const row of lines) {
    const line = toLine(row);
    byOrder.set(line.workOrderId, [...(byOrder.get(line.workOrderId) ?? []), line]);
  }
  return orders.map((row) => {
    const workOrder = toWorkOrder(row);
    return { workOrder, lines: byOrder.get(workOrder.id) ?? [] };
  });
}
