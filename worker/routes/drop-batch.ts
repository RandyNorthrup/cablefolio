// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { dropBatchRows } from '../../shared/drop-batch.ts';
import { dropBatchInputSchema } from '../../shared/schemas/drop-batch.ts';
import { listDropsByRoom } from '../db/cable-drops.ts';
import { conflict, invalid } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { assertNewDrop, saveDrop } from './rooms.ts';
import { roomAndClient } from './rules.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { AppEnv } from '../app-env.ts';

// POST /api/rooms/:id/drops/batch  runs from a pattern: "PP1-{n}" with a
// start and a count makes PP1-1 … PP1-24 in one go, each landing one port
// further along the panel when the origin has a port. Every run goes
// through the same checks and the same save as "Add run" (rooms.ts), one
// history entry each; the whole batch is judged before the first row is
// written, so a label already in the room (409) or a port already taken
// (400) makes nothing.

export const dropBatchRoutes = new Hono<AppEnv>();

dropBatchRoutes.post('/:id/drops/batch', async (c) => {
  const id = c.req.param('id');
  const input = await parseJsonBody(c, dropBatchInputSchema);
  const { room, clientId } = await roomAndClient(c.env.DB, id);
  const rows = dropBatchRows(input);
  const existing = await listDropsByRoom(c.env.DB, id);
  const taken = new Set(existing.map((drop) => drop.label));
  const made = new Set<string>();
  for (const row of rows) {
    if (taken.has(row.label)) {
      throw conflict(`A run labeled ${row.label} already exists in this room`);
    }
    if (made.has(row.label)) {
      throw invalid(`The pattern makes the label ${row.label} more than once`);
    }
    made.add(row.label);
    await assertNewDrop(c.env.DB, room, row);
  }
  const drops: CableDrop[] = [];
  for (const row of rows) {
    drops.push(await saveDrop(c, room, clientId, row));
  }
  return c.json({ drops }, HTTP_STATUS.CREATED);
});
