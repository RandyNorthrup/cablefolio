// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { nextCableId } from '../../shared/cable-id.ts';
import { describeConnection, indexClient, viewConnection } from '../../shared/connections.ts';
import {
  circuitIdsUsed,
  linksAfterMove,
  vlanTagsUsed,
  withCircuitIds,
  withoutVlanTag,
  withWlanIds,
  wlanIdsUsed,
} from '../../shared/moves.ts';
import { DEFAULT_VLAN_MOVE_CHOICE } from '../../shared/schemas/move.ts';
import { listCableIdsByProperty } from './cable-drops.ts';
import { createCircuit, getCircuit } from './circuits.ts';
import { listConnectionsByClient } from './connections.ts';
import { newId } from './ids.ts';
import { nextIdentifier } from './naming-schemes.ts';
import { selectAll, selectOne, within } from './sql.ts';
import { nowIso } from './time.ts';
import { clientTree } from './tree.ts';
import { createVlan, listClientVlans, listVlans } from './vlans.ts';
import { createWlan, getWlan, wlanIdWithSsid } from './wlans.ts';
import type { CircuitInput } from '../../shared/schemas/circuit.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type {
  MoveCleared,
  MoveKind,
  MoveSummary,
  VlanMoveChoice,
} from '../../shared/schemas/move.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';
import type { WlanInput } from '../../shared/schemas/wlan.ts';

// Moving a subtree: a room with everything in it to another property, or a
// property with everything in it to another client. The subtree is the set of
// rows that travel; the impact is what the boundary they cross does to the rows
// that point across it; the move is one atomic batch that re-parents, re-owns,
// clears, and removes exactly what the impact said it would, in this order:
//
//   parent      the room (now top-level) or property, with its short ID
//   ownership   property_id on rooms, devices, and runs; client_id on the
//               links, feeds, port groups, photos, records, articles,
//               service requests, and saved views that travel
//   boundary    links with one end left behind are removed; run ends and
//               port parents pointing across are forgotten; plan markers
//               for the moved things are removed and room outlines
//               unlinked; runs leave the old property's pathways; across
//               clients, feeds, relationships, and responsible contacts
//               with a foot on each side go, and tags are re-pointed at
//               same-named tags of the new client
//   VLANs       per tag the moved devices name and the destination lacks:
//               copied, kept as a bare tag, or cleared from the devices
//
// Every id list binds as one JSON parameter read with json_each, so a large
// subtree is no more statements than a small one.

export interface Subtree {
  readonly kind: MoveKind;
  readonly id: string;
  readonly identifier: string;
  /** The property the subtree is under now (a property's own id for a property). */
  readonly propertyId: string;
  readonly clientId: string;
  readonly roomIds: readonly string[];
  readonly rackIds: readonly string[];
  readonly itemIds: readonly string[];
  readonly dropIds: readonly string[];
  /** Articles and records filed on the property; they travel with a property move. */
  readonly recordIds: readonly string[];
}

export interface MoveTarget {
  /** The organization of the destination, which is the subtree's own: nothing moves between organizations. */
  readonly organizationId: string;
  readonly clientId: string;
  /** The property the subtree ends up under (a property's own id for a property). */
  readonly propertyId: string;
  /** Named for people: "Clinic (Brand Co)" or "Brand Co". */
  readonly name: string;
}

export interface MoveChoices {
  /** The short ID to take at the destination; undefined keeps the current one. */
  readonly identifier?: string | undefined;
  readonly vlans?: Readonly<Record<string, VlanMoveChoice>> | undefined;
}

const NAMING_TYPE: Readonly<Record<MoveKind, 'room' | 'property'>> = {
  room: 'room',
  property: 'property',
};
const MARKER_KINDS = `('item', 'rack', 'drop')`;

/** A statement's positional parameters, numbered as they are added, so no SQL counts them by hand. */
class Binds {
  readonly values: unknown[] = [];

  /** `?n` for one value. */
  one(value: unknown): string {
    this.values.push(value);
    return `?${String(this.values.length)}`;
  }

  /** `IN (…)` over an id list, bound as one JSON value. */
  within(ids: readonly string[]): string {
    this.values.push(JSON.stringify(ids));
    return within(this.values.length);
  }
}

/** A statement whose SQL is written against its own parameter list. */
function statement(db: D1Database, sql: (b: Binds) => string): D1PreparedStatement {
  const b = new Binds();
  const text = sql(b);
  return db.prepare(text).bind(...b.values);
}

async function idsOf(db: D1Database, sql: (b: Binds) => string): Promise<string[]> {
  const rows = await selectAll<{ id: string }>(statement(db, sql));
  return rows.map((row) => row.id);
}

async function countOf(db: D1Database, where: (b: Binds) => string): Promise<number> {
  const row = await selectOne<{ n: number }>(
    statement(db, (b) => `SELECT count(*) AS n FROM ${where(b)}`),
  );
  return row?.n ?? 0;
}

/** Everything that travels with a room or a property, by id; null when the node does not exist. */
export async function subtreeOf(
  db: D1Database,
  kind: MoveKind,
  id: string,
): Promise<Subtree | null> {
  const head = await selectOne<{ identifier: string; property_id: string; client_id: string }>(
    kind === 'room'
      ? db
          .prepare(
            `SELECT r.identifier, r.property_id, p.client_id
             FROM rooms r JOIN properties p ON p.id = r.property_id WHERE r.id = ?1`,
          )
          .bind(id)
      : db
          .prepare('SELECT identifier, id AS property_id, client_id FROM properties WHERE id = ?1')
          .bind(id),
  );
  if (head === null) {
    return null;
  }
  const roomIds =
    kind === 'room'
      ? await idsOf(
          db,
          (b) => `WITH RECURSIVE sub(id) AS (
             SELECT ${b.one(id)} UNION ALL SELECT r.id FROM rooms r JOIN sub ON r.parent_room_id = sub.id
           ) SELECT id FROM sub`,
        )
      : await idsOf(db, (b) => `SELECT id FROM rooms WHERE property_id = ${b.one(id)}`);
  const rackIds = await idsOf(db, (b) => `SELECT id FROM racks WHERE room_id ${b.within(roomIds)}`);
  const itemIds =
    kind === 'room'
      ? await idsOf(
          db,
          (b) =>
            `SELECT id FROM items WHERE room_id ${b.within(roomIds)} OR rack_id ${b.within(rackIds)}`,
        )
      : await idsOf(db, (b) => `SELECT id FROM items WHERE property_id = ${b.one(id)}`);
  const dropIds = await idsOf(
    db,
    (b) => `SELECT id FROM cable_drops WHERE room_id ${b.within(roomIds)}`,
  );
  const recordIds =
    kind === 'room'
      ? []
      : await idsOf(
          db,
          (b) => `SELECT id FROM articles WHERE property_id = ${b.one(id)}
            UNION ALL SELECT id FROM records WHERE property_id = ${b.one(id)}`,
        );
  return {
    kind,
    id,
    identifier: head.identifier,
    propertyId: head.property_id,
    clientId: head.client_id,
    roomIds,
    rackIds,
    itemIds,
    dropIds,
    recordIds,
  };
}

/** The tree nodes of the subtree (rooms, racks, devices) — what a run end or a port parent can point at. */
function treeNodeIds(subtree: Subtree): string[] {
  return [...subtree.roomIds, ...subtree.rackIds, ...subtree.itemIds];
}

/** Every row of the subtree that a relationship, tag, photo, or contact can hang off. */
function everyNodeId(subtree: Subtree): string[] {
  return [...treeNodeIds(subtree), ...subtree.dropIds, ...subtree.recordIds];
}

/** Racks, devices, and runs: what a plan marker can stand for. */
function placedIds(subtree: Subtree): string[] {
  return [...subtree.rackIds, ...subtree.itemIds, ...subtree.dropIds];
}

function parentKey(subtree: Subtree, target: MoveTarget): string {
  return subtree.kind === 'room' ? `property:${target.propertyId}` : `client:${target.clientId}`;
}

// The boundary conditions, each written once for the count and the change.

/** Runs with an end on the other side, seen from either side. */
function runEndsAcross(b: Binds, drops: readonly string[], nodes: readonly string[]): string {
  return `(id ${b.within(drops)} AND ((from_node_id IS NOT NULL AND from_node_id NOT ${b.within(nodes)})
      OR (to_node_id IS NOT NULL AND to_node_id NOT ${b.within(nodes)})))
    OR (id NOT ${b.within(drops)} AND (from_node_id ${b.within(nodes)} OR to_node_id ${b.within(nodes)}))`;
}

/** Devices hanging off a port of a device on the other side, seen from either side. */
function portParentsAcross(b: Binds, items: readonly string[]): string {
  return `(id ${b.within(items)} AND port_parent_item_id IS NOT NULL AND port_parent_item_id NOT ${b.within(items)})
    OR (id NOT ${b.within(items)} AND port_parent_item_id ${b.within(items)})`;
}

function feedsAcross(b: Binds, items: readonly string[]): string {
  return `(source_item_id ${b.within(items)}) <> (fed_item_id ${b.within(items)})`;
}

function relationshipsAcross(b: Binds, every: readonly string[]): string {
  return `(from_node_id ${b.within(every)}) <> (to_node_id ${b.within(every)})`;
}

/** Responsible contacts of the moved nodes that belong to something staying behind. */
function responsibilitiesAcross(b: Binds, every: readonly string[]): string {
  return `node_id ${b.within(every)} AND contact_id IS NOT NULL
    AND contact_id NOT IN (SELECT id FROM contacts WHERE node_id ${b.within(every)})`;
}

/**
 * Moved devices whose vendor contact belongs to something staying behind: the
 * contact is the old client's, so the reference has a foot on each side of the
 * boundary, exactly as a responsible contact does. The free-text `supplier`
 * beside it is the device's own and travels with it.
 */
function supplierContactsAcross(
  b: Binds,
  items: readonly string[],
  every: readonly string[],
): string {
  return `id ${b.within(items)} AND supplier_contact_id IS NOT NULL
    AND supplier_contact_id NOT IN (SELECT id FROM contacts WHERE node_id ${b.within(every)})`;
}

/** Address reservations on the property's own VLANs that a moved device holds. */
function reservationsAcross(b: Binds, items: readonly string[], propertyId: string): string {
  return `item_id ${b.within(items)}
    AND vlan_id IN (SELECT id FROM vlans WHERE property_id = ${b.one(propertyId)})`;
}

async function identifierImpact(
  db: D1Database,
  subtree: Subtree,
  target: MoveTarget,
): Promise<MoveSummary['identifier']> {
  const parent = parentKey(subtree, target);
  const taken =
    subtree.identifier !== '' &&
    (await countOf(
      db,
      (b) =>
        `node_identifiers WHERE parent = ${b.one(parent)}
         AND identifier = ${b.one(subtree.identifier)} COLLATE NOCASE AND id <> ${b.one(subtree.id)}`,
    )) > 0;
  return {
    current: subtree.identifier,
    taken,
    suggested: taken
      ? await nextIdentifier(db, target.organizationId, parent, NAMING_TYPE[subtree.kind])
      : subtree.identifier,
  };
}

/** Runs of the subtree whose cable ID the destination property already uses, each with the ID it will get. */
async function cableIdImpact(
  db: D1Database,
  subtree: Subtree,
  target: MoveTarget,
): Promise<MoveSummary['cableIds']> {
  if (subtree.kind !== 'room') {
    return [];
  }
  const runs = await selectAll<{ id: string; label: string; cable_id: string }>(
    statement(
      db,
      (b) => `SELECT id, label, cable_id FROM cable_drops
        WHERE id ${b.within(subtree.dropIds)} AND cable_id <> '' ORDER BY cable_id`,
    ),
  );
  const inUse = await listCableIdsByProperty(db, target.propertyId);
  // A run is renumbered before it leaves, so its new ID must be free at home too.
  const atHome = await listCableIdsByProperty(db, subtree.propertyId);
  const assigned: string[] = [];
  const clashes: MoveSummary['cableIds'][number][] = [];
  for (const run of runs) {
    if (!inUse.includes(run.cable_id)) {
      continue;
    }
    const to = nextCableId([...inUse, ...atHome, ...assigned]);
    assigned.push(to);
    clashes.push({ dropId: run.id, label: run.label, from: run.cable_id, to });
  }
  return clashes;
}

interface LinkImpact {
  readonly cut: Connection[];
  readonly carried: Connection[];
  readonly described: MoveSummary['cutLinks'];
}

async function linkImpact(
  db: D1Database,
  subtree: Subtree,
  crossClient: boolean,
): Promise<LinkImpact> {
  const inside = new Set(subtree.itemIds);
  const { cut, carried } = linksAfterMove(
    await listConnectionsByClient(db, subtree.clientId),
    inside,
    crossClient,
  );
  const tree = await clientTree(db, subtree.clientId);
  const index = tree === null ? null : indexClient(tree);
  return {
    cut,
    carried,
    described: cut.map((link) => ({
      id: link.id,
      description:
        index === null
          ? link.id
          : describeConnection(
              viewConnection(
                index,
                link,
                inside.has(link.a.itemId) ? link.a.itemId : link.b.itemId,
              ),
            ),
    })),
  };
}

/** The devices' details rows, parsed; a row whose details are not an object is skipped. */
async function detailsOf(
  db: D1Database,
  itemIds: readonly string[],
): Promise<{ id: string; details: Record<string, unknown> }[]> {
  const rows = await selectAll<{ id: string; details: string }>(
    statement(db, (b) => `SELECT id, details FROM items WHERE id ${b.within(itemIds)}`),
  );
  const parsed: { id: string; details: Record<string, unknown> }[] = [];
  for (const row of rows) {
    const details: unknown = JSON.parse(row.details);
    if (typeof details === 'object' && details !== null && !Array.isArray(details)) {
      parsed.push({ id: row.id, details: details as Record<string, unknown> });
    }
  }
  return parsed;
}

/**
 * The VLANs a moved device can lean on now and at the destination. A room
 * reads its property's table (its own rows and the client's shared ones);
 * a property keeps its own rows, so only the client-wide ones it leans on
 * can be missing at the new client.
 */
async function vlanTables(
  db: D1Database,
  subtree: Subtree,
  target: MoveTarget,
): Promise<{ source: Vlan[]; destination: Vlan[] }> {
  if (subtree.kind === 'room') {
    const [source, destination] = await Promise.all([
      listVlans(db, subtree.propertyId),
      listVlans(db, target.propertyId),
    ]);
    return { source, destination };
  }
  const [source, destination] = await Promise.all([
    listClientVlans(db, subtree.clientId),
    listClientVlans(db, target.clientId),
  ]);
  return { source: source.filter((vlan) => vlan.propertyId === null), destination };
}

/** VLANs the moved devices name, defined where they are now, and absent from the destination. */
async function vlanImpact(
  db: D1Database,
  subtree: Subtree,
  target: MoveTarget,
): Promise<MoveSummary['vlans']> {
  const used = new Set<number>();
  for (const item of await detailsOf(db, subtree.itemIds)) {
    for (const tag of vlanTagsUsed(item.details)) {
      used.add(tag);
    }
  }
  if (used.size === 0) {
    return [];
  }
  const { source, destination } = await vlanTables(db, subtree, target);
  const there = new Set(destination.map((vlan) => vlan.tag));
  return source
    .filter((vlan) => used.has(vlan.tag) && !there.has(vlan.tag))
    .map((vlan) => ({ tag: vlan.tag, name: vlan.name }));
}

/** Where a record referenced by id goes when the move crosses clients: the same id, a match, or a copy. */
interface ReferencePlan<TInput> {
  /** Old id → the id it reads as at the destination. */
  readonly map: ReadonlyMap<string, string>;
  /** The rows to make at the destination, with the ids the map already names. */
  readonly creates: readonly { readonly id: string; readonly input: TInput }[];
}

/** The ids of a kind that the moved devices' details name, each once. */
async function idsNamedBy(
  db: D1Database,
  itemIds: readonly string[],
  read: (details: Readonly<Record<string, unknown>>) => readonly string[],
): Promise<string[]> {
  const ids = new Set<string>();
  for (const item of await detailsOf(db, itemIds)) {
    for (const id of read(item.details)) {
      ids.add(id);
    }
  }
  return [...ids];
}

/**
 * The wireless networks the moved devices broadcast or join, each re-pointed at
 * the new client's network of the same SSID, or copied there (landing on no
 * VLAN, since the VLAN it named belongs to the old client).
 */
async function wlanPlan(
  db: D1Database,
  itemIds: readonly string[],
  targetClientId: string,
): Promise<ReferencePlan<WlanInput> & { readonly entries: MoveSummary['wlans'] }> {
  const map = new Map<string, string>();
  const creates: { id: string; input: WlanInput }[] = [];
  const entries: MoveSummary['wlans'][number][] = [];
  for (const id of await idsNamedBy(db, itemIds, wlanIdsUsed)) {
    const wlan = await getWlan(db, id);
    if (wlan === null) {
      continue;
    }
    const there = await wlanIdWithSsid(db, targetClientId, wlan.ssid);
    const toId = there ?? creates.find((entry) => entry.input.ssid === wlan.ssid)?.id ?? newId();
    if (there === null && !creates.some((entry) => entry.id === toId)) {
      const {
        id: _id,
        clientId: _client,
        sortOrder: _order,
        createdAt: _c,
        updatedAt: _u,
        ...input
      } = wlan;
      creates.push({ id: toId, input: { ...input, vlanId: null } });
    }
    map.set(id, toId);
    entries.push({ ssid: wlan.ssid, copied: there === null });
  }
  return { map, creates, entries };
}

/** The circuits the moved gateways' WAN links name, each copied to the new client. */
async function circuitPlan(
  db: D1Database,
  itemIds: readonly string[],
): Promise<ReferencePlan<CircuitInput> & { readonly labels: string[] }> {
  const map = new Map<string, string>();
  const creates: { id: string; input: CircuitInput }[] = [];
  const labels: string[] = [];
  for (const id of await idsNamedBy(db, itemIds, circuitIdsUsed)) {
    const circuit = await getCircuit(db, id);
    if (circuit === null) {
      continue;
    }
    const {
      id: _id,
      clientId: _client,
      sortOrder: _order,
      createdAt: _c,
      updatedAt: _u,
      ...input
    } = circuit;
    const toId = newId();
    creates.push({ id: toId, input });
    map.set(id, toId);
    labels.push(
      circuit.reference === '' ? circuit.provider : `${circuit.provider} ${circuit.reference}`,
    );
  }
  return { map, creates, labels };
}

async function clearedImpact(
  db: D1Database,
  subtree: Subtree,
  crossClient: boolean,
): Promise<MoveCleared> {
  const nodes = treeNodeIds(subtree);
  const every = everyNodeId(subtree);
  const { dropIds: drops, itemIds: items, roomIds: rooms } = subtree;
  const placed = placedIds(subtree);
  const [runEnds, portParents, planMarkers, outlines, pathwayRuns, reservations] =
    subtree.kind === 'room'
      ? await Promise.all([
          countOf(db, (b) => `cable_drops WHERE ${runEndsAcross(b, drops, nodes)}`),
          countOf(db, (b) => `items WHERE ${portParentsAcross(b, items)}`),
          countOf(
            db,
            (b) => `plan_shapes WHERE node_type IN ${MARKER_KINDS} AND node_id ${b.within(placed)}`,
          ),
          countOf(db, (b) => `plan_shapes WHERE node_type = 'room' AND node_id ${b.within(rooms)}`),
          countOf(db, (b) => `pathway_runs WHERE drop_id ${b.within(drops)}`),
          countOf(
            db,
            (b) => `ip_reservations WHERE ${reservationsAcross(b, items, subtree.propertyId)}`,
          ),
        ])
      : [0, 0, 0, 0, 0, 0];
  const [feeds, relationships, responsibilities, supplierContacts] = crossClient
    ? await Promise.all([
        countOf(db, (b) => `power_feeds WHERE ${feedsAcross(b, items)}`),
        countOf(db, (b) => `relationships WHERE ${relationshipsAcross(b, every)}`),
        countOf(db, (b) => `responsibilities WHERE ${responsibilitiesAcross(b, every)}`),
        countOf(db, (b) => `items WHERE ${supplierContactsAcross(b, items, every)}`),
      ])
    : [0, 0, 0, 0];
  return {
    runEnds,
    portParents,
    planMarkers,
    outlines,
    pathwayRuns,
    feeds,
    relationships,
    responsibilities,
    reservations,
    supplierContacts,
  };
}

/** What moving the subtree to `target` would do, without doing it. */
export async function moveImpact(
  db: D1Database,
  subtree: Subtree,
  target: MoveTarget,
): Promise<MoveSummary> {
  const crossClient = subtree.clientId !== target.clientId;
  const [identifier, cableIds, links, vlans, cleared, wlans, circuits] = await Promise.all([
    identifierImpact(db, subtree, target),
    cableIdImpact(db, subtree, target),
    linkImpact(db, subtree, crossClient),
    vlanImpact(db, subtree, target),
    clearedImpact(db, subtree, crossClient),
    crossClient ? wlanPlan(db, subtree.itemIds, target.clientId) : { entries: [] },
    crossClient ? circuitPlan(db, subtree.itemIds) : { labels: [] },
  ]);
  return {
    destination: target.name,
    crossClient,
    identifier,
    cableIds,
    cutLinks: links.described,
    vlans,
    wlans: wlans.entries,
    circuits: circuits.labels,
    cleared,
  };
}

/** The statements that re-point the subtree's tags at the new client's same-named tags, made where missing. */
async function retagStatements(
  db: D1Database,
  every: readonly string[],
  targetClientId: string,
  now: string,
): Promise<D1PreparedStatement[]> {
  const used = await selectAll<{ id: string; name: string; color: string }>(
    statement(
      db,
      (b) => `SELECT DISTINCT t.id, t.name, t.color FROM node_tags nt
        JOIN tags t ON t.id = nt.tag_id WHERE nt.node_id ${b.within(every)}`,
    ),
  );
  if (used.length === 0) {
    return [];
  }
  const there = await selectAll<{ id: string; name: string }>(
    db.prepare('SELECT id, name FROM tags WHERE client_id = ?1').bind(targetClientId),
  );
  const byName = new Map(there.map((tag) => [tag.name.toLowerCase(), tag.id]));
  const statements: D1PreparedStatement[] = [];
  for (const tag of used) {
    let toId = byName.get(tag.name.toLowerCase());
    if (toId === undefined) {
      const madeId = newId();
      byName.set(tag.name.toLowerCase(), madeId);
      statements.push(
        db
          .prepare(
            `INSERT INTO tags (id, client_id, name, color, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)`,
          )
          .bind(madeId, targetClientId, tag.name, tag.color, now),
      );
      toId = madeId;
    }
    // A node that already wears the new client's tag keeps one copy: the
    // conflicting row is skipped by the update and taken away after.
    const target = toId;
    statements.push(
      statement(
        db,
        (b) =>
          `UPDATE OR IGNORE node_tags SET tag_id = ${b.one(target)} WHERE tag_id = ${b.one(tag.id)} AND node_id ${b.within(every)}`,
      ),
      statement(
        db,
        (b) =>
          `DELETE FROM node_tags WHERE tag_id = ${b.one(tag.id)} AND node_id ${b.within(every)}`,
      ),
    );
  }
  return statements;
}

/**
 * The devices whose details change with the move — cleared VLAN tags,
 * re-pointed wireless networks and circuits — each with its new details.
 */
async function rewrittenDetails(
  db: D1Database,
  itemIds: readonly string[],
  clearedTags: readonly number[],
  wlans: ReadonlyMap<string, string>,
  circuits: ReadonlyMap<string, string>,
): Promise<{ id: string; details: string }[]> {
  if (clearedTags.length === 0 && wlans.size === 0 && circuits.size === 0) {
    return [];
  }
  const changed: { id: string; details: string }[] = [];
  for (const item of await detailsOf(db, itemIds)) {
    let next = withCircuitIds(withWlanIds(item.details, wlans), circuits);
    for (const tag of clearedTags) {
      next = withoutVlanTag(next, tag);
    }
    const serialized = JSON.stringify(next);
    if (serialized !== JSON.stringify(item.details)) {
      changed.push({ id: item.id, details: serialized });
    }
  }
  return changed;
}

/** The statements that change the parent and stamp the whole subtree, so offline copies refresh it. */
function parentStatements(
  db: D1Database,
  subtree: Subtree,
  target: MoveTarget,
  identifier: string | null,
  now: string,
): D1PreparedStatement[] {
  const { roomIds: rooms, rackIds: racks, itemIds: items, dropIds: drops } = subtree;
  const stamp = (table: string, ids: readonly string[]) =>
    statement(
      db,
      (b) => `UPDATE ${table} SET updated_at = ${b.one(now)} WHERE id ${b.within(ids)}`,
    );
  if (subtree.kind === 'room') {
    return [
      statement(
        db,
        (b) => `UPDATE rooms SET property_id = ${b.one(target.propertyId)}, parent_room_id = NULL,
          identifier = coalesce(${b.one(identifier)}, identifier), updated_at = ${b.one(now)}
          WHERE id = ${b.one(subtree.id)}`,
      ),
      statement(
        db,
        (
          b,
        ) => `UPDATE rooms SET property_id = ${b.one(target.propertyId)}, updated_at = ${b.one(now)}
          WHERE id ${b.within(rooms)} AND id <> ${b.one(subtree.id)}`,
      ),
      statement(
        db,
        (
          b,
        ) => `UPDATE items SET property_id = ${b.one(target.propertyId)}, updated_at = ${b.one(now)}
          WHERE id ${b.within(items)}`,
      ),
      statement(
        db,
        (
          b,
        ) => `UPDATE cable_drops SET property_id = ${b.one(target.propertyId)}, updated_at = ${b.one(now)}
          WHERE id ${b.within(drops)}`,
      ),
      stamp('racks', racks),
    ];
  }
  return [
    statement(
      db,
      (b) => `UPDATE properties SET client_id = ${b.one(target.clientId)},
        identifier = coalesce(${b.one(identifier)}, identifier), updated_at = ${b.one(now)}
        WHERE id = ${b.one(subtree.id)}`,
    ),
    stamp('rooms', rooms),
    stamp('racks', racks),
    stamp('items', items),
    stamp('cable_drops', drops),
  ];
}

/** The statements that forget, unlink, and remove what a room cannot take across properties. */
function boundaryStatements(db: D1Database, subtree: Subtree, now: string): D1PreparedStatement[] {
  const nodes = treeNodeIds(subtree);
  const { dropIds: drops, itemIds: items, roomIds: rooms } = subtree;
  const placed = placedIds(subtree);
  const forgetEnd = (end: 'from' | 'to') =>
    statement(
      db,
      (
        b,
      ) => `UPDATE cable_drops SET ${end}_node_type = NULL, ${end}_node_id = NULL, ${end}_port = NULL,
        updated_at = ${b.one(now)}
        WHERE ${end}_node_id IS NOT NULL AND ((id ${b.within(drops)} AND ${end}_node_id NOT ${b.within(nodes)})
          OR (id NOT ${b.within(drops)} AND ${end}_node_id ${b.within(nodes)}))`,
    );
  return [
    forgetEnd('from'),
    forgetEnd('to'),
    statement(
      db,
      (
        b,
      ) => `UPDATE items SET port_parent_item_id = NULL, port_parent_port = NULL, updated_at = ${b.one(now)}
        WHERE ${portParentsAcross(b, items)}`,
    ),
    statement(
      db,
      (b) =>
        `DELETE FROM plan_shapes WHERE node_type IN ${MARKER_KINDS} AND node_id ${b.within(placed)}`,
    ),
    statement(
      db,
      (b) => `UPDATE plan_shapes SET node_type = NULL, node_id = NULL, updated_at = ${b.one(now)}
        WHERE node_type = 'room' AND node_id ${b.within(rooms)}`,
    ),
    statement(db, (b) => `DELETE FROM pathway_runs WHERE drop_id ${b.within(drops)}`),
    statement(
      db,
      (b) => `UPDATE ip_reservations SET item_id = NULL, updated_at = ${b.one(now)}
        WHERE ${reservationsAcross(b, items, subtree.propertyId)}`,
    ),
  ];
}

/** The statements that re-own what travels to another client and remove what cannot. */
async function ownershipStatements(
  db: D1Database,
  subtree: Subtree,
  target: MoveTarget,
  now: string,
): Promise<D1PreparedStatement[]> {
  const every = everyNodeId(subtree);
  const { itemIds: items } = subtree;
  const statements = [
    statement(
      db,
      (
        b,
      ) => `UPDATE connections SET client_id = ${b.one(target.clientId)}, updated_at = ${b.one(now)}
        WHERE a_item_id ${b.within(items)} AND b_item_id ${b.within(items)}`,
    ),
    statement(db, (b) => `DELETE FROM power_feeds WHERE ${feedsAcross(b, items)}`),
    statement(
      db,
      (b) => `UPDATE power_feeds SET client_id = ${b.one(target.clientId)}
        WHERE source_item_id ${b.within(items)} AND fed_item_id ${b.within(items)}`,
    ),
    statement(
      db,
      (b) =>
        `UPDATE port_groups SET client_id = ${b.one(target.clientId)} WHERE item_id ${b.within(items)}`,
    ),
    // A switch stack belongs to one client: a switch that goes to another
    // client leaves its stack, which stays with the client it was.
    statement(db, (b) => `DELETE FROM switch_stack_members WHERE item_id ${b.within(items)}`),
    statement(
      db,
      (b) =>
        `UPDATE photos SET client_id = ${b.one(target.clientId)} WHERE node_id ${b.within(every)}`,
    ),
    statement(db, (b) => `DELETE FROM relationships WHERE ${relationshipsAcross(b, every)}`),
    statement(db, (b) => `DELETE FROM responsibilities WHERE ${responsibilitiesAcross(b, every)}`),
    statement(
      db,
      (b) =>
        `UPDATE items SET supplier_contact_id = NULL, updated_at = ${b.one(now)}
         WHERE ${supplierContactsAcross(b, items, every)}`,
    ),
    ...(await retagStatements(db, every, target.clientId, now)),
  ];
  if (subtree.kind === 'property') {
    // The property's own VLANs go with it; a wireless network of the old
    // client that landed on one of them lands on none now.
    statements.push(
      statement(
        db,
        (b) =>
          `UPDATE vlans SET client_id = ${b.one(target.clientId)} WHERE property_id = ${b.one(subtree.id)}`,
      ),
      statement(
        db,
        (b) => `UPDATE wlans SET vlan_id = NULL, updated_at = ${b.one(now)}
          WHERE client_id <> ${b.one(target.clientId)}
            AND vlan_id IN (SELECT id FROM vlans WHERE property_id = ${b.one(subtree.id)})`,
      ),
    );
    for (const table of ['articles', 'records', 'service_requests'] as const) {
      statements.push(
        statement(
          db,
          (b) =>
            `UPDATE ${table} SET client_id = ${b.one(target.clientId)} WHERE property_id = ${b.one(subtree.id)}`,
        ),
      );
    }
    // A saved view filtered to the property follows it; a name the new
    // client already uses is marked rather than refused.
    statements.push(
      statement(
        db,
        (b) => `UPDATE topology_views SET client_id = ${b.one(target.clientId)}, name = CASE
          WHEN EXISTS (SELECT 1 FROM topology_views v WHERE v.client_id = ${b.one(target.clientId)} AND v.name = topology_views.name)
          THEN name || ' (moved)' ELSE name END
        WHERE property_id = ${b.one(subtree.id)}`,
      ),
    );
  }
  return statements;
}

/**
 * Make the move: one atomic batch of everything `summary` promised, then the
 * VLAN copies (their own inserts, after the move is safe). `choices.identifier`
 * is taken at the destination when given; the database's own ID trigger still
 * has the last word, so a clash it finds aborts the whole batch.
 */
export async function applyMove(
  db: D1Database,
  subtree: Subtree,
  target: MoveTarget,
  choices: MoveChoices,
  summary: MoveSummary,
): Promise<void> {
  const now = nowIso();
  const crossClient = subtree.clientId !== target.clientId;
  const choiceOf = (tag: number): VlanMoveChoice =>
    choices.vlans?.[String(tag)] ?? DEFAULT_VLAN_MOVE_CHOICE;
  const clearedTags = summary.vlans
    .filter((vlan) => choiceOf(vlan.tag) === 'clear')
    .map((vlan) => vlan.tag);
  const cutIds = summary.cutLinks.map((link) => link.id);
  // Networks and circuits the moved devices name are made at the new client
  // first, so the details written in the batch never name a row that is not
  // there; a batch that then fails leaves only unused rows behind.
  const wlans = crossClient
    ? await wlanPlan(db, subtree.itemIds, target.clientId)
    : { map: new Map<string, string>(), creates: [] };
  const circuits = crossClient
    ? await circuitPlan(db, subtree.itemIds)
    : { map: new Map<string, string>(), creates: [] };
  for (const entry of wlans.creates) {
    await createWlan(db, target.clientId, entry.input, entry.id);
  }
  for (const entry of circuits.creates) {
    await createCircuit(db, target.clientId, entry.input, entry.id);
  }
  const rewritten = await rewrittenDetails(
    db,
    subtree.itemIds,
    clearedTags,
    wlans.map,
    circuits.map,
  );
  const statements = [
    // Cable IDs first: a run must already be clear of the destination's when it arrives there.
    ...summary.cableIds.map((entry) =>
      statement(
        db,
        (b) => `UPDATE cable_drops SET cable_id = ${b.one(entry.to)}, updated_at = ${b.one(now)}
          WHERE id = ${b.one(entry.dropId)}`,
      ),
    ),
    ...parentStatements(db, subtree, target, choices.identifier ?? null, now),
    statement(db, (b) => `DELETE FROM connections WHERE id ${b.within(cutIds)}`),
    ...(subtree.kind === 'room' ? boundaryStatements(db, subtree, now) : []),
    ...(crossClient ? await ownershipStatements(db, subtree, target, now) : []),
    ...rewritten.map((item) =>
      statement(
        db,
        (b) => `UPDATE items SET details = ${b.one(item.details)}, updated_at = ${b.one(now)}
          WHERE id = ${b.one(item.id)}`,
      ),
    ),
  ];
  await db.batch(statements);

  // A copied VLAN is the destination property's own for a room, and the new
  // client's shared one for a property (which keeps its own rows).
  const copiedTags = new Set(
    summary.vlans.filter((vlan) => choiceOf(vlan.tag) === 'copy').map((vlan) => vlan.tag),
  );
  if (copiedTags.size > 0) {
    const { source } = await vlanTables(db, subtree, target);
    for (const vlan of source) {
      if (copiedTags.has(vlan.tag)) {
        const {
          id: _id,
          clientId: _client,
          propertyId: _property,
          sortOrder: _order,
          createdAt: _created,
          updatedAt: _updated,
          ...input
        } = vlan;
        await createVlan(
          db,
          target.clientId,
          subtree.kind === 'room' ? target.propertyId : null,
          input,
        );
      }
    }
  }
}
