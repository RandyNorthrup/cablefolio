// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  cableTypeSchema,
  dropColorSchema,
  lengthUnitSchema,
  testResultSchema,
} from '../../shared/cable.ts';
import {
  type Connection,
  type ConnectionInput,
  connectionMediumSchema,
  type ConnectionPatch,
  fiberModeSchema,
  linkStatusSchema,
  linkTerminationSchema,
} from '../../shared/schemas/connection.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';

interface ConnectionRow {
  id: string;
  client_id: string;
  a_item_id: string;
  a_port: number | null;
  a_position: number | null;
  b_item_id: string;
  b_port: number | null;
  b_position: number | null;
  medium: string;
  fiber_mode: string | null;
  termination: string | null;
  drop_id: string | null;
  label: string;
  cable_type: string | null;
  color: string | null;
  length_value: number | null;
  length_unit: string;
  link_status: string;
  tested_on: string | null;
  test_result: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, client_id, a_item_id, a_port, a_position, b_item_id, b_port, b_position, medium, fiber_mode, termination, drop_id, label, cable_type, color, length_value, length_unit, link_status, tested_on, test_result, notes, created_at, updated_at';
const ORDER = 'ORDER BY created_at, id';
/** The columns a patch may move: the link's details, never its ends. */
const PATCH_COLUMNS: Readonly<Record<keyof ConnectionPatch, string>> = {
  label: 'label',
  cableType: 'cable_type',
  color: 'color',
  lengthValue: 'length_value',
  lengthUnit: 'length_unit',
  linkStatus: 'link_status',
  testedOn: 'tested_on',
  testResult: 'test_result',
  notes: 'notes',
};

function rowToConnection(row: ConnectionRow): Connection {
  return {
    id: row.id,
    clientId: row.client_id,
    a: { itemId: row.a_item_id, port: row.a_port, position: row.a_position },
    b: { itemId: row.b_item_id, port: row.b_port, position: row.b_position },
    medium: z.parse(connectionMediumSchema, row.medium),
    fiberMode: row.fiber_mode === null ? null : z.parse(fiberModeSchema, row.fiber_mode),
    termination: row.termination === null ? null : z.parse(linkTerminationSchema, row.termination),
    dropId: row.drop_id,
    label: row.label,
    cableType: row.cable_type === null ? null : z.parse(cableTypeSchema, row.cable_type),
    color: row.color === null ? null : z.parse(dropColorSchema, row.color),
    lengthValue: row.length_value,
    lengthUnit: z.parse(lengthUnitSchema, row.length_unit),
    linkStatus: z.parse(linkStatusSchema, row.link_status),
    testedOn: row.tested_on,
    testResult: z.parse(testResultSchema, row.test_result),
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listConnectionsByClient(
  db: D1Database,
  clientId: string,
): Promise<Connection[]> {
  const rows = await selectAll<ConnectionRow>(
    db.prepare(`SELECT ${COLUMNS} FROM connections WHERE client_id = ?1 ${ORDER}`).bind(clientId),
  );
  return rows.map((row) => rowToConnection(row));
}

export async function getConnection(db: D1Database, id: string): Promise<Connection | null> {
  const row = await selectOne<ConnectionRow>(
    db.prepare(`SELECT ${COLUMNS} FROM connections WHERE id = ?1`).bind(id),
  );
  return row === null ? null : rowToConnection(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createConnection(
  db: D1Database,
  clientId: string,
  input: ConnectionInput,
  id: string = newId(),
): Promise<Connection> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO connections (${COLUMNS})
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?22)`,
    )
    .bind(
      id,
      clientId,
      input.a.itemId,
      input.a.port,
      input.a.position ?? null,
      input.b.itemId,
      input.b.port,
      input.b.position ?? null,
      input.medium,
      input.fiberMode,
      input.termination,
      input.dropId,
      input.label,
      input.cableType,
      input.color,
      input.lengthValue,
      input.lengthUnit,
      input.linkStatus,
      input.testedOn,
      input.testResult,
      input.notes,
      now,
    )
    .run();
  return { id, clientId, ...input, createdAt: now, updatedAt: now };
}

/** Change a link's details; null when there is no such link or `ifMatch` is stale. */
export async function updateConnection(
  db: D1Database,
  id: string,
  patch: ConnectionPatch,
  ifMatch: string | null = null,
): Promise<Connection | null> {
  return (await updateRow(db, 'connections', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getConnection(db, id)
    : null;
}

export async function deleteConnection(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM connections WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}
