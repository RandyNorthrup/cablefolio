// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { itemTypeSchema } from '../../shared/item-types.ts';
import {
  type StockItem,
  type StockPlace,
  type StockPlaceInput,
  type StockPlacePatch,
  stockPlaceKindSchema,
} from '../../shared/schemas/stock-place.ts';
import { newId } from './ids.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type { Prepare } from './scope.ts';

// The account's stock places and what is sitting in each: the warehouse, the
// vans, the office shelf. A place belongs to the account and to no client, so
// there is no scope column here and no parent to sort within;
// `items.stock_place_id` points at it ON DELETE SET NULL, so removing a van
// loosens the devices that were in it rather than taking them with it.

interface StockPlaceRow {
  id: string;
  name: string;
  kind: string;
  notes: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS = 'id, name, kind, notes, sort_order, created_at, updated_at';
const ORDER = 'ORDER BY sort_order, name COLLATE NOCASE, id';
const PATCH_COLUMNS = {
  name: 'name',
  kind: 'kind',
  notes: 'notes',
} as const;

function toPlace(row: StockPlaceRow): StockPlace {
  return {
    id: row.id,
    name: row.name,
    kind: z.parse(stockPlaceKindSchema, row.kind),
    notes: row.notes,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every place of the organization (0107), in the order the list shows them. */
export async function listStockPlaces(
  db: D1Database,
  organizationId: string,
): Promise<StockPlace[]> {
  const rows = await selectAll<StockPlaceRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM stock_places WHERE organization_id = ?1 ${ORDER}`)
      .bind(organizationId),
  );
  return rows.map((row) => toPlace(row));
}

/** One of the organization's places; null for another organization's, as for one that is not there. */
export async function getStockPlace(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<StockPlace | null> {
  const row = await selectOne<StockPlaceRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM stock_places WHERE id = ?1 AND organization_id = ?2`)
      .bind(id, organizationId),
  );
  return row === null ? null : toPlace(row);
}

/** Whether a place holds this id in any organization: a replayed create must not take another's id. */
export async function stockPlaceIdTaken(db: D1Database, id: string): Promise<boolean> {
  return (
    (await selectOne(db.prepare('SELECT 1 FROM stock_places WHERE id = ?1').bind(id))) !== null
  );
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createStockPlace(
  db: D1Database,
  organizationId: string,
  input: StockPlaceInput,
  id: string = newId(),
): Promise<StockPlace> {
  const now = nowIso();
  // The places are the organization's own, so they are counted within it.
  const sortOrder = await nextSortOrder(db, 'stock_places', 'organization_id', organizationId);
  await db
    .prepare(
      `INSERT INTO stock_places (${COLUMNS}, organization_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)`,
    )
    .bind(id, input.name, input.kind, input.notes, sortOrder, now, organizationId)
    .run();
  return { id, ...input, sortOrder, createdAt: now, updatedAt: now };
}

/**
 * Apply a patch to one of the organization's places; null when it has no such
 * place, or no row matched, which `ifMatch` makes mean "stale".
 */
export async function updateStockPlace(
  db: D1Database,
  organizationId: string,
  id: string,
  patch: StockPlacePatch,
  ifMatch: string | null = null,
): Promise<StockPlace | null> {
  if ((await getStockPlace(db, organizationId, id)) === null) {
    return null;
  }
  return (await updateRow(db, 'stock_places', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getStockPlace(db, organizationId, id)
    : null;
}

/** Remove one of the organization's places; the row as it was, or null when it had none. */
export async function deleteStockPlace(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<StockPlace | null> {
  const place = await getStockPlace(db, organizationId, id);
  if (place === null) {
    return null;
  }
  await db
    .prepare('DELETE FROM stock_places WHERE id = ?1 AND organization_id = ?2')
    .bind(id, organizationId)
    .run();
  return place;
}

interface StockItemRow {
  id: string;
  name: string;
  identifier: string;
  type: string;
  stock_place_id: string;
  client_id: string;
  client_name: string;
  property_id: string;
  property_name: string;
}

/**
 * Every device sitting in a stock place, with the client and property it
 * belongs to — a device in the warehouse is still recorded against the site
 * it is destined for, and the Stock page names both on its row.
 *
 * Read through the caller's `prepare`, so the organization's devices alone are
 * read, and a limited account sees only its own client's: the CTE narrows
 * `items`, `properties`, and `clients`, while `stock_places` is narrowed to the
 * organization only, since a place belongs to no client. The places themselves
 * are read by `listStockPlaces` for the same reason.
 */
export async function listItemsInStock(prepare: Prepare): Promise<StockItem[]> {
  const rows = await selectAll<StockItemRow>(
    prepare(
      `SELECT i.id, i.name, i.identifier, i.type, i.stock_place_id,
              p.id AS property_id, p.name AS property_name,
              c.id AS client_id, c.name AS client_name
         FROM items i
         JOIN properties p ON p.id = i.property_id
         JOIN clients c ON c.id = p.client_id
        WHERE i.stock_place_id IS NOT NULL
        ORDER BY lower(i.name), i.id`,
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    identifier: row.identifier,
    type: z.parse(itemTypeSchema, row.type),
    stockPlaceId: row.stock_place_id,
    clientId: row.client_id,
    clientName: row.client_name,
    propertyId: row.property_id,
    propertyName: row.property_name,
  }));
}
