// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { CABLE_TYPE_LABELS, TERMINATION_TYPE_LABELS } from '../../shared/cable.ts';
import { type ClientIndex, indexClient } from '../../shared/connections.ts';
import { type CsvCell, csvFile } from '../../shared/csv.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { LABEL_PATH_SEPARATOR, labelRows } from '../../shared/labels.ts';
import { tagHref } from '../../shared/navigation.ts';
import { buildPanelSchedule, describePanelEnd } from '../../shared/panel-schedule.ts';
import {
  type ReportScope,
  safeFileName,
  TABLE_FORMATS,
  TABLE_HEADERS,
  type TableFormat,
} from '../../shared/report.ts';
import { describeExtraMacs } from '../../shared/schemas/item.ts';
import { walkRooms } from '../../shared/tree.ts';
import { PORT_STATE_LABELS } from '../../shared/wiring-colors.ts';
import { listConnectionsByClient } from '../db/connections.ts';
import { listItemsByProperty } from '../db/items.ts';
import { getProperty } from '../db/properties.ts';
import { clientTree } from '../db/tree.ts';
import { notFound } from '../http/errors.ts';
import { chosenColumns } from '../http/table-columns.ts';
import { XLSX_CONTENT_TYPE, xlsxWorkbook } from '../office/xlsx.ts';
import { scopeAndId } from './reports.ts';
import type { DropOrigin } from '../../shared/schemas/cable-drop.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { ClientTree, PropertyTree } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Table downloads, for spreadsheets and label tools, each as CSV or as an Excel
// workbook with the same rows:
//   GET /api/{clients|properties}/:id/equipment.{csv|xlsx}  every item, rack parts too
//   GET /api/properties/:id/drops.{csv|xlsx}                the cable schedule
//   GET /api/properties/:id/panels.{csv|xlsx}               the patch schedule
//   GET /api/properties/:id/labels.{csv|xlsx}               the labels page's rows, with each node's URL
// CSV cells are written by worker/csv.ts (RFC 4180, formula-safe) after a
// byte-order mark so Excel reads the UTF-8 (the › in a path); the workbook by
// worker/office/xlsx.ts, where text is text whatever it starts with. Every
// route takes `?columns=a,b` to pick and order its columns; the headers live in
// shared/report.ts so the app can offer them.

export const csvRoutes = new Hono<AppEnv>();

interface Scoped {
  readonly tree: ClientTree;
  readonly properties: readonly PropertyTree[];
  /** "Client" or "Client — Property", for the file name. */
  readonly title: string;
}

/** The client's tree narrowed to the scope, or null when the node does not exist. */
async function loadScope(db: D1Database, scope: ReportScope, id: string): Promise<Scoped | null> {
  const property = scope === 'property' ? await getProperty(db, id) : null;
  if (scope === 'property' && property === null) {
    return null;
  }
  const tree = await clientTree(db, property === null ? id : property.clientId);
  if (tree === null) {
    return null;
  }
  const properties =
    property === null
      ? tree.properties
      : tree.properties.filter((entry) => entry.property.id === id);
  const scoped = properties[0];
  const title =
    property === null || scoped === undefined
      ? tree.client.name
      : `${tree.client.name} — ${scoped.property.name}`;
  return { tree, properties, title };
}

async function scopeOf(c: Context<AppEnv>, scope: ReportScope, id: string): Promise<Scoped> {
  const scoped = await loadScope(c.env.DB, scope, id);
  if (scoped === null) {
    throw notFound(scope === 'client' ? 'Client' : 'Property');
  }
  return scoped;
}

/** The property of a `/properties/:id/…` route. */
async function propertyScope(c: Context<AppEnv>): Promise<Scoped> {
  return await scopeOf(c, 'property', c.req.param('id') ?? '');
}

/**
 * A CSV download named `fileName`: RFC 4180, formula-safe, after a byte-order
 * mark (worker/csv.ts). The table downloads here, the audit log's, and the
 * credential exposure report all answer through it.
 */
export function csvResponse(
  c: Context<AppEnv>,
  fileName: string,
  header: readonly string[],
  rows: readonly (readonly CsvCell[])[],
): Response {
  c.header('Content-Disposition', `attachment; filename="${fileName}"`);
  c.header('Content-Type', 'text/csv; charset=utf-8');
  return c.body(csvFile(header, rows));
}

/** A table as the format the route's extension asks for, named for the scope. */
function tableResponse(
  c: Context<AppEnv>,
  title: string,
  what: string,
  format: TableFormat,
  header: readonly string[],
  rows: readonly (readonly CsvCell[])[],
): Response {
  const fileName = `${safeFileName(title, what)}-${what}.${format}`;
  if (format === 'xlsx') {
    c.header('Content-Disposition', `attachment; filename="${fileName}"`);
    c.header('Content-Type', XLSX_CONTENT_TYPE);
    return c.body(xlsxWorkbook([{ name: what, header, rows }]).buffer);
  }
  return csvResponse(c, fileName, header, rows);
}

/** Register a table under both extensions; `build` makes the rows once per request. */
function table(
  path: string,
  build: (c: Context<AppEnv>) => Promise<{
    readonly title: string;
    readonly what: string;
    readonly header: readonly string[];
    readonly rows: readonly (readonly CsvCell[])[];
  }>,
): void {
  for (const format of TABLE_FORMATS) {
    csvRoutes.get(`${path}.${format}`, async (c) => {
      const built = await build(c);
      const picked = chosenColumns(c, built.header, built.rows);
      return tableResponse(c, built.title, built.what, format, picked.header, picked.rows);
    });
  }
}

/** Where each room and rack of a property is, as words, by id. */
export function placesOf(property: PropertyTree): {
  rooms: Map<string, string>;
  racks: Map<string, { name: string; room: string }>;
} {
  const rooms = new Map<string, string>();
  const racks = new Map<string, { name: string; room: string }>();
  walkRooms(property.rooms, property.property.id, (room, context) => {
    const here = context.path.join(LABEL_PATH_SEPARATOR);
    rooms.set(room.room.id, here);
    for (const rack of room.racks) {
      racks.set(rack.rack.id, { name: rack.rack.name, room: here });
    }
  });
  return { rooms, racks };
}

function equipmentRow(
  property: PropertyTree,
  places: ReturnType<typeof placesOf>,
  item: Item,
): CsvCell[] {
  const rack = item.rackId === null ? null : (places.racks.get(item.rackId) ?? null);
  const room = rack === null ? (places.rooms.get(item.roomId ?? '') ?? '') : rack.room;
  return [
    property.property.name,
    ITEM_TYPE_DEFINITIONS[item.type].label,
    item.name,
    item.make,
    item.model,
    item.serial,
    item.ipAddress,
    item.macAddress,
    describeExtraMacs(item.extraMacs),
    item.firmware,
    room,
    rack === null ? '' : rack.name,
    item.identifier,
  ];
}

/** Every device of the property that stands in a room or a rack, in tree order: rooms, then their racks. */
export function placedItems(property: PropertyTree): Item[] {
  const ordered: Item[] = [];
  walkRooms(property.rooms, property.property.id, (room) => {
    ordered.push(...room.items);
    for (const rack of room.racks) {
      ordered.push(...rack.items);
    }
  });
  return ordered;
}

/**
 * The equipment of a client's copy (the handover pack, an audit snapshot): what
 * is installed. A device in no room is the team's own inventory, which the
 * client's report leaves out too.
 */
export function placedEquipmentRows(property: PropertyTree): CsvCell[][] {
  const places = placesOf(property);
  return placedItems(property).map((item) => equipmentRow(property, places, item));
}

/** Every item of the property in tree order (rooms, then racks), then the unplaced ones. */
export async function equipmentRows(db: D1Database, property: PropertyTree): Promise<CsvCell[][]> {
  const places = placesOf(property);
  const placed = new Set(placedItems(property).map((item) => item.id));
  const inventory = await listItemsByProperty(db, property.property.id);
  const unplaced = inventory.filter((item) => !placed.has(item.id));
  return [
    ...placedEquipmentRows(property),
    ...unplaced.map((item) => equipmentRow(property, places, item)),
  ];
}

/** "Panel A", or what a run's free text says when it comes from nowhere in particular. */
export function endName(index: ClientIndex, origin: DropOrigin | null, fallback: string): string {
  if (origin === null) {
    return fallback;
  }
  const name =
    origin.type === 'item'
      ? index.items.get(origin.id)?.name
      : origin.type === 'rack'
        ? index.rackNames.get(origin.id)
        : index.roomNames.get(origin.id);
  return name ?? 'a removed node';
}

export function scheduleRows(tree: ClientTree, property: PropertyTree): CsvCell[][] {
  const index = indexClient(tree);
  const places = placesOf(property);
  const rows: CsvCell[][] = [];
  walkRooms(property.rooms, property.property.id, (room) => {
    for (const drop of room.drops) {
      const to = endName(index, drop.toNode, '');
      const toPort = drop.toNode?.port ?? null;
      rows.push([
        drop.label,
        places.rooms.get(room.room.id) ?? '',
        endName(index, drop.fromNode, drop.fromLocationText),
        toPort === null ? to : `${to} port ${String(toPort)}`,
        drop.fromNode?.port ?? null,
        CABLE_TYPE_LABELS[drop.cableType],
        TERMINATION_TYPE_LABELS[drop.terminationType],
        drop.lengthValue,
        drop.lengthValue === null ? '' : drop.lengthUnit,
        drop.color ?? '',
        drop.status,
        drop.identifier,
      ]);
    }
  });
  return rows;
}

table('/:kind{clients|properties}/:id/equipment', async (c) => {
  const { scope, id } = scopeAndId(c);
  const scoped = await scopeOf(c, scope, id);
  const rows: CsvCell[][] = [];
  for (const property of scoped.properties) {
    rows.push(...(await equipmentRows(c.env.DB, property)));
  }
  return { title: scoped.title, what: 'equipment', header: TABLE_HEADERS.equipment, rows };
});

table('/properties/:id/drops', async (c) => {
  const scoped = await propertyScope(c);
  const rows = scoped.properties.flatMap((property) => scheduleRows(scoped.tree, property));
  return { title: scoped.title, what: 'schedule', header: TABLE_HEADERS.drops, rows };
});

/** Every patch-panel row of a property, shared with the handover pack. */
export function panelScheduleRows(
  tree: ClientTree,
  connections: Awaited<ReturnType<typeof listConnectionsByClient>>,
  propertyId: string,
): CsvCell[][] {
  const rows: CsvCell[][] = [];
  for (const entry of buildPanelSchedule(tree, connections, propertyId)) {
    for (const row of entry.rows) {
      rows.push([
        entry.panel.name,
        entry.place,
        // The number the panel's own layout shows, with any breakout leg; a
        // flat panel numbered from 1 still reads "3".
        row.label,
        PORT_STATE_LABELS[row.state],
        describePanelEnd(row.rear),
        describePanelEnd(row.front),
        row.cableTypeLabel,
        row.test,
      ]);
    }
  }
  return rows;
}

table('/properties/:id/panels', async (c) => {
  const scoped = await propertyScope(c);
  const connections = await listConnectionsByClient(c.env.DB, scoped.tree.client.id);
  const rows = scoped.properties.flatMap((property) =>
    panelScheduleRows(scoped.tree, connections, property.property.id),
  );
  return { title: scoped.title, what: 'panels', header: TABLE_HEADERS.panels, rows };
});

table('/properties/:id/labels', async (c) => {
  const scoped = await propertyScope(c);
  const origin = new URL(c.req.url).origin;
  const rows = scoped.properties
    .flatMap((property) => labelRows(property))
    .map((row): CsvCell[] => [
      row.kind,
      row.name,
      row.type,
      row.path,
      `${origin}${tagHref(row.nodeType, row.id)}`,
    ]);
  return { title: scoped.title, what: 'labels', header: TABLE_HEADERS.labels, rows };
});
