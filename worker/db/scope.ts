// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { idSchema } from '../../shared/schemas/common.ts';

// Everything under a node, as SQL. Rooms nest, so the room set is a
// recursive CTE; racks and items fan out from it. Bound parameter ?1 is the
// node id. Cascade counts and cascade deletes both start from here so they
// can never disagree about what "under" means.

/** Node types whose deletion can take a subtree with it. */
export type ScopeType = 'client' | 'property' | 'room' | 'rack' | 'item';

const NO_ROOMS = 'SELECT id FROM rooms WHERE 0';
const NO_RACKS = 'SELECT id FROM racks WHERE 0';
const RACKS_IN_ROOMS = 'SELECT id FROM racks WHERE room_id IN (SELECT id FROM room_set)';
const ITEMS_IN_ROOMS_AND_RACKS = `SELECT id FROM items WHERE room_id IN (SELECT id FROM room_set)
  UNION ALL
  SELECT id FROM items WHERE rack_id IN (SELECT id FROM rack_set)`;

const NO_PROPERTIES = 'SELECT id FROM properties WHERE 0';

const PROPERTY_SETS: Readonly<Record<ScopeType, string>> = {
  client: 'SELECT id FROM properties WHERE client_id = ?1',
  property: 'SELECT id FROM properties WHERE id = ?1',
  room: NO_PROPERTIES,
  rack: NO_PROPERTIES,
  item: NO_PROPERTIES,
};

const ROOM_SETS: Readonly<Record<ScopeType, string>> = {
  client:
    'SELECT id FROM rooms WHERE property_id IN (SELECT id FROM properties WHERE client_id = ?1)',
  property: 'SELECT id FROM rooms WHERE property_id = ?1',
  room: `SELECT id FROM rooms WHERE id = ?1
    UNION ALL
    SELECT r.id FROM rooms r JOIN room_set ON r.parent_room_id = room_set.id`,
  rack: NO_ROOMS,
  item: NO_ROOMS,
};

const RACK_SETS: Readonly<Record<ScopeType, string>> = {
  client: RACKS_IN_ROOMS,
  property: RACKS_IN_ROOMS,
  room: RACKS_IN_ROOMS,
  rack: 'SELECT id FROM racks WHERE id = ?1',
  item: NO_RACKS,
};

const ITEMS_IN_PROPERTIES =
  'SELECT id FROM items WHERE property_id IN (SELECT id FROM property_set)';

const ITEM_SETS: Readonly<Record<ScopeType, string>> = {
  client: ITEMS_IN_PROPERTIES,
  property: ITEMS_IN_PROPERTIES,
  room: ITEMS_IN_ROOMS_AND_RACKS,
  rack: ITEMS_IN_ROOMS_AND_RACKS,
  item: 'SELECT id FROM items WHERE id = ?1',
};

/** `WITH RECURSIVE` clause defining property_set, room_set, rack_set, and item_set under ?1. */
export function subtreeCte(type: ScopeType): string {
  return `WITH RECURSIVE
    property_set(id) AS (${PROPERTY_SETS[type]}),
    room_set(id) AS (${ROOM_SETS[type]}),
    rack_set(id) AS (${RACK_SETS[type]}),
    item_set(id) AS (${ITEM_SETS[type]})`;
}

/**
 * WHERE predicate selecting the rows (photos, notes, attachments: anything
 * keyed by `node_type` and `node_id`) attached to the subtree the CTE
 * defines, drops in its rooms included. The client itself is in no set, so
 * a client scope names it outright.
 */
export function subtreeNodes(type: ScopeType): string {
  const self = type === 'client' ? "(node_type = 'client' AND node_id = ?1) OR" : '';
  return `(${self}
    (node_type = 'property' AND node_id IN (SELECT id FROM property_set)) OR
    (node_type = 'room' AND node_id IN (SELECT id FROM room_set)) OR
    (node_type = 'rack' AND node_id IN (SELECT id FROM rack_set)) OR
    (node_type = 'item' AND node_id IN (SELECT id FROM item_set)) OR
    (node_type = 'drop' AND node_id IN (SELECT id FROM cable_drops WHERE room_id IN (SELECT id FROM room_set))))`;
}

/** A statement builder: `db.prepare`, or the same behind an estate scope. */
export type Prepare = (sql: string) => D1PreparedStatement;

/**
 * Whether a node id column names the client itself or a node under it. Spelled
 * as one `IN` per table rather than a union of them: D1's SQLite caps the
 * terms of a compound SELECT well below six.
 */
function inScope(column: string): string {
  return `(${column} IN (SELECT id FROM clients) OR ${column} IN (SELECT id FROM properties) OR ${column} IN (SELECT id FROM rooms)
    OR ${column} IN (SELECT id FROM racks) OR ${column} IN (SELECT id FROM items) OR ${column} IN (SELECT id FROM cable_drops))`;
}

/** As `inScope`, or one of the client's articles or records (a relationship's ends). */
function inScopeOrFiled(column: string): string {
  return `(${inScope(column)} OR ${column} IN (SELECT id FROM articles) OR ${column} IN (SELECT id FROM records))`;
}

/** A row of a table that hangs off a client, and off one of its properties when it names one. */
const UNDER_CLIENTS = 'client_id IN (SELECT id FROM clients)';
const UNDER_PROPERTIES = `${UNDER_CLIENTS} AND (property_id IS NULL OR property_id IN (SELECT id FROM properties))`;

/**
 * The tables an estate read touches, each narrowed by a same-named CTE to the
 * rows under the clients and properties the scope keeps. `@clients` and
 * `@properties` are the conditions on those two tables (estateScopeCte);
 * everything else follows them, so the organization, one client's account, and
 * the archived records left out narrow every table the same way. The
 * organization's own tables, which hang off no client, are narrowed to it by
 * `@organization`.
 */
const CLIENT_SCOPE_TABLES: readonly (readonly [string, string])[] = [
  ['clients', `SELECT * FROM main.clients WHERE @clients`],
  ['properties', `SELECT * FROM main.properties WHERE ${UNDER_CLIENTS} AND @properties`],
  ['rooms', `SELECT * FROM main.rooms WHERE property_id IN (SELECT id FROM properties)`],
  ['racks', `SELECT * FROM main.racks WHERE room_id IN (SELECT id FROM rooms)`],
  [
    'rack_reservations',
    `SELECT * FROM main.rack_reservations WHERE rack_id IN (SELECT id FROM racks)`,
  ],
  ['items', `SELECT * FROM main.items WHERE property_id IN (SELECT id FROM properties)`],
  [
    'item_service_entries',
    `SELECT * FROM main.item_service_entries WHERE item_id IN (SELECT id FROM items)`,
  ],
  [
    'cable_drops',
    `SELECT * FROM main.cable_drops WHERE property_id IN (SELECT id FROM properties)`,
  ],
  [
    'cable_readings',
    `SELECT * FROM main.cable_readings WHERE drop_id IN (SELECT id FROM cable_drops)`,
  ],
  ['connections', `SELECT * FROM main.connections WHERE ${UNDER_CLIENTS}`],
  ['power_feeds', `SELECT * FROM main.power_feeds WHERE ${UNDER_CLIENTS}`],
  ['port_groups', `SELECT * FROM main.port_groups WHERE ${UNDER_CLIENTS}`],
  ['switch_stacks', `SELECT * FROM main.switch_stacks WHERE ${UNDER_CLIENTS}`],
  [
    'switch_stack_members',
    `SELECT * FROM main.switch_stack_members WHERE stack_id IN (SELECT id FROM switch_stacks)`,
  ],
  ['vlans', `SELECT * FROM main.vlans WHERE ${UNDER_PROPERTIES}`],
  ['ip_reservations', `SELECT * FROM main.ip_reservations WHERE vlan_id IN (SELECT id FROM vlans)`],
  ['wlans', `SELECT * FROM main.wlans WHERE ${UNDER_CLIENTS}`],
  ['circuits', `SELECT * FROM main.circuits WHERE ${UNDER_CLIENTS}`],
  [
    'dante_routes',
    `SELECT * FROM main.dante_routes WHERE property_id IN (SELECT id FROM properties)`,
  ],
  ['records', `SELECT * FROM main.records WHERE ${UNDER_PROPERTIES}`],
  ['articles', `SELECT * FROM main.articles WHERE ${UNDER_PROPERTIES}`],
  [
    'article_reviews',
    `SELECT * FROM main.article_reviews WHERE article_id IN (SELECT id FROM articles)`,
  ],
  ['service_requests', `SELECT * FROM main.service_requests WHERE ${UNDER_PROPERTIES}`],
  ['topology_views', `SELECT * FROM main.topology_views WHERE ${UNDER_CLIENTS}`],
  ['tags', `SELECT * FROM main.tags WHERE ${UNDER_CLIENTS}`],
  ['node_tags', `SELECT * FROM main.node_tags WHERE tag_id IN (SELECT id FROM tags)`],
  ['pathways', `SELECT * FROM main.pathways WHERE property_id IN (SELECT id FROM properties)`],
  ['pathway_runs', `SELECT * FROM main.pathway_runs WHERE pathway_id IN (SELECT id FROM pathways)`],
  ['floors', `SELECT * FROM main.floors WHERE property_id IN (SELECT id FROM properties)`],
  ['plan_shapes', `SELECT * FROM main.plan_shapes WHERE floor_id IN (SELECT id FROM floors)`],
  ['checklists', `SELECT * FROM main.checklists WHERE property_id IN (SELECT id FROM properties)`],
  [
    'checklist_items',
    `SELECT * FROM main.checklist_items WHERE checklist_id IN (SELECT id FROM checklists)`,
  ],
  [
    'work_orders',
    `SELECT * FROM main.work_orders WHERE property_id IN (SELECT id FROM properties)`,
  ],
  [
    'work_order_lines',
    `SELECT * FROM main.work_order_lines WHERE work_order_id IN (SELECT id FROM work_orders)`,
  ],
  [
    'signoffs',
    `SELECT * FROM main.signoffs
     WHERE checklist_id IN (SELECT id FROM checklists) OR work_order_id IN (SELECT id FROM work_orders)`,
  ],
  [
    'property_snapshots',
    `SELECT * FROM main.property_snapshots WHERE property_id IN (SELECT id FROM properties)`,
  ],
  ['photos', `SELECT * FROM main.photos WHERE ${inScope('node_id')}`],
  ['attachments', `SELECT * FROM main.attachments WHERE ${inScope('node_id')}`],
  ['notes', `SELECT * FROM main.notes WHERE ${inScope('node_id')}`],
  ['contacts', `SELECT * FROM main.contacts WHERE ${inScope('node_id')}`],
  ['plan_pins', `SELECT * FROM main.plan_pins WHERE ${inScope('node_id')}`],
  ['responsibilities', `SELECT * FROM main.responsibilities WHERE ${inScope('node_id')}`],
  [
    'relationships',
    `SELECT * FROM main.relationships
     WHERE ${inScopeOrFiled('from_node_id')} AND ${inScopeOrFiled('to_node_id')}`,
  ],
  // A change is filed under its organization and its path, so one client's is
  // found by its id there. The archived records' history is history: it is
  // kept, and counted, as it was.
  ['changes', `SELECT * FROM main.changes WHERE @changes`],
  // The accounts are the organization's members, each with the role, scope, and
  // portal flag of its membership (0106) in the columns that held them, and the
  // membership's field seat and its reveal grant (0111) beside them; a limited
  // account's export carries none.
  [
    'users',
    `SELECT u.id, u.username, u.email, u.password_hash, m.role AS role, u.session_epoch,
       u.created_at, u.updated_at, u.must_change_password, u.display_name, u.title, u.phone,
       u.locale, u.avatar_key, u.avatar_updated_at, m.client_scope AS client_scope, m.portal AS portal,
       m.field AS field, m.reveal_granted AS reveal_granted
     FROM main.users u JOIN main.memberships m ON m.user_id = u.id
     WHERE m.organization_id = @organization AND @users`,
  ],
  // The stock places belong to the organization and to no client, and hold no
  // client's data: a warehouse and a van are ours, not theirs. They are
  // narrowed to the organization alone, so a limited account can still read the
  // name of the place one of its own devices is sitting in, and so its export
  // stays whole — the devices in it carry `stock_place_id`, and a bundle whose
  // places were dropped would restore devices pointing at nothing.
  ['stock_places', `SELECT * FROM main.stock_places WHERE organization_id = @organization`],
  // The checklist templates are the organization's procedures, not a client's
  // data, and are narrowed to it alone for the same reasons: a limited account
  // starts its lists from them, and its export names the template each of its
  // lists was made from.
  [
    'checklist_templates',
    `SELECT * FROM main.checklist_templates WHERE organization_id = @organization`,
  ],
  // The rest of the organization's own settings are narrowed to it alone as
  // well: the naming scheme and the report branding every report carries (a
  // limited account reads both and changes neither), the custom layouts its
  // records and devices are filled in by, and the device library it adds
  // devices from. None holds a client's data, and a bundle without the layouts
  // would restore records naming a layout that is not there.
  [
    'organization_naming',
    `SELECT * FROM main.organization_naming WHERE organization_id = @organization`,
  ],
  [
    'organization_report_settings',
    `SELECT * FROM main.organization_report_settings WHERE organization_id = @organization`,
  ],
  ['custom_types', `SELECT * FROM main.custom_types WHERE organization_id = @organization`],
  ['item_presets', `SELECT * FROM main.item_presets WHERE organization_id = @organization`],
];

/**
 * What an estate read is narrowed to: the organization it is read in, and the
 * one client of it a limited account is held to, or null.
 */
export interface EstateScope {
  readonly organizationId: string;
  readonly clientId: string | null;
}

/**
 * The tables an estate read is narrowed on: every table the export carries
 * must be one of them (test/export.test.ts holds it to that), so a table
 * added to the export is never read whole by an account limited to one client.
 */
export const SCOPED_TABLES: readonly string[] = CLIENT_SCOPE_TABLES.map(([table]) => table);

/** Every row: the condition a CTE uses when it narrows nothing. */
const EVERY_ROW = '1';

/** An id written into the clause as a literal: a UUID checked by `idSchema` first. */
function idLiteral(id: string): string {
  return `'${z.parse(idSchema, id)}'`;
}

/** A CTE body that narrows its table: the table, then the condition after WHERE. */
const NARROWED_BODY = /^SELECT \* FROM main\.(\w+)\s+WHERE\s+([\s\S]*)$/u;
/** A condition's reference to another scoped table's ids. */
const SCOPED_IDS = /\(SELECT id FROM (\w+)\)/gu;

/**
 * Every table's narrowed body written against the real tables alone: where a
 * body asks for another scoped table's ids ("property_id IN (SELECT id FROM
 * properties)"), that table's own condition is written in place of its name,
 * down to the clients. Newer workerd's SQLite caps the views and subqueries
 * one statement may expand (2026-11-16, "VIEWs and/or subqueries nested too
 * deep"), and a CTE that named its parent's CTE made every reference expand
 * the whole chain to the clients: a dashboard of forty counts went past it.
 */
function flattenedBodies(bodies: ReadonlyMap<string, string>): Map<string, string> {
  const ids = new Map<string, string>();
  function idsOf(table: string): string {
    const known = ids.get(table);
    if (known !== undefined) {
      return known;
    }
    const match = NARROWED_BODY.exec((bodies.get(table) ?? '').trim());
    const found =
      match === null
        ? `SELECT id FROM main.${table}`
        : `SELECT id FROM main.${table} WHERE ${inlined(match[2] ?? '')}`;
    ids.set(table, found);
    return found;
  }
  function inlined(condition: string): string {
    return condition.replaceAll(SCOPED_IDS, (_whole, table: string) => `(${idsOf(table)})`);
  }
  return new Map(
    [...bodies].map(([table, body]) => {
      const match = NARROWED_BODY.exec(body.trim());
      return [
        table,
        match === null ? body : `SELECT * FROM main.${table} WHERE ${inlined(match[2] ?? '')}`,
      ];
    }),
  );
}

/**
 * The `WITH` clause that narrows an estate read: a CTE per table, named as the
 * table, so every unqualified reference in the statement that follows sees only
 * the rows the scope keeps — the counts, the search, the export, the manifest,
 * unchanged in their own SQL. Each CTE reads the real tables as `main.<table>`,
 * which a same-named CTE never shadows, and none names another
 * (flattenedBodies).
 *
 * `organizationId` keeps the organization's rows, always: no estate read ever
 * sees another organization's. `clientId` keeps one client's rows besides, for
 * an account limited to it. Both are written into the clause as literals: UUIDs
 * checked by `idSchema` first, so they hold only hex digits and dashes, and the
 * numbered parameters of the statements it wraps stay as they are.
 * `includeArchived` false leaves out every archived client and property and
 * everything under them.
 */
function estateScopeCte(scope: EstateScope, includeArchived: boolean): string {
  const organization = idLiteral(scope.organizationId);
  const literal = scope.clientId === null ? null : idLiteral(scope.clientId);
  const live = includeArchived ? [] : ['archived_at IS NULL'];
  const conditions: Readonly<Record<string, string>> = {
    '@clients': [
      `organization_id = ${organization}`,
      ...(literal === null ? [] : [`id = ${literal}`]),
      ...live,
    ].join(' AND '),
    '@properties': live.join(' AND ') || EVERY_ROW,
    '@changes': [
      `organization_id = ${organization}`,
      ...(literal === null ? [] : [`path_ids LIKE '%/' || ${literal} || '/%'`]),
    ].join(' AND '),
    '@users': literal === null ? EVERY_ROW : '0',
    '@organization': organization,
  };
  const narrowed = new Map(
    CLIENT_SCOPE_TABLES.map(([table, body]) => {
      let text = body;
      for (const [placeholder, condition] of Object.entries(conditions)) {
        text = text.replaceAll(placeholder, condition);
      }
      return [table, text] as const;
    }),
  );
  const definitions = [...flattenedBodies(narrowed)].map(
    ([table, body]) => `${table} AS (${body})`,
  );
  return `WITH ${definitions.join(',\n')}`;
}

/**
 * `db.prepare` with every statement behind the scope: the organization's rows,
 * one client's of them for a limited account, and — when `includeArchived` is
 * false — none of the archived clients and properties. The dashboard and its
 * attention lists leave archived records out unless asked; search, the export,
 * and the sync manifest keep them.
 */
export function scopedPrepare(db: D1Database, scope: EstateScope, includeArchived = true): Prepare {
  const clause = estateScopeCte(scope, includeArchived);
  return (sql) => db.prepare(`${clause}\n${sql}`);
}
