// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  CABLE_TYPE_LABELS,
  DROP_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
} from '../../shared/cable.ts';
import { capacityBand, capacityText } from '../../shared/capacity.ts';
import { templateLabel } from '../../shared/checklists.ts';
import { RACK_KIND_LABELS, RESOURCE_EXPORT_MAX } from '../../shared/constants.ts';
import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { nodeHref, sectionHref, vlanHref } from '../../shared/navigation.ts';
import { poeBudgetWatts, poeWattsUsed, roundWatts } from '../../shared/poe.ts';
import { rackLayout } from '../../shared/rack-layout.ts';
import { ATTACHMENT_KIND_LABELS } from '../../shared/schemas/attachment.ts';
import { nodeTypeSchema } from '../../shared/schemas/common.ts';
import { CONNECTION_MEDIUM_LABELS, LINK_STATUS_LABELS } from '../../shared/schemas/connection.ts';
import {
  effectiveSupportEnd,
  type ModelLifecycle,
  supportEndText,
} from '../../shared/schemas/item-preset.ts';
import {
  describeExtraMacs,
  extraMacSchema,
  ITEM_STATUS_LABELS,
} from '../../shared/schemas/item.ts';
import { PROPERTY_KIND_LABELS } from '../../shared/schemas/property.ts';
import {
  cleanFilters,
  resourceCellText,
  resourceColumns,
  type ResourceRow,
  type ResourceScope,
  type ResourceType,
  type SortDirection,
} from '../../shared/schemas/resources.ts';
import { vlanScopeLabel } from '../../shared/vlan.ts';
import { annotationIndex } from './annotations.ts';
import { archivedIds, listClientsWithSummary } from './clients.ts';
import { listModelLifecycles } from './item-presets.ts';
import { listItemsInRacks, parseDetails } from './items.ts';
import { pathFor } from './paths.ts';
import { getProperty, listAllProperties } from './properties.ts';
import { type EstateScope, type Prepare, scopedPrepare } from './scope.ts';
import { selectAll } from './sql.ts';
import type { Item } from '../../shared/schemas/item.ts';

// Read-only aggregate queries behind the estate-wide "Resources" view
// (worker/routes/resources.ts). The canonical repositories list one type
// scoped to one parent; this module is the cross-cutting read model those do
// not provide — every row of a type across the whole estate, joined to the
// ancestors that name where it sits, turned into the generic
// `ResourceRow` (cells and links) the shared columns describe. It never
// writes; the write repositories stay the one home for each table.

/** A cell straight from D1: text, a number, or absent. */
type RawCell = string | number | null;
type RawRow = Record<string, RawCell>;

/** Characters of an ISO timestamp that make its date ('2026-09-07'). */
const ISO_DATE_LENGTH = 10;

/** One raw column as display text ('' for null). */
function text(row: RawRow, key: string): string {
  const value = row[key];
  return value === null || value === undefined ? '' : String(value);
}

/** The date part of an ISO timestamp ('2026-09-07'), for the compact date columns. */
function day(row: RawRow, key: string): string {
  return text(row, key).slice(0, ISO_DATE_LENGTH);
}

/** A links object with the blank hrefs dropped, so `links` only names cells that link. */
function linksOf(entries: Readonly<Record<string, string | null>>): Record<string, string> {
  const links: Record<string, string> = {};
  for (const [key, href] of Object.entries(entries)) {
    if (href !== null && href !== '') {
      links[key] = href;
    }
  }
  return links;
}

/** nodeHref, or null when the id is missing, so `linksOf` drops it. */
function hrefOr(type: Parameters<typeof nodeHref>[0], id: string): string | null {
  return id === '' ? null : nodeHref(type, id);
}

// Enum → label lookups as Maps keyed by the raw string, so a value the schema
// no longer knows falls back to itself rather than throwing or needing a cast.
const ITEM_TYPE_LABELS = new Map(
  Object.entries(ITEM_TYPE_DEFINITIONS).map(([type, definition]) => [type, definition.label]),
);
const STATUS_LABELS = new Map(Object.entries(ITEM_STATUS_LABELS));
const CABLE_LABELS = new Map(Object.entries(CABLE_TYPE_LABELS));
const TERMINATION_LABELS = new Map(Object.entries(TERMINATION_TYPE_LABELS));
const MEDIUM_LABELS = new Map(Object.entries(CONNECTION_MEDIUM_LABELS));
const LINK_LABELS = new Map(Object.entries(LINK_STATUS_LABELS));
const RUN_LABELS = new Map(Object.entries(DROP_STATUS_LABELS));
const KIND_LABELS = new Map(Object.entries(ATTACHMENT_KIND_LABELS));
const PROPERTY_KINDS = new Map(Object.entries(PROPERTY_KIND_LABELS));
const FILE_TYPE_LABELS = new Map<string, string>([
  ['application/pdf', 'PDF'],
  ['image/jpeg', 'Image'],
  ['image/png', 'Image'],
  ['image/webp', 'Image'],
  ['text/plain', 'Text'],
  ['text/csv', 'CSV'],
  ['application/json', 'JSON'],
  ['application/octet-stream', 'File'],
]);

function labelFrom(map: ReadonlyMap<string, string>, key: string): string {
  return map.get(key) ?? key;
}

/**
 * How the Resources tables order words: blind to case, and reading the digits
 * in a name as the number they are, so "Office run 2" comes before "Office run
 * 10" and an address ending .9 before one ending .10. SQLite's NOCASE and a
 * plain compare go character by character, which put every run ten before its
 * run two.
 */
const NATURAL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * A compare as written, for the columns whose digits are hexadecimal (a MAC
 * address): read as decimal numbers, "…:0A" would sort before "…:09".
 */
const AS_WRITTEN = new Intl.Collator(undefined, { sensitivity: 'base' });

/** The columns `sortResourceRows` compares as written rather than naturally. */
const HEX_COLUMNS: ReadonlySet<string> = new Set(['mac', 'otherMacs']);

// --- The SQL sources: every row of a type across the estate, joined up ------

interface SqlSource {
  /** The SELECT … FROM … JOINs, with no WHERE or ORDER (those are added here). */
  readonly select: string;
  /** SQL expression for the owning client's id, compared to a client scope. */
  readonly clientRef: string;
  /** SQL expression for the owning property's id, or null when the type has none. */
  readonly propertyRef: string | null;
  readonly order: string;
  /**
   * The raw columns the rows are put in natural order by (`NATURAL`), the
   * names `order` sorts by, once the query has run. `order` stays the
   * tiebreak, so rows equal on these keep the database's order. A source
   * whose order is not by name (contacts, by preference) has none.
   */
  readonly natural?: readonly string[] | undefined;
}

/** The types answered by a shared SQL source (the rest reuse a repository or a path walk). */
type SqlSourceKey =
  'rooms' | 'racks' | 'items' | 'runs' | 'links' | 'contacts' | 'vlans' | 'wlans' | 'checklists';

const NAME_ORDER = 'c.name COLLATE NOCASE, p.name COLLATE NOCASE';

const ITEMS_SELECT = `
  SELECT i.id AS id, i.type AS type, i.name AS name, i.make AS make, i.model AS model,
         i.serial AS serial, i.ip_address AS ip, i.mac_address AS mac, i.extra_macs AS other_macs,
         i.status AS status, i.support_ends AS support_ends,
         i.details AS details, i.updated_at AS updated, i.identifier AS identifier,
         rm.id AS room_id, rm.name AS room_name, rk.id AS rack_id, rk.name AS rack_name,
         p.id AS property_id, p.name AS property_name, c.id AS client_id, c.name AS client_name
  FROM items i
  LEFT JOIN racks rk ON rk.id = i.rack_id
  LEFT JOIN rooms rm ON rm.id = coalesce(i.room_id, rk.room_id)
  JOIN properties p ON p.id = i.property_id
  JOIN clients c ON c.id = p.client_id`;

const SOURCES: Readonly<Record<SqlSourceKey, SqlSource>> = {
  rooms: {
    select: `
      SELECT rm.id AS id, rm.name AS name, rm.floor AS floor, rm.updated_at AS updated,
             rm.identifier AS identifier,
             p.id AS property_id, p.name AS property_name, c.id AS client_id, c.name AS client_name
      FROM rooms rm
      JOIN properties p ON p.id = rm.property_id
      JOIN clients c ON c.id = p.client_id`,
    clientRef: 'c.id',
    propertyRef: 'p.id',
    order: `${NAME_ORDER}, rm.name COLLATE NOCASE`,
    natural: ['client_name', 'property_name', 'name'],
  },
  racks: {
    select: `
      SELECT rk.id AS id, rk.name AS name, rk.units AS units, rk.depth AS depth,
             rk.identifier AS identifier,
             rk.mount_type AS mount, rk.kind AS kind, rk.role AS role,
             rk.created_at AS created, rk.updated_at AS updated,
             rm.id AS room_id, rm.name AS room_name,
             p.id AS property_id, p.name AS property_name, c.id AS client_id, c.name AS client_name
      FROM racks rk
      JOIN rooms rm ON rm.id = rk.room_id
      JOIN properties p ON p.id = rm.property_id
      JOIN clients c ON c.id = p.client_id`,
    clientRef: 'c.id',
    propertyRef: 'p.id',
    order: `${NAME_ORDER}, rk.name COLLATE NOCASE`,
    natural: ['client_name', 'property_name', 'name'],
  },
  items: {
    select: ITEMS_SELECT,
    clientRef: 'c.id',
    propertyRef: 'p.id',
    order: `${NAME_ORDER}, i.name COLLATE NOCASE`,
    natural: ['client_name', 'property_name', 'name'],
  },
  runs: {
    select: `
      SELECT d.id AS id, d.label AS label, d.length_value AS length_value,
             d.identifier AS identifier,
             d.length_unit AS length_unit, d.cable_type AS cable_type,
             d.termination_type AS termination_type, d.from_location_text AS from_text,
             d.from_port AS from_port, d.to_port AS to_port, d.status AS status,
             d.updated_at AS updated, fi.name AS from_item, ti.name AS to_item,
             rm.id AS room_id, rm.name AS room_name,
             p.id AS property_id, p.name AS property_name, c.id AS client_id, c.name AS client_name
      FROM cable_drops d
      JOIN rooms rm ON rm.id = d.room_id
      JOIN properties p ON p.id = rm.property_id
      JOIN clients c ON c.id = p.client_id
      LEFT JOIN items fi ON fi.id = d.from_node_id AND d.from_node_type = 'item'
      LEFT JOIN items ti ON ti.id = d.to_node_id AND d.to_node_type = 'item'`,
    clientRef: 'c.id',
    propertyRef: 'p.id',
    order: `${NAME_ORDER}, d.label COLLATE NOCASE`,
    natural: ['client_name', 'property_name', 'label'],
  },
  links: {
    select: `
      SELECT cn.id AS id, cn.a_port AS a_port, cn.b_port AS b_port, cn.medium AS medium,
             cn.link_status AS link_status, a.id AS a_id, a.name AS a_name, b.id AS b_id, b.name AS b_name,
             c.id AS client_id, c.name AS client_name
      FROM connections cn
      JOIN clients c ON c.id = cn.client_id
      LEFT JOIN items a ON a.id = cn.a_item_id
      LEFT JOIN items b ON b.id = cn.b_item_id`,
    clientRef: 'c.id',
    propertyRef: null,
    order: 'c.name COLLATE NOCASE, cn.created_at, cn.id',
    natural: ['client_name'],
  },
  contacts: {
    select: `
      SELECT ct.id AS id, ct.node_type AS node_type, ct.node_id AS node_id, ct.name AS name,
             ct.role AS role, ct.phone AS phone, ct.email AS email,
             cc.id AS direct_client_id, cc.name AS direct_client_name,
             pp.name AS property_name, pc.id AS property_client_id, pc.name AS property_client_name
      FROM contacts ct
      LEFT JOIN clients cc ON ct.node_type = 'client' AND cc.id = ct.node_id
      LEFT JOIN properties pp ON ct.node_type = 'property' AND pp.id = ct.node_id
      LEFT JOIN clients pc ON pc.id = pp.client_id`,
    clientRef: 'coalesce(cc.id, pc.id)',
    propertyRef: 'pp.id',
    order: 'ct.preferred DESC, ct.sort_order, ct.name COLLATE NOCASE',
  },
  vlans: {
    // A client-wide VLAN has no property, so the property is a left join and
    // the client comes off the VLAN's own column.
    select: `
      SELECT v.id AS id, v.tag AS tag, v.name AS name, v.subnet AS subnet, v.gateway AS gateway,
             v.subnet6 AS subnet6, v.purpose AS purpose, v.property_id AS scope,
             p.id AS property_id, p.name AS property_name, c.id AS client_id, c.name AS client_name
      FROM vlans v
      LEFT JOIN properties p ON p.id = v.property_id
      JOIN clients c ON c.id = v.client_id`,
    clientRef: 'c.id',
    propertyRef: 'v.property_id',
    order: `${NAME_ORDER}, v.tag`,
    natural: ['client_name', 'property_name'],
  },
  wlans: {
    // The VLAN a WLAN lands on reads as its own "tag · name", and the count is
    // the access points broadcasting it — the id appears in their details.
    select: `
      SELECT w.id AS id, w.ssid AS ssid, w.band AS band, w.security AS security,
             w.hidden AS hidden,
             (SELECT v.tag || ' · ' || v.name FROM vlans v WHERE v.id = w.vlan_id) AS vlan,
             (SELECT count(*) FROM items i JOIN properties p2 ON p2.id = i.property_id
               WHERE p2.client_id = w.client_id AND i.details LIKE '%' || w.id || '%') AS broadcasts,
             c.id AS client_id, c.name AS client_name
      FROM wlans w
      JOIN clients c ON c.id = w.client_id`,
    clientRef: 'c.id',
    propertyRef: 'NULL',
    order: 'c.name COLLATE NOCASE, w.ssid COLLATE NOCASE',
    natural: ['client_name', 'ssid'],
  },
  checklists: {
    select: `
      SELECT cl.id AS id, cl.name AS name, cl.template_name AS template, cl.created_at AS created,
             (SELECT count(*) FROM checklist_items ci WHERE ci.checklist_id = cl.id) AS total,
             (SELECT count(*) FROM checklist_items ci WHERE ci.checklist_id = cl.id AND ci.done = 1)
               AS done,
             p.id AS property_id, p.name AS property_name, c.id AS client_id, c.name AS client_name
      FROM checklists cl
      JOIN properties p ON p.id = cl.property_id
      JOIN clients c ON c.id = p.client_id`,
    clientRef: 'c.id',
    propertyRef: 'p.id',
    order: `${NAME_ORDER}, cl.created_at`,
    natural: ['client_name', 'property_name'],
  },
};

/**
 * The condition that leaves out rows under an archived client or property, on a
 * source's own client and property columns. A row with no property (a
 * client-wide VLAN) is judged by its client alone.
 */
function liveCondition(source: SqlSource): string {
  const client = `${source.clientRef} IN (SELECT id FROM clients WHERE archived_at IS NULL)`;
  return source.propertyRef === null
    ? client
    : `${client} AND (${source.propertyRef} IS NULL OR ${source.propertyRef} IN (SELECT id FROM properties WHERE archived_at IS NULL))`;
}

/**
 * Run one SQL source through the organization's estate (`prepare`, from
 * worker/db/scope.ts), narrowed to a scope and, unless `includeArchived`, to
 * live clients and properties; a property scope on a client-only type matches
 * nothing.
 */
async function runSource(
  prepare: Prepare,
  source: SqlSource,
  scope: ResourceScope | null,
  includeArchived: boolean,
): Promise<RawRow[]> {
  const conditions: string[] = includeArchived ? [] : [liveCondition(source)];
  const binds: string[] = [];
  if (scope !== null) {
    const ref = scope.type === 'client' ? source.clientRef : source.propertyRef;
    if (ref === null) {
      return [];
    }
    conditions.push(`${ref} = ?1`);
    binds.push(scope.id);
  }
  let sql = source.select;
  if (conditions.length > 0) {
    sql += ` WHERE ${conditions.join(' AND ')}`;
  }
  sql += ` ORDER BY ${source.order}`;
  const rows = await selectAll<RawRow>(prepare(sql).bind(...binds));
  return source.natural === undefined ? rows : naturalOrder(rows, source.natural);
}

/** Rows in natural order (`NATURAL`) by the given raw columns; a stable sort, so ties keep their order. */
function naturalOrder(rows: readonly RawRow[], keys: readonly string[]): RawRow[] {
  return rows.toSorted((a, b) => {
    for (const key of keys) {
      const order = NATURAL.compare(text(a, key), text(b, key));
      if (order !== 0) {
        return order;
      }
    }
    return 0;
  });
}

// --- Row mappers: one raw row (or one row list) into ResourceRows -----------

function roomRow(row: RawRow): ResourceRow {
  return {
    id: text(row, 'id'),
    cells: {
      name: text(row, 'name'),
      identifier: text(row, 'identifier'),
      floor: text(row, 'floor'),
      property: text(row, 'property_name'),
      client: text(row, 'client_name'),
      updated: day(row, 'updated'),
    },
    links: linksOf({
      name: hrefOr('room', text(row, 'id')),
      property: hrefOr('property', text(row, 'property_id')),
      client: hrefOr('client', text(row, 'client_id')),
    }),
  };
}

/** A rack kind read as a plain lookup, so an unset or unknown code reads ''. */
const RACK_KIND_CELLS: Record<string, string> = { ...RACK_KIND_LABELS };

function rackKindLabel(row: RawRow): string {
  return RACK_KIND_CELLS[text(row, 'kind')] ?? '';
}

/**
 * How full one rack is, in the two words the list shows and the band each reads
 * at. The units come from `rackLayout`, which is the one place that knows a
 * shelf's contents take no unit of their own; the PoE watts come from
 * `shared/poe.ts`, which is the one place that knows where a budget and a
 * per-port draw are written. A rack whose height was never set, or one holding
 * no switch that declares a budget, reads "—" and takes no color.
 */
function rackCapacityCells(
  row: RawRow,
  items: readonly Item[],
): {
  readonly cells: Record<string, string>;
  readonly bands: Record<string, string>;
} {
  const declared = Number(text(row, 'units'));
  const units = Number.isFinite(declared) && declared > 0 ? declared : null;
  const layout = rackLayout(units, items);
  let budget = 0;
  let drawn = 0;
  for (const item of items) {
    budget += poeBudgetWatts(item.details);
    drawn += poeWattsUsed(item.details);
  }
  const poeTotal = budget > 0 ? budget : null;
  const cells = {
    used: capacityText(layout.used, units, 'U'),
    poe: poeTotal === null ? '—' : `${String(roundWatts(drawn))} of ${String(poeTotal)} W`,
  };
  const bands: Record<string, string> = {};
  const unitBand = capacityBand(layout.used, units);
  if (unitBand !== 'unknown') {
    bands['used'] = unitBand;
  }
  const poeBand = capacityBand(drawn, poeTotal);
  if (poeBand !== 'unknown') {
    bands['poe'] = poeBand;
  }
  return { cells, bands };
}

function rackRow(row: RawRow, items: readonly Item[]): ResourceRow {
  const capacity = rackCapacityCells(row, items);
  return {
    id: text(row, 'id'),
    bands: capacity.bands,
    cells: {
      name: text(row, 'name'),
      identifier: text(row, 'identifier'),
      kind: rackKindLabel(row),
      role: text(row, 'role'),
      units: text(row, 'units'),
      ...capacity.cells,
      depth: text(row, 'depth'),
      mount: text(row, 'mount'),
      room: text(row, 'room_name'),
      property: text(row, 'property_name'),
      client: text(row, 'client_name'),
      created: day(row, 'created'),
      updated: day(row, 'updated'),
    },
    links: linksOf({
      name: hrefOr('rack', text(row, 'id')),
      room: hrefOr('room', text(row, 'room_id')),
      property: hrefOr('property', text(row, 'property_id')),
      client: hrefOr('client', text(row, 'client_id')),
    }),
  };
}

/** The scope links a device, a port, and a run all share (room, rack, property, client). */
function placeLinks(row: RawRow, withRack: boolean): Record<string, string> {
  return linksOf({
    room: hrefOr('room', text(row, 'room_id')),
    ...(withRack ? { rack: hrefOr('rack', text(row, 'rack_id')) } : {}),
    property: hrefOr('property', text(row, 'property_id')),
    client: hrefOr('client', text(row, 'client_id')),
  });
}

/**
 * A device's row. Its support end is the one it goes by: its own, or its
 * model's when it has none, marked as the model's.
 */
function deviceRow(row: RawRow, models: ReadonlyMap<string, ModelLifecycle>): ResourceRow {
  const ownSupport = text(row, 'support_ends');
  return {
    id: text(row, 'id'),
    clientId: text(row, 'client_id'),
    propertyId: text(row, 'property_id'),
    cells: {
      name: text(row, 'name'),
      identifier: text(row, 'identifier'),
      type: labelFrom(ITEM_TYPE_LABELS, text(row, 'type')),
      make: text(row, 'make'),
      model: text(row, 'model'),
      serial: text(row, 'serial'),
      ip: text(row, 'ip'),
      mac: text(row, 'mac'),
      otherMacs: describeExtraMacs(
        z.parse(z.array(extraMacSchema), JSON.parse(text(row, 'other_macs'))),
      ),
      status: labelFrom(STATUS_LABELS, text(row, 'status')),
      supportEnds: supportEndText(
        effectiveSupportEnd(
          {
            make: text(row, 'make'),
            model: text(row, 'model'),
            supportEnds: ownSupport === '' ? null : ownSupport,
          },
          models,
        ),
      ),
      room: text(row, 'room_name'),
      rack: text(row, 'rack_name'),
      property: text(row, 'property_name'),
      client: text(row, 'client_name'),
      updated: day(row, 'updated'),
    },
    links: { name: nodeHref('item', text(row, 'id')), ...placeLinks(row, true) },
  };
}

/** A JSON value that is an object, so its fields can be read without a cast. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** One port field as text; a number becomes its digits, anything else blank. */
function portCell(port: Record<string, unknown>, key: string): string {
  const value = port[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** The port rows a device's stored `details.ports` holds, one ResourceRow each. */
function portRows(row: RawRow): ResourceRow[] {
  const ports = parseDetails(text(row, 'details'))['ports'];
  if (!Array.isArray(ports)) {
    return [];
  }
  const device = text(row, 'name');
  const deviceLink = { device: nodeHref('item', text(row, 'id')), ...placeLinks(row, false) };
  return ports.flatMap((port: unknown, index) => {
    if (!isRecord(port)) {
      return [];
    }
    return [
      {
        id: `${text(row, 'id')}:${String(index)}`,
        nodeId: text(row, 'id'),
        cells: {
          device,
          deviceIdentifier: text(row, 'identifier'),
          number: portCell(port, 'number'),
          label: portCell(port, 'label'),
          vlan: portCell(port, 'vlan'),
          connectedTo: portCell(port, 'connectedTo'),
          room: text(row, 'room_name'),
          property: text(row, 'property_name'),
          client: text(row, 'client_name'),
        },
        links: deviceLink,
      },
    ];
  });
}

/** "75 ft", or '' when the run has no recorded length. */
function runLength(row: RawRow): string {
  const value = row['length_value'];
  if (value === null || value === undefined) {
    return '';
  }
  return `${String(value)} ${text(row, 'length_unit')}`.trim();
}

function runRow(row: RawRow): ResourceRow {
  const fromItem = text(row, 'from_item');
  return {
    id: text(row, 'id'),
    clientId: text(row, 'client_id'),
    propertyId: text(row, 'property_id'),
    cells: {
      label: text(row, 'label'),
      identifier: text(row, 'identifier'),
      from: fromItem === '' ? text(row, 'from_text') : fromItem,
      to: text(row, 'to_item'),
      port: text(row, 'from_port'),
      cableType: labelFrom(CABLE_LABELS, text(row, 'cable_type')),
      termination: labelFrom(TERMINATION_LABELS, text(row, 'termination_type')),
      length: runLength(row),
      status: labelFrom(RUN_LABELS, text(row, 'status')),
      room: text(row, 'room_name'),
      property: text(row, 'property_name'),
      client: text(row, 'client_name'),
      updated: day(row, 'updated'),
    },
    links: linksOf({
      label: hrefOr('drop', text(row, 'id')),
      room: hrefOr('room', text(row, 'room_id')),
      property: hrefOr('property', text(row, 'property_id')),
      client: hrefOr('client', text(row, 'client_id')),
    }),
  };
}

function linkRow(row: RawRow): ResourceRow {
  return {
    id: text(row, 'id'),
    clientId: text(row, 'client_id'),
    cells: {
      from: text(row, 'a_name'),
      fromPort: text(row, 'a_port'),
      to: text(row, 'b_name'),
      toPort: text(row, 'b_port'),
      medium: labelFrom(MEDIUM_LABELS, text(row, 'medium')),
      status: labelFrom(LINK_LABELS, text(row, 'link_status')),
      client: text(row, 'client_name'),
    },
    links: linksOf({
      from: hrefOr('item', text(row, 'a_id')),
      to: hrefOr('item', text(row, 'b_id')),
      client: hrefOr('client', text(row, 'client_id')),
    }),
  };
}

function contactRow(row: RawRow): ResourceRow {
  const nodeType = row['node_type'] === 'client' ? 'client' : 'property';
  const onName = text(row, 'direct_client_name') || text(row, 'property_name');
  const clientId = text(row, 'direct_client_id') || text(row, 'property_client_id');
  const clientName = text(row, 'direct_client_name') || text(row, 'property_client_name');
  const phone = text(row, 'phone');
  const email = text(row, 'email');
  return {
    id: text(row, 'id'),
    cells: {
      name: text(row, 'name'),
      role: text(row, 'role'),
      phone,
      email,
      on: onName,
      client: clientName,
    },
    // A number to call and an address to write to, as the contact card on the
    // client's page offers them: the table showed both as dead text.
    links: linksOf({
      phone: phone === '' ? null : `tel:${phone.replaceAll(/\s+/gu, '')}`,
      email: email === '' ? null : `mailto:${email}`,
      on: hrefOr(nodeType, text(row, 'node_id')),
      client: hrefOr('client', clientId),
    }),
  };
}

function vlanRow(row: RawRow): ResourceRow {
  return {
    id: text(row, 'id'),
    cells: {
      tag: text(row, 'tag'),
      name: text(row, 'name'),
      scope: vlanScopeLabel(
        { propertyId: row['scope'] === null ? null : text(row, 'scope') },
        text(row, 'property_name'),
      ),
      subnet: text(row, 'subnet'),
      subnet6: text(row, 'subnet6'),
      gateway: text(row, 'gateway'),
      purpose: text(row, 'purpose'),
      property: text(row, 'property_name'),
      client: text(row, 'client_name'),
    },
    links: linksOf({
      name: vlanHref(text(row, 'id')),
      property: hrefOr('property', text(row, 'property_id')),
      client: hrefOr('client', text(row, 'client_id')),
    }),
  };
}

function wlanRow(row: RawRow): ResourceRow {
  return {
    id: text(row, 'id'),
    cells: {
      ssid: text(row, 'ssid'),
      band: text(row, 'band'),
      security: text(row, 'security'),
      vlan: text(row, 'vlan'),
      hidden: row['hidden'] === 1 ? 'Yes' : 'No',
      broadcasts: text(row, 'broadcasts'),
      client: text(row, 'client_name'),
    },
    links: linksOf({ client: hrefOr('client', text(row, 'client_id')) }),
  };
}

function checklistRow(row: RawRow): ResourceRow {
  return {
    id: text(row, 'id'),
    cells: {
      name: text(row, 'name'),
      progress: `${text(row, 'done')}/${text(row, 'total')}`,
      // The template's name when the list was made (migration 0094), so a
      // renamed or removed template still reads as the procedure followed.
      template: templateLabel(text(row, 'template')),
      property: text(row, 'property_name'),
      client: text(row, 'client_name'),
      created: day(row, 'created'),
    },
    links: linksOf({
      name: `/checklists/${text(row, 'id')}`,
      property: hrefOr('property', text(row, 'property_id')),
      client: hrefOr('client', text(row, 'client_id')),
    }),
  };
}

// --- The two reused sources, and files by their path ------------------------

/** The client a scope narrows the clients tab to: itself, a property's owner, or none. */
async function scopeClientId(db: D1Database, scope: ResourceScope | null): Promise<string | null> {
  if (scope === null) {
    return null;
  }
  if (scope.type === 'client') {
    return scope.id;
  }
  const property = await getProperty(db, scope.id);
  return property?.clientId ?? '';
}

// The tabs read through a repository or a path rather than one SQL source leave
// out a row whose client, property, or path names an archived one, unless
// archived records were asked for.

const NOTHING_ARCHIVED: ReadonlySet<string> = new Set<string>();

async function clientRows(
  db: D1Database,
  estate: EstateScope,
  scope: ResourceScope | null,
  hidden: ReadonlySet<string>,
): Promise<ResourceRow[]> {
  const clientId = await scopeClientId(db, scope);
  const entries = await listClientsWithSummary(db, estate.organizationId);
  return entries
    .filter((entry) => clientId === null || entry.id === clientId)
    .filter((entry) => !hidden.has(entry.id))
    .map((entry) => ({
      id: entry.id,
      cells: {
        name: entry.name,
        identifier: entry.identifier,
        properties: String(entry.summary.properties),
        rooms: String(entry.summary.rooms),
        items: String(entry.summary.items),
        drops: String(entry.summary.drops),
        updated: entry.updatedAt.slice(0, ISO_DATE_LENGTH),
      },
      links: { name: nodeHref('client', entry.id) },
    }));
}

function propertyMatchesScope(
  scope: ResourceScope | null,
  property: { id: string; clientId: string },
): boolean {
  if (scope === null) {
    return true;
  }
  return scope.type === 'client' ? property.clientId === scope.id : property.id === scope.id;
}

async function propertyRows(
  db: D1Database,
  estate: EstateScope,
  scope: ResourceScope | null,
  hidden: ReadonlySet<string>,
): Promise<ResourceRow[]> {
  // Every property of the organization, narrowed below by the table's scope,
  // which for a limited account is always its own client
  // (worker/routes/resources.ts).
  const properties = await listAllProperties(db, estate);
  return properties
    .filter((property) => propertyMatchesScope(scope, property))
    .filter((property) => !hidden.has(property.id) && !hidden.has(property.clientId))
    .map((property) => ({
      id: property.id,
      cells: {
        name: property.name,
        identifier: property.identifier,
        client: property.clientName,
        kind: labelFrom(PROPERTY_KINDS, property.kind),
        address: [property.addressLine1, property.addressLine2]
          .filter((line) => line !== '')
          .join(', '),
        city: property.city,
        region: property.region,
        updated: property.updatedAt.slice(0, ISO_DATE_LENGTH),
      },
      links: {
        name: nodeHref('property', property.id),
        client: nodeHref('client', property.clientId),
      },
    }));
}

interface FileRawRow {
  id: string;
  node_type: string;
  node_id: string;
  kind: string;
  title: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
}

const KIBIBYTE = 1024;

async function fileRows(
  db: D1Database,
  prepare: Prepare,
  scope: ResourceScope | null,
  hidden: ReadonlySet<string>,
): Promise<ResourceRow[]> {
  const rows = await selectAll<FileRawRow>(
    prepare(
      `SELECT id, node_type, node_id, kind, title, filename, content_type, size_bytes, created_at
       FROM attachments WHERE archived_at IS NULL ORDER BY created_at DESC, id`,
    ),
  );
  const out: ResourceRow[] = [];
  for (const row of rows) {
    const nodeType = z.safeParse(nodeTypeSchema, row.node_type);
    if (!nodeType.success) {
      continue;
    }
    const path = await pathFor(db, nodeType.data, row.node_id);
    if (path === null) {
      continue;
    }
    const client = path[0];
    const node = path.at(-1);
    if (client === undefined || node === undefined) {
      continue;
    }
    if (
      (scope !== null && !fileInScope(scope, path, client.id)) ||
      path.some((entry) => hidden.has(entry.id))
    ) {
      continue;
    }
    out.push({
      id: row.id,
      cells: {
        title: row.title === '' ? row.filename : row.title,
        filename: row.filename,
        kind: labelFrom(KIND_LABELS, row.kind),
        type: FILE_TYPE_LABELS.get(row.content_type) ?? row.content_type,
        size: String(Math.max(1, Math.round(row.size_bytes / KIBIBYTE))),
        on: node.name,
        client: client.name,
        created: row.created_at.slice(0, ISO_DATE_LENGTH),
      },
      links: {
        on: sectionHref(node.type, node.id, 'files'),
        client: nodeHref('client', client.id),
      },
    });
  }
  return out;
}

function fileInScope(
  scope: ResourceScope,
  path: readonly { type: string; id: string }[],
  clientId: string,
): boolean {
  return scope.type === 'client'
    ? clientId === scope.id
    : path.some((entry) => entry.type === 'property' && entry.id === scope.id);
}

/**
 * Every row of a type across the organization's estate (or a scope within it),
 * before filter, sort, and paging. Every source is read through the estate's
 * `prepare`, so no table answers with another organization's rows.
 */
async function baseResource(
  db: D1Database,
  estate: EstateScope,
  type: ResourceType,
  scope: ResourceScope | null,
  includeArchived: boolean,
): Promise<ResourceRow[]> {
  const prepare = scopedPrepare(db, estate);
  const run = async (source: SqlSource) => await runSource(prepare, source, scope, includeArchived);
  const hidden = async () => (includeArchived ? NOTHING_ARCHIVED : await archivedIds(db));
  switch (type) {
    case 'clients': {
      return await clientRows(db, estate, scope, await hidden());
    }
    case 'properties': {
      return await propertyRows(db, estate, scope, await hidden());
    }
    case 'files': {
      return await fileRows(db, prepare, scope, await hidden());
    }
    case 'devices': {
      const rows = await run(SOURCES.items);
      const models = await listModelLifecycles(db, estate.organizationId);
      return rows.map((row) => deviceRow(row, models));
    }
    case 'ports': {
      const rows = await run(SOURCES.items);
      return rows.flatMap((row) => portRows(row));
    }
    case 'rooms': {
      const rows = await run(SOURCES.rooms);
      return rows.map((row) => roomRow(row));
    }
    case 'racks': {
      const rows = await run(SOURCES.racks);
      // How full each rack is, worked out from the same `rackLayout` the
      // elevation draws with and the same `shared/poe.ts` the device page
      // reads, so no figure here is a second opinion.
      const mounted = await listItemsInRacks(
        db,
        rows.map((row) => text(row, 'id')),
      );
      const byRack = new Map<string, Item[]>();
      for (const item of mounted) {
        if (item.rackId !== null) {
          byRack.set(item.rackId, [...(byRack.get(item.rackId) ?? []), item]);
        }
      }
      return rows.map((row) => rackRow(row, byRack.get(text(row, 'id')) ?? []));
    }
    case 'runs': {
      const rows = await run(SOURCES.runs);
      return rows.map((row) => runRow(row));
    }
    case 'links': {
      const rows = await run(SOURCES.links);
      return rows.map((row) => linkRow(row));
    }
    case 'contacts': {
      const rows = await run(SOURCES.contacts);
      return rows.map((row) => contactRow(row));
    }
    case 'vlans': {
      const rows = await run(SOURCES.vlans);
      return rows.map((row) => vlanRow(row));
    }
    case 'wlans': {
      const rows = await run(SOURCES.wlans);
      return rows.map((row) => wlanRow(row));
    }
    case 'checklists': {
      const rows = await run(SOURCES.checklists);
      return rows.map((row) => checklistRow(row));
    }
  }
}

// --- Filter, sort, and page (pure, so they are unit-tested on their own) -----

/** The rows whose named cells each contain the (case-insensitive) needle. */
/** Add canonical tag and responsible cells before column filtering, sorting, paging, and CSV export. */
export async function listResource(
  db: D1Database,
  estate: EstateScope,
  type: ResourceType,
  scope: ResourceScope | null,
  includeArchived: boolean,
): Promise<ResourceRow[]> {
  const rows = await baseResource(db, estate, type, scope, includeArchived);
  const nodeTypes: Readonly<Partial<Record<ResourceType, string>>> = {
    clients: 'client',
    properties: 'property',
    rooms: 'room',
    racks: 'rack',
    devices: 'item',
    ports: 'item',
    runs: 'drop',
  };
  const nodeType = nodeTypes[type];
  if (nodeType === undefined) return rows;
  const annotations = await annotationIndex(db, {
    organizationId: estate.organizationId,
    clientId: (await scopeClientId(db, scope)) ?? estate.clientId,
  });
  const byId = new Map(
    annotations.filter((entry) => entry.type === nodeType).map((entry) => [entry.id, entry]),
  );
  return rows.map((row) => {
    const annotation = byId.get(row.nodeId ?? row.id);
    return {
      ...row,
      tags: annotation?.tags ?? [],
      cells: {
        ...row.cells,
        tags: annotation?.tags.map((tag) => tag.name).join(', ') ?? '',
        responsible: annotation?.responsible?.name ?? '',
      },
    };
  });
}

export function filterResourceRows(
  rows: readonly ResourceRow[],
  filters: Readonly<Record<string, string>>,
): ResourceRow[] {
  const active = Object.entries(filters)
    .map(([key, value]) => [key, value.trim().toLowerCase()] as const)
    .filter(([, needle]) => needle !== '');
  if (active.length === 0) {
    return [...rows];
  }
  return rows.filter((row) =>
    active.every(([key, needle]) => {
      const value = row.cells[key] ?? '';
      // A day is found as it is stored ("2026-12") and as the table shows it ("Dec 23").
      return [value, resourceCellText(key, value)].some((text) =>
        text.toLowerCase().includes(needle),
      );
    }),
  );
}

/**
 * Rows sorted by one column; a blank numeric cell sorts last in either
 * direction. A text column sorts naturally (`NATURAL`), a hexadecimal one as
 * written (`HEX_COLUMNS`).
 */
export function sortResourceRows(
  rows: readonly ResourceRow[],
  type: ResourceType,
  sort: string | null,
  dir: SortDirection,
): ResourceRow[] {
  if (sort === null) {
    return [...rows];
  }
  const column = resourceColumns(type).find((entry) => entry.key === sort);
  if (column === undefined) {
    return [...rows];
  }
  const sign = dir === 'desc' ? -1 : 1;
  const numeric = column.numeric === true;
  const collator = HEX_COLUMNS.has(sort) ? AS_WRITTEN : NATURAL;
  return [...rows].toSorted((a, b) => {
    const left = a.cells[sort] ?? '';
    const right = b.cells[sort] ?? '';
    if (numeric) {
      const nl = left === '' ? Number.NaN : Number(left);
      const nr = right === '' ? Number.NaN : Number(right);
      const leftNan = Number.isNaN(nl);
      const rightNan = Number.isNaN(nr);
      if (leftNan && rightNan) {
        return 0;
      }
      if (leftNan) {
        return 1;
      }
      if (rightNan) {
        return -1;
      }
      return sign * (nl - nr);
    }
    return sign * collator.compare(left, right);
  });
}

export interface ResourceQueryOptions {
  readonly scope: ResourceScope | null;
  readonly filters: Readonly<Record<string, string>>;
  readonly sort: string | null;
  readonly dir: SortDirection;
  readonly page: number;
  readonly pageSize: number;
  /** Return every matching row (capped), ignoring paging: the CSV export. */
  readonly all: boolean;
  /** Archived clients and properties, and everything under them, too. */
  readonly archived: boolean;
}

export interface ResourceResult {
  readonly rows: ResourceRow[];
  /** How many rows matched the filters in all, before paging. */
  readonly total: number;
}

/** One page (or the whole matching set) of a type in the organization's estate, filtered and sorted. */
export async function queryResource(
  db: D1Database,
  estate: EstateScope,
  type: ResourceType,
  options: ResourceQueryOptions,
): Promise<ResourceResult> {
  const all = await listResource(db, estate, type, options.scope, options.archived);
  const filtered = filterResourceRows(all, cleanFilters(type, options.filters));
  const sorted = sortResourceRows(filtered, type, options.sort, options.dir);
  if (options.all) {
    return { rows: sorted.slice(0, RESOURCE_EXPORT_MAX), total: sorted.length };
  }
  const start = options.page * options.pageSize;
  return { rows: sorted.slice(start, start + options.pageSize), total: sorted.length };
}
