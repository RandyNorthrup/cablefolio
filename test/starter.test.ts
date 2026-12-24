// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { deviceSetOf, PROPERTY_TEMPLATES } from '../shared/starter-templates.ts';
import { SAMPLE_CLIENT_NAME } from '../worker/db/sample-client.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { addRoom, createSite, type Site } from './site.ts';
import { createTenant, type Tenant } from './tenancy.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { AuditList } from '../shared/schemas/audit.ts';
import type { ChecklistDetail, ChecklistTemplate } from '../shared/schemas/checklist.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { RecycleBinEntry } from '../shared/schemas/recycle-bin.ts';
import type {
  ClientListEntry,
  PropertyDetail,
  RackDetail,
  RoomDetail,
} from '../shared/schemas/responses.ts';
import type { FirstRun, SampleClientCreated } from '../shared/schemas/starter.ts';
import type { Vlan } from '../shared/schemas/vlan.ts';
import type { WorkOrderDetail } from '../shared/schemas/work-order.ts';

// First run against the real Worker and D1: the guided path read from what
// exists, the sample client added and removed in one action (and counted for
// none of the path), a property from a gallery template, a device set into a
// rack, and a planned job from a work-order template — each made of ordinary
// rows, refused where an ordinary write would be.

const USER_PASSWORD = 'starter-phrase-one-1';
const SMALL_OFFICE = PROPERTY_TEMPLATES[0];

let api: ApiClient;

async function firstRun(): Promise<FirstRun> {
  return await api<FirstRun>('/api/first-run');
}

async function clients(): Promise<ClientListEntry[]> {
  const { clients: list } = await api<{ clients: ClientListEntry[] }>('/api/clients');
  return list;
}

/** The status a request through the Worker answers with. */
async function statusOf(path: string, init: Parameters<typeof call>[1]): Promise<number> {
  const response = await call(path, init);
  return response.status;
}

/** A small-office property's request body, with only the name filled in. */
function body(name: string) {
  return {
    template: 'small-office',
    property: { name, addressLine1: '', addressLine2: '', city: '', region: '', postalCode: '' },
  };
}

/** The names of an organization's checklist templates. */
async function templateNames(tenant: Tenant): Promise<string[]> {
  const { templates } = await tenant.api<{ templates: ChecklistTemplate[] }>(
    '/api/checklist-templates',
  );
  return templates.map((template) => template.name);
}

beforeAll(async () => {
  api = apiClient(await login());
});

describe('the sample client', () => {
  it('is added in one action, holds the practice’s clinic, and counts for none of the guided path', async () => {
    expect(await firstRun()).toMatchObject({
      sample: null,
      steps: { client: false, property: false, devices: false, runs: false, shared: false },
    });
    const made = await api<SampleClientCreated>(
      '/api/sample-client',
      { method: 'POST' },
      HTTP_STATUS.CREATED,
    );
    const listed = await clients();
    const entry = listed.find((client) => client.id === made.clientId);
    expect(entry).toMatchObject({ name: SAMPLE_CLIENT_NAME, sample: true });
    expect(entry?.summary).toMatchObject({ properties: 1, rooms: 3, drops: 3 });
    const detail = await api<PropertyDetail>(`/api/properties/${made.propertyId}`);
    expect(detail.property.name).toBe('Fifth Avenue Clinic');
    const run = await firstRun();
    expect(run.sample).toEqual({ clientId: made.clientId, propertyId: made.propertyId });
    expect(run.steps).toEqual({
      client: false,
      property: false,
      devices: false,
      runs: false,
      shared: false,
    });
    const attention = await api<Attention>('/api/attention');
    expect(attention.dropsFailedTest.rows.map((row) => row.name)).toContain('CAM Parking lot');
    expect(attention.recordsExpired.rows.map((row) => row.name)).toContain(
      'portal.brightwater-dental.example',
    );
    expect(attention.articlesReviewOverdue.rows.map((row) => row.name)).toContain(
      'Firewall change procedure',
    );
    expect(attention.warrantyEndingSoon.rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['FW-EDGE', 'UPS-01']),
    );
    const again = await call('/api/sample-client', { method: 'POST', cookie: await login() });
    expect(again.status).toBe(HTTP_STATUS.CONFLICT);
  });

  it('is a manager’s to add and remove', async () => {
    await addAccount(api, 'starter-user', USER_PASSWORD, 'user');
    const cookie = await signInAs('starter-user', USER_PASSWORD);
    expect(await statusOf('/api/sample-client', { method: 'DELETE', cookie })).toBe(
      HTTP_STATUS.FORBIDDEN,
    );
    expect(await statusOf('/api/sample-client', { method: 'POST', cookie })).toBe(
      HTTP_STATUS.FORBIDDEN,
    );
  });

  it('is removed in one action, to the recycle bin, audited both ways', async () => {
    const { sample } = await firstRun();
    await api('/api/sample-client', { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const remaining = await clients();
    expect(remaining.some((client) => client.id === sample?.clientId)).toBe(false);
    const after = await firstRun();
    expect(after.sample).toBeNull();
    const { entries } = await api<{ entries: RecycleBinEntry[] }>('/api/recycle-bin');
    expect(entries.some((entry) => entry.nodeId === sample?.clientId)).toBe(true);
    const { events } = await api<AuditList>('/api/audit');
    const actions = events.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining(['sample_client_added', 'sample_client_removed']),
    );
    expect(await statusOf('/api/sample-client', { method: 'DELETE', cookie: await login() })).toBe(
      HTTP_STATUS.NOT_FOUND,
    );
  });
});

describe('a property from a template', () => {
  let site: Site;

  beforeAll(async () => {
    site = await createSite(api, { client: 'Template Co', property: 'Old office' });
  });

  it('makes the rooms, the rack with its device set, the VLAN table, and the checklist', async () => {
    const { property, checklistId } = await api<{ property: { id: string }; checklistId: string }>(
      `/api/clients/${site.client}/properties/from-template`,
      {
        method: 'POST',
        json: {
          template: 'small-office',
          property: {
            name: 'New office',
            addressLine1: '1 Example Way',
            addressLine2: '',
            city: 'Portland',
            region: 'OR',
            postalCode: '97201',
          },
        },
      },
      HTTP_STATUS.CREATED,
    );
    const detail = await api<PropertyDetail>(`/api/properties/${property.id}`);
    expect(detail.rooms.map((room) => room.name)).toEqual(
      SMALL_OFFICE?.rooms.map((room) => room.name),
    );
    const closet = detail.rooms.find((room) => room.name === 'Server closet');
    const { racks } = await api<RoomDetail>(`/api/rooms/${closet?.id ?? ''}`);
    expect(racks[0]).toMatchObject({ name: 'Rack 1', units: 12, kind: 'wall_mount', role: 'MDF' });
    const { items } = await api<RackDetail>(`/api/racks/${racks[0]?.id ?? ''}`);
    expect(items.map((item) => item.name)).toEqual(
      deviceSetOf('small-office-rack').devices.map((device) => device.name),
    );
    expect(items.every((item) => item.make === '' && item.ipAddress === '')).toBe(true);
    const { vlans } = await api<{ vlans: Vlan[] }>(`/api/properties/${property.id}/vlans`);
    expect(vlans.map((vlan) => [vlan.tag, vlan.name, vlan.subnet])).toEqual([
      [10, 'Staff', ''],
      [20, 'Voice', ''],
      [30, 'Guest', ''],
      [99, 'Management', ''],
    ]);
    const checklist = await api<ChecklistDetail>(`/api/checklists/${checklistId}`);
    expect(checklist.checklist.name).toBe('Site survey');
    expect(checklist.items.some((step) => step.requiresPhoto)).toBe(true);
    const { changes } = await api<{ changes: { summary: string }[] }>(
      `/api/properties/${property.id}/history`,
    );
    expect(
      changes.some((change) => change.summary.includes('from the Small office template')),
    ).toBe(true);
  });

  it('copies a gallery checklist into the account once, then reuses it', async () => {
    await api(
      `/api/clients/${site.client}/properties/from-template`,
      { method: 'POST', json: body('Annex') },
      HTTP_STATUS.CREATED,
    );
    const { templates } = await api<{ templates: ChecklistTemplate[] }>('/api/checklist-templates');
    expect(templates.filter((template) => template.name === 'Site survey')).toHaveLength(1);
    const unknown = await call(`/api/clients/${site.client}/properties/from-template`, {
      method: 'POST',
      cookie: await login(),
      json: { ...body('Nope'), template: 'castle' },
    });
    expect(unknown.status).toBe(HTTP_STATUS.BAD_REQUEST);
  });

  it('adds a device set to a rack with room for it, and refuses one without', async () => {
    const { rack } = await api<{ rack: { id: string } }>(
      `/api/rooms/${site.room}/racks`,
      { method: 'POST', json: { name: 'Small rack', depth: '', mountType: '', units: 4 } },
      HTTP_STATUS.CREATED,
    );
    const { items } = await api<{ items: Item[] }>(
      `/api/racks/${rack.id}/device-sets`,
      { method: 'POST', json: { set: 'home-network' } },
      HTTP_STATUS.CREATED,
    );
    expect(items.map((item) => item.name)).toEqual(['PP-01', 'SW-01', 'RTR-01']);
    const full = await call(`/api/racks/${rack.id}/device-sets`, {
      method: 'POST',
      cookie: await login(),
      json: { set: 'home-network' },
    });
    expect(full.status).toBe(HTTP_STATUS.CONFLICT);
    expect(await full.text()).toContain('takes 3U and Small rack has 1U free');
  });

  it('plans a job from a work-order template, in a room of the property only', async () => {
    const room = await addRoom(api, site.property, 'Plant room');
    const { workOrder } = await api<{ workOrder: { id: string } }>(
      `/api/properties/${site.property}/work-orders/from-template`,
      { method: 'POST', json: { template: 'network-install', roomId: room.id } },
      HTTP_STATUS.CREATED,
    );
    const detail = await api<WorkOrderDetail>(`/api/work-orders/${workOrder.id}`);
    expect(detail.workOrder.title).toBe('Install the office network');
    expect(detail.lines.filter((line) => line.kind === 'item')).toHaveLength(6);
    expect(detail.lines.filter((line) => line.kind === 'checklist')).toHaveLength(1);
    const planned = await env.DB.prepare(
      `SELECT count(*) AS n FROM items WHERE status = 'planned'
         AND rack_id IN (SELECT id FROM racks WHERE room_id = ?1 AND name = 'Rack 1' AND units = 12)`,
    )
      .bind(room.id)
      .first<{ n: number }>();
    expect(planned?.n).toBe(6);
    const elsewhere = await createSite(api, { client: 'Other Co', property: 'Elsewhere' });
    const refused = await call(`/api/properties/${site.property}/work-orders/from-template`, {
      method: 'POST',
      cookie: await login(),
      json: { template: 'network-install', roomId: elsewhere.room },
    });
    expect(refused.status).toBe(HTTP_STATUS.NOT_FOUND);
  });

  it('counts the first real site on the guided path, step by step', async () => {
    const run = await firstRun();
    expect(run.steps).toMatchObject({ client: true, property: true, devices: true, shared: false });
    expect(run.clientId).not.toBeNull();
    expect(run.propertyId).not.toBeNull();
  });

  it('holds the client scope: an account limited to another client cannot use one', async () => {
    const scoped = await addAccount(api, 'starter-scoped', USER_PASSWORD, 'user');
    const other = await createSite(api, { client: 'Scope Co', property: 'Scope HQ' });
    await api(`/api/users/${scoped.id}`, { method: 'PATCH', json: { clientScope: other.client } });
    const cookie = await signInAs('starter-scoped', USER_PASSWORD);
    const refused = await call(`/api/clients/${site.client}/properties/from-template`, {
      method: 'POST',
      cookie,
      json: {
        template: 'home',
        property: {
          name: 'X',
          addressLine1: '',
          addressLine2: '',
          city: '',
          region: '',
          postalCode: '',
        },
      },
    });
    expect(refused.status).toBe(HTTP_STATUS.NOT_FOUND);
  });
});

describe('a gallery checklist and the plan', () => {
  const TENANT_PASSWORD = 'starter-tenant-phrase-1';

  it('makes the property, the work order, and their checklists on a plan without checklist templates, and keeps no template', async () => {
    const free = await createTenant(`v6f-${crypto.randomUUID().slice(0, 8)}`, TENANT_PASSWORD, {
      tier: 'free',
    });
    const freeSite = await createSite(free.api, { client: 'Free Co', property: 'Free HQ' });
    const before = await templateNames(free);
    const { checklistId } = await free.api<{ checklistId: string }>(
      `/api/clients/${freeSite.client}/properties/from-template`,
      { method: 'POST', json: body('Templated') },
      HTTP_STATUS.CREATED,
    );
    const { checklist, items } = await free.api<ChecklistDetail>(`/api/checklists/${checklistId}`);
    expect(checklist).toMatchObject({
      name: 'Site survey',
      template: '',
      templateName: 'Site survey',
    });
    expect(items.length).toBeGreaterThan(0);
    const { workOrder } = await free.api<{ workOrder: { id: string } }>(
      `/api/properties/${freeSite.property}/work-orders/from-template`,
      { method: 'POST', json: { template: 'network-install', roomId: freeSite.room } },
      HTTP_STATUS.CREATED,
    );
    const detail = await free.api<WorkOrderDetail>(`/api/work-orders/${workOrder.id}`);
    expect(detail.lines.filter((line) => line.kind === 'checklist')).toHaveLength(1);
    expect(await templateNames(free), 'nothing joined the templates').toEqual(before);
    // Copying a gallery checklist into the templates is writing one: Pro and up.
    const copy = await call('/api/checklist-templates', {
      method: 'POST',
      cookie: free.cookie,
      json: { name: 'Site survey', steps: [{ text: 'Walk the site' }] },
    });
    expect(copy.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await copy.json<{ error: string; tier: string }>()).toMatchObject({
      error: 'tier_required',
      tier: 'pro',
    });
  });

  it('keeps the gallery checklist in the templates where the plan has them', async () => {
    const pro = await createTenant(`v6p-${crypto.randomUUID().slice(0, 8)}`, TENANT_PASSWORD, {
      tier: 'pro',
    });
    const proSite = await createSite(pro.api, { client: 'Pro Co', property: 'Pro HQ' });
    expect(await templateNames(pro)).not.toContain('Site survey');
    const { checklistId } = await pro.api<{ checklistId: string }>(
      `/api/clients/${proSite.client}/properties/from-template`,
      { method: 'POST', json: body('Templated') },
      HTTP_STATUS.CREATED,
    );
    expect(await templateNames(pro)).toContain('Site survey');
    const { checklist } = await pro.api<ChecklistDetail>(`/api/checklists/${checklistId}`);
    expect(checklist.template).not.toBe('');
  });
});
