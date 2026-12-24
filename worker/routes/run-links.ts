// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fiberModeOf } from '../../shared/cable.ts';
import { indexClient, validateConnection } from '../../shared/connections.ts';
import { BLANK_LINK_DETAILS } from '../../shared/schemas/connection.ts';
import { createConnection, deleteConnection, listConnectionsByClient } from '../db/connections.ts';
import { propertyIdOf } from '../db/paths.ts';
import { clientTree } from '../db/tree.ts';
import { invalid } from '../http/errors.ts';
import { logLink } from './history.ts';
import { assertDropOrigin, clientIdOfProperty } from './rules.ts';
import type { CableDrop, CableDropInput } from '../../shared/schemas/cable-drop.ts';
import type {
  Connection,
  ConnectionInput,
  LinkTermination,
} from '../../shared/schemas/connection.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// A cable run with a device at both ends is a link between them: the run is
// the cable. The Worker keeps that link in step with the run (made when both
// ends are set, replaced when an end changes, removed with the run), so the
// links list, the ports screen, the trace, and the map all show it without
// anyone linking the two by hand.

/** How the link over a run is terminated, from the run's own termination. */
function linkTermination(drop: Pick<CableDrop, 'cableType' | 'terminationType'>): LinkTermination {
  if (fiberModeOf(drop.cableType) !== null) {
    return drop.terminationType === 'sc' ? 'sc' : 'lc';
  }
  return drop.terminationType === 'rj45_plug' ? 'rj45' : 'keystone';
}

/** The link an active run with a device at both ends stands for; a spare, or a run ending elsewhere, stands for none. */
export function runLinkInput(drop: CableDrop): ConnectionInput | null {
  if (drop.status !== 'active' || drop.fromNode?.type !== 'item' || drop.toNode?.type !== 'item') {
    return null;
  }
  return {
    a: { itemId: drop.fromNode.id, port: drop.fromNode.port },
    b: { itemId: drop.toNode.id, port: drop.toNode.port },
    medium: fiberModeOf(drop.cableType) === null ? 'cable' : 'fiber',
    fiberMode: fiberModeOf(drop.cableType),
    termination: linkTermination(drop),
    dropId: drop.id,
    // The run is the cable; the link reads its type, length, color, and
    // verdict off the run rather than carrying its own copy.
    ...BLANK_LINK_DETAILS,
    notes: '',
  };
}

function sameEnd(end: Connection['a'], other: ConnectionInput['a']): boolean {
  return end.itemId === other.itemId && end.port === other.port;
}

/**
 * Whether a link already stands for the run: the same two devices on the
 * same ports over the same medium, either way round — a link made by hand
 * over the run names its ends in the order the person linked them,
 * and is the run's link all the same.
 */
function sameEnds(connection: Connection, input: ConnectionInput): boolean {
  return (
    connection.medium === input.medium &&
    ((sameEnd(connection.a, input.a) && sameEnd(connection.b, input.b)) ||
      (sameEnd(connection.a, input.b) && sameEnd(connection.b, input.a)))
  );
}

/** Both ends of a run must be in the property, on free ports, and not the same device. */
export async function assertDropEnds(
  db: D1Database,
  propertyId: string,
  input: Pick<CableDropInput, 'fromNode' | 'toNode'>,
  excludeDropId: string | null = null,
): Promise<void> {
  await assertDropOrigin(db, propertyId, input.fromNode, excludeDropId, 'from');
  await assertDropOrigin(db, propertyId, input.toNode, excludeDropId, 'to');
  if (
    input.fromNode !== null &&
    input.toNode !== null &&
    input.fromNode.type === 'item' &&
    input.toNode.type === 'item' &&
    input.fromNode.id === input.toNode.id
  ) {
    throw invalid('A run cannot go from a device back to the same device');
  }
}

/**
 * Whether the link a run would stand for is allowed, judged as if the run
 * were already saved (`drop` carries the id it has or will have). Throws
 * the rule that refuses it, so the run is not saved with a link it cannot
 * keep.
 */
export async function assertRunLink(db: D1Database, drop: CableDrop): Promise<void> {
  const input = runLinkInput(drop);
  if (input === null) {
    return;
  }
  const propertyId = await propertyIdOf(db, 'room', drop.roomId);
  const clientId = propertyId === null ? null : await clientIdOfProperty(db, propertyId);
  const tree = clientId === null ? null : await clientTree(db, clientId);
  if (clientId === null || tree === null) {
    throw invalid('The room this run lands in has no client');
  }
  const index = indexClient(tree);
  const drops = index.drops.some((entry) => entry.id === drop.id)
    ? index.drops.map((entry) => (entry.id === drop.id ? drop : entry))
    : [...index.drops, drop];
  const all = await listConnectionsByClient(db, clientId);
  const connections = all.filter((connection) => connection.dropId !== drop.id);
  const problem = validateConnection({ ...index, drops }, connections, input);
  if (problem !== null) {
    throw invalid(`The run would link its two ends, but: ${problem}`);
  }
}

/** Make, replace, or remove the link a saved run stands for. */
export async function syncRunLink(
  c: Context<AppEnv>,
  clientId: string,
  drop: CableDrop,
): Promise<void> {
  const wanted = runLinkInput(drop);
  const connections = await listConnectionsByClient(c.env.DB, clientId);
  const existing = connections.find((connection) => connection.dropId === drop.id);
  if (existing !== undefined && (wanted === null || !sameEnds(existing, wanted))) {
    await deleteConnection(c.env.DB, existing.id);
    await logLink(c, 'unlinked', existing, 'the run changed');
  }
  if (wanted !== null && (existing === undefined || !sameEnds(existing, wanted))) {
    const made = await createConnection(c.env.DB, clientId, wanted);
    await logLink(c, 'linked', made, 'the run joins them');
  }
}

/** Remove the link a run carried, before the run itself goes. */
export async function forgetRunLink(
  c: Context<AppEnv>,
  clientId: string,
  dropId: string,
): Promise<void> {
  const connections = await listConnectionsByClient(c.env.DB, clientId);
  const carried = connections.find((connection) => connection.dropId === dropId);
  if (carried !== undefined) {
    await deleteConnection(c.env.DB, carried.id);
    await logLink(c, 'unlinked', carried, 'the run was removed');
  }
}
