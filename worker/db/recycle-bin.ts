// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  R2_DELETE_MAX_KEYS,
  RECYCLE_BIN_RETENTION_DAYS,
  RECYCLE_BIN_RETENTION_SECONDS,
  SECONDS_PER_DAY,
} from '../../shared/constants.ts';
import {
  type NodeType,
  nodeTypeSchema,
  type PathEntry,
  pathSchema,
} from '../../shared/schemas/common.ts';
import { restoreAttachment } from './attachments.ts';
import { newId } from './ids.ts';
import { pathFor } from './paths.ts';
import { restorePhoto } from './photos.ts';
import { ENDPOINT_TABLES } from './relationship-endpoints.ts';
import { relationshipsTouching, restoreRelationships } from './relationships.ts';
import { displayNameColumn, selectAll, selectOne, within } from './sql.ts';
import { nowIso } from './time.ts';
import type { RecycleBinEntry, RestoreLeftOut } from '../../shared/schemas/recycle-bin.ts';
import type { RelationshipNodeType } from '../../shared/schemas/relationship.ts';
import type { EstateScope } from './scope.ts';

// The recycle bin. A delete takes rows away three ways: the foreign keys
// cascade from the node through everything beneath it; what is keyed by
// (node_type, node_id) rather than by a foreign key — notes, contacts,
// floor-plan pins, tags, who is responsible, relationships — goes in the same
// batch; and the photos and files are archived, not removed. The bin keeps all
// three as they were: the cascade is walked here the way the database walks it
// — every ON DELETE CASCADE foreign key, read from the schema itself, so a
// table added later is taken with its node without anyone remembering to list
// it — and the rows are written to recycle_bin_rows in the order they were
// reached. Restore inserts them back, each after what it points at, in one
// batch, after checking that what they point at outside the entry is still
// there and that no live row has since taken the place a unique index gives
// them; a row whose target is gone (a link to a device since removed, say) or
// whose place is taken (an outlet fed to another device, a cable ID reused) is
// left out and counted rather than failing the rest. The photos and files are
// made current again after. An entry past RECYCLE_BIN_RETENTION_DAYS is purged.

const NODE_TABLES: Readonly<Record<NodeType, string>> = {
  client: 'clients',
  property: 'properties',
  room: 'rooms',
  rack: 'racks',
  item: 'items',
  drop: 'cable_drops',
};
const TABLE_NODE_TYPES = new Map(
  Object.entries(NODE_TABLES).map(([type, table]) => [table, z.parse(nodeTypeSchema, type)]),
);
/** Rows keyed by (node_type, node_id) that a delete removes outright rather than by cascade. */
const POLYMORPHIC_TABLES = [
  'notes',
  'contacts',
  'plan_pins',
  'node_tags',
  'responsibilities',
] as const;
/** Named by both its ends rather than one node, so taken and put back on its own. */
const RELATIONSHIPS_TABLE = 'relationships';
/** Media a delete archives rather than removes; a restore makes them current again. */
const ARCHIVED_TABLES = ['photos', 'attachments'] as const;
/**
 * Tables the cascade walk never enters: the log, the bin itself, every link
 * that lets somebody in without an account — a one-time link, a share link, a
 * guest's pass — and the import review queue. A link is access, not part of the
 * record: one brought back by a restore would open again after "revoke all" had
 * closed every link there was.
 */
const OUTSIDE_THE_WALK: ReadonlySet<string> = new Set([
  'changes',
  'recycle_bin',
  'recycle_bin_rows',
  'secret_links',
  'share_links',
  'guest_passes',
  // The import review queue is a migration's working state, and its proposals
  // hold sealed values: a restored client brings back none of it.
  'import_batches',
  'import_rows',
]);
/** What a table's rows are called when a restore has to leave some out. */
const WHAT_OF_TABLE: Readonly<Record<string, string>> = {
  connections: 'links',
  power_feeds: 'power feeds',
  port_groups: 'port groups',
  switch_stack_members: 'stack memberships',
  ip_reservations: 'address reservations',
  plan_pins: 'floor-plan pins',
  plan_shapes: 'plan shapes',
  rack_reservations: 'rack reservations',
  cable_readings: 'cable readings',
  item_credentials: 'device credentials',
  property_access: 'access codes',
  topology_views: 'saved views',
  client_credentials: 'vault entries',
  credential_requests: 'credential requests',
  work_order_lines: 'work order lines',
  checklist_items: 'checklist steps',
  pathway_runs: 'pathway runs',
  node_tags: 'tags',
  responsibilities: 'responsible people',
};

/**
 * The sealed tables whose rows a delete copies into the bin, each with the
 * column its value was sealed against (the associated data,
 * worker/crypto/aead.ts). A key rotation re-seals these copies with the live
 * rows, or a restore after the old key is gone would bring back values that
 * nothing opens. The other sealed tables hang off accounts or webhooks, never
 * a node, so no delete of a node takes them.
 */
const SEALED_COPIES: Readonly<Record<string, string>> = {
  item_credentials: 'item_id',
  property_access: 'property_id',
  client_credentials: 'id',
};

/** One sealed value the bin keeps in a copied row: where it is, its organization, and context. */
export interface BinnedSealed {
  readonly binId: string;
  readonly organizationId: string;
  readonly position: number;
  readonly context: string;
  readonly sealed: string;
}

/** Every sealed value held in the bin's copies of deleted rows (or one organization's copies). */
export async function listBinnedSealed(
  db: D1Database,
  organizationId?: string,
): Promise<BinnedSealed[]> {
  const found: BinnedSealed[] = [];
  for (const [table, column] of Object.entries(SEALED_COPIES)) {
    const base = `SELECT r.bin_id, b.organization_id, r.position,
        json_extract(r.row, '$.${column}') AS context,
        json_extract(r.row, '$.sealed') AS sealed
      FROM recycle_bin_rows r JOIN recycle_bin b ON b.id = r.bin_id
      WHERE r.kind = 'row' AND r.table_name = ?1`;
    const statement =
      organizationId === undefined
        ? db.prepare(`${base} ORDER BY r.bin_id, r.position`).bind(table)
        : db
            .prepare(`${base} AND b.organization_id = ?2 ORDER BY r.bin_id, r.position`)
            .bind(table, organizationId);
    const rows = await selectAll<{
      bin_id: string;
      organization_id: string;
      position: number;
      context: string;
      sealed: string;
    }>(statement);
    found.push(
      ...rows.map((row) => ({
        binId: row.bin_id,
        organizationId: row.organization_id,
        position: row.position,
        context: row.context,
        sealed: row.sealed,
      })),
    );
  }
  return found;
}

/** Put a re-sealed value back into the bin's copy of its row while it holds `was`; nothing else in the copy changes. */
export async function replaceBinnedSealed(
  db: D1Database,
  binId: string,
  position: number,
  was: string,
  sealed: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE recycle_bin_rows SET row = json_set(row, '$.sealed', ?3)
       WHERE bin_id = ?1 AND position = ?2 AND json_extract(row, '$.sealed') = ?4`,
    )
    .bind(binId, position, sealed, was)
    .run();
}

interface ForeignKey {
  /** The table holding the key. */
  readonly table: string;
  readonly column: string;
  /** The table and column the key points at. */
  readonly parent: string;
  readonly parentColumn: string;
  readonly onDelete: string;
}

interface ForeignKeyRow {
  table: string;
  from: string;
  to: string | null;
  on_delete: string;
}

/** The schema's foreign keys, read once per isolate; the schema does not change while it runs. */
let knownKeys: Promise<ForeignKey[]> | null = null;

async function readForeignKeys(db: D1Database): Promise<ForeignKey[]> {
  const tables = await selectAll<{ name: string }>(
    db.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'`,
    ),
  );
  const keys: ForeignKey[] = [];
  for (const { name } of tables) {
    const rows = await selectAll<ForeignKeyRow>(db.prepare(`PRAGMA foreign_key_list("${name}")`));
    for (const row of rows) {
      keys.push({
        table: name,
        column: row.from,
        parent: row.table,
        // A key written without naming the column points at the parent's primary key.
        parentColumn: row.to ?? 'id',
        onDelete: row.on_delete,
      });
    }
  }
  return keys;
}

async function foreignKeys(db: D1Database): Promise<ForeignKey[]> {
  knownKeys ??= readForeignKeys(db);
  try {
    return await knownKeys;
  } catch (error) {
    // Read again next time: one failed read is not to fail every delete after it.
    knownKeys = null;
    throw error;
  }
}

type Row = Record<string, unknown>;

interface TakenRow {
  readonly table: string;
  readonly row: Row;
}

/** One row's own id, when its table has one. */
function idOf(row: Row): string | null {
  return typeof row['id'] === 'string' ? row['id'] : null;
}

/** What tells one taken row from every other. */
function keyOf({ table, row }: TakenRow): string {
  return `${table}:${idOf(row) ?? JSON.stringify(row)}`;
}

/**
 * Every row the cascade from `rootIds` in `rootTable` would take, root rows
 * first, then level by level, each row once even when two keys reach it.
 */
async function cascadedRows(
  db: D1Database,
  rootTable: string,
  rootIds: readonly string[],
): Promise<TakenRow[]> {
  const keys = await foreignKeys(db);
  const cascades = keys.filter(
    (key) =>
      key.onDelete === 'CASCADE' && key.parentColumn === 'id' && !OUTSIDE_THE_WALK.has(key.table),
  );
  const taken: TakenRow[] = [];
  const seen = new Set<string>();
  const take = (table: string, rows: readonly Row[]): string[] => {
    const ids: string[] = [];
    for (const row of rows) {
      const id = idOf(row);
      const key = keyOf({ table, row });
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      taken.push({ table, row });
      if (id !== null) {
        ids.push(id);
      }
    }
    return ids;
  };
  const roots = await selectAll<Row>(
    db.prepare(`SELECT * FROM "${rootTable}" WHERE id ${within(1)}`).bind(JSON.stringify(rootIds)),
  );
  let frontier = [{ table: rootTable, ids: take(rootTable, roots) }];
  while (frontier.length > 0) {
    const next: { table: string; ids: string[] }[] = [];
    for (const { table, ids } of frontier) {
      for (const key of cascades.filter((entry) => entry.parent === table)) {
        const rows = await selectAll<Row>(
          db
            .prepare(`SELECT * FROM "${key.table}" WHERE "${key.column}" ${within(1)}`)
            .bind(JSON.stringify(ids)),
        );
        const reached = take(key.table, rows);
        if (reached.length > 0) {
          next.push({ table: key.table, ids: reached });
        }
      }
    }
    frontier = next;
  }
  return taken;
}

/** The tree nodes among the taken rows, grouped by type, for the tables keyed by (node_type, node_id). */
function nodesAmong(taken: readonly TakenRow[]): Map<NodeType, string[]> {
  const nodes = new Map<NodeType, string[]>();
  for (const { table, row } of taken) {
    const type = TABLE_NODE_TYPES.get(table);
    const id = idOf(row);
    if (type === undefined || id === null) {
      continue;
    }
    nodes.set(type, [...(nodes.get(type) ?? []), id]);
  }
  return nodes;
}

async function polymorphicRows(
  db: D1Database,
  nodes: Map<NodeType, string[]>,
): Promise<TakenRow[]> {
  const taken: TakenRow[] = [];
  for (const table of POLYMORPHIC_TABLES) {
    for (const [type, ids] of nodes) {
      const rows = await selectAll<Row>(
        db
          .prepare(`SELECT * FROM "${table}" WHERE node_type = ?1 AND node_id ${within(2)}`)
          .bind(type, JSON.stringify(ids)),
      );
      taken.push(...rows.map((row) => ({ table, row })));
    }
  }
  return taken;
}

/** The current photos and files of the nodes, which the delete archives and a restore brings back. */
async function archivedIds(db: D1Database, nodes: Map<NodeType, string[]>): Promise<TakenRow[]> {
  const taken: TakenRow[] = [];
  for (const table of ARCHIVED_TABLES) {
    for (const [type, ids] of nodes) {
      const rows = await selectAll<{ id: string }>(
        db
          .prepare(
            `SELECT id FROM "${table}" WHERE node_type = ?1 AND node_id ${within(2)} AND archived_at IS NULL`,
          )
          .bind(type, JSON.stringify(ids)),
      );
      taken.push(...rows.map((row) => ({ table, row: { id: row.id } })));
    }
  }
  return taken;
}

/** The records among the taken rows that a relationship may name. */
function endpointsAmong(taken: readonly TakenRow[]): [RelationshipNodeType, string][] {
  return taken.flatMap(({ table, row }): [RelationshipNodeType, string][] => {
    const endpoint = ENDPOINT_TABLES.get(table);
    const id = endpoint === undefined ? null : row[endpoint.id];
    return endpoint === undefined || typeof id !== 'string' ? [] : [[endpoint.type, id]];
  });
}

export interface BinActor {
  readonly userId: string;
  readonly username: string;
  /** The organization the delete happens in, which the entry keeps (0107): its client may go with it. */
  readonly organizationId: string;
}

const MS_PER_SECOND = 1000;

/** The moment an entry made now would be purged. */
function expiryFrom(now: string): string {
  return new Date(Date.parse(now) + RECYCLE_BIN_RETENTION_SECONDS * MS_PER_SECOND).toISOString();
}

/**
 * The statements that keep a node and everything its delete takes, to run
 * in the delete's own batch before the delete itself; none when the node
 * is not there. `path` is the node's path as it stands, `summary` what the
 * delete's history row says went with it.
 */
export async function binStatements(
  db: D1Database,
  type: NodeType,
  id: string,
  path: readonly PathEntry[],
  summary: string,
  actor: BinActor,
): Promise<D1PreparedStatement[]> {
  const cascaded = await cascadedRows(db, NODE_TABLES[type], [id]);
  if (cascaded.length === 0) {
    return [];
  }
  const nodes = nodesAmong(cascaded);
  const polymorphic = await polymorphicRows(db, nodes);
  const archived = await archivedIds(db, nodes);
  // A client's tags are reached by both ways; each row is kept once.
  const reached = new Set(cascaded.map((entry) => keyOf(entry)));
  const removed = [...cascaded, ...polymorphic.filter((entry) => !reached.has(keyOf(entry)))];
  const relationships = await relationshipsTouching(db, endpointsAmong([...removed, ...archived]));
  const rows = [
    ...removed.map((entry) => ({ ...entry, kind: 'row' })),
    ...relationships.map((row) => ({ table: RELATIONSHIPS_TABLE, row, kind: 'row' })),
    ...archived.map((entry) => ({ ...entry, kind: 'unarchive' })),
  ];
  // The node is the path's last entry; its parent is the one before it.
  const node = path.at(-1);
  const parent = path.slice(0, -1).at(-1);
  const client = path[0];
  if (node === undefined || client === undefined) {
    throw new Error('A recycle bin entry needs the path to its node');
  }
  const binId = newId();
  const now = nowIso();
  return [
    db
      .prepare(
        `INSERT INTO recycle_bin (id, node_type, node_id, node_name, path, client_id, parent_type, parent_id, parent_name,
           deleted_at, deleted_by, deleted_by_username, expires_at, summary, row_count, organization_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`,
      )
      .bind(
        binId,
        type,
        id,
        node.name,
        JSON.stringify(path),
        client.id,
        parent?.type ?? null,
        parent?.id ?? null,
        parent?.name ?? '',
        now,
        actor.userId,
        actor.username,
        expiryFrom(now),
        summary,
        rows.length,
        actor.organizationId,
      ),
    ...rows.map((entry, position) =>
      db
        .prepare(
          'INSERT INTO recycle_bin_rows (bin_id, position, table_name, kind, row) VALUES (?1, ?2, ?3, ?4, ?5)',
        )
        .bind(binId, position, entry.table, entry.kind, JSON.stringify(entry.row)),
    ),
  ];
}

interface EntryRow {
  id: string;
  node_type: string;
  node_id: string;
  node_name: string;
  path: string;
  client_id: string;
  parent_type: string | null;
  parent_id: string | null;
  parent_name: string;
  deleted_at: string;
  deleted_by: string | null;
  deleted_by_username: string;
  deleted_by_display_name: string;
  expires_at: string;
  summary: string;
  row_count: number;
}

const ENTRY_COLUMNS = `id, node_type, node_id, node_name, path, client_id, parent_type, parent_id, parent_name,
  deleted_at, deleted_by, deleted_by_username, expires_at, summary, row_count,
  ${displayNameColumn('recycle_bin.deleted_by', 'deleted_by_display_name')}`;

/** An entry as the API answers it; `shift` moves its expiry to the organization's retention. */
function toEntry(row: EntryRow, shift = 0): RecycleBinEntry {
  return {
    id: row.id,
    nodeType: z.parse(nodeTypeSchema, row.node_type),
    nodeId: row.node_id,
    nodeName: row.node_name,
    path: z.parse(pathSchema, JSON.parse(row.path)),
    clientId: row.client_id,
    parent:
      row.parent_type === null || row.parent_id === null
        ? null
        : {
            type: z.parse(nodeTypeSchema, row.parent_type),
            id: row.parent_id,
            name: row.parent_name,
          },
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
    deletedByUsername: row.deleted_by_username,
    deletedByDisplayName: row.deleted_by_display_name,
    expiresAt: shifted(row.expires_at, shift),
    summary: row.summary,
    rows: row.row_count,
  };
}

/** The entry a purge removes: which, and the node it holds. */
interface PurgedEntry {
  readonly id: string;
  readonly nodeType: NodeType;
  readonly nodeId: string;
}

/** A stored row of an entry, as `entryBytes` reads it. */
interface KeptRow {
  table_name: string;
  row: string;
}

/** Archived media rows found for a purge: their ids, and every object key they hold. */
interface PurgedMedia {
  readonly ids: string[];
  readonly keys: string[];
}

const NO_MEDIA: PurgedMedia = { ids: [], keys: [] };

/**
 * The tables a delete takes by cascade whose rows name stored objects, each
 * with the columns that hold the keys. Once such a row is only in the bin, the
 * purge is the last chance to find its objects: a sign-off's drawn signature,
 * and a sealed snapshot's archive and its signature, a signed one's too.
 */
const OBJECT_KEY_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  signoffs: ['image_key'],
  property_snapshots: ['r2_key', 'signature_key'],
};

/** The archived files under a set of nodes. */
async function archivedFilesUnder(
  db: D1Database,
  nodes: Map<NodeType, string[]>,
): Promise<PurgedMedia> {
  const ids: string[] = [];
  const keys: string[] = [];
  for (const [type, nodeIds] of nodes) {
    const rows = await selectAll<{ id: string; r2_key: string }>(
      db
        .prepare(
          `SELECT id, r2_key FROM attachments
           WHERE node_type = ?1 AND node_id ${within(2)} AND archived_at IS NOT NULL`,
        )
        .bind(type, JSON.stringify(nodeIds)),
    );
    ids.push(...rows.map((row) => row.id));
    keys.push(...rows.map((row) => row.r2_key));
  }
  return { ids, keys };
}

/**
 * Every archived photo the client's "Archived photos" section lists (by the
 * client the photo was filed under), image and thumbnail both.
 */
async function archivedPhotosOf(db: D1Database, clientId: string): Promise<PurgedMedia> {
  const rows = await selectAll<{ id: string; r2_key: string; thumb_key: string }>(
    db
      .prepare(
        'SELECT id, r2_key, thumb_key FROM photos WHERE client_id = ?1 AND archived_at IS NOT NULL',
      )
      .bind(clientId),
  );
  return {
    ids: rows.map((row) => row.id),
    keys: rows.flatMap((row) => [row.r2_key, row.thumb_key]),
  };
}

/**
 * What purging an entry removes beyond its own rows, and the object keys of
 * the bytes that go with it. A purge is "for good" (the bin page says so),
 * so it must not leave bytes that no page can reach:
 *
 * - the objects of the rows the delete took by cascade (`OBJECT_KEY_COLUMNS`):
 *   those rows are only in the bin, so their objects would be orphans;
 * - the archived files under the removed nodes: a file is listed only under
 *   its own node, so once the node is gone for good no page lists it;
 * - for a client, every archived photo filed under it, wherever its node
 *   went: the client's own "Archived photos" section is the only page that
 *   lists them.
 *
 * The photos under a property, room, rack, device, or run deliberately stay:
 * the client's "Archived photos" section still lists them, and a manager
 * removes them there one by one (M25 photo archive). Only archived media are
 * taken: a node of the entry is never live, but a current row is never removed
 * on a guess.
 */
async function entryBytes(
  db: D1Database,
  entry: PurgedEntry,
): Promise<{ statements: D1PreparedStatement[]; keys: string[] }> {
  const kept = await selectAll<KeptRow>(
    db
      .prepare(
        "SELECT table_name, row FROM recycle_bin_rows WHERE bin_id = ?1 AND kind = 'row' ORDER BY position",
      )
      .bind(entry.id),
  );
  const taken = kept.map((stored) => ({
    table: stored.table_name,
    row: z.parse(z.record(z.string(), z.unknown()), JSON.parse(stored.row)),
  }));
  const objects = taken.flatMap(({ table, row }) =>
    (OBJECT_KEY_COLUMNS[table] ?? []).flatMap((column) => {
      const key = row[column];
      return typeof key === 'string' && key !== '' ? [key] : [];
    }),
  );
  const nodes = nodesAmong(taken);
  const files = await archivedFilesUnder(db, nodes);
  const photos = entry.nodeType === 'client' ? await archivedPhotosOf(db, entry.nodeId) : NO_MEDIA;
  const statements = [
    ...(files.ids.length === 0
      ? []
      : [
          db
            .prepare(`DELETE FROM attachments WHERE id ${within(1)}`)
            .bind(JSON.stringify(files.ids)),
        ]),
    ...(photos.ids.length === 0
      ? []
      : [db.prepare(`DELETE FROM photos WHERE id ${within(1)}`).bind(JSON.stringify(photos.ids))]),
  ];
  return { statements, keys: [...objects, ...files.keys, ...photos.keys] };
}

/** Remove objects from the bucket, as many per call as R2 takes. */
export async function deleteObjects(bucket: R2Bucket, keys: readonly string[]): Promise<void> {
  for (let start = 0; start < keys.length; start += R2_DELETE_MAX_KEYS) {
    await bucket.delete(keys.slice(start, start + R2_DELETE_MAX_KEYS));
  }
}

/** Purge every recycle-bin entry belonging to an organization and delete its archived R2 objects. */
export async function purgeOrganizationBin(
  db: D1Database,
  bucket: R2Bucket,
  organizationId: string,
): Promise<number> {
  const entries = await selectAll<{ id: string; node_type: string; node_id: string }>(
    db
      .prepare('SELECT id, node_type, node_id FROM recycle_bin WHERE organization_id = ?1')
      .bind(organizationId),
  );
  let purged = 0;
  for (const row of entries) {
    if (
      await purgeEntry(db, bucket, {
        id: row.id,
        nodeType: row.node_type as PurgedEntry['nodeType'],
        nodeId: row.node_id,
      })
    ) {
      purged += 1;
    }
  }
  return purged;
}

/**
 * Purge one entry for good: its rows, and what `entryBytes` says goes with
 * them, in one batch; then their bytes. The database goes first, as a
 * photo's own delete does, so a failure never leaves a row pointing at bytes
 * that are gone. False when there was no such entry.
 */
async function purgeEntry(db: D1Database, bucket: R2Bucket, entry: PurgedEntry): Promise<boolean> {
  const { statements, keys } = await entryBytes(db, entry);
  const results = await db.batch([
    ...statements,
    db.prepare('DELETE FROM recycle_bin WHERE id = ?1').bind(entry.id),
  ]);
  if ((results.at(-1)?.meta.changes ?? 0) === 0) {
    return false;
  }
  await deleteObjects(bucket, keys);
  return true;
}

/**
 * How much later than its stored expiry an entry goes under a tier's own
 * retention (Business keeps deletions longer), in milliseconds: `expires_at` is
 * written at the standard retention, and a longer one keeps the entry its extra
 * days beyond it.
 */
function retentionShift(retentionDays: number): number {
  return (retentionDays - RECYCLE_BIN_RETENTION_DAYS) * SECONDS_PER_DAY * MS_PER_SECOND;
}

/** An ISO moment moved by `shift` milliseconds. */
function shifted(iso: string, shift: number): string {
  return shift === 0 ? iso : new Date(Date.parse(iso) + shift).toISOString();
}

/**
 * Purge every entry past its expiry under the organization's retention, bytes
 * and all; how many went.
 */
export async function purgeExpired(
  db: D1Database,
  bucket: R2Bucket,
  organizationId: string,
  retentionDays: number,
  now: string = nowIso(),
): Promise<number> {
  const expired = await selectAll<{ id: string; node_type: string; node_id: string }>(
    db
      .prepare(
        'SELECT id, node_type, node_id FROM recycle_bin WHERE organization_id = ?2 AND expires_at <= ?1',
      )
      .bind(shifted(now, -retentionShift(retentionDays)), organizationId),
  );
  let purged = 0;
  for (const row of expired) {
    const entry = {
      id: row.id,
      nodeType: z.parse(nodeTypeSchema, row.node_type),
      nodeId: row.node_id,
    };
    if (await purgeEntry(db, bucket, entry)) {
      purged += 1;
    }
  }
  return purged;
}

/**
 * The entries an account can see, newest first: every one of its
 * organization's, or one client's for a scoped account.
 */
export async function listBin(
  db: D1Database,
  bucket: R2Bucket,
  scope: EstateScope,
  retentionDays: number,
): Promise<RecycleBinEntry[]> {
  await purgeExpired(db, bucket, scope.organizationId, retentionDays);
  const rows = await selectAll<EntryRow>(
    db
      .prepare(
        `SELECT ${ENTRY_COLUMNS} FROM recycle_bin
         WHERE organization_id = ?2 AND (?1 IS NULL OR client_id = ?1)
         ORDER BY deleted_at DESC, node_name`,
      )
      .bind(scope.clientId, scope.organizationId),
  );
  const shift = retentionShift(retentionDays);
  return rows.map((row) => toEntry(row, shift));
}

export async function getEntry(db: D1Database, id: string): Promise<RecycleBinEntry | null> {
  const row = await selectOne<EntryRow>(
    db.prepare(`SELECT ${ENTRY_COLUMNS} FROM recycle_bin WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toEntry(row);
}

/** Whether a node of this type and id is in the bin (so a restore can say "restore that first"). */
export async function entryForNode(
  db: D1Database,
  nodeId: string,
): Promise<RecycleBinEntry | null> {
  const row = await selectOne<EntryRow>(
    db.prepare(`SELECT ${ENTRY_COLUMNS} FROM recycle_bin WHERE node_id = ?1`).bind(nodeId),
  );
  return row === null ? null : toEntry(row);
}

/** Remove an entry for good, with the bytes that go with it (`entryBytes`); false when there was none. */
export async function deleteEntry(db: D1Database, bucket: R2Bucket, id: string): Promise<boolean> {
  const entry = await getEntry(db, id);
  return entry !== null && (await purgeEntry(db, bucket, entry));
}

/** A restore that cannot proceed, with the reason for the person asking. */
export class RestoreBlocked extends Error {}

interface StoredRow {
  table_name: string;
  kind: 'row' | 'unarchive';
  row: string;
}

const KIND_LABELS: Readonly<Record<NodeType, string>> = {
  client: 'client',
  property: 'property',
  room: 'room',
  rack: 'rack',
  item: 'device',
  drop: 'run',
};

async function rowExists(db: D1Database, table: string, id: string): Promise<boolean> {
  const row = await selectOne<{ one: number }>(
    db.prepare(`SELECT 1 AS one FROM "${table}" WHERE id = ?1`).bind(id),
  );
  return row !== null;
}

/** The client and the property at the head of a node's path, which its rows name as well. */
function placeOf(path: readonly PathEntry[]): string {
  return path
    .filter((node) => node.type === 'client' || node.type === 'property')
    .map((node) => node.id)
    .join('/');
}

/**
 * Refuse when the node's old parent is not there to hang it from, or is in
 * another property by now: the rows still name the property and the client
 * they were taken from, so they would come back half in each.
 */
async function assertParentInPlace(db: D1Database, entry: RecycleBinEntry): Promise<void> {
  if (entry.parent === null) {
    return;
  }
  const above = entry.path.slice(0, -1);
  const now = await pathFor(db, entry.parent.type, entry.parent.id);
  if (now !== null && placeOf(now) === placeOf(above)) {
    return;
  }
  if (now !== null) {
    const was = above.findLast((node) => node.type === 'property' || node.type === 'client');
    throw new RestoreBlocked(
      `The ${KIND_LABELS[entry.parent.type]} "${entry.parent.name}" this ${KIND_LABELS[entry.nodeType]} was in has been moved since. Move it back to "${was?.name ?? ''}", restore this, and move it again`,
    );
  }
  const kind = KIND_LABELS[entry.parent.type];
  const binned = await entryForNode(db, entry.parent.id);
  throw new RestoreBlocked(
    binned === null
      ? `The ${kind} "${entry.parent.name}" this ${KIND_LABELS[entry.nodeType]} was in is gone for good, so it cannot go back there`
      : `Restore the ${kind} "${entry.parent.name}" first; this ${KIND_LABELS[entry.nodeType]} was in it`,
  );
}

/**
 * The rows, each after the ones its keys point at: the database takes no row
 * before those. They were taken level by level down the cascade, where a
 * device stands before the rack it is in, as both hang from the property, and
 * before its vendor contact, which no key leads to. No row points back at
 * itself through others, as the schema's keys make no circle.
 */
function parentsFirst<T extends TakenRow>(rows: readonly T[], keys: readonly ForeignKey[]): T[] {
  const byId = new Map(rows.map((entry) => [`${entry.table}:${idOf(entry.row) ?? ''}`, entry]));
  const placed = new Set<T>();
  const ordered: T[] = [];
  const place = (entry: T): void => {
    if (placed.has(entry)) {
      return;
    }
    placed.add(entry);
    for (const key of keys) {
      const value = key.table === entry.table ? entry.row[key.column] : null;
      const parent = typeof value === 'string' ? byId.get(`${key.parent}:${value}`) : undefined;
      if (parent !== undefined) {
        place(parent);
      }
    }
    ordered.push(entry);
  };
  for (const entry of rows) {
    place(entry);
  }
  return ordered;
}

function whatOf(table: string): string {
  return WHAT_OF_TABLE[table] ?? table.replaceAll('_', ' ');
}

/** A row a restore put back, by table, for the rules that judge it once it is there. */
export interface RestoredRow {
  readonly table: string;
  readonly id: string;
}

/**
 * Put an entry back: its rows, each after the ones it points at, in one batch with
 * the entry's own removal, leaving out (and counting) any row whose foreign key
 * points at something no longer there or whose unique place a live row has
 * since taken; then the photos and files it archived are made current again. A
 * client comes back into the organization the entry was made in
 * (`organizationId`, which the tenant guard has checked is the request's): an
 * entry made before 0107 kept the row without one.
 */
export async function restoreEntry(
  db: D1Database,
  organizationId: string,
  entry: RecycleBinEntry,
): Promise<{ restored: number; leftOut: RestoreLeftOut[]; rowsBack: RestoredRow[] }> {
  await assertParentInPlace(db, entry);
  const stored = await selectAll<StoredRow>(
    db
      .prepare(
        'SELECT table_name, kind, row FROM recycle_bin_rows WHERE bin_id = ?1 ORDER BY position',
      )
      .bind(entry.id),
  );
  // An entry made before a table was left out of the walk may still hold its rows.
  const rows = stored
    .filter((row) => !OUTSIDE_THE_WALK.has(row.table_name))
    .map((row) => ({
      table: row.table_name,
      kind: row.kind,
      row: z.parse(z.record(z.string(), z.unknown()), JSON.parse(row.row)),
    }));
  const keys = await foreignKeys(db);
  const coming = new Set<string>();
  for (const { kind, row } of rows) {
    const id = idOf(row);
    if (kind === 'row' && id !== null) {
      coming.add(id);
    }
  }
  const goingBack = parentsFirst(
    rows.filter(({ kind, table }) => kind === 'row' && table !== RELATIONSHIPS_TABLE),
    keys,
  );
  const skipped = new Set<string>();
  const present = new Map<string, boolean>();
  const leftOut = new Map<string, number>();
  const statements: D1PreparedStatement[] = [];
  /** The rows under the node the batch inserts, by table, to look for once it has run. */
  const inserted = new Map<string, string[]>();
  let root: RestoredRow | null = null;
  for (const { table, row } of goingBack) {
    let holds = true;
    // The row as it goes back: a reference the database itself would have
    // emptied is emptied here too, so `row` stays the row as it was taken.
    const restored: Row =
      table === 'clients' ? { ...row, organization_id: organizationId } : { ...row };
    for (const key of keys.filter((entry) => entry.table === table)) {
      const value = row[key.column];
      if (typeof value !== 'string' || (coming.has(value) && !skipped.has(value))) {
        continue;
      }
      const at = `${key.parent}:${value}`;
      if (!present.has(at)) {
        present.set(at, !skipped.has(value) && (await rowExists(db, key.parent, value)));
      }
      if (present.get(at) !== true) {
        // An ON DELETE SET NULL key whose target went while the row sat in the
        // bin is the case the live table handles by emptying the column — a
        // device's stock place or vendor contact removed after the device was
        // deleted. The row comes back with that column empty rather than being
        // left out over a reference the database itself does not insist on.
        if (key.onDelete === 'SET NULL') {
          restored[key.column] = null;
          continue;
        }
        holds = false;
        break;
      }
    }
    if (!holds) {
      leftOut.set(table, (leftOut.get(table) ?? 0) + 1);
      const id = idOf(row);
      if (id !== null) {
        skipped.add(id);
      }
      continue;
    }
    // The node itself goes back with a plain INSERT, so a place it cannot
    // take (a short ID given out again since) refuses the restore as it
    // always has. Everything under it goes back with INSERT OR IGNORE: a row
    // whose unique place a live row has since taken — a port another link
    // holds, an outlet fed to another device — is skipped by the database
    // rather than failing the batch, and is found missing and counted below.
    const isRoot = idOf(row) === entry.nodeId;
    const columns = Object.keys(restored);
    statements.push(
      db
        .prepare(
          `INSERT${isRoot ? '' : ' OR IGNORE'} INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')})
           VALUES (${columns.map((_column, index) => `?${String(index + 1)}`).join(', ')})`,
        )
        .bind(...columns.map((column) => restored[column] ?? null)),
    );
    const backId = idOf(restored);
    if (backId === null) {
      continue;
    }
    if (isRoot) {
      root = { table, id: backId };
    } else {
      inserted.set(table, [...(inserted.get(table) ?? []), backId]);
    }
  }
  statements.push(db.prepare('DELETE FROM recycle_bin WHERE id = ?1').bind(entry.id));
  await db.batch(statements);
  const rowsBack: RestoredRow[] = root === null ? [] : [root];
  let ignored = 0;
  for (const [table, ids] of inserted) {
    const found = await selectAll<{ id: string }>(
      db.prepare(`SELECT id FROM "${table}" WHERE id ${within(1)}`).bind(JSON.stringify(ids)),
    );
    const back = new Set(found.map((row) => row.id));
    for (const id of ids) {
      if (back.has(id)) {
        rowsBack.push({ table, id });
      } else {
        leftOut.set(table, (leftOut.get(table) ?? 0) + 1);
        ignored += 1;
      }
    }
  }
  for (const { table, kind, row } of rows) {
    const id = idOf(row);
    if (kind !== 'unarchive' || id === null) {
      continue;
    }
    await (table === 'photos' ? restorePhoto(db, id) : restoreAttachment(db, id));
  }
  // Last, as a file can be one of its ends and is only now current again.
  const relationships = rows
    .filter(({ table }) => table === RELATIONSHIPS_TABLE)
    .map(({ row }) => row);
  const related =
    relationships.length === 0 ? 0 : await restoreRelationships(db, entry.clientId, relationships);
  if (related < relationships.length) {
    leftOut.set(RELATIONSHIPS_TABLE, relationships.length - related);
  }
  return {
    restored: statements.length - 1 - ignored + related,
    leftOut: [...leftOut].map(([table, count]) => ({ what: whatOf(table), count })),
    rowsBack,
  };
}

/**
 * How many properties restoring an entry would bring back: the property itself,
 * or a client's properties (the plan's cap on properties is held at restore as
 * at creation).
 */
export async function entryPropertyCount(db: D1Database, binId: string): Promise<number> {
  const row = await selectOne<{ n: number }>(
    db
      .prepare(
        "SELECT count(*) AS n FROM recycle_bin_rows WHERE bin_id = ?1 AND table_name = 'properties' AND kind = 'row'",
      )
      .bind(binId),
  );
  return row?.n ?? 0;
}
