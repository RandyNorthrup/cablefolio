// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  type ClientIndex,
  connectionCandidates,
  portCapacity,
  type Reach,
  validateConnection,
  wiredReach,
} from '../../../shared/connections.ts';
import {
  BLANK_LINK_DETAILS,
  type Connection,
  type ConnectionInput,
  COPPER_TERMINATIONS,
} from '../../../shared/schemas/connection.ts';
import type { Item } from '../../../shared/schemas/item.ts';

// Patch by dragging one port onto another: the faceplate turns a drag between
// two port graphics into the same connection the Link form makes, using the
// shared reach and connection rules. A drag is a quick patch cord — a direct
// copper link within reach (same rack or same room) at the medium's defaults; a
// run between rooms, or a fiber link, or any other detail, goes through the
// Link sheet, which this leaves in place for keyboard and precision.

/** One end of a drag: a device and the numbered port the pointer left or landed on. */
export interface PortRef {
  readonly itemId: string;
  readonly port: number;
}

/** A drag resolves to the link it would make, or the reason it cannot be made. */
export type PatchResult = { readonly input: ConnectionInput } | { readonly reason: string };

const CABLE = 'cable';

/** How a port drag names a droppable/draggable, so a drop can be read back to a device and port. */
export function patchPortId(itemId: string, port: number): string {
  return `${itemId}:${String(port)}`;
}

/** The device and port a patch drag id stands for, or null when it is not one. */
export function parsePatchPortId(id: string): PortRef | null {
  const at = id.lastIndexOf(':');
  if (at <= 0) {
    return null;
  }
  const port = Number(id.slice(at + 1));
  if (!Number.isInteger(port) || port <= 0) {
    return null;
  }
  return { itemId: id.slice(0, at), port };
}

/** A direct patch cord's reach: the same rack or the same room, never over a cable run. */
function isDirect(reach: Reach | null): boolean {
  return reach !== null && reach.via !== 'run';
}

/**
 * The other devices a port on `itemId` can be dragged onto: those within a
 * patch cord's reach (same rack or room) that carry numbered ports and still
 * have a free one, each once. Their faceplates are drawn as drop targets;
 * devices only a cable run away, or with no ports, stay to the Link sheet.
 */
export function patchTargetDevices(
  index: ClientIndex,
  connections: readonly Connection[],
  itemId: string,
): Item[] {
  const seen = new Set<string>();
  const out: Item[] = [];
  for (const candidate of connectionCandidates(index, connections, itemId)) {
    if (!isDirect(candidate.reach) || portCapacity(candidate.item) === null) {
      continue;
    }
    if (!seen.has(candidate.item.id)) {
      seen.add(candidate.item.id);
      out.push(candidate.item);
    }
  }
  return out;
}

/**
 * The link a drag from `from` onto `to` would make, or the reason it cannot.
 * A drag makes a direct copper patch (the common in-rack/in-room case); cable
 * reaches wherever any wire could, so there is no fiber fallback here — a fiber
 * link, or one over a run, is left to the Link sheet. The full connection rules
 * run again here (and on the Worker), so a drag can never make a link the form
 * could not.
 */
export function patchConnectionInput(
  index: ClientIndex,
  connections: readonly Connection[],
  from: PortRef,
  to: PortRef,
): PatchResult {
  if (from.itemId === to.itemId) {
    return { reason: 'A device cannot be linked to itself; drag onto a port on another device.' };
  }
  const reach = wiredReach(index, CABLE, from.itemId, to.itemId);
  if (reach === null) {
    return {
      reason: 'These devices are not within reach of a patch cord: same rack or same room.',
    };
  }
  if (reach.via === 'run') {
    return { reason: 'These devices are joined by a cable run — use Link to choose the run.' };
  }
  const input: ConnectionInput = {
    a: { itemId: from.itemId, port: from.port },
    b: { itemId: to.itemId, port: to.port },
    medium: CABLE,
    fiberMode: null,
    termination: COPPER_TERMINATIONS[0] ?? null,
    dropId: null,
    ...BLANK_LINK_DETAILS,
    notes: '',
  };
  const reason = validateConnection(index, connections, input);
  return reason === null ? { input } : { reason };
}
