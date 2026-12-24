// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { brokenLinks, indexClient, portCapacity } from '../../shared/connections.ts';
import { brokenFeeds } from '../../shared/power.ts';
import { listDropsByClient, updateDrop } from '../db/cable-drops.ts';
import { deleteConnection, listConnectionsByClient } from '../db/connections.ts';
import { deletePowerFeed, listPowerFeedsByClient } from '../db/power.ts';
import { clientTree } from '../db/tree.ts';
import { logChange, logLink, logPowerFeed } from './history.ts';
import type { CableDrop, DropOrigin } from '../../shared/schemas/cable-drop.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// When a device changes (fewer ports or outlets, another type, a swap for
// other hardware), what still fits stays and only what the new device
// cannot carry goes: each link and each power feed is judged again by the
// shared rules, and a run landing on a port the device no longer has lets
// go of that end. Every removal is written to the change history.

/** The end of a run that lands on `itemId` beyond its ports, or null when it still fits. */
function overflowingEnd(end: DropOrigin | null, itemId: string, capacity: number | null): boolean {
  return (
    end?.type === 'item' &&
    end.id === itemId &&
    end.port !== null &&
    (capacity === null || end.port > capacity)
  );
}

/** What a device's change took with it: links removed, and power feeds removed. */
export interface Reconciled {
  readonly links: number;
  readonly feeds: number;
}

/**
 * After `item` was changed: remove the links the rules no longer allow,
 * clear the run ends that land on ports the device no longer has, and pull
 * the power feeds on outlets it no longer has (a UPS with fewer outlets, or
 * a source that is no longer a source at all). Returns how many of each
 * went, for the reply.
 */
export async function reconcileDeviceLinks(
  c: Context<AppEnv>,
  clientId: string,
  item: Item,
): Promise<Reconciled> {
  const db = c.env.DB;
  const capacity = portCapacity(item);
  // Runs first, so a link over a run whose end is gone is judged without it
  for (const drop of await listDropsByClient(db, clientId)) {
    const patch: { fromNode?: DropOrigin | null; toNode?: DropOrigin | null } = {};
    if (overflowingEnd(drop.fromNode, item.id, capacity)) {
      patch.fromNode = null;
    }
    if (overflowingEnd(drop.toNode, item.id, capacity)) {
      patch.toNode = null;
    }
    if (patch.fromNode === undefined && patch.toNode === undefined) {
      continue;
    }
    await updateDrop(db, drop.id, patch);
    await logChange(c, {
      action: 'updated',
      type: 'drop',
      id: drop.id,
      summary: `${patch.fromNode === null ? 'Comes from' : 'Goes to'} cleared: ${item.name} no longer has that port`,
      fields: [
        {
          label: patch.fromNode === null ? 'Comes from' : 'Goes to',
          before: `${item.name} port ${String(portOf(drop, patch))}`,
          after: '',
        },
      ],
    });
  }
  const tree = await clientTree(db, clientId);
  if (tree === null) {
    return { links: 0, feeds: 0 };
  }
  const index = indexClient(tree);
  const why = `${item.name} changed`;
  const connections = await listConnectionsByClient(db, clientId);
  const gone = brokenLinks(index, connections, item.id);
  for (const link of gone) {
    await deleteConnection(db, link.id);
    await logLink(c, 'unlinked', link, why);
  }
  const pulled = brokenFeeds(index, await listPowerFeedsByClient(db, clientId), item.id);
  for (const feed of pulled) {
    await deletePowerFeed(db, feed.id);
    await logPowerFeed(c, 'power_disconnected', feed, why);
  }
  return { links: gone.length, feeds: pulled.length };
}

function portOf(
  drop: CableDrop,
  patch: { fromNode?: DropOrigin | null; toNode?: DropOrigin | null },
): number | null {
  const end = patch.fromNode === null ? drop.fromNode : drop.toNode;
  return end?.port ?? null;
}
