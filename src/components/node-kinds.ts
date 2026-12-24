// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { type IconName, itemIcon } from './Icon.tsx';
import type { ItemType } from '../../shared/item-types.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

// How each kind of node is named and drawn wherever nodes of mixed kinds sit
// in one list (search results, the change history).

export interface NodeKind {
  readonly label: string;
  readonly plural: string;
  readonly icon: IconName;
}

export const NODE_KINDS: Readonly<Record<NodeType, NodeKind>> = {
  client: { label: 'client', plural: 'Clients', icon: 'building' },
  property: { label: 'property', plural: 'Properties', icon: 'map-pin' },
  room: { label: 'room', plural: 'Rooms', icon: 'door' },
  rack: { label: 'rack', plural: 'Racks', icon: 'rack' },
  item: { label: 'device', plural: 'Devices', icon: 'device' },
  drop: { label: 'cable run', plural: 'Cable runs', icon: 'cable' },
};

/**
 * The glyph a node wears in a mixed list: a device its own type's (a switch, an
 * access point), when the list says which type it is; any other node, or a
 * device whose type the list leaves out, its kind's.
 */
export function nodeIcon(type: NodeType, itemType?: ItemType): IconName {
  return type === 'item' && itemType !== undefined ? itemIcon(itemType) : NODE_KINDS[type].icon;
}
