// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { LABEL_PATH_SEPARATOR } from '../../shared/labels.ts';
import { cableDropSchema } from '../../shared/schemas/cable-drop.ts';
import { pathSchema, type PathEntry } from '../../shared/schemas/common.ts';
import { itemSchema } from '../../shared/schemas/item.ts';
import { rackSchema } from '../../shared/schemas/rack.ts';
import { roomSchema } from '../../shared/schemas/room.ts';
import { allEntities } from './store.ts';
import type { LabelCandidate } from '../../shared/label-match.ts';
import type { StoredEntity } from './db.ts';

// The label reader's records when there is no signal. Search is a server read
// and is never kept, so with no connection the reader matches against the copy
// this device keeps of its offline properties instead: every device, run, room,
// and rack held there, with the values a label can name them by. The matching
// itself is shared/label-match.ts, the same rules the Worker applies online.

/** The node's own entry is the last on its path; the place is everything above it. */
function placeOf(path: readonly PathEntry[]): string {
  return path
    .slice(0, -1)
    .map((entry) => entry.name)
    .join(LABEL_PATH_SEPARATOR);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The kept node under `key` and its path, or null when the entry is not a whole node read. */
function keptNode<T>(
  entity: StoredEntity,
  key: string,
  parse: (value: unknown) => { success: true; data: T } | { success: false },
): { node: T; path: PathEntry[] } | null {
  const { body } = entity;
  if (!isRecord(body)) {
    return null;
  }
  const node = parse(body[key]);
  const path = pathSchema.safeParse(body['path']);
  return node.success && path.success ? { node: node.data, path: path.data } : null;
}

/** Where a path says a node is: its property, and its client at the top. */
function scopeOf(path: readonly PathEntry[]): { propertyId: string | null; clientId: string } {
  return {
    propertyId: path.find((entry) => entry.type === 'property')?.id ?? null,
    clientId: path[0]?.id ?? '',
  };
}

const NONE = { serial: '', macs: [], cableId: '', detail: '' } as const;

interface KeptRun {
  readonly candidate: LabelCandidate;
  readonly toId: string | null;
  readonly toPort: number | null;
}

function itemCandidate(entity: StoredEntity): LabelCandidate | null {
  const kept = keptNode(entity, 'item', (value) => itemSchema.safeParse(value));
  if (kept === null) {
    return null;
  }
  const { node, path } = kept;
  return {
    ...NONE,
    type: 'item',
    id: node.id,
    name: node.name,
    path: placeOf(path),
    ...scopeOf(path),
    identifier: node.identifier,
    serial: node.serial,
    macs: [node.macAddress, ...node.extraMacs.map((entry) => entry.mac)].filter(
      (mac) => mac !== '',
    ),
  };
}

function runOf(entity: StoredEntity): KeptRun | null {
  const kept = keptNode(entity, 'drop', (value) => cableDropSchema.safeParse(value));
  if (kept === null) {
    return null;
  }
  const { node, path } = kept;
  return {
    candidate: {
      ...NONE,
      type: 'drop',
      id: node.id,
      name: node.label,
      path: placeOf(path),
      ...scopeOf(path),
      identifier: node.identifier,
      cableId: node.cableId,
    },
    toId: node.toNode?.id ?? null,
    toPort: node.toNode?.port ?? null,
  };
}

function placeCandidate(entity: StoredEntity, type: 'room' | 'rack'): LabelCandidate | null {
  const kept =
    type === 'room'
      ? keptNode(entity, 'room', (value) => roomSchema.safeParse(value))
      : keptNode(entity, 'rack', (value) => rackSchema.safeParse(value));
  if (kept === null) {
    return null;
  }
  const { node, path } = kept;
  return {
    ...NONE,
    type,
    id: node.id,
    name: node.name,
    path: placeOf(path),
    ...scopeOf(path),
    identifier: node.identifier,
  };
}

/** Every record kept on this device that a label could name. */
export async function keptLabelCandidates(): Promise<LabelCandidate[]> {
  const candidates: LabelCandidate[] = [];
  const runs: KeptRun[] = [];
  for (const entity of await allEntities()) {
    const [segment = '', id, ...more] = entity.key.split('/');
    if (id === undefined || more.length > 0) {
      continue;
    }
    switch (segment) {
      case 'items': {
        const candidate = itemCandidate(entity);
        if (candidate !== null) candidates.push(candidate);
        break;
      }
      case 'drops': {
        const run = runOf(entity);
        if (run !== null) runs.push(run);
        break;
      }
      case 'rooms':
      case 'racks': {
        const candidate = placeCandidate(entity, segment === 'rooms' ? 'room' : 'rack');
        if (candidate !== null) candidates.push(candidate);
        break;
      }
      default: {
        // Notes, photos, lists, and the rest name nothing a label carries.
        break;
      }
    }
  }
  // A run names where it goes once every kept node's name is known.
  const names = new Map(candidates.map((candidate) => [candidate.id, candidate.name]));
  for (const { candidate, toId, toPort } of runs) {
    const name = toId === null ? undefined : names.get(toId);
    candidates.push({
      ...candidate,
      detail:
        name === undefined ? '' : `→ ${name}${toPort === null ? '' : ` port ${String(toPort)}`}`,
    });
  }
  return candidates;
}
