// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { type Attachment, attachmentLabel } from '../../shared/schemas/attachment.ts';
import {
  isPlanImage,
  type PlanPin,
  planPinInputSchema,
  type PlanPinNodeType,
  planPinNodeTypeSchema,
} from '../../shared/schemas/plan.ts';
import { getAttachment } from '../db/attachments.ts';
import { pathFor } from '../db/paths.ts';
import { isUnderNode, listPins, placePin, removePin, type StoredPin } from '../db/plan-pins.ts';
import { canReach } from '../http/client-scope.ts';
import { invalid, notFound, unsupportedMedia } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { logChange } from './history.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { AppEnv } from '../app-env.ts';
import type { ScopeType } from '../db/scope.ts';
import type { Context } from 'hono';

// Pins on a floor plan:
//   GET    /api/attachments/:id/pins                      every pin, with each node's name and path
//   PUT    /api/attachments/:id/pins/:nodeType/:nodeId    place or move one { x, y }
//   DELETE /api/attachments/:id/pins/:nodeType/:nodeId    take it off
// The plan is an attachment of kind 'plan' whose bytes are an image;
// anything else is a 415, because there is nothing to pin onto. A pin's
// node must lie under the node the plan hangs off (a plan on a room reaches
// that room and its sub-rooms; a plan on a property reaches the whole
// property), which is the same subtree the delete cascade uses. Each write
// is recorded on the pinned node's own change history, naming the plan.

export const planRoutes = new Hono<AppEnv>();

const PIN_PATH = '/attachments/:id/pins/:nodeType/:nodeId';

/** Node types a plan can hang off that have a subtree; a plan on a cable run reaches nothing. */
const PLAN_SCOPES: Readonly<Record<Attachment['nodeType'], ScopeType | null>> = {
  client: 'client',
  property: 'property',
  room: 'room',
  rack: 'rack',
  item: 'item',
  drop: null,
};

/** The plan named by `:id`: 404 when there is no such file, 415 when it is not a plan image. */
async function planFrom(c: Context<AppEnv>): Promise<Attachment> {
  const stored = await getAttachment(c.env.DB, z.parse(z.string(), c.req.param('id')));
  if (stored === null) {
    throw notFound('File');
  }
  if (!isPlanImage(stored.attachment)) {
    throw unsupportedMedia('Only a plan that is an image can carry pins');
  }
  return stored.attachment;
}

/** The node a pin points at, named by `:nodeType/:nodeId`. */
function pinTarget(c: Context<AppEnv>): { type: PlanPinNodeType; id: string } {
  return {
    type: z.parse(planPinNodeTypeSchema, c.req.param('nodeType')),
    id: z.parse(z.string(), c.req.param('nodeId')),
  };
}

/**
 * The pinned node's path, checked against the plan: 404 when there is no
 * such node, 400 when it exists somewhere else in the map.
 */
async function pathUnderPlan(
  c: Context<AppEnv>,
  plan: Attachment,
  target: { type: PlanPinNodeType; id: string },
): Promise<PathEntry[]> {
  const path = await pathFor(c.env.DB, target.type, target.id);
  // Another organization's node is answered as one that is not there.
  const client = path?.[0];
  if (path === null || client === undefined || !(await canReach(c, client.id))) {
    throw notFound(`The ${target.type}`);
  }
  const scope = PLAN_SCOPES[plan.nodeType];
  if (
    scope === null ||
    !(await isUnderNode(c.env.DB, scope, plan.nodeId, target.type, target.id))
  ) {
    throw invalid(
      `That ${target.type} is not under the ${plan.nodeType} this plan belongs to, so it cannot be pinned on it`,
    );
  }
  return path;
}

/** A stored pin with the node's name and path, as the API returns it. */
function withNode(pin: StoredPin, path: readonly PathEntry[]): PlanPin {
  return { ...pin, name: path.at(-1)?.name ?? '', path: [...path] };
}

planRoutes.get('/attachments/:id/pins', async (c) => {
  const plan = await planFrom(c);
  const stored = await listPins(c.env.DB, plan.id);
  const pins: PlanPin[] = [];
  for (const pin of stored) {
    const path = await pathFor(c.env.DB, pin.nodeType, pin.nodeId);
    if (path === null) {
      // The cascade takes a node's pins with the node; a pin without one is a defect.
      throw new Error(`Pin ${pin.id} points at a ${pin.nodeType} that no longer exists`);
    }
    pins.push(withNode(pin, path));
  }
  return c.json({ pins });
});

planRoutes.put(PIN_PATH, async (c) => {
  const input = await parseJsonBody(c, planPinInputSchema);
  const plan = await planFrom(c);
  const target = pinTarget(c);
  const path = await pathUnderPlan(c, plan, target);
  const { pin, moved } = await placePin(c.env.DB, plan.id, target.type, target.id, input);
  await logChange(c, {
    action: moved ? 'pin_moved' : 'pin_placed',
    type: target.type,
    id: target.id,
    path,
    summary: `${moved ? 'Pin moved on' : 'Pinned on'} ${attachmentLabel(plan)}`,
  });
  return c.json({ pin: withNode(pin, path) });
});

planRoutes.delete(PIN_PATH, async (c) => {
  const plan = await planFrom(c);
  const target = pinTarget(c);
  const path = await pathUnderPlan(c, plan, target);
  const pin = await removePin(c.env.DB, plan.id, target.type, target.id);
  if (pin === null) {
    throw notFound('The pin');
  }
  await logChange(c, {
    action: 'pin_removed',
    type: target.type,
    id: target.id,
    path,
    summary: `Pin removed from ${attachmentLabel(plan)}`,
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
