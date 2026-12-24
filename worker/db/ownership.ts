// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { nodeTypeSchema, type PathEntry } from '../../shared/schemas/common.ts';
import { relationshipNodeTypeSchema } from '../../shared/schemas/relationship.ts';
import { pathFor } from './paths.ts';
import { resolveEndpoint } from './relationship-endpoints.ts';
import { selectOne } from './sql.ts';

// Which client — and which property, when it is under one — a record addressed
// by its own id belongs to.
//
// The per-client scope middleware (worker/http/client-scope.ts) resolves a
// tree node — client, property, room, rack, item, drop — through the path
// module. Everything else the API addresses by id (a photo, a note, a link, a
// pathway, a floor, a checklist step, a share link …) hangs off the tree by
// one column, and this is the one place that knows which. A route group that
// is not listed here is refused to a scoped account rather than let through,
// so a new record kind cannot become reachable across clients by omission.
//
// The same placing answers the archive guard (worker/http/archive-guard.ts),
// which needs the property as well as the client: a record under an archived
// property is read-only with it. Each query below names the client as `id` and
// the property as `property_id` — NULL for a record that belongs to a client
// and no property (a circuit, a vault entry).

/** Where a record sits: its client, and its property when it is under one. */
export interface RecordPlace {
  readonly clientId: string;
  readonly propertyId: string | null;
  /**
   * The organization, for a record that names its own because it can outlive
   * its client (a recycle bin entry, a change); absent for every other, whose
   * organization is its client's.
   */
  readonly organizationId?: string;
}

/** The property at the head of a stored path (JSON text), or NULL when the path stops at a client. */
const PATH_PROPERTY = (column: string) =>
  `CASE WHEN json_extract(${column}, '$[1].type') = 'property' THEN json_extract(${column}, '$[1].id') END`;

/** Route groups addressed by a row's own id, and the SQL naming that row's client and property. */
const CLIENT_OF: Readonly<Record<string, string>> = {
  // A link, a feed, or a port group belongs to the property of the device it starts from.
  connections: `SELECT c.client_id AS id, i.property_id FROM connections c
    LEFT JOIN items i ON i.id = c.a_item_id WHERE c.id = ?1`,
  power: `SELECT f.client_id AS id, i.property_id FROM power_feeds f
    LEFT JOIN items i ON i.id = f.fed_item_id WHERE f.id = ?1`,
  'port-groups': `SELECT g.client_id AS id, i.property_id FROM port_groups g
    LEFT JOIN items i ON i.id = g.item_id WHERE g.id = ?1`,
  // A switch stack belongs to a client outright; its members all stand in one
  // property, which places the stack for the archive guard.
  stacks: `SELECT s.client_id AS id, (SELECT i.property_id FROM switch_stack_members m
      JOIN items i ON i.id = m.item_id WHERE m.stack_id = s.id LIMIT 1) AS property_id
    FROM switch_stacks s WHERE s.id = ?1`,
  articles: 'SELECT client_id AS id, property_id FROM articles WHERE id = ?1',
  records: 'SELECT client_id AS id, property_id FROM records WHERE id = ?1',
  // A service entry hangs off its device, which belongs to a property.
  service: `SELECT p.client_id AS id, p.id AS property_id FROM item_service_entries s
    JOIN items i ON i.id = s.item_id
    JOIN properties p ON p.id = i.property_id WHERE s.id = ?1`,
  views: 'SELECT client_id AS id, NULL AS property_id FROM topology_views WHERE id = ?1',
  vault: 'SELECT client_id AS id, NULL AS property_id FROM client_credentials WHERE id = ?1',
  'service-requests': 'SELECT client_id AS id, property_id FROM service_requests WHERE id = ?1',
  // The recycle bin: an entry belongs to the client its node was under, and
  // names its organization (0107), since a deleted client's own entry has no
  // client row left to name it.
  'recycle-bin': `SELECT client_id AS id, ${PATH_PROPERTY('path')} AS property_id, organization_id
    FROM recycle_bin WHERE id = ?1`,
  // A change's path starts at its client; the revert route addresses a change by id.
  changes: `SELECT json_extract(path, '$[0].id') AS id, ${PATH_PROPERTY('path')} AS property_id,
      organization_id
    FROM changes WHERE id = ?1`,
  'work-orders':
    'SELECT p.client_id AS id, p.id AS property_id FROM work_orders w JOIN properties p ON p.id = w.property_id WHERE w.id = ?1',
  'work-order-lines': `SELECT p.client_id AS id, p.id AS property_id FROM work_order_lines l
    JOIN work_orders w ON w.id = l.work_order_id
    JOIN properties p ON p.id = w.property_id WHERE l.id = ?1`,
  pathways:
    'SELECT p.client_id AS id, p.id AS property_id FROM pathways w JOIN properties p ON p.id = w.property_id WHERE w.id = ?1',
  // A VLAN names its client outright: a client-wide row has no property to
  // reach it through.
  vlans: 'SELECT client_id AS id, property_id FROM vlans WHERE id = ?1',
  // A circuit belongs to a client outright.
  circuits: 'SELECT client_id AS id, NULL AS property_id FROM circuits WHERE id = ?1',
  // A Dante audio route hangs off its property (migration 0135).
  'dante-routes':
    'SELECT p.client_id AS id, p.id AS property_id FROM dante_routes d JOIN properties p ON p.id = d.property_id WHERE d.id = ?1',
  // A WLAN belongs to a client the same way.
  wlans: 'SELECT client_id AS id, NULL AS property_id FROM wlans WHERE id = ?1',
  // An address reservation hangs off its VLAN, which names its client.
  'ip-reservations':
    'SELECT v.client_id AS id, v.property_id FROM ip_reservations r JOIN vlans v ON v.id = r.vlan_id WHERE r.id = ?1',
  checklists:
    'SELECT p.client_id AS id, p.id AS property_id FROM checklists l JOIN properties p ON p.id = l.property_id WHERE l.id = ?1',
  'checklist-items': `SELECT p.client_id AS id, p.id AS property_id FROM checklist_items s
    JOIN checklists l ON l.id = s.checklist_id
    JOIN properties p ON p.id = l.property_id WHERE s.id = ?1`,
  // A sign-off signs a checklist or a work order, each on a property.
  signoffs: `SELECT p.client_id AS id, p.id AS property_id FROM signoffs s
    LEFT JOIN checklists l ON l.id = s.checklist_id
    LEFT JOIN work_orders w ON w.id = s.work_order_id
    JOIN properties p ON p.id = coalesce(l.property_id, w.property_id) WHERE s.id = ?1`,
  floors:
    'SELECT p.client_id AS id, p.id AS property_id FROM floors f JOIN properties p ON p.id = f.property_id WHERE f.id = ?1',
  shapes: `SELECT p.client_id AS id, p.id AS property_id FROM plan_shapes s
    JOIN floors f ON f.id = s.floor_id
    JOIN properties p ON p.id = f.property_id WHERE s.id = ?1`,
  shares:
    'SELECT p.client_id AS id, p.id AS property_id FROM share_links s JOIN properties p ON p.id = s.property_id WHERE s.id = ?1',
  'guest-passes':
    'SELECT p.client_id AS id, p.id AS property_id FROM guest_passes g JOIN properties p ON p.id = g.property_id WHERE g.id = ?1',
  // Point-in-time sealed property snapshots (migration 0137).
  snapshots:
    'SELECT p.client_id AS id, p.id AS property_id FROM property_snapshots s JOIN properties p ON p.id = s.property_id WHERE s.id = ?1',
  // Credential exchange: a one-time link and a credential request each name
  // their client outright; neither belongs to a property.
  'secret-links': 'SELECT client_id AS id, NULL AS property_id FROM secret_links WHERE id = ?1',
  'credential-requests':
    'SELECT client_id AS id, NULL AS property_id FROM credential_requests WHERE id = ?1',
  // An import batch belongs to the client its rows land under, and names its
  // organization (0124): an account-wide migration has no client, so it is
  // placed under its organization alone, with a client id ('') no account's
  // scope can name — a limited account never reaches it.
  imports: `SELECT coalesce(client_id, '') AS id, property_id, organization_id
    FROM import_batches WHERE id = ?1`,
  reservations: `SELECT p.client_id AS id, p.id AS property_id FROM rack_reservations v
    JOIN racks k ON k.id = v.rack_id
    JOIN rooms r ON r.id = k.room_id
    JOIN properties p ON p.id = r.property_id WHERE v.id = ?1`,
};

/**
 * Route groups whose rows point at a tree node by (node_type, node_id), and the
 * client the row recorded, if any: an archived photo or file outlives the node
 * it was on, stays browsable, and is then placed under the client it was filed
 * with.
 */
const NODE_OF: Readonly<Record<string, string>> = {
  photos: 'SELECT node_type, node_id, client_id FROM photos WHERE id = ?1',
  attachments: `SELECT node_type, node_id, json_extract(path, '$[0].id') AS client_id
    FROM attachments WHERE id = ?1`,
  notes: 'SELECT node_type, node_id, NULL AS client_id FROM notes WHERE id = ?1',
  contacts: 'SELECT node_type, node_id, NULL AS client_id FROM contacts WHERE id = ?1',
};

/**
 * Route groups of an organization's own records (0107), addressed by id, and
 * the SQL that finds the record `?1` in organization `?2`: the device library,
 * the custom types, the checklist templates, the stock places, the webhooks,
 * the members, the invitations, and the backup destinations (0125). These hang
 * off no client, so the tenant guard (worker/http/client-scope.ts) checks their
 * organization directly.
 */
const ORGANIZATION_OF: Readonly<Record<string, string>> = {
  presets: 'SELECT 1 FROM item_presets WHERE id = ?1 AND organization_id = ?2',
  'custom-types': 'SELECT 1 FROM custom_types WHERE id = ?1 AND organization_id = ?2',
  'checklist-templates': 'SELECT 1 FROM checklist_templates WHERE id = ?1 AND organization_id = ?2',
  'stock-places': 'SELECT 1 FROM stock_places WHERE id = ?1 AND organization_id = ?2',
  webhooks: 'SELECT 1 FROM webhooks WHERE id = ?1 AND organization_id = ?2',
  users: 'SELECT 1 FROM memberships WHERE user_id = ?1 AND organization_id = ?2',
  invitations: 'SELECT 1 FROM invitations WHERE id = ?1 AND organization_id = ?2',
  // A backup destination is the organization's bucket (0125).
  backups: 'SELECT 1 FROM backup_destinations WHERE id = ?1 AND organization_id = ?2',
};

/** Whether `group` addresses one of an organization's own records by id. */
export function isOrganizationRecordGroup(group: string): boolean {
  return group in ORGANIZATION_OF;
}

/** Whether record `id` of organization-record group `group` belongs to `organizationId`. */
export async function belongsToOrganization(
  db: D1Database,
  group: string,
  id: string,
  organizationId: string,
): Promise<boolean> {
  const sql = ORGANIZATION_OF[group];
  return sql !== undefined && (await selectOne(db.prepare(sql).bind(id, organizationId))) !== null;
}

/**
 * Route groups that name the kind of record they address before its id, as
 * `/api/<group>/<type>/<id>`: the annotation routes (tags, the responsible
 * person, relationships and their candidates), which hang off any of the
 * twelve relationship endpoint kinds rather than one table. The type comes
 * from shared/schemas/relationship.ts, and worker/db/relationship-endpoints.ts
 * already places every one of those under its client — a tree node through the
 * path module, a record, article, file, or credential reference through its
 * own table — so the placement lives there rather than being written twice.
 */
const TYPED_GROUPS: ReadonlySet<string> = new Set(['annotations']);

/** Whether `group` (the segment after `/api/`) names a record this module can place. */
export function isOwnedRecordGroup(group: string): boolean {
  return group in CLIENT_OF || group in NODE_OF || TYPED_GROUPS.has(group);
}

/** Whether `group` names the kind of its record before the record's id. */
export function isTypedRecordGroup(group: string): boolean {
  return TYPED_GROUPS.has(group);
}

/** The client and property a node path runs through, or null for an empty path. */
export function placeOfPath(path: readonly PathEntry[] | null): RecordPlace | null {
  const client = path?.[0];
  return client === undefined || path === null
    ? null
    : {
        clientId: client.id,
        propertyId: path.find((entry) => entry.type === 'property')?.id ?? null,
      };
}

/**
 * Where the record `id` of route group `group` sits, or null when the record
 * does not exist, its node is gone, or the group is unknown here. For a
 * group in `TYPED_GROUPS`, `id` is the record's kind and `typedId` the
 * record's own id; a call with no `typedId` places nothing.
 */
export async function owningPlaceOf(
  db: D1Database,
  group: string,
  id: string,
  typedId?: string,
): Promise<RecordPlace | null> {
  if (TYPED_GROUPS.has(group)) {
    const type = relationshipNodeTypeSchema.safeParse(id);
    if (!type.success || typedId === undefined) {
      return null;
    }
    const endpoint = await resolveEndpoint(db, type.data, typedId);
    return endpoint === null ? null : placeOfPath([...endpoint.path, endpoint.owner]);
  }
  const direct = CLIENT_OF[group];
  if (direct !== undefined) {
    const row = await selectOne<{
      id: string | null;
      property_id: string | null;
      organization_id?: string | null;
    }>(db.prepare(direct).bind(id));
    if (row?.id === null || row?.id === undefined) {
      return null;
    }
    const organizationId = row.organization_id ?? null;
    return organizationId === null
      ? { clientId: row.id, propertyId: row.property_id }
      : { clientId: row.id, propertyId: row.property_id, organizationId };
  }
  const attached = NODE_OF[group];
  if (attached === undefined) {
    return null;
  }
  const row = await selectOne<{ node_type: string; node_id: string; client_id: string | null }>(
    db.prepare(attached).bind(id),
  );
  if (row === null) {
    return null;
  }
  const type = nodeTypeSchema.safeParse(row.node_type);
  if (!type.success) {
    return null;
  }
  const place = placeOfPath(await pathFor(db, type.data, row.node_id));
  return place ?? (row.client_id === null ? null : { clientId: row.client_id, propertyId: null });
}
