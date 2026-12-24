// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { PowerFeed, PowerFeedInput } from '../../shared/schemas/power.ts';

// Power feeds: one row per cord from an outlet to the device it powers.
// Rows belong to a client and go with it, with their source, and with the
// device they feed through the foreign keys of migration 0035.

interface PowerFeedRow {
  id: string;
  client_id: string;
  source_item_id: string;
  outlet: number;
  fed_item_id: string;
  created_at: string;
}

const COLUMNS = 'id, client_id, source_item_id, outlet, fed_item_id, created_at';

function toFeed(row: PowerFeedRow): PowerFeed {
  return {
    id: row.id,
    clientId: row.client_id,
    sourceItemId: row.source_item_id,
    outlet: row.outlet,
    fedItemId: row.fed_item_id,
    createdAt: row.created_at,
  };
}

export async function listPowerFeedsByClient(
  db: D1Database,
  clientId: string,
): Promise<PowerFeed[]> {
  const rows = await selectAll<PowerFeedRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM power_feeds WHERE client_id = ?1 ORDER BY created_at, id`)
      .bind(clientId),
  );
  return rows.map((row) => toFeed(row));
}

export async function getPowerFeed(db: D1Database, id: string): Promise<PowerFeed | null> {
  const row = await selectOne<PowerFeedRow>(
    db.prepare(`SELECT ${COLUMNS} FROM power_feeds WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toFeed(row);
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createPowerFeed(
  db: D1Database,
  clientId: string,
  input: PowerFeedInput,
  id: string = newId(),
): Promise<PowerFeed> {
  const createdAt = nowIso();
  await db
    .prepare(`INSERT INTO power_feeds (${COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
    .bind(id, clientId, input.sourceItemId, input.outlet, input.fedItemId, createdAt)
    .run();
  return { id, clientId, ...input, createdAt };
}

export async function deletePowerFeed(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM power_feeds WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}
