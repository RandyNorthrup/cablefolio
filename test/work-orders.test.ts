// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { addAccount, type ApiClient, apiClient, login, signInAs } from './helpers.ts';
import { addItem, createSite, DEVICE, nodeHistory, type Site } from './site.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { Item } from '../shared/schemas/item.ts';
import type {
  WorkOrder,
  WorkOrderCompletion,
  WorkOrderDetail,
  WorkOrderLineView,
  WorkOrderSummary,
} from '../shared/schemas/work-order.ts';
import type { ExportBody } from '../worker/db/export.ts';

// Work orders against the real Worker: an order on a property with lines naming
// the property's own devices, runs, and checklists (and nothing from another
// property, and nothing twice); the material list worked out from them;
// completion marking every line done and installing the planned devices with a
// history row each; the order in the export and the report; and removal by its
// maker or a manager.

const USER_PASSWORD = 'work-order-phrase-one-1';

const RUN = {
  label: 'D-01',
  fromLocationText: '',
  lengthUnit: 'm',
  lengthValue: 30,
  terminationType: 'rj45_keystone',
  cableType: 'cat6',
  color: null,
  fromNode: null,
};

let owner: ApiClient;
let member: ApiClient;
let site: Site;
let other: Site;
let plannedSwitch: Item;
let installedAp: Item;
let dropId = '';
let checklistId = '';

async function createOrder(
  api: ApiClient,
  propertyId: string,
  body: Record<string, unknown>,
  expected: number = HTTP_STATUS.CREATED,
): Promise<WorkOrder> {
  const { workOrder } = await api<{ workOrder: WorkOrder }>(
    `/api/properties/${propertyId}/work-orders`,
    { method: 'POST', json: body },
    expected,
  );
  return workOrder;
}

async function addLine(
  api: ApiClient,
  orderId: string,
  body: Record<string, unknown>,
  expected: number = HTTP_STATUS.CREATED,
): Promise<WorkOrderLineView | { message: string }> {
  const reply = await api<{ line: WorkOrderLineView } | { message: string }>(
    `/api/work-orders/${orderId}/lines`,
    { method: 'POST', json: body },
    expected,
  );
  return 'line' in reply ? reply.line : reply;
}

async function detailOf(id: string): Promise<WorkOrderDetail> {
  return await owner<WorkOrderDetail>(`/api/work-orders/${id}`);
}

beforeAll(async () => {
  owner = apiClient(await login());
  const user = await addAccount(owner, 'work-order-user', USER_PASSWORD);
  member = apiClient(await signInAs(user.username, USER_PASSWORD));
  site = await createSite(owner, { client: 'Work Order Co', property: 'Depot', item: 'Core' });
  other = await createSite(owner, { client: 'Other Order Co', property: 'Elsewhere' });
  const { item } = await owner<{ item: Item }>(
    `/api/rooms/${site.room}/items`,
    {
      method: 'POST',
      json: {
        ...DEVICE,
        type: 'switch',
        name: 'Edge switch',
        make: 'Ubiquiti',
        model: 'USW-24-PoE',
        status: 'planned',
        details: { portCount: 24 },
      },
    },
    HTTP_STATUS.CREATED,
  );
  plannedSwitch = item;
  installedAp = await addItem(owner, `/api/rooms/${site.room}`, 'access_point', 'Lobby AP');
  const { drop } = await owner<{ drop: { id: string } }>(
    `/api/rooms/${site.room}/drops`,
    { method: 'POST', json: RUN },
    HTTP_STATUS.CREATED,
  );
  dropId = drop.id;
  const { checklist } = await owner<{ checklist: { id: string } }>(
    `/api/properties/${site.property}/checklists`,
    { method: 'POST', json: { name: 'Handover', template: 'handover' } },
    HTTP_STATUS.CREATED,
  );
  checklistId = checklist.id;
});

describe('/api/properties/:id/work-orders', () => {
  it('makes an order with its defaults, lists it with its progress, and records it on the property', async () => {
    const order = await createOrder(owner, site.property, { title: 'Second-floor fit-out' });
    expect(order).toMatchObject({
      title: 'Second-floor fit-out',
      state: 'planned',
      scheduledOn: null,
      assignee: '',
      notes: '',
      completedAt: null,
    });
    const { workOrders } = await owner<{ workOrders: WorkOrderSummary[] }>(
      `/api/properties/${site.property}/work-orders`,
    );
    expect(workOrders.find((entry) => entry.id === order.id)).toMatchObject({ done: 0, total: 0 });
    expect(await nodeHistory(owner, 'properties', site.property)).toContain(
      'work_order_added: Second-floor fit-out',
    );
    await owner(
      `/api/properties/${site.property}/work-orders`,
      { method: 'POST', json: { title: '', scheduledOn: 'tomorrow' } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });

  it('changes the fields, stamping completion when the state becomes done and clearing it after', async () => {
    const order = await createOrder(owner, site.property, { title: 'Dated' });
    const { workOrder: dated } = await owner<{ workOrder: WorkOrder }>(
      `/api/work-orders/${order.id}`,
      {
        method: 'PATCH',
        json: { scheduledOn: '2026-10-01', assignee: 'Ana', state: 'in_progress' },
      },
    );
    expect(dated).toMatchObject({
      scheduledOn: '2026-10-01',
      assignee: 'Ana',
      state: 'in_progress',
      completedAt: null,
    });
    const { workOrder: done } = await owner<{ workOrder: WorkOrder }>(
      `/api/work-orders/${order.id}`,
      { method: 'PATCH', json: { state: 'done' } },
    );
    expect(done.completedAt).not.toBeNull();
    const { workOrder: reopened } = await owner<{ workOrder: WorkOrder }>(
      `/api/work-orders/${order.id}`,
      { method: 'PATCH', json: { state: 'planned' } },
    );
    expect(reopened.completedAt).toBeNull();
  });
});

describe('work order lines', () => {
  it('lists the property’s own devices, runs, and checklists once each, and works out the materials', async () => {
    const order = await createOrder(owner, site.property, { title: 'Lines' });
    const device = await addLine(owner, order.id, {
      kind: 'item',
      subjectId: plannedSwitch.id,
      note: 'Rack 1, U12',
    });
    expect(device).toMatchObject({
      kind: 'item',
      subjectId: plannedSwitch.id,
      note: 'Rack 1, U12',
      done: false,
      subject: {
        kind: 'item',
        name: 'Edge switch',
        status: 'planned',
        item: { type: 'switch', make: 'Ubiquiti', model: 'USW-24-PoE' },
      },
    });
    await addLine(owner, order.id, { kind: 'drop', subjectId: dropId });
    await addLine(owner, order.id, { kind: 'checklist', subjectId: checklistId });
    // Twice, another property's device, and a device that does not exist.
    const twice = await addLine(
      owner,
      order.id,
      { kind: 'item', subjectId: plannedSwitch.id },
      HTTP_STATUS.CONFLICT,
    );
    expect(twice).toMatchObject({ message: expect.stringContaining('already on') });
    const foreign = await addLine(
      owner,
      order.id,
      { kind: 'item', subjectId: other.item },
      HTTP_STATUS.BAD_REQUEST,
    );
    expect(foreign).toMatchObject({ message: expect.stringContaining('own property') });
    await addLine(
      owner,
      order.id,
      { kind: 'checklist', subjectId: '00000000-0000-4000-8000-000000000000' },
      HTTP_STATUS.BAD_REQUEST,
    );
    const detail = await detailOf(order.id);
    expect(detail.lines.map((line) => [line.kind, line.subject.name])).toEqual([
      ['item', 'Edge switch'],
      ['drop', expect.stringMatching(/^CBL-|^D-01$/u)],
      ['checklist', 'Handover'],
    ]);
    expect(detail.lines[1]?.subject.drop).toMatchObject({
      cableType: 'cat6',
      lengthValue: 30,
      lengthUnit: 'm',
    });
    expect(detail.lines[2]?.subject.checklist?.total).toBeGreaterThan(0);
    expect(detail.materials).toEqual([
      { label: 'Ubiquiti USW-24-PoE', count: 1, detail: 'Switch' },
      { label: 'Cat6', count: 1, detail: '30 m of cable' },
    ]);
    expect(detail.path[0]?.id).toBe(site.client);
  });

  it('checks, annotates, moves, and removes a line', async () => {
    const order = await createOrder(owner, site.property, { title: 'Ticks' });
    const first = (await addLine(owner, order.id, {
      kind: 'item',
      subjectId: installedAp.id,
    })) as WorkOrderLineView;
    const second = (await addLine(owner, order.id, {
      kind: 'checklist',
      subjectId: checklistId,
    })) as WorkOrderLineView;
    const { line: ticked } = await owner<{ line: WorkOrderLineView }>(
      `/api/work-order-lines/${first.id}`,
      { method: 'PATCH', json: { done: true, note: 'Mounted' } },
    );
    expect(ticked).toMatchObject({ done: true, note: 'Mounted' });
    await owner(`/api/work-order-lines/${second.id}`, { method: 'PATCH', json: { position: 0 } });
    const moved = await detailOf(order.id);
    expect(moved.lines.map((line) => line.id)).toEqual([second.id, first.id]);
    const { workOrders } = await owner<{ workOrders: WorkOrderSummary[] }>(
      `/api/properties/${site.property}/work-orders`,
    );
    expect(workOrders.find((entry) => entry.id === order.id)).toMatchObject({ done: 1, total: 2 });
    await owner(`/api/work-order-lines/${second.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await owner(`/api/work-order-lines/${second.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    const remaining = await detailOf(order.id);
    expect(remaining.lines).toHaveLength(1);
  });
});

describe('POST /api/work-orders/:id/complete', () => {
  it('marks every line done and installs the planned devices, with a history row each', async () => {
    const { item: planned } = await owner<{ item: Item }>(
      `/api/rooms/${site.room}/items`,
      {
        method: 'POST',
        json: { ...DEVICE, type: 'camera', name: 'Dock cam', status: 'planned', details: {} },
      },
      HTTP_STATUS.CREATED,
    );
    const order = await createOrder(owner, site.property, { title: 'Install the dock camera' });
    const plannedLine = (await addLine(owner, order.id, {
      kind: 'item',
      subjectId: planned.id,
    })) as WorkOrderLineView;
    const apLine = (await addLine(owner, order.id, {
      kind: 'item',
      subjectId: installedAp.id,
    })) as WorkOrderLineView;
    const dropLine = (await addLine(owner, order.id, {
      kind: 'drop',
      subjectId: dropId,
    })) as WorkOrderLineView;
    // Close gate: refusing unverified records without a reason.
    await owner(
      `/api/work-orders/${order.id}/complete`,
      { method: 'POST' },
      HTTP_STATUS.BAD_REQUEST,
    );
    await owner(
      `/api/work-orders/${order.id}`,
      { method: 'PATCH', json: { state: 'done' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    // Rejects unknown line ids in verifyLineIds.
    await owner(
      `/api/work-orders/${order.id}/complete`,
      { method: 'POST', json: { verifyLineIds: ['00000000-0000-4000-8000-000000000099'] } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const completion = await owner<WorkOrderCompletion>(`/api/work-orders/${order.id}/complete`, {
      method: 'POST',
      json: { verifyLineIds: [plannedLine.id, apLine.id, dropLine.id] },
    });
    expect(completion.workOrder.state).toBe('done');
    expect(completion.workOrder.completedAt).not.toBeNull();
    expect(completion.workOrder.closeReason).toBe('');
    // Only the planned device was installed; the one already installed is left as it was.
    expect(completion.installed).toEqual([planned.id]);
    expect(completion.verified).toEqual([planned.id, installedAp.id, dropId]);
    const { item: after } = await owner<{ item: Item }>(`/api/items/${planned.id}`);
    expect(after.status).toBe('installed');
    expect(after.installedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(after.verifiedAt).not.toBeNull();
    const { item: untouched } = await owner<{ item: Item }>(`/api/items/${installedAp.id}`);
    expect(untouched.installedOn).toBe(installedAp.installedOn);
    expect(untouched.verifiedAt).not.toBeNull();
    // Stamped with the closer's name, as the audit walk stamps it: what the
    // pages print after "by" is this text, never an account id.
    const { drop: run } = await owner<{ drop: CableDrop }>(`/api/drops/${dropId}`);
    expect([after.verifiedBy, untouched.verifiedBy, run.verifiedBy]).toEqual([
      'tester',
      'tester',
      'tester',
    ]);
    const finished = await detailOf(order.id);
    expect(finished.lines.every((line) => line.done)).toBe(true);
    const history = await nodeHistory(owner, 'properties', site.property);
    expect(history).toContain('work_order_completed: Install the dock camera');
    // The device's own history names the fields the completion changed.
    const itemHistory = await nodeHistory(owner, 'items', planned.id);
    expect(
      itemHistory.some((entry) => entry.startsWith('updated:') && entry.includes('Status')),
    ).toBe(true);
    // Done is done: a second completion is refused.
    await owner(`/api/work-orders/${order.id}/complete`, { method: 'POST' }, HTTP_STATUS.CONFLICT);
  });

  it('closes with an explicit reason when records or checklists stay unverified, and clears it on reopen', async () => {
    const order = await createOrder(owner, site.property, { title: 'Partial walk' });
    const listLine = (await addLine(owner, order.id, {
      kind: 'checklist',
      subjectId: checklistId,
    })) as WorkOrderLineView;
    await addLine(owner, order.id, { kind: 'item', subjectId: installedAp.id });
    // A checklist cannot be passed in verifyLineIds.
    await owner(
      `/api/work-orders/${order.id}/complete`,
      { method: 'POST', json: { verifyLineIds: [listLine.id] } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const closed = await owner<WorkOrderCompletion>(`/api/work-orders/${order.id}/complete`, {
      method: 'POST',
      json: { reason: 'Client locked MDF closet; re-check next visit' },
    });
    expect(closed.workOrder.closeReason).toBe('Client locked MDF closet; re-check next visit');
    expect(closed.verified).toEqual([]);
    const history = await nodeHistory(owner, 'properties', site.property);
    expect(history).toContain(
      'work_order_completed: Partial walk — Client locked MDF closet; re-check next visit',
    );
    // Reopening clears closeReason alongside completedAt.
    const { workOrder: reopened } = await owner<{ workOrder: WorkOrder }>(
      `/api/work-orders/${order.id}`,
      { method: 'PATCH', json: { state: 'in_progress' } },
    );
    expect(reopened.completedAt).toBeNull();
    expect(reopened.closeReason).toBe('');
  });

  it('allows completing without extra verification once listed records have been edited after opening', async () => {
    const target = await addItem(owner, `/api/rooms/${site.room}`, 'access_point', 'Edited AP');
    const order = await createOrder(owner, site.property, { title: 'Firmware pass' });
    await addLine(owner, order.id, { kind: 'item', subjectId: target.id });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await owner(`/api/items/${target.id}`, {
      method: 'PATCH',
      json: { firmware: '7.1.0' },
    });
    const closed = await owner<WorkOrderCompletion>(`/api/work-orders/${order.id}/complete`, {
      method: 'POST',
    });
    expect(closed.workOrder.state).toBe('done');
    expect(closed.workOrder.closeReason).toBe('');
  });
});

describe('who may remove a work order, and where it shows', () => {
  it('lets its maker or a manager remove it, and carries it in the export', async () => {
    const mine = await createOrder(member, site.property, { title: 'Made by the user' });
    const theirs = await createOrder(owner, site.property, { title: 'Made by the owner' });
    await member(`/api/work-orders/${theirs.id}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    await member(`/api/work-orders/${mine.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await nodeHistory(owner, 'properties', site.property)).toContain(
      'work_order_removed: Made by the user',
    );
    const body = await owner<ExportBody>('/api/export');
    expect(body.tables.work_orders.some((row) => row['id'] === theirs.id)).toBe(true);
    expect(body.tables.work_order_lines.length).toBeGreaterThan(0);
    await owner(`/api/work-orders/${theirs.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await owner(`/api/work-orders/${theirs.id}`, {}, HTTP_STATUS.NOT_FOUND);
  });

  it('stores, updates, exports, and validates PSA ticket references on work orders', async () => {
    await owner(
      `/api/properties/${site.property}/work-orders`,
      {
        method: 'POST',
        json: { title: 'Bad ticket URL', ticketRef: 'HALO-1', ticketUrl: 'javascript:alert(1)' },
      },
      HTTP_STATUS.BAD_REQUEST,
    );
    const created = await createOrder(owner, site.property, {
      title: 'Core uplink swap',
      ticketRef: 'HALO-4821',
      ticketUrl: 'https://psa.example/tickets/4821',
    });
    expect(created.ticketRef).toBe('HALO-4821');
    expect(created.ticketUrl).toBe('https://psa.example/tickets/4821');
    const updated = await owner<{ workOrder: WorkOrder }>(`/api/work-orders/${created.id}`, {
      method: 'PATCH',
      json: { ticketRef: 'SYNC-902', ticketUrl: 'https://syncro.example/tickets/902' },
    });
    expect(updated.workOrder.ticketRef).toBe('SYNC-902');
    expect(updated.workOrder.ticketUrl).toBe('https://syncro.example/tickets/902');
    const exported = await owner<ExportBody>('/api/export');
    const row = exported.tables.work_orders.find((entry) => entry['id'] === created.id);
    expect(row?.['ticketRef']).toBe('SYNC-902');
    expect(row?.['ticketUrl']).toBe('https://syncro.example/tickets/902');
    await owner(`/api/work-orders/${created.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });
});
