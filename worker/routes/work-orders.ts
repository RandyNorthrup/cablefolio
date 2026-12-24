// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { showValue } from '../../shared/history.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { canRemoveChecklist } from '../../shared/roles.ts';
import { shownName } from '../../shared/schemas/user.ts';
import {
  WORK_ORDER_LINE_KIND_LABELS,
  workOrderCompleteInputSchema,
  workOrderInputSchema,
  workOrderLineInputSchema,
  workOrderLinePatchSchema,
  workOrderPatchSchema,
} from '../../shared/schemas/work-order.ts';
import {
  canVerifyWorkOrderLine,
  remainingUnaddressedLines,
  unaddressedWorkOrderLines,
} from '../../shared/work-orders.ts';
import { organizationOfProperty } from '../db/clients.ts';
import { getItem } from '../db/items.ts';
import { pathForProperty } from '../db/paths.ts';
import { getProperty } from '../db/properties.ts';
import { listSignoffs, signatureKeysOf } from '../db/signoffs.ts';
import { nowIso } from '../db/time.ts';
import {
  addWorkOrderLine,
  completeWorkOrder,
  createWorkOrder,
  deleteWorkOrder,
  deleteWorkOrderLine,
  getWorkOrder,
  getWorkOrderLine,
  listWorkOrderLines,
  listWorkOrders,
  materialsOf,
  plannedItemIds,
  subjectPropertyId,
  updateWorkOrder,
  updateWorkOrderLine,
  type WorkOrderActor,
  workOrderListsSubject,
} from '../db/work-orders.ts';
import { conflict, forbidden, invalid, notFound } from '../http/errors.ts';
import { assertFresh, ifMatch, orStale, replayedCreate, setEtag } from '../http/preconditions.ts';
import { parseCreateBody, parseJsonBody, parseOptionalJsonBody } from '../http/validate.ts';
import { logChange, logEdit } from './history.ts';
import { assertUnsigned } from './signoffs.ts';
import type { WorkOrder, WorkOrderDetail } from '../../shared/schemas/work-order.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Work orders on a property and their lines:
//   GET    /api/properties/:id/work-orders   each with done/total counts
//   POST   /api/properties/:id/work-orders   { title, state?, scheduledOn?, assignee?, notes? } → 201
//   GET    /api/work-orders/:id              { workOrder, lines, materials, path }
//   PATCH  /api/work-orders/:id              any of the fields
//   DELETE /api/work-orders/:id              by its maker or a manager
//   POST   /api/work-orders/:id/lines        { kind, subjectId, note? } → 201 { line }
//   PATCH  /api/work-order-lines/:id         { done?, note?, position? }
//   DELETE /api/work-order-lines/:id
//   POST   /api/work-orders/:id/complete     every line done, the planned devices installed
// A line's subject must sit on the same property and may be listed once. The
// property's history gets an entry for an order added, completed, or removed; a
// completion also records each device's status change on the device itself, so
// the map's history says why it became installed. An order the customer signed
// off (worker/routes/signoffs.ts) is locked: every write below is refused until
// a manager re-opens it, and its detail carries its sign-offs.

export const workOrderRoutes = new Hono<AppEnv>();

/** The length of a YYYY-MM-DD date at the front of an ISO timestamp. */
const DATE_LENGTH = 10;

function actorOf(c: Context<AppEnv>): WorkOrderActor {
  const user = c.get('user');
  return { userId: user.id, username: user.username, displayName: user.displayName };
}

async function workOrderOrThrow(c: Context<AppEnv>, id: string): Promise<WorkOrder> {
  const order = await getWorkOrder(c.env.DB, id);
  if (order === null) {
    throw notFound('Work order');
  }
  return order;
}

/** History on the property, in the order's title (plus close reason when given). */
async function logOnProperty(
  c: Context<AppEnv>,
  order: WorkOrder,
  action: 'work_order_added' | 'work_order_completed' | 'work_order_removed',
  detail = '',
): Promise<void> {
  const title = showValue(order.title);
  await logChange(c, {
    action,
    type: 'property',
    id: order.propertyId,
    summary: detail === '' ? title : `${title} — ${showValue(detail)}`,
  });
}

function closeGateMessage(count: number): string {
  const subject = count === 1 ? '1 record has' : `${String(count)} records have`;
  return `${subject} not been edited or verified since this work order opened — edit or verify each record, or give a reason to close`;
}

workOrderRoutes.get('/properties/:id/work-orders', async (c) => {
  const id = c.req.param('id');
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  return c.json({ workOrders: await listWorkOrders(c.env.DB, id) });
});

workOrderRoutes.post('/properties/:id/work-orders', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, workOrderInputSchema);
  if ((await getProperty(c.env.DB, id)) === null) {
    throw notFound('Property');
  }
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getWorkOrder(c.env.DB, at),
    { propertyId: id, userId: c.get('user').id },
  );
  if (replay !== null) {
    return c.json({ workOrder: replay });
  }
  const workOrder = await createWorkOrder(
    c.env.DB,
    { ...actorOf(c), propertyId: id, input },
    given ?? undefined,
  );
  await logOnProperty(c, workOrder, 'work_order_added');
  return c.json({ workOrder }, HTTP_STATUS.CREATED);
});

workOrderRoutes.get('/work-orders/:id', async (c) => {
  const workOrder = await workOrderOrThrow(c, c.req.param('id'));
  const path = await pathForProperty(c.env.DB, workOrder.propertyId);
  if (path === null) {
    throw notFound('Work order');
  }
  const lines = await listWorkOrderLines(c.env.DB, workOrder.id);
  const body: WorkOrderDetail = {
    workOrder,
    lines,
    materials: materialsOf(lines),
    signoffs: await listSignoffs(c.env.DB, { kind: 'work_order', id: workOrder.id }),
    path,
  };
  setEtag(c, workOrder.updatedAt);
  return c.json(body);
});

workOrderRoutes.patch('/work-orders/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, workOrderPatchSchema);
  const existing = await workOrderOrThrow(c, id);
  await assertUnsigned(c, { kind: 'work_order', id });
  if (patch.state === 'done' && existing.state !== 'done') {
    const pending = unaddressedWorkOrderLines(
      await listWorkOrderLines(c.env.DB, id),
      existing.createdAt,
    );
    const reason = patch.closeReason ?? '';
    if (pending.length > 0 && reason === '') {
      throw invalid(closeGateMessage(pending.length));
    }
  }
  const workOrder = await orStale(
    await updateWorkOrder(c.env.DB, id, patch, ifMatch(c)),
    async () => await getWorkOrder(c.env.DB, id),
  );
  return c.json({ workOrder });
});

workOrderRoutes.delete('/work-orders/:id', async (c) => {
  const workOrder = await workOrderOrThrow(c, c.req.param('id'));
  assertFresh(ifMatch(c), workOrder);
  // The same rule as a checklist: whoever made it, or a manager.
  if (!canRemoveChecklist(c.get('user'), workOrder.userId)) {
    throw forbidden('Only whoever made the work order or an admin can remove it');
  }
  const subject = { kind: 'work_order', id: workOrder.id } as const;
  await assertUnsigned(c, subject);
  // The signatures of sign-offs since re-opened go with the order, bytes and all.
  const signatures = await signatureKeysOf(c.env.DB, subject);
  await logOnProperty(c, workOrder, 'work_order_removed');
  if (!(await deleteWorkOrder(c.env.DB, workOrder.id))) {
    throw notFound('Work order');
  }
  if (signatures.length > 0) {
    await c.env.PHOTOS.delete(signatures);
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

workOrderRoutes.post('/work-orders/:id/lines', async (c) => {
  const id = c.req.param('id');
  const { input, id: given } = await parseCreateBody(c, workOrderLineInputSchema);
  const workOrder = await workOrderOrThrow(c, id);
  const replay = await replayedCreate(
    given,
    input,
    async (at) => await getWorkOrderLine(c.env.DB, at),
    { workOrderId: id },
  );
  if (replay !== null) {
    return c.json({ line: replay });
  }
  await assertUnsigned(c, { kind: 'work_order', id });
  const label = midSentence(WORK_ORDER_LINE_KIND_LABELS[input.kind]);
  const propertyId = await subjectPropertyId(c.env.DB, input.kind, input.subjectId);
  // Another organization's device, run, or list is answered as one that is not
  // there.
  if (
    propertyId === null ||
    (await organizationOfProperty(c.env.DB, propertyId)) !== c.get('organizationId')
  ) {
    throw invalid(`The ${label} this task names does not exist`);
  }
  if (propertyId !== workOrder.propertyId) {
    throw invalid(`A work order lists only the ${label}s of its own property`);
  }
  if (await workOrderListsSubject(c.env.DB, id, input.kind, input.subjectId)) {
    throw conflict(`This ${label} is already on the work order`);
  }
  const line = await addWorkOrderLine(c.env.DB, id, input, given ?? undefined);
  return c.json({ line }, HTTP_STATUS.CREATED);
});

/** The order a line belongs to, refused while that order is signed off. */
async function assertLineUnsigned(c: Context<AppEnv>, lineId: string): Promise<void> {
  const line = await getWorkOrderLine(c.env.DB, lineId);
  if (line === null) {
    throw notFound('Work order task');
  }
  await assertUnsigned(c, { kind: 'work_order', id: line.workOrderId });
}

workOrderRoutes.patch('/work-order-lines/:id', async (c) => {
  const id = c.req.param('id');
  const patch = await parseJsonBody(c, workOrderLinePatchSchema);
  await assertLineUnsigned(c, id);
  const line = await updateWorkOrderLine(c.env.DB, id, patch);
  if (line === null) {
    throw notFound('Work order task');
  }
  return c.json({ line });
});

workOrderRoutes.delete('/work-order-lines/:id', async (c) => {
  await assertLineUnsigned(c, c.req.param('id'));
  if (!(await deleteWorkOrderLine(c.env.DB, c.req.param('id')))) {
    throw notFound('Work order task');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/**
 * Complete the order from the app: every line done, the order done, and
 * each planned device it lists installed today. The devices' own history
 * records the status change, so the map says why they became installed.
 */
workOrderRoutes.post('/work-orders/:id/complete', async (c) => {
  const id = c.req.param('id');
  const existing = await workOrderOrThrow(c, id);
  assertFresh(ifMatch(c), existing);
  await assertUnsigned(c, { kind: 'work_order', id });
  if (existing.state === 'done') {
    throw conflict('This work order is already done');
  }
  const input = await parseOptionalJsonBody(c, workOrderCompleteInputSchema);
  const lines = await listWorkOrderLines(c.env.DB, id);
  const verifiableIds = new Set(
    lines.filter((line) => canVerifyWorkOrderLine(line)).map((line) => line.id),
  );
  const verifySet = new Set<string>();
  for (const lineId of input.verifyLineIds) {
    if (!verifiableIds.has(lineId)) {
      throw invalid('Only devices and cable runs listed on this work order can be verified here');
    }
    verifySet.add(lineId);
  }
  const remaining = remainingUnaddressedLines(lines, existing.createdAt, verifySet);
  if (remaining.length > 0 && input.reason === '') {
    throw invalid(closeGateMessage(remaining.length));
  }
  const today = nowIso().slice(0, DATE_LENGTH);
  const before = await Promise.all(
    plannedItemIds(lines).map(async (itemId) => await getItem(c.env.DB, itemId)),
  );
  const completed = await completeWorkOrder(c.env.DB, id, today, {
    verifyLineIds: [...verifySet],
    verifiedBy: shownName(c.get('user')),
    closeReason: input.reason,
  });
  if (completed === null) {
    throw notFound('Work order');
  }
  for (const item of before) {
    if (item !== null) {
      await logEdit(c, 'item', item, {
        status: 'installed',
        installedOn: item.installedOn ?? today,
      });
    }
  }
  await logOnProperty(c, completed.workOrder, 'work_order_completed', input.reason);
  return c.json(completed);
});
