// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  type PlanPinInput,
  type PlanPinNodeType,
  planPinNodeTypeSchema,
} from '../../shared/schemas/plan.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte, subtreeNodes } from './scope.ts';
import { selectAll, selectOne, within } from './sql.ts';
import { nowIso } from './time.ts';

// One repository for the plan_pins table. A pin is a position on a plan
// image (an attachment of kind 'plan') for one node beneath the plan's own
// node. The row carries no name or path: those read from the node itself
// whenever the pins are listed, so a renamed device is renamed on the plan
// too. The pinned node's key is polymorphic, like a photo's or a note's, so
// nothing removes a deleted node's pins for free — deletePinsUnder and
// deletePinsOf go in the same batch as the node (worker/db/cascade.ts).

interface PlanPinRow {
  id: string;
  attachment_id: string;
  node_type: string;
  node_id: string;
  x: number;
  y: number;
  created_at: string;
  updated_at: string;
}

/** A pin as the table holds it; the route adds the node's name and path. */
export interface StoredPin {
  readonly id: string;
  readonly attachmentId: string;
  readonly nodeType: PlanPinNodeType;
  readonly nodeId: string;
  readonly x: number;
  readonly y: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const COLUMNS = 'id, attachment_id, node_type, node_id, x, y, created_at, updated_at';
/** Oldest first, so a plan's numbering in the report matches the order pins were placed. */
const ORDER = 'ORDER BY created_at, id';

function toPin(row: PlanPinRow): StoredPin {
  return {
    id: row.id,
    attachmentId: row.attachment_id,
    nodeType: z.parse(planPinNodeTypeSchema, row.node_type),
    nodeId: row.node_id,
    x: row.x,
    y: row.y,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every pin on one plan, oldest first. */
export async function listPins(db: D1Database, attachmentId: string): Promise<StoredPin[]> {
  const rows = await selectAll<PlanPinRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM plan_pins WHERE attachment_id = ?1 ${ORDER}`)
      .bind(attachmentId),
  );
  return rows.map((row) => toPin(row));
}

/**
 * Copy every pin from one plan onto another, at the same positions: a new
 * revision of a sheet arrives with the devices already placed, and the revision
 * it replaced keeps the pins it had. Returns how many were carried over, so the
 * history row can say. A node already pinned on the target is left alone, so
 * re-running this cannot double a pin.
 */
export async function copyPins(
  db: D1Database,
  fromAttachmentId: string,
  toAttachmentId: string,
): Promise<number> {
  const now = nowIso();
  const pins = await listPins(db, fromAttachmentId);
  const onTarget = await listPins(db, toAttachmentId);
  const already = new Set(onTarget.map((pin) => `${pin.nodeType}:${pin.nodeId}`));
  const copies = pins.filter((pin) => !already.has(`${pin.nodeType}:${pin.nodeId}`));
  if (copies.length === 0) {
    return 0;
  }
  const statement = db.prepare(
    `INSERT INTO plan_pins (id, attachment_id, node_type, node_id, x, y, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`,
  );
  await db.batch(
    copies.map((pin) =>
      statement.bind(newId(), toAttachmentId, pin.nodeType, pin.nodeId, pin.x, pin.y, now),
    ),
  );
  return copies.length;
}

export async function getPin(
  db: D1Database,
  attachmentId: string,
  nodeType: PlanPinNodeType,
  nodeId: string,
): Promise<StoredPin | null> {
  const row = await selectOne<PlanPinRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM plan_pins WHERE attachment_id = ?1 AND node_type = ?2 AND node_id = ?3`,
      )
      .bind(attachmentId, nodeType, nodeId),
  );
  return row === null ? null : toPin(row);
}

/** What a place-or-move did: the pin as it now stands, and whether it already existed. */
export interface PinPlacement {
  readonly pin: StoredPin;
  /** True when the node already had a pin on this plan and the pin moved. */
  readonly moved: boolean;
}

/**
 * Place a node's pin on a plan, or move the one it already has. The UNIQUE
 * (attachment_id, node_type, node_id) index makes "one node, one pin per
 * plan" the table's own rule, so the upsert cannot make a second.
 */
export async function placePin(
  db: D1Database,
  attachmentId: string,
  nodeType: PlanPinNodeType,
  nodeId: string,
  input: PlanPinInput,
): Promise<PinPlacement> {
  const existing = await getPin(db, attachmentId, nodeType, nodeId);
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO plan_pins (id, attachment_id, node_type, node_id, x, y, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
       ON CONFLICT (attachment_id, node_type, node_id)
       DO UPDATE SET x = ?5, y = ?6, updated_at = ?7`,
    )
    .bind(existing?.id ?? newId(), attachmentId, nodeType, nodeId, input.x, input.y, now)
    .run();
  const pin = await getPin(db, attachmentId, nodeType, nodeId);
  if (pin === null) {
    throw new Error('The pin that was just written cannot be read back');
  }
  return { pin, moved: existing !== null };
}

/** Take a node's pin off a plan; null when it had none. */
export async function removePin(
  db: D1Database,
  attachmentId: string,
  nodeType: PlanPinNodeType,
  nodeId: string,
): Promise<StoredPin | null> {
  const pin = await getPin(db, attachmentId, nodeType, nodeId);
  if (pin === null) {
    return null;
  }
  await db.prepare('DELETE FROM plan_pins WHERE id = ?1').bind(pin.id).run();
  return pin;
}

/**
 * Does the node lie under the node the plan hangs off? A plan on a room
 * pins that room's and its sub-rooms' items, racks, and drops; a plan on a
 * property pins anything in the property. The same subtree definition the
 * cascade uses answers it, so "under" can never mean two things.
 */
export async function isUnderNode(
  db: D1Database,
  scope: ScopeType,
  rootId: string,
  nodeType: PlanPinNodeType,
  nodeId: string,
): Promise<boolean> {
  const row = await selectOne<{ found: number }>(
    db
      .prepare(
        `${subtreeCte(scope)}, candidate(node_type, node_id) AS (SELECT ?2, ?3)
         SELECT 1 AS found FROM candidate WHERE ${subtreeNodes(scope)}`,
      )
      .bind(rootId, nodeType, nodeId),
  );
  return row !== null;
}

/** Statement removing the pins of every node under a root, for the cascade's batch. */
export function deletePinsUnder(db: D1Database, type: ScopeType, id: string): D1PreparedStatement {
  return db
    .prepare(`${subtreeCte(type)} DELETE FROM plan_pins WHERE ${subtreeNodes(type)}`)
    .bind(id);
}

/** Statement removing one node's pins, for the batch that removes the node. */
export function deletePinsOf(
  db: D1Database,
  nodeType: PlanPinNodeType,
  nodeId: string,
): D1PreparedStatement {
  return db
    .prepare('DELETE FROM plan_pins WHERE node_type = ?1 AND node_id = ?2')
    .bind(nodeType, nodeId);
}

/** One pin of a plan as the report draws it: where it sits and what it names. */
export interface ReportPin {
  readonly attachmentId: string;
  readonly nodeType: PlanPinNodeType;
  readonly nodeId: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/**
 * Every pin on the given plans, oldest first, with the pinned node's name
 * read from the node itself. One query for the lot: a report may hold many
 * plans and each plan many pins.
 */
export async function listPinsOfPlans(
  db: D1Database,
  attachmentIds: readonly string[],
): Promise<ReportPin[]> {
  const rows = await selectAll<{
    attachment_id: string;
    node_type: string;
    node_id: string;
    name: string | null;
    x: number;
    y: number;
  }>(
    db
      .prepare(
        `SELECT p.attachment_id, p.node_type, p.node_id, p.x, p.y,
                coalesce(items.name, racks.name, cable_drops.label) AS name
         FROM plan_pins p
         LEFT JOIN items ON p.node_type = 'item' AND items.id = p.node_id
         LEFT JOIN racks ON p.node_type = 'rack' AND racks.id = p.node_id
         LEFT JOIN cable_drops ON p.node_type = 'drop' AND cable_drops.id = p.node_id
         WHERE p.attachment_id ${within(1)}
         ORDER BY p.created_at, p.id`,
      )
      .bind(JSON.stringify(attachmentIds)),
  );
  return rows.map((row) => {
    if (row.name === null) {
      // The cascade removes a node's pins with the node, so a pin whose
      // node is gone is a defect, not an empty label to paper over.
      throw new Error(`Pin on ${row.attachment_id} points at a missing ${row.node_type}`);
    }
    return {
      attachmentId: row.attachment_id,
      nodeType: z.parse(planPinNodeTypeSchema, row.node_type),
      nodeId: row.node_id,
      name: row.name,
      x: row.x,
      y: row.y,
    };
  });
}
