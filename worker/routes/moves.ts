// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { describeMoveEffects } from '../../shared/moves.ts';
import { idSchema } from '../../shared/schemas/common.ts';
import {
  MOVE_TARGET_PARAM,
  type MoveKind,
  propertyMoveInputSchema,
  roomMoveInputSchema,
  type MoveSummary,
} from '../../shared/schemas/move.ts';
import { getClient } from '../db/clients.ts';
import { applyMove, moveImpact, type MoveTarget, type Subtree, subtreeOf } from '../db/moves.ts';
import { pathFor } from '../db/paths.ts';
import { getProperty } from '../db/properties.ts';
import { getRoom } from '../db/rooms.ts';
import { assertWritableAt } from '../http/archive-guard.ts';
import { canReach } from '../http/client-scope.ts';
import { conflict, invalid, notFound } from '../http/errors.ts';
import { assertFreshBefore } from '../http/preconditions.ts';
import { parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Moving a subtree:
//   GET  /api/rooms/:id/move?propertyId=…      what moving the room there would do
//   POST /api/rooms/:id/move                   move it, with the choices the preview offered
//   GET  /api/properties/:id/move?clientId=…   the same for a property under another client
//   POST /api/properties/:id/move
// The destination must be another parent (a room already in that property
// has nothing to move), and one the account can reach: a scoped account
// finds a destination outside its client as it finds any node there — not
// at all. A short ID already used at the destination is a 409 unless the
// body chooses another; every move is one history row, filed under the new
// path and the old one.

export const moveRoutes = new Hono<AppEnv>();

const ROOM_PATH = '/rooms/:id/move';
const PROPERTY_PATH = '/properties/:id/move';

/** The subtree behind `:id`, or the right 404. */
async function subtreeFor(c: Context<AppEnv>, kind: MoveKind): Promise<Subtree> {
  const subtree = await subtreeOf(c.env.DB, kind, c.req.param('id') ?? '');
  if (subtree === null) {
    throw notFound(kind === 'room' ? 'Room' : 'Property');
  }
  return subtree;
}

/**
 * A destination under a client the account cannot see — another organization's,
 * or one besides the client it is limited to — is, to it, not there.
 */
async function assertReachable(c: Context<AppEnv>, clientId: string, what: string): Promise<void> {
  if (!(await canReach(c, clientId))) {
    throw notFound(what);
  }
}

async function roomTarget(
  c: Context<AppEnv>,
  subtree: Subtree,
  propertyId: string,
): Promise<MoveTarget> {
  const property = await getProperty(c.env.DB, propertyId);
  if (property === null) {
    throw notFound('Property');
  }
  await assertReachable(c, property.clientId, 'Property');
  if (property.id === subtree.propertyId) {
    throw invalid('The room is already in that property');
  }
  await assertWritableAt(c.env.DB, { clientId: property.clientId, propertyId: property.id });
  const client = await getClient(c.env.DB, property.clientId);
  return {
    organizationId: c.get('organizationId'),
    clientId: property.clientId,
    propertyId: property.id,
    name: client === null ? property.name : `${property.name} (${client.name})`,
  };
}

async function propertyTarget(
  c: Context<AppEnv>,
  subtree: Subtree,
  clientId: string,
): Promise<MoveTarget> {
  const client = await getClient(c.env.DB, clientId);
  if (client === null) {
    throw notFound('Client');
  }
  await assertReachable(c, client.id, 'Client');
  if (client.id === subtree.clientId) {
    throw invalid('The property is already under that client');
  }
  await assertWritableAt(c.env.DB, { clientId: client.id, propertyId: null });
  return {
    organizationId: c.get('organizationId'),
    clientId: client.id,
    propertyId: subtree.id,
    name: client.name,
  };
}

/** The destination named in the preview's query. */
function queriedTarget(c: Context<AppEnv>, kind: MoveKind): string {
  const raw = c.req.query(MOVE_TARGET_PARAM[kind]);
  const parsed = z.safeParse(idSchema, raw);
  if (!parsed.success) {
    throw invalid(`Say where to move it: ?${MOVE_TARGET_PARAM[kind]}=<id>`);
  }
  return parsed.data;
}

/** "From Studio (Photo Co) to Clinic (Brand Co); 2 links removed; short ID now RM03". */
function describeMove(
  before: readonly PathEntry[] | null,
  summary: MoveSummary,
  identifierAfter: string,
): string {
  // The old parent is the entry before the node's own, which ends its path.
  const from = before === null ? undefined : before.slice(0, -1).at(-1);
  return [
    `From ${from === undefined ? 'elsewhere' : from.name} to ${summary.destination}`,
    ...describeMoveEffects(summary),
    ...(identifierAfter === summary.identifier.current ? [] : [`short ID now ${identifierAfter}`]),
  ].join('; ');
}

/** Refuse a move whose short ID is taken at the destination unless the body picks another. */
function assertIdentifierChosen(summary: MoveSummary, chosen: string | undefined): void {
  if (summary.identifier.taken && chosen === undefined) {
    throw conflict(
      `The short ID ${summary.identifier.current} is already used in ${summary.destination}; choose another (${summary.identifier.suggested} is free)`,
    );
  }
}

moveRoutes.get(ROOM_PATH, async (c) => {
  const subtree = await subtreeFor(c, 'room');
  const target = await roomTarget(c, subtree, queriedTarget(c, 'room'));
  return c.json({ summary: await moveImpact(c.env.DB, subtree, target) });
});

moveRoutes.post(ROOM_PATH, async (c) => {
  const input = await parseJsonBody(c, roomMoveInputSchema);
  const subtree = await subtreeFor(c, 'room');
  await assertFreshBefore(c, async () => await getRoom(c.env.DB, subtree.id));
  const target = await roomTarget(c, subtree, input.propertyId);
  const before = await pathFor(c.env.DB, 'room', subtree.id);
  const summary = await moveImpact(c.env.DB, subtree, target);
  assertIdentifierChosen(summary, input.identifier);
  await applyMove(c.env.DB, subtree, target, input, summary);
  const room = await getRoom(c.env.DB, subtree.id);
  if (room === null) {
    throw notFound('Room');
  }
  await logChange(c, {
    action: 'moved',
    type: 'room',
    id: room.id,
    summary: describeMove(before, summary, room.identifier),
    alsoUnder: (before ?? []).map((entry) => entry.id),
  });
  return c.json({ room, summary });
});

moveRoutes.get(PROPERTY_PATH, async (c) => {
  const subtree = await subtreeFor(c, 'property');
  const target = await propertyTarget(c, subtree, queriedTarget(c, 'property'));
  return c.json({ summary: await moveImpact(c.env.DB, subtree, target) });
});

moveRoutes.post(PROPERTY_PATH, async (c) => {
  const input = await parseJsonBody(c, propertyMoveInputSchema);
  const subtree = await subtreeFor(c, 'property');
  await assertFreshBefore(c, async () => await getProperty(c.env.DB, subtree.id));
  const target = await propertyTarget(c, subtree, input.clientId);
  const before = await pathFor(c.env.DB, 'property', subtree.id);
  const summary = await moveImpact(c.env.DB, subtree, target);
  assertIdentifierChosen(summary, input.identifier);
  await applyMove(c.env.DB, subtree, target, input, summary);
  const property = await getProperty(c.env.DB, subtree.id);
  if (property === null) {
    throw notFound('Property');
  }
  await logChange(c, {
    action: 'moved',
    type: 'property',
    id: property.id,
    summary: describeMove(before, summary, property.identifier),
    alsoUnder: (before ?? []).map((entry) => entry.id),
  });
  return c.json({ property, summary });
});
