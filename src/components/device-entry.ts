// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { nodeHref } from '../../shared/navigation.ts';
import { itemStatusMark } from '../../shared/status-marks.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { NodeListEntry } from './NodeList.tsx';

/**
 * What every list of devices says of one: its name and the way to it, its
 * status, and its make and model, by which the row finds its picture. The
 * columns beside the name are the list's own.
 */
export function deviceEntry(
  item: Item,
): Pick<NodeListEntry, 'device' | 'href' | 'id' | 'mark' | 'title'> {
  return {
    id: item.id,
    href: nodeHref('item', item.id),
    title: item.name,
    mark: itemStatusMark(item.status),
    device: { type: item.type, make: item.make, model: item.model },
  };
}
