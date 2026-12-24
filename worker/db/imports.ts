// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { IMPORT_DETAIL_MAX_LENGTH, IMPORT_LABEL_MAX_LENGTH } from '../../shared/constants.ts';
import {
  type BatchSource,
  batchSourceSchema,
  IMPORT_ROW_ACTIONS,
  IMPORT_ROW_STATES,
  type ImportBatch,
  type ImportBatchCounts,
  type ImportFieldChange,
  importFieldChangeSchema,
  type ImportProvenance,
  type ImportQueueRow,
  type ImportReviewFilter,
  type ImportRowAction,
  type ImportRowKind,
  importRowKindSchema,
  type ImportRowState,
} from '../../shared/schemas/import-batch.ts';
import { newId } from './ids.ts';
import { type ScopeType, subtreeCte, subtreeNodes } from './scope.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// The import review queue (migration 0120): one batch per import and one row
// per row of its file, saying what the import did with it. The records a batch
// made live in their own tables; this repository keeps only where they came
// from and whether a person has decided on them yet. A proposed change to a
// vault entry keeps its sealed value here (`sealed`), never a plaintext, and
// only the decision route that holds the key reads it.
//
// A batch belongs to one organization (0124): every read that finds batches by
// their id or lists them names the organization, so another organization's
// batch is answered as if it were not there. A batch's rows are reached only
// through a batch already found that way.

const actionSchema = z.enum(IMPORT_ROW_ACTIONS);
const stateSchema = z.enum(IMPORT_ROW_STATES);

/** Each kind's table, for "is the record still there". */
const KIND_TABLES: Readonly<Record<ImportRowKind, string>> = {
  client: 'clients',
  property: 'properties',
  room: 'rooms',
  rack: 'racks',
  item: 'items',
  drop: 'cable_drops',
  link: 'connections',
  reading: 'cable_readings',
  contact: 'contacts',
  article: 'articles',
  record: 'records',
  vault: 'client_credentials',
  vlan: 'vlans',
  note: 'notes',
  attachment: 'attachments',
};

/** `EXISTS` of the row's record, written once per kind from the table list above. */
const EXISTS_SQL = `CASE r.kind ${Object.entries(KIND_TABLES)
  .map(
    ([kind, table]) =>
      `WHEN '${kind}' THEN EXISTS (SELECT 1 FROM ${table} t WHERE t.id = r.target_id)`,
  )
  .join(' ')} ELSE 0 END`;

/** A batch as stored. */
export interface BatchRecord {
  readonly id: string;
  readonly clientId: string | null;
  readonly propertyId: string | null;
  readonly source: BatchSource;
  readonly fileName: string;
  readonly asOf: string;
}

interface BatchRow {
  id: string;
  client_id: string | null;
  property_id: string | null;
  source: string;
  file_name: string;
  as_of: string;
  created_at: string;
  created_by_name: string;
  client_name: string | null;
  property_name: string | null;
}

interface CountRow {
  pending: number | null;
  accepted: number | null;
  rejected: number | null;
  same: number | null;
  skipped: number | null;
  changes: number | null;
  total: number | null;
}

const COUNT_COLUMNS = `
  sum(r.state = 'pending') AS pending,
  sum(r.state = 'accepted') AS accepted,
  sum(r.state = 'rejected') AS rejected,
  sum(r.action = 'same') AS same,
  sum(r.action = 'skip') AS skipped,
  sum(r.state = 'pending' AND r.action = 'change') AS changes,
  count(r.id) AS total`;

const BATCH_SELECT = `SELECT b.id, b.client_id, b.property_id, b.source, b.file_name, b.as_of,
    b.created_at, b.created_by_name, c.name AS client_name, p.name AS property_name
  FROM import_batches b
  LEFT JOIN clients c ON c.id = b.client_id
  LEFT JOIN properties p ON p.id = b.property_id`;

function toCounts(row: CountRow | null): ImportBatchCounts {
  return {
    pending: row?.pending ?? 0,
    accepted: row?.accepted ?? 0,
    rejected: row?.rejected ?? 0,
    same: row?.same ?? 0,
    skipped: row?.skipped ?? 0,
    changes: row?.changes ?? 0,
    total: row?.total ?? 0,
  };
}

function toBatch(row: BatchRow, counts: ImportBatchCounts): ImportBatch {
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name ?? '',
    propertyId: row.property_id,
    propertyName: row.property_name ?? '',
    source: z.parse(batchSourceSchema, row.source),
    fileName: row.file_name,
    asOf: row.as_of,
    createdAt: row.created_at,
    createdByName: row.created_by_name,
    counts,
  };
}

export interface NewBatch {
  readonly organizationId: string;
  readonly clientId: string | null;
  readonly propertyId: string | null;
  readonly source: BatchSource;
  readonly fileName: string;
  readonly asOf: string;
  readonly userId: string;
  readonly userName: string;
}

/** Start a batch; its id. */
export async function createBatch(db: D1Database, batch: NewBatch): Promise<string> {
  const id = newId();
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO import_batches (id, client_id, property_id, source, file_name, as_of, created_by, created_by_name, created_at, updated_at, organization_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10)`,
    )
    .bind(
      id,
      batch.clientId,
      batch.propertyId,
      batch.source,
      batch.fileName,
      batch.asOf,
      batch.userId,
      batch.userName,
      now,
      batch.organizationId,
    )
    .run();
  return id;
}

/** One of the organization's batches as stored; null for another organization's, as for none. */
export async function getBatch(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<BatchRecord | null> {
  const row = await selectOne<BatchRow>(
    db
      .prepare(`${BATCH_SELECT} WHERE b.id = ?1 AND b.organization_id = ?2`)
      .bind(id, organizationId),
  );
  return row === null
    ? null
    : {
        id: row.id,
        clientId: row.client_id,
        propertyId: row.property_id,
        source: z.parse(batchSourceSchema, row.source),
        fileName: row.file_name,
        asOf: row.as_of,
      };
}

/** A batch's rows by where they stand; `kind` narrows them to one kind. */
export async function batchCounts(
  db: D1Database,
  id: string,
  kind?: ImportRowKind,
): Promise<ImportBatchCounts> {
  const row = await selectOne<CountRow>(
    kind === undefined
      ? db.prepare(`SELECT ${COUNT_COLUMNS} FROM import_rows r WHERE r.batch_id = ?1`).bind(id)
      : db
          .prepare(
            `SELECT ${COUNT_COLUMNS} FROM import_rows r WHERE r.batch_id = ?1 AND r.kind = ?2`,
          )
          .bind(id, kind),
  );
  return toCounts(row);
}

/** One of the organization's batches as the review shows it, names and counts included; null when there is none. */
export async function batchView(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<ImportBatch | null> {
  const row = await selectOne<BatchRow>(
    db
      .prepare(`${BATCH_SELECT} WHERE b.id = ?1 AND b.organization_id = ?2`)
      .bind(id, organizationId),
  );
  return row === null ? null : toBatch(row, await batchCounts(db, id));
}

/**
 * The organization's newest batches, with their counts: every one of them for
 * an account that reaches every client (`clientId` null), else the one client's
 * alone.
 */
export async function listBatches(
  db: D1Database,
  organizationId: string,
  clientId: string | null,
  limit: number,
): Promise<ImportBatch[]> {
  const where =
    clientId === null
      ? 'WHERE b.organization_id = ?2'
      : 'WHERE b.organization_id = ?2 AND b.client_id = ?3';
  const statement = db.prepare(
    `SELECT b.id, b.client_id, b.property_id, b.source, b.file_name, b.as_of, b.created_at,
       b.created_by_name, c.name AS client_name, p.name AS property_name, ${COUNT_COLUMNS}
     FROM import_batches b
     LEFT JOIN clients c ON c.id = b.client_id
     LEFT JOIN properties p ON p.id = b.property_id
     LEFT JOIN import_rows r ON r.batch_id = b.id
     ${where}
     GROUP BY b.id
     ORDER BY b.created_at DESC, b.id
     LIMIT ?1`,
  );
  const rows = await selectAll<BatchRow & CountRow>(
    clientId === null
      ? statement.bind(limit, organizationId)
      : statement.bind(limit, organizationId, clientId),
  );
  return rows.map((row) => toBatch(row, toCounts(row)));
}

/** A field change as stored: the change the review shows, and the value accepting it sets. */
export interface StoredChange extends ImportFieldChange {
  /** What the record's update is given; absent for a sealed field (the value is in `sealed`). */
  readonly value?: unknown;
}

const storedChangeSchema = z.object({
  ...importFieldChangeSchema.shape,
  value: z.optional(z.unknown()),
});

/** One row to write into a batch. */
export interface NewQueueRow {
  readonly position: number;
  readonly ref: string;
  readonly kind: ImportRowKind;
  readonly action: ImportRowAction;
  readonly targetId: string;
  readonly label: string;
  readonly detail: string;
  readonly changes: readonly StoredChange[];
  readonly sealed: string | null;
}

/** Text cut to a column's bound, so a long name never refuses its row. */
function bounded(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The statement writing one row into a batch, to run in the caller's batch. */
export function insertQueueRow(
  db: D1Database,
  batchId: string,
  row: NewQueueRow,
): D1PreparedStatement {
  const state: ImportRowState =
    row.action === 'create' || row.action === 'change' ? 'pending' : 'none';
  return db
    .prepare(
      `INSERT INTO import_rows (id, batch_id, position, ref, kind, action, state, target_id, label, detail, changes, sealed, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
    )
    .bind(
      newId(),
      batchId,
      row.position,
      row.ref,
      row.kind,
      row.action,
      state,
      row.action === 'skip' ? '' : row.targetId,
      bounded(row.label, IMPORT_LABEL_MAX_LENGTH),
      bounded(row.detail, IMPORT_DETAIL_MAX_LENGTH),
      JSON.stringify(row.changes),
      row.sealed,
      nowIso(),
    );
}

/** Write rows into a batch in one transaction. */
export async function insertQueueRows(
  db: D1Database,
  batchId: string,
  rows: readonly NewQueueRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await db.batch(rows.map((row) => insertQueueRow(db, batchId, row)));
  await touchBatch(db, batchId);
}

async function touchBatch(db: D1Database, batchId: string): Promise<void> {
  await db
    .prepare('UPDATE import_batches SET updated_at = ?2 WHERE id = ?1')
    .bind(batchId, nowIso())
    .run();
}

/** The rows a batch already holds at these positions: a chunk sent twice is answered from them. */
export async function rowsAtPositions(
  db: D1Database,
  batchId: string,
  from: number,
  to: number,
): Promise<{ position: number; action: ImportRowAction; label: string; detail: string }[]> {
  return await selectAll(
    db
      .prepare(
        `SELECT position, action, label, detail FROM import_rows
         WHERE batch_id = ?1 AND position >= ?2 AND position < ?3 ORDER BY position`,
      )
      .bind(batchId, from, to),
  );
}

/** What a ref of the batch names: the row's kind, its record, and what the import did; null when unknown. */
export interface RefTarget {
  readonly kind: ImportRowKind;
  readonly targetId: string;
  readonly action: ImportRowAction;
  readonly label: string;
}

export async function refTarget(
  db: D1Database,
  batchId: string,
  ref: string,
): Promise<RefTarget | null> {
  const row = await selectOne<{ kind: string; target_id: string; action: string; label: string }>(
    db
      .prepare(
        'SELECT kind, target_id, action, label FROM import_rows WHERE batch_id = ?1 AND ref = ?2',
      )
      .bind(batchId, ref),
  );
  return row === null
    ? null
    : {
        kind: z.parse(importRowKindSchema, row.kind),
        targetId: row.target_id,
        action: z.parse(actionSchema, row.action),
        label: row.label,
      };
}

interface QueueDbRow {
  id: string;
  position: number;
  kind: string;
  action: string;
  state: string;
  target_id: string;
  label: string;
  detail: string;
  changes: string;
  decided_at: string | null;
  decided_by_name: string;
  present: number;
}

function parseChanges(text: string): StoredChange[] {
  const parsed = z.safeParse(z.array(storedChangeSchema), JSON.parse(text));
  if (!parsed.success) {
    throw new Error('A queue row holds changes that are not a list of field changes');
  }
  return parsed.data;
}

function toQueueRow(row: QueueDbRow): ImportQueueRow {
  return {
    id: row.id,
    position: row.position,
    kind: z.parse(importRowKindSchema, row.kind),
    action: z.parse(actionSchema, row.action),
    state: z.parse(stateSchema, row.state),
    targetId: row.target_id,
    label: row.label,
    detail: row.detail,
    // The review shows the words; the value accepting it sets stays here.
    changes: parseChanges(row.changes).map(({ key, label, before, after, secret }) => ({
      key,
      label,
      before,
      after,
      secret,
    })),
    exists: row.present === 1,
    decidedAt: row.decided_at,
    decidedByName: row.decided_by_name,
  };
}

const FILTER_WHERE: Readonly<Record<ImportReviewFilter, string>> = {
  pending: "r.state = 'pending'",
  accepted: "r.state = 'accepted'",
  rejected: "r.state = 'rejected'",
  same: "r.action = 'same'",
  skipped: "r.action = 'skip'",
  all: '1 = 1',
};

/** One page of a batch's rows in file order, and how many the filter matches. */
export async function listQueueRows(
  db: D1Database,
  batchId: string,
  filter: ImportReviewFilter,
  offset: number,
  limit: number,
): Promise<{ rows: ImportQueueRow[]; matching: number }> {
  const where = `r.batch_id = ?1 AND ${FILTER_WHERE[filter]}`;
  const [rows, total] = await Promise.all([
    selectAll<QueueDbRow>(
      db
        .prepare(
          `SELECT r.id, r.position, r.kind, r.action, r.state, r.target_id, r.label, r.detail,
             r.changes, r.decided_at, r.decided_by_name, ${EXISTS_SQL} AS present
           FROM import_rows r WHERE ${where} ORDER BY r.position LIMIT ?2 OFFSET ?3`,
        )
        .bind(batchId, limit, offset),
    ),
    selectOne<{ n: number }>(
      db.prepare(`SELECT count(*) AS n FROM import_rows r WHERE ${where}`).bind(batchId),
    ),
  ]);
  const matching = total?.n ?? 0;
  return { rows: rows.map((row) => toQueueRow(row)), matching };
}

/** A pending row with what deciding it needs. */
export interface PendingRow {
  readonly id: string;
  readonly position: number;
  readonly kind: ImportRowKind;
  readonly action: 'create' | 'change';
  readonly targetId: string;
  readonly label: string;
  readonly changes: readonly StoredChange[];
  readonly sealed: string | null;
  /** When the import filed it; null for a row from before migration 0139. */
  readonly createdAt: string | null;
}

interface PendingDbRow {
  id: string;
  position: number;
  kind: string;
  action: string;
  target_id: string;
  label: string;
  changes: string;
  sealed: string | null;
  created_at: string;
}

function toPending(row: PendingDbRow): PendingRow {
  return {
    id: row.id,
    position: row.position,
    kind: z.parse(importRowKindSchema, row.kind),
    action: row.action === 'change' ? 'change' : 'create',
    targetId: row.target_id,
    label: row.label,
    changes: parseChanges(row.changes),
    sealed: row.sealed,
    createdAt: row.created_at === '' ? null : row.created_at,
  };
}

const PENDING_COLUMNS = 'id, position, kind, action, target_id, label, changes, sealed, created_at';

/**
 * Pending rows to decide, in file order: the ones named (those of the batch
 * that are still pending), or the first `limit` of the batch (of one kind,
 * when given). Accepting walks forward, so a parent (a property) is decided
 * before what was filed under it; rejecting walks backward, so what sits
 * under a parent is removed first.
 */
export async function pendingRows(
  db: D1Database,
  batchId: string,
  select: { readonly ids?: readonly string[]; readonly kind?: ImportRowKind },
  limit: number,
  order: 'forward' | 'backward',
): Promise<PendingRow[]> {
  const direction = order === 'forward' ? 'ASC' : 'DESC';
  const conditions = ['batch_id = ?1', "state = 'pending'"];
  const binds: unknown[] = [batchId, limit];
  if (select.ids !== undefined) {
    conditions.push('id IN (SELECT value FROM json_each(?3))');
    binds.push(JSON.stringify(select.ids));
  } else if (select.kind !== undefined) {
    conditions.push('kind = ?3');
    binds.push(select.kind);
  }
  const rows = await selectAll<PendingDbRow>(
    db
      .prepare(
        `SELECT ${PENDING_COLUMNS} FROM import_rows WHERE ${conditions.join(' AND ')}
         ORDER BY position ${direction} LIMIT ?2`,
      )
      .bind(...binds),
  );
  return rows.map((row) => toPending(row));
}

/** Who decided, and when. */
export interface Decider {
  readonly userId: string;
  readonly userName: string;
  readonly at: string;
}

/** The statement settling one row; it touches only a row still pending. */
export function decideRow(
  db: D1Database,
  rowId: string,
  state: 'accepted' | 'rejected',
  by: Decider,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE import_rows SET state = ?2, decided_at = ?3, decided_by = ?4, decided_by_name = ?5
       WHERE id = ?1 AND state = 'pending'`,
    )
    .bind(rowId, state, by.at, by.userId, by.userName);
}

/**
 * Settle as rejected every pending create of the batch whose record is gone:
 * removed with a parent the person rejected, or by hand since. A row whose
 * record no longer exists has nothing left to accept.
 */
export async function rejectOrphans(db: D1Database, batchId: string, by: Decider): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE import_rows AS r SET state = 'rejected', decided_at = ?2, decided_by = ?3, decided_by_name = ?4
       WHERE r.batch_id = ?1 AND r.state = 'pending' AND NOT (${EXISTS_SQL})`,
    )
    .bind(batchId, by.at, by.userId, by.userName)
    .run();
  return result.meta.changes;
}

/** "Not one of this batch's waiting creates": the condition every held-record read below shares. */
const NOT_WAITING = (kind: string, column: string) =>
  `NOT EXISTS (SELECT 1 FROM import_rows w WHERE w.batch_id = ?2 AND w.kind = '${kind}'
     AND w.target_id = ${column} AND w.action = 'create' AND w.state = 'pending')`;

/**
 * What lies under a node besides the records this batch made and is still
 * waiting on: a device added by hand, one a person has verified, a photo.
 * Rejecting a record the import made removes everything under it, so it is
 * refused while this is anything but zero — an import never takes with it
 * what it did not bring. Each kind is its own statement: D1 caps the terms of
 * a compound SELECT.
 */
export async function heldBeyondBatch(
  db: D1Database,
  batchId: string,
  type: ScopeType,
  id: string,
): Promise<number> {
  const cte = subtreeCte(type);
  const nodes = subtreeNodes(type);
  const owned =
    type === 'client' ? 'client_id = ?1' : type === 'property' ? 'property_id = ?1' : '0';
  const reads = [
    `SELECT count(*) AS n FROM property_set WHERE id <> ?1 AND ${NOT_WAITING('property', 'property_set.id')}`,
    `SELECT count(*) AS n FROM room_set WHERE id <> ?1 AND ${NOT_WAITING('room', 'room_set.id')}`,
    `SELECT count(*) AS n FROM rack_set WHERE id <> ?1 AND ${NOT_WAITING('rack', 'rack_set.id')}`,
    `SELECT count(*) AS n FROM item_set WHERE id <> ?1 AND ${NOT_WAITING('item', 'item_set.id')}`,
    `SELECT count(*) AS n FROM items i WHERE i.parent_item_id IN (SELECT id FROM item_set)
       AND ${NOT_WAITING('item', 'i.id')}`,
    `SELECT count(*) AS n FROM cable_drops d WHERE d.room_id IN (SELECT id FROM room_set)
       AND ${NOT_WAITING('drop', 'd.id')}`,
    `SELECT count(*) AS n FROM connections k WHERE (k.a_item_id IN (SELECT id FROM item_set)
       OR k.b_item_id IN (SELECT id FROM item_set)) AND ${NOT_WAITING('link', 'k.id')}`,
    `SELECT count(*) AS n FROM contacts t WHERE ${nodes} AND ${NOT_WAITING('contact', 't.id')}`,
    `SELECT count(*) AS n FROM notes t WHERE ${nodes} AND ${NOT_WAITING('note', 't.id')}`,
    `SELECT count(*) AS n FROM attachments t WHERE ${nodes} AND t.archived_at IS NULL
       AND ${NOT_WAITING('attachment', 't.id')}`,
    `SELECT count(*) AS n FROM photos t WHERE ${nodes} AND t.archived_at IS NULL`,
    `SELECT count(*) AS n FROM articles t WHERE (${owned} OR t.property_id IN (SELECT id FROM property_set))
       AND ${NOT_WAITING('article', 't.id')}`,
    `SELECT count(*) AS n FROM records t WHERE (${owned} OR t.property_id IN (SELECT id FROM property_set))
       AND ${NOT_WAITING('record', 't.id')}`,
    `SELECT count(*) AS n FROM vlans t WHERE (${owned} OR t.property_id IN (SELECT id FROM property_set))
       AND ${NOT_WAITING('vlan', 't.id')}`,
    `SELECT count(*) AS n FROM client_credentials t WHERE ${type === 'client' ? 'client_id = ?1' : '0'}
       AND ${NOT_WAITING('vault', 't.id')}`,
  ];
  const results = await db.batch<{ n: number }>(
    // Every read names the node (?1); all but the photos' also name the batch (?2).
    reads.map((sql) => {
      const statement = db.prepare(`${cte} ${sql}`);
      return sql.includes('?2') ? statement.bind(id, batchId) : statement.bind(id);
    }),
  );
  return results.reduce((sum, result) => sum + (result.results[0]?.n ?? 0), 0);
}

/**
 * The organization's imports that made or propose to change a record, newest
 * first. An account limited to one client (`scoped`) reads them all but may
 * open only the batches of a client.
 */
export async function provenanceOf(
  db: D1Database,
  organizationId: string,
  kind: ImportRowKind,
  targetId: string,
  scoped: boolean,
): Promise<ImportProvenance[]> {
  const rows = await selectAll<{
    batch_id: string;
    row_id: string;
    source: string;
    file_name: string;
    as_of: string;
    action: string;
    state: string;
    client_id: string | null;
  }>(
    db
      .prepare(
        `SELECT b.id AS batch_id, r.id AS row_id, b.source, b.file_name, b.as_of, r.action, r.state,
           b.client_id
         FROM import_rows r JOIN import_batches b ON b.id = r.batch_id
         WHERE r.kind = ?1 AND r.target_id = ?2 AND r.action IN ('create', 'change')
           AND b.organization_id = ?3
         ORDER BY b.created_at DESC, r.id`,
      )
      .bind(kind, targetId, organizationId),
  );
  return rows.map((row) => ({
    batchId: row.batch_id,
    rowId: row.row_id,
    source: z.parse(batchSourceSchema, row.source),
    fileName: row.file_name,
    asOf: row.as_of,
    action: z.parse(actionSchema, row.action),
    state: z.parse(stateSchema, row.state),
    reviewable: !scoped || row.client_id !== null,
  }));
}

/**
 * Every proposed change that holds a sealed value (or one organization's rows),
 * for re-sealing under a new key.
 */
export async function listSealedProposals(
  db: D1Database,
  organizationId?: string,
): Promise<
  {
    readonly id: string;
    readonly organizationId: string;
    readonly targetId: string;
    readonly sealed: string;
  }[]
> {
  const base = `SELECT r.id, b.organization_id, r.target_id, r.sealed
    FROM import_rows r JOIN import_batches b ON b.id = r.batch_id
    WHERE r.sealed IS NOT NULL`;
  const statement =
    organizationId === undefined
      ? db.prepare(`${base} ORDER BY r.id`)
      : db.prepare(`${base} AND b.organization_id = ?1 ORDER BY r.id`).bind(organizationId);
  const rows = await selectAll<{
    id: string;
    organization_id: string;
    target_id: string;
    sealed: string;
  }>(statement);
  return rows.map((row) => ({
    id: row.id,
    organizationId: row.organization_id,
    targetId: row.target_id,
    sealed: row.sealed,
  }));
}

/** Re-seal one proposed change in place, while it still holds `was`. */
export async function replaceSealedProposal(
  db: D1Database,
  id: string,
  was: string,
  sealed: string,
): Promise<void> {
  await db
    .prepare('UPDATE import_rows SET sealed = ?2 WHERE id = ?1 AND sealed = ?3')
    .bind(id, sealed, was)
    .run();
}
