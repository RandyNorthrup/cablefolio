// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { archiveNodeAttachments, attachmentNodesUnder } from './attachments.ts';
import { deleteContactsUnder } from './contacts.ts';
import { deleteNotesUnder } from './notes.ts';
import { pathFor } from './paths.ts';
import {
  type ArchiveRecord,
  archiveNodePhotos,
  type PhotoNode,
  photoNodesUnder,
} from './photos.ts';
import { deletePinsUnder } from './plan-pins.ts';
import { binStatements } from './recycle-bin.ts';
import type { NodeType } from '../../shared/schemas/common.ts';
import type { ScopeType } from './scope.ts';

// Deleting a node removes its subtree. D1's foreign keys cascade through
// properties, rooms, racks, items, and drops (and from a property through
// its checklists to their steps); notes, contacts, and floor-plan pins key
// their node polymorphically and go in the same batch; photos and attachments have
// no foreign key and are never deleted with a node: every current one
// beneath it is archived instead, in the same batch (one D1 transaction),
// with the name and path its node had at that moment, so the record still
// reads after the node is gone. The bytes stay in R2 until a manager
// removes the archived photo or file for good.

const TABLES: Readonly<Record<ScopeType, string>> = {
  client: 'clients',
  property: 'properties',
  room: 'rooms',
  rack: 'racks',
  item: 'items',
};

const KIND_LABELS: Readonly<Record<NodeType, string>> = {
  client: 'Client',
  property: 'Property',
  room: 'Room',
  rack: 'Rack',
  item: 'Device',
  drop: 'Cable run',
};

/** The archive reason written on every photo and file a delete takes with it: `Device "Core switch" deleted`. */
export function deletionReason(type: NodeType, name: string): string {
  return `${KIND_LABELS[type]} "${name}" deleted`;
}

/** Who is deleting, and the reason to write on the photos and files beneath. */
export interface DeleteActor {
  readonly userId: string;
  readonly username: string;
  readonly reason: string;
  /** The organization the delete happens in; the recycle bin entry keeps it. */
  readonly organizationId: string;
}

/** The actor's record with the node's name and path as they are right now. */
async function recordFor(
  db: D1Database,
  node: PhotoNode,
  actor: DeleteActor,
): Promise<ArchiveRecord> {
  const path = await pathFor(db, node.type, node.id);
  const last = path?.at(-1);
  if (path === null || last === undefined) {
    throw new Error(`Cannot archive the photos and files of a ${node.type} that has no path`);
  }
  return { ...actor, nodeName: last.name, path };
}

/** Statements archiving the current photos and files of the given nodes. */
async function archiveStatements(
  db: D1Database,
  actor: DeleteActor,
  photoNodes: readonly PhotoNode[],
  attachmentNodes: readonly PhotoNode[],
): Promise<D1PreparedStatement[]> {
  return await Promise.all([
    ...photoNodes.map(async (node) =>
      archiveNodePhotos(db, node, await recordFor(db, node, actor)),
    ),
    ...attachmentNodes.map(async (node) =>
      archiveNodeAttachments(db, node, await recordFor(db, node, actor)),
    ),
  ]);
}

/**
 * Delete a node and everything under it, archiving the photos and files
 * beneath; false if the node did not exist.
 */
export async function deleteSubtree(
  db: D1Database,
  type: ScopeType,
  id: string,
  actor: DeleteActor,
  summary = '',
): Promise<boolean> {
  const path = await pathFor(db, type, id);
  if (path === null) {
    return false;
  }
  const archives = await archiveStatements(
    db,
    actor,
    await photoNodesUnder(db, type, id),
    await attachmentNodesUnder(db, type, id),
  );
  const results = await db.batch([
    // The bin keeps what the rest of the batch takes away.
    ...(await binStatements(db, type, id, path, summary, actor)),
    ...archives,
    deleteNotesUnder(db, type, id),
    deleteContactsUnder(db, type, id),
    deletePinsUnder(db, type, id),
    db.prepare(`DELETE FROM ${TABLES[type]} WHERE id = ?1`).bind(id),
  ]);
  return (results.at(-1)?.meta.changes ?? 0) > 0;
}

/**
 * The statements that archive one node's own photos and files, for a
 * delete that is not a subtree cascade (a cable run, which has nothing
 * beneath it): the same record a cascade writes, under the actor's reason.
 */
export async function archiveNodeMedia(
  db: D1Database,
  node: PhotoNode,
  actor: DeleteActor,
): Promise<D1PreparedStatement[]> {
  return await archiveStatements(db, actor, [node], [node]);
}
