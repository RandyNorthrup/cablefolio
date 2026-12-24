// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { dropStatusSchema } from '../../shared/cable.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import { connectionMediumSchema } from '../../shared/schemas/connection.ts';
import { topologyPositionsSchema } from '../../shared/schemas/topology-view.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  TopologyView,
  TopologyViewInput,
  TopologyViewPatch,
} from '../../shared/schemas/topology-view.ts';

// Saved topology views (migration 0008): a name, a scope, two lists, and the
// manual layout (migration 0091), all kept as JSON text. Views are listed by
// name; a client's views go with it.

interface ViewRow {
  id: string;
  client_id: string;
  name: string;
  property_id: string | null;
  room_ids: string;
  media: string;
  passthrough: number;
  run_states: string;
  positions: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, client_id, name, property_id, room_ids, media, passthrough, run_states, positions, created_at, updated_at';

const PATCH_COLUMNS = {
  name: 'name',
  propertyId: 'property_id',
  roomIds: 'room_ids',
  media: 'media',
  passthrough: 'passthrough',
  runStates: 'run_states',
  positions: 'positions',
} as const;

function rowToView(row: ViewRow): TopologyView {
  return {
    id: row.id,
    clientId: row.client_id,
    name: row.name,
    propertyId: row.property_id,
    roomIds: z.parse(z.array(idSchema), JSON.parse(row.room_ids)),
    media: z.parse(z.array(connectionMediumSchema), JSON.parse(row.media)),
    passthrough: row.passthrough === 1,
    runStates: z.parse(z.array(dropStatusSchema), JSON.parse(row.run_states)),
    positions: z.parse(topologyPositionsSchema, JSON.parse(row.positions)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listViews(db: D1Database, clientId: string): Promise<TopologyView[]> {
  const rows = await selectAll<ViewRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM topology_views WHERE client_id = ?1 ORDER BY lower(name)`)
      .bind(clientId),
  );
  return rows.map((row) => rowToView(row));
}

export async function getView(db: D1Database, id: string): Promise<TopologyView | null> {
  const row = await selectOne<ViewRow>(
    db.prepare(`SELECT ${COLUMNS} FROM topology_views WHERE id = ?1`).bind(id),
  );
  return row === null ? null : rowToView(row);
}

export async function createView(
  db: D1Database,
  clientId: string,
  input: TopologyViewInput,
): Promise<TopologyView> {
  const id = newId();
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO topology_views (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`,
    )
    .bind(
      id,
      clientId,
      input.name,
      input.propertyId,
      JSON.stringify(input.roomIds),
      JSON.stringify(input.media),
      input.passthrough ? 1 : 0,
      JSON.stringify(input.runStates),
      JSON.stringify(input.positions),
      now,
    )
    .run();
  return { id, clientId, ...input, createdAt: now, updatedAt: now };
}

export async function updateView(
  db: D1Database,
  id: string,
  patch: TopologyViewPatch,
): Promise<TopologyView | null> {
  const columns: Record<string, unknown> = { ...patch };
  if (patch.roomIds !== undefined) {
    columns['roomIds'] = JSON.stringify(patch.roomIds);
  }
  if (patch.media !== undefined) {
    columns['media'] = JSON.stringify(patch.media);
  }
  if (patch.passthrough !== undefined) {
    columns['passthrough'] = patch.passthrough ? 1 : 0;
  }
  if (patch.runStates !== undefined) {
    columns['runStates'] = JSON.stringify(patch.runStates);
  }
  if (patch.positions !== undefined) {
    columns['positions'] = JSON.stringify(patch.positions);
  }
  return (await updateRow(db, 'topology_views', id, columns, PATCH_COLUMNS))
    ? await getView(db, id)
    : null;
}

export async function deleteView(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM topology_views WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}
