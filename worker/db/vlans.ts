// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { type ScopeType, subtreeCte, type Prepare } from './scope.ts';
import { nextSortOrder, selectAll, selectOne, updateRow } from './sql.ts';
import { nowIso } from './time.ts';
import type { Vlan, VlanInput, VlanPatch } from '../../shared/schemas/vlan.ts';

// The VLAN and subnet table of a client: one row per VLAN, read by tag (lowest
// first) wherever it is shown. A row with a property is that property's own
// VLAN; a row without one is the client's, and applies to every property under
// it. The tag is unique inside its scope — the database says so, and
// `vlanIdWithTag` lets the route answer 409 with a sentence instead of
// surfacing a constraint failure. Rows go with their client (and, where they
// name one, their property) by foreign key, so the cascade needs nothing here.

interface VlanRow {
  id: string;
  client_id: string;
  property_id: string | null;
  tag: number;
  name: string;
  subnet: string;
  gateway: string;
  purpose: string;
  notes: string;
  subnet6: string;
  gateway6: string;
  dhcp_start: string;
  dhcp_end: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, client_id, property_id, tag, name, subnet, gateway, purpose, notes, subnet6, gateway6, dhcp_start, dhcp_end, sort_order, created_at, updated_at';
/**
 * Tag order everywhere, with the client's own rows above a property's: the
 * table reads as a technician writes it down, and what the whole client
 * shares is read before what one site adds to it.
 */
const ORDER = 'ORDER BY (property_id IS NOT NULL), tag, id';
const PATCH_COLUMNS = {
  tag: 'tag',
  name: 'name',
  subnet: 'subnet',
  gateway: 'gateway',
  purpose: 'purpose',
  notes: 'notes',
  subnet6: 'subnet6',
  gateway6: 'gateway6',
  dhcpStart: 'dhcp_start',
  dhcpEnd: 'dhcp_end',
} as const;

function toVlan(row: VlanRow): Vlan {
  return {
    id: row.id,
    clientId: row.client_id,
    propertyId: row.property_id,
    tag: row.tag,
    name: row.name,
    subnet: row.subnet,
    gateway: row.gateway,
    purpose: row.purpose,
    notes: row.notes,
    subnet6: row.subnet6,
    gateway6: row.gateway6,
    dhcpStart: row.dhcp_start,
    dhcpEnd: row.dhcp_end,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * The VLANs that apply to a property: the client's own rows and that
 * property's, client-wide first, then by tag. This is the list every picker,
 * the ports screen, and the report read, so a client-wide VLAN is offered on
 * every property without being copied into each one.
 */
export async function listVlans(db: D1Database, propertyId: string): Promise<Vlan[]> {
  const rows = await selectAll<VlanRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM vlans
         WHERE property_id = ?1
            OR (property_id IS NULL
                AND client_id = (SELECT client_id FROM properties WHERE id = ?1))
         ${ORDER}`,
      )
      .bind(propertyId),
  );
  return rows.map((row) => toVlan(row));
}

/** Every VLAN of a client: the shared rows and each property's own, in one list. */
export async function listClientVlans(db: D1Database, clientId: string): Promise<Vlan[]> {
  const rows = await selectAll<VlanRow>(
    db.prepare(`SELECT ${COLUMNS} FROM vlans WHERE client_id = ?1 ${ORDER}`).bind(clientId),
  );
  return rows.map((row) => toVlan(row));
}

export async function getVlan(db: D1Database, id: string): Promise<Vlan | null> {
  const row = await selectOne<VlanRow>(
    db.prepare(`SELECT ${COLUMNS} FROM vlans WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toVlan(row);
}

/**
 * The id of the row already holding that tag in the scope a new or edited row
 * would sit in, or null when the tag is free. A property's own table cannot
 * hold the tag twice, and it cannot hold a tag the client already shares:
 * one tag, one VLAN, from the point of view of any port on that property.
 */
export async function vlanIdWithTag(
  db: D1Database,
  clientId: string,
  propertyId: string | null,
  tag: number,
): Promise<string | null> {
  const row = await selectOne<{ id: string }>(
    propertyId === null
      ? // A client-wide tag clashes with any row of that client on the same tag.
        db.prepare('SELECT id FROM vlans WHERE client_id = ?1 AND tag = ?2').bind(clientId, tag)
      : db
          .prepare(
            `SELECT id FROM vlans
             WHERE tag = ?3 AND (property_id = ?2 OR (property_id IS NULL AND client_id = ?1))`,
          )
          .bind(clientId, propertyId, tag),
  );
  return row?.id ?? null;
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createVlan(
  db: D1Database,
  clientId: string,
  propertyId: string | null,
  input: VlanInput,
  id: string = newId(),
): Promise<Vlan> {
  const now = nowIso();
  const sortOrder =
    propertyId === null
      ? await nextSortOrder(db, 'vlans', 'client_id', clientId)
      : await nextSortOrder(db, 'vlans', 'property_id', propertyId);
  await db
    .prepare(
      `INSERT INTO vlans (${COLUMNS})
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)`,
    )
    .bind(
      id,
      clientId,
      propertyId,
      input.tag,
      input.name,
      input.subnet,
      input.gateway,
      input.purpose,
      input.notes,
      input.subnet6,
      input.gateway6,
      input.dhcpStart,
      input.dhcpEnd,
      sortOrder,
      now,
    )
    .run();
  return { id, clientId, propertyId, ...input, sortOrder, createdAt: now, updatedAt: now };
}

/** Apply a patch; the row as it is afterwards, or null when there was none. */
export async function updateVlan(
  db: D1Database,
  id: string,
  patch: VlanPatch,
  ifMatch: string | null = null,
): Promise<Vlan | null> {
  return (await updateRow(db, 'vlans', id, patch, PATCH_COLUMNS, ifMatch))
    ? await getVlan(db, id)
    : null;
}

/** Remove one VLAN; the row as it was, or null when there was none. */
export async function deleteVlan(db: D1Database, id: string): Promise<Vlan | null> {
  const vlan = await getVlan(db, id);
  if (vlan === null) {
    return null;
  }
  await db.prepare('DELETE FROM vlans WHERE id = ?1').bind(id).run();
  return vlan;
}

/**
 * The VLANs under a node, for the report: every row of the client when the
 * scope is a client, and a property's own rows plus the client's shared ones
 * when it is narrower. By property, then tag, with the shared rows first.
 */
export async function listVlansUnder(db: D1Database, type: ScopeType, id: string): Promise<Vlan[]> {
  const rows = await selectAll<VlanRow>(
    db
      .prepare(
        `${subtreeCte(type)}
         SELECT ${COLUMNS} FROM vlans
         WHERE property_id IN (SELECT id FROM property_set)
            OR (property_id IS NULL
                AND client_id IN (SELECT client_id FROM properties WHERE id IN (SELECT id FROM property_set)))
         ORDER BY (property_id IS NOT NULL), property_id, tag, id`,
      )
      .bind(id),
  );
  return rows.map((row) => toVlan(row));
}

/** Statement reading every property's tags, for the dashboard's "not in the table" gap. */
export function selectVlanTags(prepare: Prepare): D1PreparedStatement {
  return prepare(
    `SELECT p.id AS property_id, v.tag AS tag
     FROM vlans v
     JOIN properties p ON p.id = v.property_id OR (v.property_id IS NULL AND p.client_id = v.client_id)`,
  );
}

/**
 * Statement reading every property's subnets, for the dashboard's "outside
 * every subnet" gap. A client-wide VLAN counts for each property of its client,
 * the way its tags do.
 */
export function selectVlanSubnets(prepare: Prepare): D1PreparedStatement {
  return prepare(
    `SELECT p.id AS property_id, v.subnet AS subnet, v.subnet6 AS subnet6
     FROM vlans v
     JOIN properties p ON p.id = v.property_id OR (v.property_id IS NULL AND p.client_id = v.client_id)
     WHERE v.subnet <> '' OR v.subnet6 <> ''`,
  );
}

/** The subnets recorded per property; a property with none is absent. */
export function subnetsByProperty(
  rows: readonly { property_id: string; subnet: string; subnet6: string }[],
): Map<string, string[]> {
  const known = new Map<string, string[]>();
  for (const row of rows) {
    const subnets = known.get(row.property_id) ?? [];
    subnets.push(...[row.subnet, row.subnet6].filter((text) => text !== ''));
    known.set(row.property_id, subnets);
  }
  return known;
}

/** Tags as a device types them, per property; a property with no table is absent. */
export function tagsByProperty(
  rows: readonly { property_id: string; tag: number }[],
): Map<string, Set<string>> {
  const known = new Map<string, Set<string>>();
  for (const row of rows) {
    const tags = known.get(row.property_id) ?? new Set<string>();
    tags.add(String(row.tag));
    known.set(row.property_id, tags);
  }
  return known;
}
