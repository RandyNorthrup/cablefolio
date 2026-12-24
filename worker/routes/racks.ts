// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { rackLayout, type UnitNumbering } from '../../shared/rack-layout.ts';
import { itemInputSchema } from '../../shared/schemas/item.ts';
import {
  landingSpan,
  rackReservationInputSchema,
  rackReservationPatchSchema,
  reservationClash,
  reservationRangeLabel,
  reservationRangeOk,
} from '../../shared/schemas/rack-reservation.ts';
import {
  type Rack,
  rackOrderSchema,
  type RackPatch,
  rackPatchSchema,
} from '../../shared/schemas/rack.ts';
import { countsFor } from '../db/counts.ts';
import { duplicateRack } from '../db/duplicate.ts';
import { listItemNamesInProperty, listItemsByRack, reorderRackItems } from '../db/items.ts';
import { propertyIdOf, pathForRack } from '../db/paths.ts';
import {
  createReservation,
  deleteReservation,
  getReservation,
  listReservationsByRack,
  updateReservation,
} from '../db/rack-reservations.ts';
import { getRack, touchRack, updateRack } from '../db/racks.ts';
import { conflict, invalid, notFound } from '../http/errors.ts';
import {
  assertFresh,
  assertFreshBefore,
  ifMatch,
  orStale,
  setEtag,
} from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { type EditAction, logChange, logEdit, removeNode } from './history.ts';
import { assertHolder, assertItemFitsContainer, assertRackFace, saveItem } from './rules.ts';
import type { RackDetail } from '../../shared/schemas/responses.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

export const rackRoutes = new Hono<AppEnv>();

rackRoutes.get('/:id', async (c) => {
  const id = c.req.param('id');
  const rack = await getRack(c.env.DB, id);
  const path = await pathForRack(c.env.DB, id);
  if (rack === null || path === null) {
    throw notFound('Rack');
  }
  const body: RackDetail = {
    rack,
    items: await listItemsByRack(c.env.DB, id),
    reservations: await listReservationsByRack(c.env.DB, id),
    path,
  };
  setEtag(c, rack.updatedAt);
  return c.json(body);
});

/** Apply an edit to a rack; a revert comes through here too, recorded as one. */
export async function patchRack(
  c: Context<AppEnv>,
  id: string,
  patch: RackPatch,
  action: EditAction = 'updated',
): Promise<Rack> {
  const existing = await getRack(c.env.DB, id);
  if (existing === null) {
    throw notFound('Rack');
  }
  const rack = await orStale(
    await updateRack(c.env.DB, id, patch, ifMatch(c)),
    async () => await getRack(c.env.DB, id),
  );
  await logEdit(c, 'rack', existing, patch, action);
  return rack;
}

rackRoutes.patch('/:id', async (c) => {
  const rack = await patchRack(c, c.req.param('id'), await parseJsonBody(c, rackPatchSchema));
  return c.json({ rack });
});

rackRoutes.delete('/:id', async (c) => {
  const id = c.req.param('id');
  await assertFreshBefore(c, async () => await getRack(c.env.DB, id));
  if (!(await removeNode(c, 'rack', id))) {
    throw notFound('Rack');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

rackRoutes.get('/:id/counts', async (c) => {
  const id = c.req.param('id');
  if ((await getRack(c.env.DB, id)) === null) {
    throw notFound('Rack');
  }
  return c.json(await countsFor(c.env.DB, 'rack', id));
});

rackRoutes.post('/:id/items', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, itemInputSchema);
  if ((await getRack(c.env.DB, id)) === null) {
    throw notFound('Rack');
  }
  assertItemFitsContainer(input.type, input.details, { rackId: id });
  const propertyId = await propertyIdOf(c.env.DB, 'rack', id);
  if (propertyId === null) {
    throw notFound('Rack');
  }
  return await saveItem(
    c,
    { rackId: id, parentItemId: input.parentItemId },
    propertyId,
    input,
    given,
    async () => {
      await assertHolder(c.env.DB, id, input.parentItemId, input.type);
      // A mounted device is checked against the rear rule; a held one takes no
      // unit.
      if (input.parentItemId === null) {
        await assertRackFace(c.env.DB, id, {
          units: input.units,
          face: input.face,
          fullDepth: input.fullDepth,
        });
        // A mounted device lands below what is already there; unless the
        // request carries a clear override, it may not land on reserved units.
        if (c.req.query('allowReserved') !== 'true') {
          await assertReservationClear(c.env.DB, id, input.units);
        }
      }
    },
  );
});

/** A copy of the rack in the same room, with copies of everything mounted in it. */
rackRoutes.post('/:id/duplicate', async (c) => {
  const id = c.req.param('id');
  const rack = await getRack(c.env.DB, id);
  if (rack === null) {
    throw notFound('Rack');
  }
  assertFresh(ifMatch(c), rack);
  const propertyId = await propertyIdOf(c.env.DB, 'rack', id);
  if (propertyId === null) {
    throw notFound('Rack');
  }
  const names = await listItemNamesInProperty(c.env.DB, propertyId);
  const copy = await duplicateRack(c.env.DB, rack, await listItemsByRack(c.env.DB, id), names);
  await logChange(c, {
    action: 'duplicated',
    type: 'rack',
    id: copy.id,
    summary: `Copied from ${rack.name}`,
  });
  return c.json({ rack: copy }, HTTP_STATUS.CREATED);
});

/**
 * Replace the top-to-bottom order; the list must name every item exactly
 * once. The rack itself is stamped as changed, so its `updatedAt` — the
 * version this route's `If-Match` quotes, and what the sync manifest reads —
 * moves with the order rather than standing still while its contents shuffle.
 */
rackRoutes.put('/:id/order', async (c) => {
  const id = c.req.param('id');
  const { itemIds } = await parseJsonBody(c, rackOrderSchema);
  if ((await getRack(c.env.DB, id)) === null) {
    throw notFound('Rack');
  }
  await orStale(await touchRack(c.env.DB, id, ifMatch(c)), async () => await getRack(c.env.DB, id));
  const existing = await listItemsByRack(c.env.DB, id);
  const current = existing.map((item) => item.id);
  const proposed = new Set(itemIds);
  if (
    proposed.size !== itemIds.length ||
    current.length !== itemIds.length ||
    current.some((itemId) => !proposed.has(itemId))
  ) {
    throw invalid('The order must list every device in the rack exactly once');
  }
  await reorderRackItems(c.env.DB, id, itemIds);
  const items = await listItemsByRack(c.env.DB, id);
  await logChange(c, {
    action: 'reordered',
    type: 'rack',
    id,
    summary: `Top to bottom: ${items
      .filter((item) => item.parentItemId === null)
      .map((item) => item.name)
      .join(', ')}`,
  });
  return c.json({ items });
});

/**
 * Throws a 409 when a new mounted device of `incomingUnits` would land on a
 * reserved span. The device lands below everything already mounted, so its span
 * is worked out from the units in use and the rack's height; a rack with no
 * height set has no unit numbers a reservation can name, so nothing is reserved
 * against it.
 */
async function assertReservationClear(
  db: D1Database,
  rackId: string,
  incomingUnits: number | null,
): Promise<void> {
  const rack = await getRack(db, rackId);
  if (rack === null) {
    return;
  }
  const reservations = await listReservationsByRack(db, rackId);
  if (reservations.length === 0) {
    return;
  }
  const mounted = await listItemsByRack(db, rackId);
  const used = rackLayout(rack.units, mounted).used;
  const span = landingSpan(used, rack.units, incomingUnits ?? 1);
  if (span === null) {
    return;
  }
  const clash = reservationClash(reservations, span);
  if (clash !== null) {
    throw conflict(
      `${reservationRangeLabel(clash, rackUnitNumbering(rack))} is reserved for ${clash.label}. Place it anyway to override.`,
    );
  }
}

/**
 * How a rack's reservations read: in its own numbering over its height, or as
 * stored when it has no height a unit number could map over.
 */
function rackUnitNumbering(rack: Rack): UnitNumbering | null {
  return rack.units === null ? null : { from: rack.numbering, rows: rack.units };
}

/** The numbering of the rack a reservation is on; as stored when the rack is gone. */
async function reservationNumbering(db: D1Database, rackId: string): Promise<UnitNumbering | null> {
  const rack = await getRack(db, rackId);
  return rack === null ? null : rackUnitNumbering(rack);
}

// Reservations of a rack's units:
//   POST   /api/racks/:id/reservations   hold a range { startUnit, endUnit, label, owner? }
//   PATCH  /api/reservations/:id          change a range, its label, or its owner
//   DELETE /api/reservations/:id          release it
// A reservation belongs to a rack and cascades away with it; the range is
// whole (start at or below end), each end a real unit the schema bounds.

rackRoutes.post('/:id/reservations', async (c) => {
  const id = c.req.param('id');
  const input = await parseJsonBody(c, rackReservationInputSchema);
  const rack = await getRack(c.env.DB, id);
  if (rack === null) {
    throw notFound('Rack');
  }
  if (!reservationRangeOk(input)) {
    throw invalid('A reservation starts at or below the unit it ends on');
  }
  const reservation = await createReservation(c.env.DB, id, input);
  await logChange(c, {
    action: 'updated',
    type: 'rack',
    id,
    summary: `Reserved ${reservationRangeLabel(reservation, rackUnitNumbering(rack))} for ${reservation.label}`,
  });
  return c.json({ reservation }, HTTP_STATUS.CREATED);
});

/** Edits to a reservation live on their own path so the rack id is not repeated. */
export const reservationRoutes = new Hono<AppEnv>();

reservationRoutes.patch('/reservations/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, rackReservationPatchSchema);
  const existing = await getReservation(c.env.DB, id);
  if (existing === null) {
    throw notFound('Reservation');
  }
  const merged = {
    startUnit: patch.startUnit ?? existing.startUnit,
    endUnit: patch.endUnit ?? existing.endUnit,
  };
  if (!reservationRangeOk(merged)) {
    throw invalid('A reservation starts at or below the unit it ends on');
  }
  const reservation = await updateReservation(c.env.DB, id, patch, ifMatch(c));
  if (reservation === null) {
    throw notFound('Reservation');
  }
  await logChange(c, {
    action: 'updated',
    type: 'rack',
    id: existing.rackId,
    summary: `Reservation ${reservationRangeLabel(reservation, await reservationNumbering(c.env.DB, existing.rackId))} for ${reservation.label} changed`,
  });
  return c.json({ reservation });
});

reservationRoutes.delete('/reservations/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await getReservation(c.env.DB, id);
  if (existing === null) {
    throw notFound('Reservation');
  }
  await deleteReservation(c.env.DB, id);
  await logChange(c, {
    action: 'updated',
    type: 'rack',
    id: existing.rackId,
    summary: `Reservation ${reservationRangeLabel(existing, await reservationNumbering(c.env.DB, existing.rackId))} released`,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
