// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { resolveCableId } from '../../shared/cable-id.ts';
import {
  cableTypeSchema,
  dropColorSchema,
  dropStatusSchema,
  lengthUnitSchema,
  terminationTypeSchema,
  testResultSchema,
} from '../../shared/cable.ts';
import {
  type CableDrop,
  type CableDropInput,
  type CableDropPatch,
  dropOriginSchema,
} from '../../shared/schemas/cable-drop.ts';
import { archiveNodeMedia, type DeleteActor } from './cascade.ts';
import { newId } from './ids.ts';
import { savedIdentifier } from './naming-schemes.ts';
import { deleteNotesOf } from './notes.ts';
import { pathFor } from './paths.ts';
import { deletePinsOf } from './plan-pins.ts';
import { binStatements } from './recycle-bin.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';

interface DropRow {
  id: string;
  room_id: string;
  cable_id: string;
  label: string;
  identifier: string;
  length_value: number | null;
  length_unit: string;
  cable_type: string;
  termination_type: string;
  from_location_text: string;
  from_node_type: string | null;
  from_node_id: string | null;
  from_port: number | null;
  to_node_type: string | null;
  to_node_id: string | null;
  to_port: number | null;
  color: string | null;
  status: string;
  tested_on: string | null;
  test_result: string;
  measured_length: number | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  verified_at: string | null;
  verified_by: string;
}

const COLUMNS =
  'id, room_id, cable_id, label, identifier, length_value, length_unit, cable_type, termination_type, from_location_text, from_node_type, from_node_id, from_port, to_node_type, to_node_id, to_port, color, status, tested_on, test_result, measured_length, sort_order, created_at, updated_at, verified_at, verified_by';
const ORDER = 'ORDER BY sort_order, label COLLATE NOCASE';
const PATCH_COLUMNS = {
  cableId: 'cable_id',
  identifier: 'identifier',
  label: 'label',
  lengthValue: 'length_value',
  lengthUnit: 'length_unit',
  cableType: 'cable_type',
  terminationType: 'termination_type',
  fromLocationText: 'from_location_text',
  fromNodeType: 'from_node_type',
  fromNodeId: 'from_node_id',
  fromPort: 'from_port',
  toNodeType: 'to_node_type',
  toNodeId: 'to_node_id',
  toPort: 'to_port',
  color: 'color',
  status: 'status',
  testedOn: 'tested_on',
  testResult: 'test_result',
  measuredLength: 'measured_length',
} as const;

function toDrop(row: DropRow): CableDrop {
  return {
    id: row.id,
    roomId: row.room_id,
    cableId: row.cable_id,
    label: row.label,
    identifier: row.identifier,
    lengthValue: row.length_value,
    lengthUnit: z.parse(lengthUnitSchema, row.length_unit),
    cableType: z.parse(cableTypeSchema, row.cable_type),
    terminationType: z.parse(terminationTypeSchema, row.termination_type),
    fromLocationText: row.from_location_text,
    fromNode:
      row.from_node_type === null || row.from_node_id === null
        ? null
        : z.parse(dropOriginSchema, {
            type: row.from_node_type,
            id: row.from_node_id,
            port: row.from_port,
          }),
    toNode:
      row.to_node_type === null || row.to_node_id === null
        ? null
        : z.parse(dropOriginSchema, {
            type: row.to_node_type,
            id: row.to_node_id,
            port: row.to_port,
          }),
    color: row.color === null ? null : z.parse(dropColorSchema, row.color),
    status: z.parse(dropStatusSchema, row.status),
    testedOn: row.tested_on,
    testResult: z.parse(testResultSchema, row.test_result),
    measuredLength: row.measured_length,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedAt: row.verified_at,
    verifiedBy: row.verified_by,
  };
}

export async function listDropsByRoom(db: D1Database, roomId: string): Promise<CableDrop[]> {
  const rows = await selectAll<DropRow>(
    db.prepare(`SELECT ${COLUMNS} FROM cable_drops WHERE room_id = ?1 ${ORDER}`).bind(roomId),
  );
  return rows.map((row) => toDrop(row));
}

export async function listDropsByClient(db: D1Database, clientId: string): Promise<CableDrop[]> {
  const rows = await selectAll<DropRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM cable_drops WHERE room_id IN (SELECT id FROM rooms WHERE property_id IN (SELECT id FROM properties WHERE client_id = ?1)) ${ORDER}`,
      )
      .bind(clientId),
  );
  return rows.map((row) => toDrop(row));
}

export async function getDrop(db: D1Database, id: string): Promise<CableDrop | null> {
  const row = await selectOne<DropRow>(
    db.prepare(`SELECT ${COLUMNS} FROM cable_drops WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toDrop(row);
}

/** The property a room sits in, or null when the room is gone. */
async function propertyIdOfRoom(db: D1Database, roomId: string): Promise<string | null> {
  const row = await selectOne<{ property_id: string }>(
    db.prepare('SELECT property_id FROM rooms WHERE id = ?1').bind(roomId),
  );
  return row?.property_id ?? null;
}

/**
 * The cable IDs already in a property, so a new run's ID can be generated clear
 * of them and a typed one checked against them. One run's own id may be
 * excluded, so an edit does not clash with itself.
 */
export async function listCableIdsByProperty(
  db: D1Database,
  propertyId: string,
  excludeDropId: string | null = null,
): Promise<string[]> {
  const rows = await selectAll<{ cable_id: string }>(
    db
      .prepare(
        `SELECT cable_id FROM cable_drops WHERE property_id = ?1 AND cable_id <> '' AND id <> ?2`,
      )
      .bind(propertyId, excludeDropId ?? ''),
  );
  return rows.map((row) => row.cable_id);
}

/** Whether a cable ID is already used by another run in the property. */
export async function cableIdTaken(
  db: D1Database,
  propertyId: string,
  cableId: string,
  excludeDropId: string | null = null,
): Promise<boolean> {
  const inUse = await listCableIdsByProperty(db, propertyId, excludeDropId);
  return inUse.includes(cableId.trim());
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createDrop(
  db: D1Database,
  roomId: string,
  input: CableDropInput,
  id: string = newId(),
): Promise<CableDrop> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(db, 'cable_drops', 'room_id', roomId);
  const propertyId = (await propertyIdOfRoom(db, roomId)) ?? '';
  // A blank ID is filled from the property's running sequence; a typed one is
  // kept as given (the route has already refused a clash).
  const cableId = resolveCableId(input.cableId, await listCableIdsByProperty(db, propertyId));
  await db
    .prepare(
      `INSERT INTO cable_drops (id, room_id, property_id, cable_id, label, length_value, length_unit, cable_type, termination_type, from_location_text, from_node_type, from_node_id, from_port, to_node_type, to_node_id, to_port, color, status, tested_on, test_result, measured_length, sort_order, created_at, updated_at, identifier)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?23, ?24)`,
    )
    .bind(
      id,
      roomId,
      propertyId,
      cableId,
      input.label,
      input.lengthValue,
      input.lengthUnit,
      input.cableType,
      input.terminationType,
      input.fromLocationText,
      input.fromNode?.type ?? null,
      input.fromNode?.id ?? null,
      input.fromNode?.port ?? null,
      input.toNode?.type ?? null,
      input.toNode?.id ?? null,
      input.toNode?.port ?? null,
      input.color,
      input.status,
      input.testedOn,
      input.testResult,
      input.measuredLength,
      sortOrder,
      now,
      input.identifier ?? '',
    )
    .run();
  return {
    id,
    roomId,
    ...input,
    cableId,
    sortOrder,
    createdAt: now,
    updatedAt: now,
    // A new node has not been seen on an audit walk yet.
    verifiedAt: null,
    verifiedBy: '',
    identifier: await savedIdentifier(db, 'cable_drops', id),
  };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateDrop(
  db: D1Database,
  id: string,
  patch: CableDropPatch,
  ifMatch: string | null = null,
): Promise<CableDrop | null> {
  const { fromNode, toNode, ...rest } = patch;
  const stored: Record<string, unknown> = { ...rest };
  if (fromNode !== undefined) {
    stored['fromNodeType'] = fromNode?.type ?? null;
    stored['fromNodeId'] = fromNode?.id ?? null;
    stored['fromPort'] = fromNode?.port ?? null;
  }
  if (toNode !== undefined) {
    stored['toNodeType'] = toNode?.type ?? null;
    stored['toNodeId'] = toNode?.id ?? null;
    stored['toPort'] = toNode?.port ?? null;
  }
  return (await updateRow(db, 'cable_drops', id, stored, PATCH_COLUMNS, ifMatch))
    ? await getDrop(db, id)
    : null;
}

/**
 * Remove a drop with its notes and its floor-plan pins, archiving its
 * photos and files in the actor's name (one transaction); false when there
 * was no such drop.
 */
export async function deleteDrop(db: D1Database, id: string, actor: DeleteActor): Promise<boolean> {
  const path = await pathFor(db, 'drop', id);
  if (path === null) {
    return false;
  }
  const results = await db.batch([
    // The bin keeps the run and what goes with it.
    ...(await binStatements(db, 'drop', id, path, '', actor)),
    ...(await archiveNodeMedia(db, { type: 'drop', id }, actor)),
    deleteNotesOf(db, 'drop', id),
    deletePinsOf(db, 'drop', id),
    db.prepare('DELETE FROM cable_drops WHERE id = ?1').bind(id),
  ]);
  return (results.at(-1)?.meta.changes ?? 0) > 0;
}
