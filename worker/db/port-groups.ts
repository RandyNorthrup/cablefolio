// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  type PortGroup,
  type PortGroupInput,
  portGroupKindSchema,
} from '../../shared/schemas/port-group.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// LAG and mirror groups, scoped to a client. `member_ports` is stored as a JSON
// array of port numbers, the way other list columns are; the shape is
// re-checked on the way out.

interface PortGroupRow {
  id: string;
  client_id: string;
  item_id: string;
  kind: string;
  label: string;
  member_ports: string;
  monitor_port: number | null;
  notes: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, client_id, item_id, kind, label, member_ports, monitor_port, notes, created_at, updated_at';
const ORDER = 'ORDER BY sort_order, created_at, id';

const memberPortsSchema = z.array(z.int().check(z.positive()));

function rowToPortGroup(row: PortGroupRow): PortGroup {
  return {
    id: row.id,
    clientId: row.client_id,
    itemId: row.item_id,
    kind: z.parse(portGroupKindSchema, row.kind),
    label: row.label,
    memberPorts: z.parse(memberPortsSchema, JSON.parse(row.member_ports)),
    monitorPort: row.monitor_port,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listPortGroupsByClient(
  db: D1Database,
  clientId: string,
): Promise<PortGroup[]> {
  const rows = await selectAll<PortGroupRow>(
    db.prepare(`SELECT ${COLUMNS} FROM port_groups WHERE client_id = ?1 ${ORDER}`).bind(clientId),
  );
  return rows.map((row) => rowToPortGroup(row));
}

export async function getPortGroup(db: D1Database, id: string): Promise<PortGroup | null> {
  const row = await selectOne<PortGroupRow>(
    db.prepare(`SELECT ${COLUMNS} FROM port_groups WHERE id = ?1`).bind(id),
  );
  return row === null ? null : rowToPortGroup(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createPortGroup(
  db: D1Database,
  clientId: string,
  input: PortGroupInput,
  id: string = newId(),
): Promise<PortGroup> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO port_groups (id, client_id, item_id, kind, label, member_ports, monitor_port, notes, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
    )
    .bind(
      id,
      clientId,
      input.itemId,
      input.kind,
      input.label,
      JSON.stringify(input.memberPorts),
      input.monitorPort,
      input.notes,
      now,
    )
    .run();
  return { id, clientId, ...input, createdAt: now, updatedAt: now };
}

export async function deletePortGroup(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM port_groups WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}
