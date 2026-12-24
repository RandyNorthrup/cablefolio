// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { indexClient } from '../../shared/connections.ts';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { switchStackInputSchema } from '../../shared/schemas/switch-stack.ts';
import { describeStack } from '../../shared/switch-stacks.ts';
import { getClient } from '../db/clients.ts';
import {
  createStack,
  deleteStack,
  getStack,
  listStacksByClient,
  replaceStack,
} from '../db/switch-stacks.ts';
import { clientTree } from '../db/tree.ts';
import { assertDevicesWritable } from '../http/archive-guard.ts';
import { notFound } from '../http/errors.ts';
import { replayedCreate } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import { assertStack } from './rules.ts';
import type { SwitchStack } from '../../shared/schemas/switch-stack.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Switch stacks, scoped to a client:
//   GET    /api/clients/:id/stacks   every stack of the client
//   POST   /api/clients/:id/stacks   make one { name, members } (shared rules decide)
//   PUT    /api/stacks/:id           rename it and replace its members
//   DELETE /api/stacks/:id           take the switches out of it
// A stack is read with the client tree everywhere it is shown; these are its
// writes. Each is recorded in the history of every switch it touches.

export const stackRoutes = new Hono<AppEnv>();

/** Record a stack change under each switch it names, before and after. */
async function logStack(
  c: Context<AppEnv>,
  verb: 'made' | 'changed' | 'removed',
  stack: SwitchStack,
  before: SwitchStack | null = null,
): Promise<void> {
  const tree = await clientTree(c.env.DB, stack.clientId);
  if (tree === null) {
    throw new Error('A stack was written for a client that is not there');
  }
  const index = indexClient(tree);
  const touched = new Set([
    ...stack.members.map((member) => member.itemId),
    ...(before?.members ?? []).map((member) => member.itemId),
  ]);
  for (const itemId of touched) {
    // A switch since deleted has no history to write to.
    if (index.items.has(itemId)) {
      await logChange(c, {
        action: 'updated',
        type: 'item',
        id: itemId,
        summary: `Stack ${verb}: ${describeStack(index, stack)}`,
      });
    }
  }
}

stackRoutes.get('/clients/:id/stacks', async (c) => {
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return c.json({ stacks: await listStacksByClient(c.env.DB, id) });
});

stackRoutes.post('/clients/:id/stacks', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, switchStackInputSchema);
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  const replay = await replayedCreate(given, input, async (at) => await getStack(c.env.DB, at), {
    clientId: id,
  });
  if (replay !== null) {
    return c.json({ stack: replay });
  }
  // The members are named in the body, not the path, so the archive guard
  // cannot see them; a stack is refused when any member sits in an archived
  // property, as a link or a power feed is.
  await assertDevicesWritable(
    c.env.DB,
    c.get('organizationId'),
    input.members.map((member) => member.itemId),
  );
  await assertStack(c.env.DB, id, input, null);
  const stack = await createStack(c.env.DB, id, input, given ?? undefined);
  await logStack(c, 'made', stack);
  return c.json({ stack }, HTTP_STATUS.CREATED);
});

stackRoutes.put('/stacks/:id', async (c) => {
  const id = c.req.param('id');
  const input = await parseJsonBody(c, switchStackInputSchema);
  const existing = await getStack(c.env.DB, id);
  if (existing === null) {
    throw notFound('Stack');
  }
  await assertDevicesWritable(
    c.env.DB,
    c.get('organizationId'),
    input.members.map((member) => member.itemId),
  );
  await assertStack(c.env.DB, existing.clientId, input, id);
  const stack = await replaceStack(c.env.DB, id, input);
  if (stack === null) {
    throw notFound('Stack');
  }
  await logStack(c, 'changed', stack, existing);
  return c.json({ stack });
});

stackRoutes.delete('/stacks/:id', async (c) => {
  const id = c.req.param('id');
  const stack = await getStack(c.env.DB, id);
  if (stack === null || !(await deleteStack(c.env.DB, id))) {
    throw notFound('Stack');
  }
  await logStack(c, 'removed', stack);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
