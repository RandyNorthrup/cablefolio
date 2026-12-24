// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { freePorts, indexClient } from '../../../shared/connections.ts';
import { isContainer, ITEM_TYPE_DEFINITIONS } from '../../../shared/item-types.ts';
import { itemsIn, walkRooms } from '../../../shared/tree.ts';
import type { DropOrigin } from '../../../shared/schemas/cable-drop.ts';
import type { Connection } from '../../../shared/schemas/connection.ts';
import type { Item } from '../../../shared/schemas/item.ts';
import type { ClientTree, PropertyTree } from '../../../shared/schemas/responses.ts';

// Flattened choices for pickers that must stay inside one property: where a
// drop comes from, or where an item moves to.

export interface PropertyNodeOption {
  readonly type: DropOrigin['type'];
  readonly id: string;
  readonly label: string;
  /** For a shelf or drawer option: the rack it sits in. */
  readonly rackId?: string;
}

export function findProperty(tree: ClientTree, propertyId: string): PropertyTree | undefined {
  return tree.properties.find((entry) => entry.property.id === propertyId);
}

/** Every placed item in a property, for live duplicate checks in ItemForm. */
export function propertyItems(property: PropertyTree | undefined): Item[] {
  return property === undefined ? [] : itemsIn(property.rooms).map((entry) => entry.item);
}

/** Every room, rack, and item in a property, labeled with its place. */
interface Place {
  readonly roomLabel: string;
  readonly rackName: string;
  readonly rackId: string | null;
}

/** Rooms and racks of the property, plus whatever `itemOption` makes of each item. */
function placeOptions(
  property: PropertyTree,
  itemOption: (item: Item, place: Place) => PropertyNodeOption | null,
): PropertyNodeOption[] {
  const out: PropertyNodeOption[] = [];
  const push = (option: PropertyNodeOption | null) => {
    if (option !== null) {
      out.push(option);
    }
  };
  walkRooms(property.rooms, property.property.id, (room, context) => {
    const roomLabel = context.path.join(' / ');
    out.push({ type: 'room', id: room.room.id, label: `Room: ${roomLabel}` });
    for (const rack of room.racks) {
      out.push({ type: 'rack', id: rack.rack.id, label: `Rack: ${rack.rack.name} (${roomLabel})` });
      for (const item of rack.items) {
        push(itemOption(item, { roomLabel, rackName: rack.rack.name, rackId: rack.rack.id }));
      }
    }
    for (const item of room.items) {
      push(itemOption(item, { roomLabel, rackName: '', rackId: null }));
    }
  });
  return out;
}

/** Every room, rack, and item of the property, for a drop's origin. */
export function propertyNodeOptions(property: PropertyTree): PropertyNodeOption[] {
  return placeOptions(property, (item, place) => ({
    type: 'item',
    id: item.id,
    label: `Device: ${item.name} (${place.rackId === null ? place.roomLabel : place.rackName})`,
  }));
}

/**
 * Where an item can be moved: rooms, racks, and the shelves or drawers in
 * those racks (an `item` option with the rack it sits in).
 */
export function containerOptions(property: PropertyTree): PropertyNodeOption[] {
  return placeOptions(property, (item, place) =>
    place.rackId !== null && isContainer(item.type)
      ? {
          type: 'item',
          id: item.id,
          label: `${ITEM_TYPE_DEFINITIONS[item.type].label}: ${item.name} (${place.rackName})`,
          rackId: place.rackId,
        }
      : null,
  );
}

/**
 * For the drop form: the free landing ports of a switch or patch panel,
 * looked up by item id. `excludeDropId` is the drop being edited, whose own
 * port stays on offer.
 */
function landingPorts(
  tree: ClientTree | undefined,
  connections: readonly Connection[],
  excludeDropId: string | null,
): (itemId: string) => readonly number[] {
  const index = tree === undefined ? null : indexClient(tree);
  return (itemId) => {
    const device = index?.items.get(itemId);
    return index === null || device === undefined
      ? []
      : freePorts(index, device, connections, excludeDropId);
  };
}

/**
 * Every device in the property, labeled with its place: where a run can
 * end. A run with a device at both ends is a link, so the far end may be in
 * any room, not only the one the drop is filed under.
 */
export function propertyDeviceOptions(property: PropertyTree): PropertyNodeOption[] {
  const out: PropertyNodeOption[] = [];
  walkRooms(property.rooms, property.property.id, (room, context) => {
    const roomLabel = context.path.join(' / ');
    for (const rack of room.racks) {
      for (const item of rack.items) {
        out.push({
          type: 'item',
          id: item.id,
          label: `${ITEM_TYPE_DEFINITIONS[item.type].label}: ${item.name} (${rack.rack.name} · ${roomLabel})`,
          rackId: rack.rack.id,
        });
      }
    }
    for (const item of room.items) {
      out.push({
        type: 'item',
        id: item.id,
        label: `${ITEM_TYPE_DEFINITIONS[item.type].label}: ${item.name} (${roomLabel})`,
      });
    }
  });
  return out;
}

/**
 * What the drop form needs: origins to pick from, the devices the run can
 * reach (anywhere in the property), and the free landing ports.
 */
export function dropFormOptions(
  tree: ClientTree | undefined,
  propertyId: string | null,
  connections: readonly Connection[],
  excludeDropId: string | null,
): {
  origins: PropertyNodeOption[];
  destinations: PropertyNodeOption[];
  portsFor: (itemId: string) => readonly number[];
} {
  const property =
    tree === undefined || propertyId === null ? undefined : findProperty(tree, propertyId);
  return {
    origins: property === undefined ? [] : propertyNodeOptions(property),
    destinations: property === undefined ? [] : propertyDeviceOptions(property),
    portsFor: landingPorts(tree, connections, excludeDropId),
  };
}
