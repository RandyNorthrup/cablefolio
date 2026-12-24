// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type ClientIndex } from './connections.ts';
import { ITEM_TYPE_DEFINITIONS } from './item-types.ts';
import { layoutNumbering, rackLayout, rackPositionLabel } from './rack-layout.ts';
import { CONNECTION_MEDIUM_LABELS, type Connection } from './schemas/connection.ts';
import { ITEM_FACE_LABELS, ITEM_STATUS_LABELS, type Item } from './schemas/item.ts';
import { type Rack, rackDimensions } from './schemas/rack.ts';
import { walkRooms } from './tree.ts';
import type { PropertyTree, RoomTree } from './schemas/responses.ts';

// Rack and closet door sheets, and a four-rack audit print. Pure data builders
// shared by DoorSheetPage and tests: never reads or emits device credentials,
// access codes, or vault secrets.

/** Racks placed side by side on one landscape audit print sheet. */
export const AUDIT_RACKS_PER_PAGE = 4;

export interface DoorSheetRackInput {
  readonly rack: Rack;
  readonly roomName: string;
  readonly items: readonly Item[];
}

export interface DoorSheetDeviceRow {
  readonly id: string;
  readonly position: string;
  readonly face: string;
  readonly name: string;
  readonly identifier: string;
  readonly type: string;
  readonly model: string;
  readonly ipAddress: string;
  readonly serial: string;
  readonly status: string;
  readonly nested: boolean;
}

export interface DoorSheetLinkRow {
  readonly id: string;
  readonly localItemId: string;
  readonly local: string;
  readonly remote: string;
  readonly medium: string;
  readonly label: string;
}

export interface RackDoorSheet {
  readonly rack: Rack;
  readonly roomName: string;
  readonly facts: string;
  readonly usedUnits: number;
  readonly freeUnits: number | null;
  readonly overflowUnits: number;
  readonly hasRear: boolean;
  readonly items: readonly Item[];
  readonly devices: readonly DoorSheetDeviceRow[];
  readonly links: readonly DoorSheetLinkRow[];
}

function modelText(item: Pick<Item, 'make' | 'model'>): string {
  return [item.make.trim(), item.model.trim()].filter((part) => part !== '').join(' ');
}

function endpointLabel(index: ClientIndex, itemId: string, port: number | null): string {
  const name = index.items.get(itemId)?.name ?? 'Unknown device';
  return port === null ? name : `${name} / ${String(port)}`;
}

/** Whether a rack holds at least one rear-mounted or full-depth device visible from behind. */
export function rackHasRear(items: readonly Item[]): boolean {
  return items.some(
    (item) => item.parentItemId === null && (item.face === 'back' || item.fullDepth),
  );
}

/** Build the ordered device schedule, U-usage summary, and uplink/patch list for one rack. */
export function buildRackDoorSheet(
  input: DoorSheetRackInput,
  index: ClientIndex,
  connections: readonly Connection[],
): RackDoorSheet {
  const { rack, roomName, items } = input;
  const layout = rackLayout(rack.units, items);
  const numbering = layoutNumbering(layout, rack.numbering);
  const devices: DoorSheetDeviceRow[] = [];

  for (const slot of layout.slots) {
    const position = rackPositionLabel(slot.position, numbering);
    const face = slot.item.fullDepth ? 'Full depth' : ITEM_FACE_LABELS[slot.item.face];
    devices.push({
      id: slot.item.id,
      position,
      face,
      name: slot.item.name,
      identifier: slot.item.identifier,
      type: ITEM_TYPE_DEFINITIONS[slot.item.type].label,
      model: modelText(slot.item),
      ipAddress: slot.item.ipAddress,
      serial: slot.item.serial,
      status: slot.item.status === 'installed' ? '' : ITEM_STATUS_LABELS[slot.item.status],
      nested: false,
    });
    for (const child of slot.contents) {
      devices.push({
        id: child.id,
        position: `${position} (inside)`,
        face: '',
        name: child.name,
        identifier: child.identifier,
        type: ITEM_TYPE_DEFINITIONS[child.type].label,
        model: modelText(child),
        ipAddress: child.ipAddress,
        serial: child.serial,
        status: child.status === 'installed' ? '' : ITEM_STATUS_LABELS[child.status],
        nested: true,
      });
    }
  }

  const rackItemIds = new Set(items.map((item) => item.id));
  const seenLinks = new Set<string>();
  const links: DoorSheetLinkRow[] = [];
  for (const link of connections) {
    const aIn = rackItemIds.has(link.a.itemId);
    const bIn = rackItemIds.has(link.b.itemId);
    if ((!aIn && !bIn) || seenLinks.has(link.id)) {
      continue;
    }
    seenLinks.add(link.id);
    const localEnd = aIn ? link.a : link.b;
    const remoteEnd = aIn ? link.b : link.a;
    links.push({
      id: link.id,
      localItemId: localEnd.itemId,
      local: endpointLabel(index, localEnd.itemId, localEnd.port),
      remote: endpointLabel(index, remoteEnd.itemId, remoteEnd.port),
      medium: CONNECTION_MEDIUM_LABELS[link.medium],
      label: link.label,
    });
  }

  const height = rack.units === null ? '' : `${String(rack.units)}U`;
  const dims = rackDimensions(rack);
  const numberingNote = rack.numbering === 'top' ? 'Top-down U' : '';
  const facts = [height, dims, rack.role.trim(), numberingNote]
    .filter((part) => part !== '')
    .join(' · ');

  return {
    rack,
    roomName,
    facts,
    usedUnits: layout.used,
    freeUnits: rack.units === null ? null : layout.free,
    overflowUnits: rack.units === null ? 0 : layout.overflow,
    hasRear: rackHasRear(items),
    items,
    devices,
    links,
  };
}

function collectRacks(rooms: readonly RoomTree[], propertyId: string): DoorSheetRackInput[] {
  const out: DoorSheetRackInput[] = [];
  walkRooms(rooms, propertyId, (branch, context) => {
    const roomName = context.path.join(' › ');
    for (const entry of branch.racks) {
      out.push({ rack: entry.rack, roomName, items: entry.items });
    }
  });
  return out;
}

/** Collect every rack in a room (and its sub-rooms), depth-first. */
export function collectRoomRacks(room: RoomTree): DoorSheetRackInput[] {
  return collectRacks([room], room.room.propertyId);
}

/** Collect every rack across a property in tree order. */
export function collectPropertyRacks(property: PropertyTree): DoorSheetRackInput[] {
  return collectRacks(property.rooms, property.property.id);
}

/** Split racks into fixed-size print pages (4 racks per landscape audit page by default). */
export function chunkAuditPages<T>(
  entries: readonly T[],
  perPage: number = AUDIT_RACKS_PER_PAGE,
): T[][] {
  const size = Math.max(1, Math.floor(perPage));
  const pages: T[][] = [];
  for (let at = 0; at < entries.length; at += size) {
    pages.push(entries.slice(at, at + size));
  }
  return pages;
}
