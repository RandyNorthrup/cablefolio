// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { EMPTY_LOG_FILTERS, type LogFilters } from '../../shared/log-filters.ts';
import { nodeTypeSchema, type PathEntry, pathSchema } from '../../shared/schemas/common.ts';
import {
  type Change,
  type ChangeAction,
  changeActionSchema,
  type FieldChange,
  fieldChangeSchema,
  type History,
} from '../../shared/schemas/history.ts';
import { newId } from './ids.ts';
import { appendDateAndAction, appendUser } from './log-conditions.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// The change log (migration 0007): append-only rows, one per write. A row
// belongs to every node on its path, so a property's history includes the
// rooms and devices beneath it, and a deletion stays readable from above.

interface ChangeRow {
  id: string;
  before: string;
  at: string;
  user_id: string | null;
  username: string;
  display_name: string;
  action: string;
  node_type: string;
  node_id: string;
  node_name: string;
  summary: string;
  fields: string;
  path: string;
}

const COLUMNS =
  'id, at, user_id, username, action, node_type, node_id, node_name, summary, fields, path, before';
/** What a read returns: the row, and the account's display name as it is now. */
const READ_COLUMNS = `${COLUMNS}, ${displayNameColumn('changes.user_id', 'display_name')}`;

export interface NewChange {
  /** The organization the change happened in (0107): the row keeps it after its client is gone. */
  readonly organizationId: string;
  readonly userId: string | null;
  readonly username: string;
  /** The account's display name as the change is made ('' for none). */
  readonly displayName: string;
  readonly action: ChangeAction;
  /** From the client down to the node itself (at least one entry). */
  readonly path: readonly PathEntry[];
  /** Ids of other nodes the change belongs to as well (a link's far device and its ancestors). */
  readonly alsoUnder: readonly string[];
  readonly summary: string;
  readonly fields: readonly FieldChange[];
  /** For an edit: the raw values it replaced, by field, so it can be reverted. */
  readonly before: Readonly<Record<string, unknown>>;
}

/** '/id/id/…/' so LIKE '%/id/%' finds every row under a node. */
function pathIds(ids: readonly string[]): string {
  return `/${ids.join('/')}/`;
}

function rowToChange(row: ChangeRow): Change {
  return {
    id: row.id,
    at: row.at,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    action: z.parse(changeActionSchema, row.action),
    nodeType: z.parse(nodeTypeSchema, row.node_type),
    nodeId: row.node_id,
    nodeName: row.node_name,
    summary: row.summary,
    fields: z.parse(z.array(fieldChangeSchema), JSON.parse(row.fields)),
    path: z.parse(pathSchema, JSON.parse(row.path)),
    before: z.parse(z.record(z.string(), z.unknown()), JSON.parse(row.before)),
  };
}

/** One change by id, or null. */
export async function getChange(db: D1Database, id: string): Promise<Change | null> {
  const row = await selectOne<ChangeRow>(
    db.prepare(`SELECT ${READ_COLUMNS} FROM changes WHERE id = ?1`).bind(id),
  );
  return row === null ? null : rowToChange(row);
}

export async function recordChange(db: D1Database, change: NewChange): Promise<Change> {
  const node = change.path.at(-1);
  if (node === undefined) {
    throw new Error('A change needs the path to its node');
  }
  const id = newId();
  const at = nowIso();
  const ids = [...change.path.map((entry) => entry.id), ...change.alsoUnder];
  await db
    .prepare(
      `INSERT INTO changes (${COLUMNS}, path_ids, organization_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
    )
    .bind(
      id,
      at,
      change.userId,
      change.username,
      change.action,
      node.type,
      node.id,
      node.name,
      change.summary,
      JSON.stringify(change.fields),
      JSON.stringify(change.path),
      JSON.stringify(change.before),
      pathIds(ids),
      change.organizationId,
    )
    .run();
  return {
    id,
    at,
    userId: change.userId,
    username: change.username,
    displayName: change.displayName,
    action: change.action,
    nodeType: node.type,
    nodeId: node.id,
    nodeName: node.name,
    summary: change.summary,
    fields: [...change.fields],
    path: [...change.path],
    before: { ...change.before },
  };
}

/**
 * The WHERE conditions and their bound values for the organization, a node
 * scope, and a filter set. Every list is one organization's (0107); with no
 * node and no filters, it is that organization's whole log. A blank filter
 * field adds nothing. The date, action, and user conditions are shared with the
 * audit log (worker/db/log-conditions.ts); the node scope and resource type are
 * the change log's own.
 */
function changeConditions(
  organizationId: string,
  nodeId: string | null,
  filters: LogFilters,
): { conditions: string[]; binds: unknown[] } {
  const conditions: string[] = ['organization_id = ?'];
  const binds: unknown[] = [organizationId];
  if (nodeId !== null) {
    conditions.push('path_ids LIKE ?');
    binds.push(`%${pathIds([nodeId])}%`);
  }
  appendDateAndAction(conditions, binds, filters);
  if (filters.nodeType.trim() !== '') {
    conditions.push('node_type = ?');
    binds.push(filters.nodeType.trim());
  }
  appendUser(conditions, binds, 'username', filters.user);
  return { conditions, binds };
}

/**
 * The organization's newest changes under a node (every row whose path holds
 * its id), or of its whole map when `nodeId` is null; one more than `limit` is
 * asked for so the reply can say whether older ones exist. Optional `filters`
 * narrow the list by date range, action, node type, and user; every field blank
 * (the default) is the unfiltered query the log always answered.
 */
export async function listChanges(
  db: D1Database,
  organizationId: string,
  nodeId: string | null,
  limit: number,
  filters: LogFilters = EMPTY_LOG_FILTERS,
): Promise<History> {
  const { conditions, binds } = changeConditions(organizationId, nodeId, filters);
  const where = ` WHERE ${conditions.join(' AND ')}`;
  const rows = await selectAll<ChangeRow>(
    db
      .prepare(`SELECT ${READ_COLUMNS} FROM changes${where} ORDER BY at DESC, rowid DESC LIMIT ?`)
      .bind(...binds, limit + 1),
  );
  return {
    changes: rows.slice(0, limit).map((row) => rowToChange(row)),
    truncated: rows.length > limit,
  };
}
