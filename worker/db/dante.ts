// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { type ScopeType, subtreeCte } from './scope.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type { DanteRoute, DanteRouteInput, DanteRoutePatch } from '../../shared/dante.ts';

// Repository for property-scoped Dante audio routing tables (migration 0135).

interface DanteRow {
  id: string;
  property_id: string;
  tx_device: string;
  tx_channel: string;
  rx_device: string;
  rx_channel: string;
  sample_rate: string;
  encoding: string;
  multicast_flow: string;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, property_id, tx_device, tx_channel, rx_device, rx_channel, sample_rate, encoding, multicast_flow, notes, sort_order, created_at, updated_at';
const ORDER =
  'ORDER BY sort_order, rx_device COLLATE NOCASE, rx_channel COLLATE NOCASE, created_at, id';

const PATCH_COLUMNS = {
  txDevice: 'tx_device',
  txChannel: 'tx_channel',
  rxDevice: 'rx_device',
  rxChannel: 'rx_channel',
  sampleRate: 'sample_rate',
  encoding: 'encoding',
  multicastFlow: 'multicast_flow',
  notes: 'notes',
} as const;

function toRoute(row: DanteRow): DanteRoute {
  return {
    id: row.id,
    propertyId: row.property_id,
    txDevice: row.tx_device,
    txChannel: row.tx_channel,
    rxDevice: row.rx_device,
    rxChannel: row.rx_channel,
    sampleRate: row.sample_rate,
    encoding: row.encoding,
    multicastFlow: row.multicast_flow,
    notes: row.notes,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listDanteRoutes(db: D1Database, propertyId: string): Promise<DanteRoute[]> {
  const rows = await selectAll<DanteRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM dante_routes WHERE property_id = ?1 ${ORDER}`)
      .bind(propertyId),
  );
  return rows.map((row) => toRoute(row));
}

/** Dante routes grouped by property under `scope`/`id`, for as-built reports. */
export async function listDanteRoutesUnder(
  db: D1Database,
  scope: ScopeType,
  id: string,
): Promise<Map<string, DanteRoute[]>> {
  const grouped = new Map<string, DanteRoute[]>();
  if (scope !== 'client' && scope !== 'property') {
    return grouped;
  }
  const rows = await selectAll<DanteRow>(
    db
      .prepare(
        `${subtreeCte(scope)}
         SELECT ${COLUMNS} FROM dante_routes
         WHERE property_id IN (SELECT id FROM property_set) ${ORDER}`,
      )
      .bind(id),
  );
  for (const row of rows) {
    const route = toRoute(row);
    const list = grouped.get(route.propertyId) ?? [];
    list.push(route);
    grouped.set(route.propertyId, list);
  }
  return grouped;
}

export async function getDanteRoute(db: D1Database, id: string): Promise<DanteRoute | null> {
  const row = await selectOne<DanteRow>(
    db.prepare(`SELECT ${COLUMNS} FROM dante_routes WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toRoute(row);
}

export async function createDanteRoute(
  db: D1Database,
  propertyId: string,
  input: DanteRouteInput,
  id: string = newId(),
): Promise<DanteRoute> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(db, 'dante_routes', 'property_id', propertyId);
  await db
    .prepare(
      `INSERT INTO dante_routes (${COLUMNS})
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
    )
    .bind(
      id,
      propertyId,
      input.txDevice,
      input.txChannel,
      input.rxDevice,
      input.rxChannel,
      input.sampleRate,
      input.encoding,
      input.multicastFlow,
      input.notes,
      sortOrder,
      now,
    )
    .run();
  return { id, propertyId, ...input, sortOrder, createdAt: now, updatedAt: now };
}

export async function updateDanteRoute(
  db: D1Database,
  id: string,
  patch: DanteRoutePatch,
  ifMatch: string | null = null,
): Promise<DanteRoute | null> {
  return (await updateRow(db, 'dante_routes', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getDanteRoute(db, id)
    : null;
}

export async function deleteDanteRoute(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM dante_routes WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}

/**
 * Bulk-insert Dante routes in a single atomic D1 batch, optionally replacing all
 * existing routes on the property first.
 */
export async function importDanteRoutes(
  db: D1Database,
  propertyId: string,
  inputs: readonly DanteRouteInput[],
  replace: boolean,
): Promise<{
  readonly imported: number;
  readonly replaced: number;
  readonly routes: DanteRoute[];
}> {
  const now = nowIso();
  const existing = replace ? await listDanteRoutes(db, propertyId) : [];
  const startOrder = replace
    ? 0
    : await nextSortOrder(db, 'dante_routes', 'property_id', propertyId);
  const insert = db.prepare(
    `INSERT INTO dante_routes (${COLUMNS})
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
  );
  const statements: D1PreparedStatement[] = [];
  if (replace) {
    statements.push(db.prepare('DELETE FROM dante_routes WHERE property_id = ?1').bind(propertyId));
  }
  for (const [index, input] of inputs.entries()) {
    statements.push(
      insert.bind(
        newId(),
        propertyId,
        input.txDevice,
        input.txChannel,
        input.rxDevice,
        input.rxChannel,
        input.sampleRate,
        input.encoding,
        input.multicastFlow,
        input.notes,
        startOrder + index,
        now,
      ),
    );
  }
  if (statements.length > 0) {
    await db.batch(statements);
  }
  return {
    imported: inputs.length,
    replaced: existing.length,
    routes: await listDanteRoutes(db, propertyId),
  };
}
