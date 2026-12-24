// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { buildUpdate, nextSortOrder, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  Pathway,
  PathwayInput,
  PathwayMember,
  PathwayPatch,
  PathwayView,
} from '../../shared/schemas/pathway.ts';

// Pathways and the runs they carry. A pathway belongs to a property; its
// members are the runs threaded through it, read from the `pathway_runs` join
// so a run may be in several pathways and a pathway holds many runs. The list a
// page reads carries each pathway's runs so its fill is the length of that list
// — the same count the attention row is made of.

interface PathwayRow {
  id: string;
  property_id: string;
  name: string;
  kind: string;
  capacity: number;
  trade_size: string;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface MemberRow {
  pathway_id: string;
  drop_id: string;
  cable_id: string;
  label: string;
}

const COLUMNS =
  'id, property_id, name, kind, capacity, trade_size, notes, sort_order, created_at, updated_at';
const PATCH_COLUMNS = {
  name: 'name',
  kind: 'kind',
  capacity: 'capacity',
  tradeSize: 'trade_size',
  notes: 'notes',
} as const;

function toPathway(row: PathwayRow): Pathway {
  return {
    id: row.id,
    propertyId: row.property_id,
    name: row.name,
    kind: row.kind as Pathway['kind'],
    capacity: row.capacity,
    tradeSize: row.trade_size,
    notes: row.notes,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The runs threaded through each of `pathwayIds`, grouped by pathway. */
async function membersByPathway(
  db: D1Database,
  propertyId: string,
): Promise<Map<string, PathwayMember[]>> {
  const rows = await selectAll<MemberRow>(
    db
      .prepare(
        `SELECT pr.pathway_id, cd.id AS drop_id, cd.cable_id, cd.label
         FROM pathway_runs pr
         JOIN cable_drops cd ON cd.id = pr.drop_id
         JOIN pathways p ON p.id = pr.pathway_id
         WHERE p.property_id = ?1
         ORDER BY cd.cable_id, cd.label COLLATE NOCASE`,
      )
      .bind(propertyId),
  );
  const byPathway = new Map<string, PathwayMember[]>();
  for (const row of rows) {
    byPathway.set(row.pathway_id, [
      ...(byPathway.get(row.pathway_id) ?? []),
      { dropId: row.drop_id, cableId: row.cable_id, label: row.label },
    ]);
  }
  return byPathway;
}

/** Every pathway of a property with the runs threaded through it. */
export async function listPathwaysByProperty(
  db: D1Database,
  propertyId: string,
): Promise<PathwayView[]> {
  const rows = await selectAll<PathwayRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM pathways WHERE property_id = ?1 ORDER BY sort_order, name COLLATE NOCASE`,
      )
      .bind(propertyId),
  );
  const members = await membersByPathway(db, propertyId);
  return rows.map((row) => ({ ...toPathway(row), runs: members.get(row.id) ?? [] }));
}

async function membersOf(db: D1Database, pathwayId: string): Promise<PathwayMember[]> {
  const rows = await selectAll<MemberRow>(
    db
      .prepare(
        `SELECT pr.pathway_id, cd.id AS drop_id, cd.cable_id, cd.label
         FROM pathway_runs pr
         JOIN cable_drops cd ON cd.id = pr.drop_id
         WHERE pr.pathway_id = ?1
         ORDER BY cd.cable_id, cd.label COLLATE NOCASE`,
      )
      .bind(pathwayId),
  );
  return rows.map((row) => ({ dropId: row.drop_id, cableId: row.cable_id, label: row.label }));
}

export async function getPathway(db: D1Database, id: string): Promise<Pathway | null> {
  const row = await selectOne<PathwayRow>(
    db.prepare(`SELECT ${COLUMNS} FROM pathways WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toPathway(row);
}

/** A pathway with its runs, or null when there is no such pathway. */
export async function getPathwayView(db: D1Database, id: string): Promise<PathwayView | null> {
  const pathway = await getPathway(db, id);
  return pathway === null ? null : { ...pathway, runs: await membersOf(db, id) };
}

export async function createPathway(
  db: D1Database,
  propertyId: string,
  input: PathwayInput,
  id: string = newId(),
): Promise<PathwayView> {
  const now = nowIso();
  const sortOrder = await nextSortOrder(db, 'pathways', 'property_id', propertyId);
  await db
    .prepare(
      `INSERT INTO pathways (id, property_id, name, kind, capacity, trade_size, notes, sort_order, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
    )
    .bind(
      id,
      propertyId,
      input.name,
      input.kind,
      input.capacity,
      input.tradeSize,
      input.notes,
      sortOrder,
      now,
    )
    .run();
  return { id, propertyId, ...input, sortOrder, createdAt: now, updatedAt: now, runs: [] };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updatePathway(
  db: D1Database,
  id: string,
  patch: PathwayPatch,
  ifMatch: string | null = null,
): Promise<PathwayView | null> {
  const { assignments, where, values } = buildUpdate(patch, PATCH_COLUMNS, nowIso(), id, ifMatch);
  const result = await db
    .prepare(`UPDATE pathways SET ${assignments} WHERE ${where}`)
    .bind(...values)
    .run();
  return result.meta.changes > 0 ? await getPathwayView(db, id) : null;
}

export async function deletePathway(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM pathways WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}

/** Thread a run through a pathway; a run already in it is left as it is. */
export async function addRunToPathway(
  db: D1Database,
  pathwayId: string,
  dropId: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO pathway_runs (pathway_id, drop_id, created_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (pathway_id, drop_id) DO NOTHING`,
    )
    .bind(pathwayId, dropId, nowIso())
    .run();
}

/** Take a run out of a pathway; false when it was not in it. */
export async function removeRunFromPathway(
  db: D1Database,
  pathwayId: string,
  dropId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM pathway_runs WHERE pathway_id = ?1 AND drop_id = ?2')
    .bind(pathwayId, dropId)
    .run();
  return result.meta.changes > 0;
}

/** The pathways a run threads, for the run's own page. */
export async function listPathwaysOfRun(db: D1Database, dropId: string): Promise<Pathway[]> {
  const rows = await selectAll<PathwayRow>(
    db
      .prepare(
        `SELECT ${COLUMNS.split(', ')
          .map((column) => `p.${column}`)
          .join(', ')}
         FROM pathway_runs pr JOIN pathways p ON p.id = pr.pathway_id
         WHERE pr.drop_id = ?1 ORDER BY p.sort_order, p.name COLLATE NOCASE`,
      )
      .bind(dropId),
  );
  return rows.map((row) => toPathway(row));
}
