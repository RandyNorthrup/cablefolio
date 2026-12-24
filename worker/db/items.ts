// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { extrasSchema, itemTypeSchema } from '../../shared/item-types.ts';
import {
  extraMacSchema,
  itemFaceSchema,
  itemPurchase,
  itemStatusSchema,
} from '../../shared/schemas/item.ts';
import { organizationOfItem, organizationOfProperty } from './clients.ts';
import { validateItemCustomValues } from './custom-types.ts';
import { newId } from './ids.ts';
import { savedIdentifier } from './naming-schemes.ts';
import { nextSortOrder, patchRow, selectAll, selectOne, within } from './sql.ts';
import { nowIso } from './time.ts';
import type { Item, ItemInput, ItemPatch } from '../../shared/schemas/item.ts';
import type { Prepare } from './scope.ts';

interface ItemRow {
  id: string;
  room_id: string | null;
  rack_id: string | null;
  type: string;
  name: string;
  identifier: string;
  make: string;
  model: string;
  serial: string;
  ip_address: string;
  mac_address: string;
  extra_macs: string;
  firmware: string;
  location_note: string;
  status: string;
  purchased_on: string | null;
  installed_on: string | null;
  warranty_ends: string | null;
  support_ends: string | null;
  supplier: string;
  order_ref: string;
  operation_start: string | null;
  decommissioned_on: string | null;
  cost_cents: number | null;
  po_number: string;
  supplier_contact_id: string | null;
  stock_place_id: string | null;
  details: string;
  extras: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  verified_at: string | null;
  verified_by: string;
  parent_item_id: string | null;
  port_parent_item_id: string | null;
  port_parent_port: number | null;
  units: number | null;
  face: string;
  full_depth: number;
}

/**
 * Where an item lives: a room, a rack (optionally inside a shelf or drawer
 * there), or a property's inventory when it is not placed anywhere yet.
 */
export type ItemContainer =
  | { readonly roomId: string }
  | { readonly rackId: string; readonly parentItemId?: string | null | undefined }
  | { readonly propertyId: string };

const COLUMNS =
  'id, room_id, rack_id, type, name, identifier, make, model, serial, ip_address, mac_address, extra_macs, firmware, location_note, status, purchased_on, installed_on, warranty_ends, support_ends, supplier, order_ref, operation_start, decommissioned_on, cost_cents, po_number, supplier_contact_id, stock_place_id, details, extras, sort_order, created_at, updated_at, parent_item_id, port_parent_item_id, port_parent_port, units, face, full_depth, verified_at, verified_by';
const ORDER = 'ORDER BY sort_order, name COLLATE NOCASE';
/** The patch fields kept as JSON text. */
const JSON_FIELDS = ['details', 'extras', 'extraMacs'];
const PATCH_COLUMNS = {
  type: 'type',
  name: 'name',
  identifier: 'identifier',
  make: 'make',
  model: 'model',
  serial: 'serial',
  ipAddress: 'ip_address',
  macAddress: 'mac_address',
  extraMacs: 'extra_macs',
  firmware: 'firmware',
  locationNote: 'location_note',
  status: 'status',
  purchasedOn: 'purchased_on',
  installedOn: 'installed_on',
  warrantyEnds: 'warranty_ends',
  supportEnds: 'support_ends',
  supplier: 'supplier',
  orderRef: 'order_ref',
  operationStart: 'operation_start',
  decommissionedOn: 'decommissioned_on',
  costCents: 'cost_cents',
  poNumber: 'po_number',
  supplierContactId: 'supplier_contact_id',
  details: 'details',
  extras: 'extras',
  units: 'units',
  parentItemId: 'parent_item_id',
  portParentItemId: 'port_parent_item_id',
  portParentPort: 'port_parent_port',
  face: 'face',
  fullDepth: 'full_depth',
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Stored JSON is trusted structurally (json_valid) but re-checked in shape. */
export function parseDetails(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) {
    throw new TypeError('Stored item details are not an object');
  }
  return parsed;
}

function toItem(row: ItemRow): Item {
  return {
    id: row.id,
    roomId: row.room_id,
    rackId: row.rack_id,
    type: z.parse(itemTypeSchema, row.type),
    name: row.name,
    identifier: row.identifier,
    make: row.make,
    model: row.model,
    serial: row.serial,
    ipAddress: row.ip_address,
    macAddress: row.mac_address,
    extraMacs: z.parse(z.array(extraMacSchema), JSON.parse(row.extra_macs)),
    firmware: row.firmware,
    locationNote: row.location_note,
    status: z.parse(itemStatusSchema, row.status),
    purchasedOn: row.purchased_on,
    installedOn: row.installed_on,
    warrantyEnds: row.warranty_ends,
    supportEnds: row.support_ends,
    supplier: row.supplier,
    orderRef: row.order_ref,
    operationStart: row.operation_start,
    decommissionedOn: row.decommissioned_on,
    costCents: row.cost_cents,
    poNumber: row.po_number,
    supplierContactId: row.supplier_contact_id,
    stockPlaceId: row.stock_place_id,
    details: parseDetails(row.details),
    extras: z.parse(extrasSchema, JSON.parse(row.extras)),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedAt: row.verified_at,
    verifiedBy: row.verified_by,
    parentItemId: row.parent_item_id,
    portParentItemId: row.port_parent_item_id,
    portParentPort: row.port_parent_port,
    units: row.units,
    face: z.parse(itemFaceSchema, row.face),
    fullDepth: row.full_depth !== 0,
  };
}

export async function listItemsByRoom(db: D1Database, roomId: string): Promise<Item[]> {
  const rows = await selectAll<ItemRow>(
    db.prepare(`SELECT ${COLUMNS} FROM items WHERE room_id = ?1 ${ORDER}`).bind(roomId),
  );
  return rows.map((row) => toItem(row));
}

export async function listItemsByRack(db: D1Database, rackId: string): Promise<Item[]> {
  const rows = await selectAll<ItemRow>(
    db.prepare(`SELECT ${COLUMNS} FROM items WHERE rack_id = ?1 ${ORDER}`).bind(rackId),
  );
  return rows.map((row) => toItem(row));
}

/**
 * Everything mounted in any of these racks, in one read. The racks list works
 * out how full each rack is from the same `rackLayout` the elevation draws
 * with, so it needs the items themselves rather than a count SQL would have to
 * invent its own rules for.
 */
export async function listItemsInRacks(
  db: D1Database,
  rackIds: readonly string[],
): Promise<Item[]> {
  const rows = await selectAll<ItemRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM items WHERE rack_id ${within(1)} ${ORDER}`)
      .bind(JSON.stringify(rackIds)),
  );
  return rows.map((row) => toItem(row));
}

export async function listItemsByClient(db: D1Database, clientId: string): Promise<Item[]> {
  const rows = await selectAll<ItemRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM items
         WHERE room_id IN (SELECT id FROM rooms WHERE property_id IN (SELECT id FROM properties WHERE client_id = ?1))
            OR rack_id IN (SELECT id FROM racks WHERE room_id IN (SELECT id FROM rooms WHERE property_id IN (SELECT id FROM properties WHERE client_id = ?1)))
         ${ORDER}`,
      )
      .bind(clientId),
  );
  return rows.map((row) => toItem(row));
}

/** Every item of a property — its inventory — placed or not, for the inventory list. */
export async function listItemsByProperty(db: D1Database, propertyId: string): Promise<Item[]> {
  const rows = await selectAll<ItemRow>(
    db.prepare(`SELECT ${COLUMNS} FROM items WHERE property_id = ?1 ${ORDER}`).bind(propertyId),
  );
  return rows.map((row) => toItem(row));
}

export async function getItem(db: D1Database, id: string): Promise<Item | null> {
  const row = await selectOne<ItemRow>(
    db.prepare(`SELECT ${COLUMNS} FROM items WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toItem(row);
}

function containerColumns(container: ItemContainer): {
  roomId: string | null;
  rackId: string | null;
  parentItemId: string | null;
} {
  if ('roomId' in container) {
    return { roomId: container.roomId, rackId: null, parentItemId: null };
  }
  if ('rackId' in container) {
    return { roomId: null, rackId: container.rackId, parentItemId: container.parentItemId ?? null };
  }
  return { roomId: null, rackId: null, parentItemId: null };
}

async function containerSortOrder(db: D1Database, container: ItemContainer): Promise<number> {
  if ('roomId' in container) {
    return await nextSortOrder(db, 'items', 'room_id', container.roomId);
  }
  if ('rackId' in container) {
    return await nextSortOrder(db, 'items', 'rack_id', container.rackId);
  }
  return await nextSortOrder(db, 'items', 'property_id', container.propertyId);
}

/** The property an item's container belongs to; for the required property_id. */
async function containerProperty(db: D1Database, container: ItemContainer): Promise<string | null> {
  if ('propertyId' in container) {
    return container.propertyId;
  }
  const row =
    'roomId' in container
      ? await selectOne<{ property_id: string }>(
          db.prepare('SELECT property_id FROM rooms WHERE id = ?1').bind(container.roomId),
        )
      : await selectOne<{ property_id: string }>(
          db
            .prepare(
              'SELECT r.property_id AS property_id FROM racks k JOIN rooms r ON k.room_id = r.id WHERE k.id = ?1',
            )
            .bind(container.rackId),
        );
  return row?.property_id ?? null;
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createItem(
  db: D1Database,
  container: ItemContainer,
  input: ItemInput,
  id: string = newId(),
): Promise<Item> {
  const propertyId = await containerProperty(db, container);
  // A custom type is one of the organization the device's property belongs to.
  await validateItemCustomValues(
    db,
    propertyId === null ? null : await organizationOfProperty(db, propertyId),
    input.details,
  );
  const purchase = itemPurchase(input);
  // Left out of the input, a device has no MACs beyond its main one.
  const extraMacs = input.extraMacs ?? [];
  const now = nowIso();
  const { roomId, rackId, parentItemId } = containerColumns(container);
  if (propertyId === null) {
    throw new Error('The container does not belong to a property');
  }
  const sortOrder = await containerSortOrder(db, container);
  await db
    .prepare(
      `INSERT INTO items (id, property_id, room_id, rack_id, type, name, make, model, serial, ip_address, mac_address, firmware, location_note, details, extras, sort_order, created_at, updated_at, parent_item_id, units, status, purchased_on, installed_on, warranty_ends, support_ends, supplier, order_ref, face, full_depth, port_parent_item_id, port_parent_port, identifier, operation_start, decommissioned_on, cost_cents, po_number, supplier_contact_id, extra_macs)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37)`,
    )
    .bind(
      id,
      propertyId,
      roomId,
      rackId,
      input.type,
      input.name,
      input.make,
      input.model,
      input.serial,
      input.ipAddress,
      input.macAddress,
      input.firmware,
      input.locationNote,
      JSON.stringify(input.details),
      JSON.stringify(input.extras),
      sortOrder,
      now,
      parentItemId,
      input.units,
      input.status,
      input.purchasedOn,
      input.installedOn,
      input.warrantyEnds,
      input.supportEnds,
      input.supplier,
      input.orderRef,
      input.face,
      input.fullDepth ? 1 : 0,
      input.portParentItemId,
      input.portParentPort,
      input.identifier ?? '',
      purchase.operationStart,
      purchase.decommissionedOn,
      purchase.costCents,
      purchase.poNumber,
      purchase.supplierContactId,
      JSON.stringify(extraMacs),
    )
    .run();
  return {
    id,
    roomId,
    rackId,
    ...input,
    ...purchase,
    extraMacs,
    // A device is added where it is; it goes into stock through its own route,
    // never as part of being created.
    stockPlaceId: null,
    identifier: await savedIdentifier(db, 'items', id),
    parentItemId,
    sortOrder,
    createdAt: now,
    updatedAt: now,
    // A new node has not been seen on an audit walk yet.
    verifiedAt: null,
    verifiedBy: '',
  };
}

/** Apply a patch; null when no row matched, which `ifMatch` makes mean "stale". */
export async function updateItem(
  db: D1Database,
  id: string,
  patch: ItemPatch,
  ifMatch: string | null = null,
): Promise<Item | null> {
  if (patch.details !== undefined) {
    const existing = await getItem(db, id);
    if (existing === null) return null;
    await validateItemCustomValues(
      db,
      await organizationOfItem(db, id),
      patch.details,
      existing.details,
    );
  }
  // `full_depth` is an integer column; a boolean in the patch is stored 0/1.
  const stored: Record<string, unknown> =
    patch.fullDepth === undefined ? { ...patch } : { ...patch, fullDepth: patch.fullDepth ? 1 : 0 };
  return (await patchRow(db, 'items', id, stored, PATCH_COLUMNS, JSON_FIELDS, ifMatch))
    ? await getItem(db, id)
    : null;
}

/**
 * Setting a room or a rack ends a device's time in stock: it is on site now, so
 * the place it was waiting in is cleared. Moving it to a property's inventory
 * leaves the place as it was — the inventory means "not placed at this property
 * yet", which is exactly where a device in the van sits. Written as a CASE over
 * the bound container so the clearing happens in the same statement as the
 * move.
 */
const CLEAR_STOCK_ON_PLACEMENT =
  'stock_place_id = CASE WHEN ?1 IS NULL AND ?2 IS NULL THEN stock_place_id ELSE NULL END';

/**
 * Re-home an item at the end of its new container; null when no row matched,
 * which `ifMatch` makes mean "stale". The move is one statement, so the
 * version check and the write cannot be separated.
 */
export async function moveItem(
  db: D1Database,
  id: string,
  container: ItemContainer,
  ifMatch: string | null = null,
): Promise<Item | null> {
  const { roomId, rackId, parentItemId } = containerColumns(container);
  const sortOrder = await containerSortOrder(db, container);
  const guard = ifMatch === null ? '' : ' AND updated_at = ?7';
  const result = await db
    .prepare(
      `UPDATE items SET room_id = ?1, rack_id = ?2, parent_item_id = ?3, sort_order = ?4, updated_at = ?5, ${CLEAR_STOCK_ON_PLACEMENT} WHERE id = ?6${guard}`,
    )
    .bind(
      roomId,
      rackId,
      parentItemId,
      sortOrder,
      nowIso(),
      id,
      ...(ifMatch === null ? [] : [ifMatch]),
    )
    .run();
  return result.meta.changes > 0 ? await getItem(db, id) : null;
}

/**
 * Put a device into one of the account's stock places, or take it out of stock
 * with `null`. The container is untouched: a device in the warehouse still
 * belongs to the property it is destined for. Null when no row matched, which
 * `ifMatch` makes mean "stale"; one statement, so the version check and the
 * write cannot be separated.
 */
export async function setItemStockPlace(
  db: D1Database,
  id: string,
  stockPlaceId: string | null,
  ifMatch: string | null = null,
): Promise<Item | null> {
  const guard = ifMatch === null ? '' : ' AND updated_at = ?4';
  const result = await db
    .prepare(`UPDATE items SET stock_place_id = ?1, updated_at = ?2 WHERE id = ?3${guard}`)
    .bind(stockPlaceId, nowIso(), id, ...(ifMatch === null ? [] : [ifMatch]))
    .run();
  return result.meta.changes > 0 ? await getItem(db, id) : null;
}

/** Apply a full ordering to a rack's items; ids are positions 0..n-1. */
export async function reorderRackItems(
  db: D1Database,
  rackId: string,
  itemIds: readonly string[],
): Promise<void> {
  const now = nowIso();
  await db.batch(
    itemIds.map((itemId, index) =>
      db
        .prepare('UPDATE items SET sort_order = ?1, updated_at = ?2 WHERE id = ?3 AND rack_id = ?4')
        .bind(index, now, itemId, rackId),
    ),
  );
}

/**
 * Every manufacturer already recorded on one of the organization's devices or
 * presets, deduplicated without regard to case and sorted, for the make field's
 * suggestions. Blank makes are left out. Read through the estate's `prepare`
 * (worker/db/scope.ts), so another organization's makes are never suggested; a
 * limited account's devices are its client's, while the presets are the
 * organization's library.
 */
export async function listDistinctMakes(prepare: Prepare): Promise<string[]> {
  const rows = await selectAll<{ make: string }>(
    prepare(
      `SELECT make FROM (
         SELECT make FROM items WHERE make <> ''
         UNION
         SELECT make FROM item_presets WHERE make <> ''
       )
       GROUP BY lower(make)
       ORDER BY make COLLATE NOCASE`,
    ),
  );
  return rows.map((row) => row.make);
}

/** Names of every item at a property (rooms and racks), optionally minus one item. */
export async function listItemNamesInProperty(
  db: D1Database,
  propertyId: string,
  excludeId?: string,
): Promise<string[]> {
  const rows = await selectAll<{ name: string }>(
    db
      .prepare(
        `SELECT i.name FROM items i
         LEFT JOIN racks k ON k.id = i.rack_id
         JOIN rooms r ON r.id = coalesce(i.room_id, k.room_id)
         WHERE r.property_id = ?1 AND i.id <> ?2`,
      )
      .bind(propertyId, excludeId ?? ''),
  );
  return rows.map((row) => row.name);
}
