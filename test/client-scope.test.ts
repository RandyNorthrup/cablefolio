// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../shared/constants.ts';
import { BLANK_LINK_DETAILS } from '../shared/schemas/connection.ts';
import { RESOURCE_TYPES } from '../shared/schemas/resources.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { attachmentForm, createSite, DEVICE, type Site } from './site.ts';
import type { ClientList } from '../shared/schemas/responses.ts';
import type { User } from '../shared/schemas/user.ts';

// Per-client scope beyond the node paths: everything the API addresses by a
// record's own id — a note, a contact, a VLAN, a pathway, a floor and its
// shapes, a checklist and its steps, an article, a record, a topology view, a
// rack reservation, a share link, a port group — or by its kind and then its id
// — a node's tags, its responsible person, its relationships — answers 404 to
// an account limited to another client, exactly as a node would; the estate
// reads (the export, search and label reads, the Resources tables, the global
// history, the dashboard and its attention lists, the sync manifest, the
// property map) answer it with its own client's rows alone, never another's;
// the account-wide administration (the audit log, accounts, webhooks, key
// rotation, revoking every share) is refused to it outright; and a client that
// is some account's scope cannot be deleted, since the column's ON DELETE SET
// NULL would otherwise widen that account to every client.

const PASSWORD = 'scope-P@ssw0rd-long-enough-4c1e';
/** Both sites' switches carry this serial, so a label read of it could find either. */
const SHARED_SERIAL = 'FCW2231K0ZZ';
const MANUAL = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');

/** One record of a kind on a site, as the path and method that addresses it by its own id. */
interface Addressed {
  readonly kind: string;
  readonly method: 'GET' | 'DELETE';
  readonly path: string;
  /** What the owning account gets from that call. */
  readonly ownStatus: number;
}

let owner: ApiClient;
let own: Site;
let foreign: Site;
let scopedAccount: User;
let scopedCookie = '';
let scoped: ApiClient;
let ownRecords: Addressed[] = [];
/** The second switch `place` adds to each site for its stack, by the site's suffix. */
const stackedSwitches = new Map<string, string>();
let foreignRecords: Addressed[] = [];

/** Make one of everything on `site` through the owner's session. */
async function place(site: Site, suffix: string): Promise<Addressed[]> {
  const created = async <T>(path: string, json: unknown): Promise<T> =>
    await owner<T>(path, { method: 'POST', json }, HTTP_STATUS.CREATED);
  const { note } = await created<{ note: { id: string } }>(`/api/rooms/${site.room}/notes`, {
    body: `Note ${suffix}`,
  });
  const { contact } = await created<{ contact: { id: string } }>(
    `/api/properties/${site.property}/contacts`,
    { name: `Ana ${suffix}`, role: '', phone: '', email: '' },
  );
  const blankVlan = {
    subnet: '',
    gateway: '',
    purpose: '',
    notes: '',
    subnet6: '',
    gateway6: '',
    dhcpStart: '',
    dhcpEnd: '',
  };
  const { vlan } = await created<{ vlan: { id: string } }>(
    `/api/properties/${site.property}/vlans`,
    { ...blankVlan, tag: 10, name: `Staff ${suffix}` },
  );
  // A VLAN the whole client shares has no property to reach it through, so it
  // is placed under its client by its own column.
  const { vlan: sharedVlan } = await created<{ vlan: { id: string } }>(
    `/api/clients/${site.client}/vlans`,
    { ...blankVlan, tag: 60, name: `Voice ${suffix}` },
  );
  // An address reservation reaches its client through its VLAN, and a WLAN and
  // a circuit name theirs outright.
  const { reservation: ipReservation } = await created<{ reservation: { id: string } }>(
    `/api/vlans/${vlan.id}/reservations`,
    { address: '10.0.10.9', purpose: `Held ${suffix}`, itemId: null, mac: '', notes: '' },
  );
  const { wlan } = await created<{ wlan: { id: string } }>(`/api/clients/${site.client}/wlans`, {
    ssid: `Acme ${suffix}`,
    band: '',
    security: '',
    vlanId: null,
    hidden: false,
    notes: '',
  });
  const { pathway } = await created<{ pathway: { id: string } }>(
    `/api/properties/${site.property}/pathways`,
    { name: `Riser ${suffix}`, kind: 'conduit', capacity: 4 },
  );
  const { checklist } = await created<{ checklist: { id: string } }>(
    `/api/properties/${site.property}/checklists`,
    { name: `Handover ${suffix}`, template: 'handover' },
  );
  const { item: step } = await created<{ item: { id: string } }>(
    `/api/checklists/${checklist.id}/items`,
    { text: `Label the panel ${suffix}` },
  );
  const { workOrder } = await created<{ workOrder: { id: string } }>(
    `/api/properties/${site.property}/work-orders`,
    { title: `Fit-out ${suffix}` },
  );
  const { line: workOrderLine } = await created<{ line: { id: string } }>(
    `/api/work-orders/${workOrder.id}/lines`,
    { kind: 'checklist', subjectId: checklist.id },
  );
  const { floor } = await created<{ floor: { id: string } }>(
    `/api/properties/${site.property}/floors`,
    { name: `Ground ${suffix}` },
  );
  const { shape } = await created<{ shape: { id: string } }>(`/api/floors/${floor.id}/shapes`, {
    kind: 'wall',
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
  });
  const { article } = await created<{ article: { id: string } }>(
    `/api/clients/${site.client}/articles`,
    { title: `Summary ${suffix}`, body: '', template: '' },
  );
  const { record } = await created<{ record: { id: string } }>(
    `/api/clients/${site.client}/records`,
    {
      kind: 'domain',
      name: `${suffix}.example.com`,
      identifier: '',
      expiresOn: '2030-01-01',
      renewalNotes: '',
    },
  );
  const { entry: serviceEntry } = await created<{ entry: { id: string } }>(
    `/api/items/${site.item}/service`,
    { kind: 'deficiency', status: 'open', summary: `Fault ${suffix}` },
  );
  const { view } = await created<{ view: { id: string } }>(`/api/clients/${site.client}/views`, {
    name: `Closet ${suffix}`,
    propertyId: site.property,
    roomIds: [site.room],
    media: ['cable'],
    passthrough: true,
    runStates: ['active'],
  });
  const { reservation } = await created<{ reservation: { id: string } }>(
    `/api/racks/${site.rack}/reservations`,
    { startUnit: 5, endUnit: 7, label: `Future switch ${suffix}`, owner: '' },
  );
  const { share } = await created<{ share: { id: string } }>(
    `/api/properties/${site.property}/shares`,
    { label: `Handover ${suffix}`, expiresInDays: 7 },
  );
  await owner(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: {
      ...DEVICE,
      type: 'switch',
      name: `Core ${suffix}`,
      serial: SHARED_SERIAL,
      details: {
        portCount: 8,
        ports: [{ number: 1, label: `Uplink ${suffix}`, vlan: '', connectedTo: '', poe: false }],
      },
    },
  });
  // A run, a file, and (below) a link, so the estate tables of each have a row of every site.
  await created(`/api/rooms/${site.room}/drops`, {
    label: `D-${suffix}`,
    cableId: '',
    lengthValue: null,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: null,
    toNode: { type: 'item', id: site.item, port: null },
  });
  await owner(
    `/api/items/${site.item}/attachments`,
    { method: 'POST', body: attachmentForm(MANUAL, 'Manual.pdf', 'manual', `Manual ${suffix}`) },
    HTTP_STATUS.CREATED,
  );
  const { portGroup } = await created<{ portGroup: { id: string } }>(
    `/api/clients/${site.client}/port-groups`,
    {
      itemId: site.item,
      kind: 'lag',
      label: 'ag0',
      memberPorts: [1, 2],
      monitorPort: null,
      notes: '',
    },
  );
  // A switch stack of the site's switch and a second one beside it.
  const { item: second } = await created<{ item: { id: string } }>(
    `/api/racks/${site.rack}/items`,
    { ...DEVICE, type: 'switch', name: `Second ${suffix}`, details: { portCount: 8 } },
  );
  stackedSwitches.set(suffix, second.id);
  await created(`/api/clients/${site.client}/connections`, {
    a: { itemId: site.item, port: 5 },
    b: { itemId: second.id, port: 5 },
    medium: 'cable',
    fiberMode: null,
    termination: 'rj45',
    dropId: null,
    ...BLANK_LINK_DETAILS,
    notes: '',
  });
  const { stack } = await created<{ stack: { id: string } }>(`/api/clients/${site.client}/stacks`, {
    name: `Core stack ${suffix}`,
    members: [
      { itemId: site.item, position: 1, master: true },
      { itemId: second.id, position: 2, master: false },
    ],
  });
  // The annotation routes name the kind of record before its id, so they are
  // placed by (type, id) rather than by one table: a tag on a device, the
  // responsible person on a room, and a link from the device to the article.
  const { tag } = await created<{ tag: { id: string } }>(
    `/api/annotations/item/${site.item}/tags`,
    { name: `Core gear ${suffix}`, color: 'blue' },
  );
  await owner(`/api/annotations/room/${site.room}/responsible`, {
    method: 'PUT',
    json: { kind: 'contact', id: contact.id },
  });
  const { relationship } = await created<{ relationship: { id: string } }>(
    `/api/annotations/item/${site.item}/relationships`,
    { kind: 'documents', toType: 'article', toId: article.id, note: '' },
  );
  const reads: Addressed[] = [
    {
      kind: 'pathway',
      method: 'GET',
      path: `/api/pathways/${pathway.id}`,
      ownStatus: HTTP_STATUS.OK,
    },
    {
      kind: 'checklist',
      method: 'GET',
      path: `/api/checklists/${checklist.id}`,
      ownStatus: HTTP_STATUS.OK,
    },
    {
      kind: 'article',
      method: 'GET',
      path: `/api/articles/${article.id}`,
      ownStatus: HTTP_STATUS.OK,
    },
    { kind: 'record', method: 'GET', path: `/api/records/${record.id}`, ownStatus: HTTP_STATUS.OK },
    {
      kind: 'service entry',
      method: 'GET',
      path: `/api/service/${serviceEntry.id}`,
      ownStatus: HTTP_STATUS.OK,
    },
    {
      kind: 'work order',
      method: 'GET',
      path: `/api/work-orders/${workOrder.id}`,
      ownStatus: HTTP_STATUS.OK,
    },
    {
      kind: 'floor',
      method: 'GET',
      path: `/api/floors/${floor.id}/shapes`,
      ownStatus: HTTP_STATUS.OK,
    },
    {
      kind: 'node tags',
      method: 'GET',
      path: `/api/annotations/item/${site.item}/tags`,
      ownStatus: HTTP_STATUS.OK,
    },
    {
      kind: 'responsible person',
      method: 'GET',
      path: `/api/annotations/room/${site.room}/responsible`,
      ownStatus: HTTP_STATUS.OK,
    },
    {
      kind: 'relationships of a record',
      method: 'GET',
      path: `/api/annotations/record/${record.id}/relationships`,
      ownStatus: HTTP_STATUS.OK,
    },
  ];
  const removal = (kind: string, path: string): Addressed => ({
    kind,
    method: 'DELETE',
    path,
    ownStatus: HTTP_STATUS.NO_CONTENT,
  });
  const removals: Addressed[] = [
    removal('work order line', `/api/work-order-lines/${workOrderLine.id}`),
    removal('checklist step', `/api/checklist-items/${step.id}`),
    removal('shape', `/api/shapes/${shape.id}`),
    // The reservation goes before its VLAN: the VLAN's cascade would take it.
    removal('address reservation', `/api/ip-reservations/${ipReservation.id}`),
    removal('VLAN', `/api/vlans/${vlan.id}`),
    removal('client-wide VLAN', `/api/vlans/${sharedVlan.id}`),
    removal('WLAN', `/api/wlans/${wlan.id}`),
    removal('view', `/api/views/${view.id}`),
    removal('reservation', `/api/reservations/${reservation.id}`),
    removal('share', `/api/shares/${share.id}`),
    removal('port group', `/api/port-groups/${portGroup.id}`),
    removal('switch stack', `/api/stacks/${stack.id}`),
    removal('relationship', `/api/annotations/item/${site.item}/relationships/${relationship.id}`),
    removal('tag membership', `/api/annotations/item/${site.item}/tags/${tag.id}`),
    removal('responsible person', `/api/annotations/room/${site.room}/responsible`),
    removal('note', `/api/notes/${note.id}`),
    removal('contact', `/api/contacts/${contact.id}`),
  ];
  return [...reads, ...removals];
}

beforeAll(async () => {
  owner = apiClient(await login());
  own = await createSite(owner, { client: 'Scoped Records Co', property: 'Own HQ' });
  foreign = await createSite(owner, { client: 'Other Records Co', property: 'Their HQ' });
  ownRecords = await place(own, 'own');
  foreignRecords = await place(foreign, 'theirs');
  scopedAccount = await addAccount(owner, 'scopedrecords', PASSWORD, 'admin');
  await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
    .bind(scopedAccount.id, own.client)
    .run();
  scopedCookie = await signInAs('scopedrecords', PASSWORD);
  scoped = apiClient(scopedCookie);
});

describe('per-client scope on records addressed by their own id', () => {
  it('answers 404 for every kind of record under another client, and reaches its own', async () => {
    expect(foreignRecords.length).toBeGreaterThan(10);
    for (const record of foreignRecords) {
      const response = await call(record.path, { method: record.method, cookie: scopedCookie });
      expect(response.status, `${record.kind} of another client`).toBe(HTTP_STATUS.NOT_FOUND);
    }
    // The rows are untouched: the owner still reaches every one of them.
    for (const record of foreignRecords.filter((entry) => entry.method === 'GET')) {
      await owner(record.path);
    }
    for (const record of ownRecords) {
      await scoped(record.path, { method: record.method }, record.ownStatus);
    }
  });

  it('lists only its own client', async () => {
    const { clients } = await scoped<ClientList>('/api/clients');
    expect(clients.map((client) => client.id)).toEqual([own.client]);
    const { clients: all } = await owner<ClientList>('/api/clients');
    expect(all.map((client) => client.id)).toEqual(
      expect.arrayContaining([own.client, foreign.client]),
    );
  });

  it('answers the estate reads with its own client alone', async () => {
    // The export: the client table holds one row, and no node of the other client.
    const exported = await scoped<{ tables: Record<string, { id: string }[]> }>('/api/export');
    expect(exported.tables['clients']?.map((row) => row.id)).toEqual([own.client]);
    expect(exported.tables['rooms']?.map((row) => row.id)).toEqual([own.room]);
    expect(exported.tables['users']).toEqual([]);
    // Search: both sites hold a "Core switch"; only the own one is found.
    const found = await scoped<{ results: { id: string; path: { id: string }[] }[] }>(
      '/api/search?q=core',
    );
    expect(found.results.map((hit) => hit.id)).toEqual([own.item]);
    // Resources: the device table, the history, and the manifest name nothing of the other client.
    const devices = await scoped<{ rows: { id: string }[]; total: number }>(
      '/api/resources/devices',
    );
    // The site's own switch and the one `place` stacked beside it, nothing of
    // the other.
    expect(devices.rows.map((row) => row.id).toSorted()).toEqual(
      [own.item, stackedSwitches.get('own')].toSorted(),
    );
    const history = await scoped<{ changes: { path: { id: string }[] }[] }>('/api/history');
    expect(history.changes.length).toBeGreaterThan(0);
    expect(history.changes.every((change) => change.path[0]?.id === own.client)).toBe(true);
    const manifest = await scoped<{ changed: { id: string }[] }>(
      '/api/sync/manifest?since=2000-01-01T00:00:00.000Z',
    );
    const moved = new Set(manifest.changed.map((entry) => entry.id));
    expect(moved.has(own.room)).toBe(true);
    expect(moved.has(foreign.room)).toBe(false);
    // The dashboard counts one client; the whole account's owner counts both.
    const mine = await scoped<{ clients: number; items: number }>('/api/overview');
    expect(mine.clients).toBe(1);
    const all = await owner<{ clients: number }>('/api/overview');
    expect(all.clients).toBeGreaterThan(1);
    const attention = await scoped<{ devicesWithoutIp: { rows: { path: { id: string }[] }[] } }>(
      '/api/attention',
    );
    expect(attention.devicesWithoutIp.rows.every((row) => row.path[0]?.id === own.client)).toBe(
      true,
    );
    expect(attention.devicesWithoutIp.rows.length).toBeGreaterThan(0);
  });

  it('counts its own client alone on the dashboard, where the whole account counts both', async () => {
    // The own site: one room, one rack, the site's switch and the one `place` stacked beside it.
    const mine = await scoped<{ rooms: number; racks: number; items: number }>('/api/overview');
    expect(mine).toMatchObject({ rooms: 1, racks: 1, items: 2 });
    const all = await owner<{ rooms: number; racks: number; items: number }>('/api/overview');
    expect(all).toMatchObject({ rooms: 2, racks: 2, items: 4 });
  });

  // Every estate read that lists rows answers a limited account with none of
  // another client's: the body names none of the other site's ids, which the
  // whole account's answer to the same read does name.
  it.each([
    '/api/map/properties',
    '/api/attention',
    '/api/search?q=HQ',
    `/api/label-match?q=${SHARED_SERIAL}&confidence=95`,
    '/api/sync/manifest?since=2000-01-01T00:00:00.000Z',
    '/api/history',
    ...RESOURCE_TYPES.map((type) => `/api/resources/${type}`),
  ])('names no record of another client in GET %s', async (path) => {
    const foreignIds = [foreign.client, foreign.property, foreign.room, foreign.rack, foreign.item];
    const everything = JSON.stringify(await owner(path));
    expect(
      foreignIds.filter((id) => everything.includes(id)),
      'the whole account sees the other client here',
    ).not.toEqual([]);
    const limited = JSON.stringify(await scoped(path));
    expect(foreignIds.filter((id) => limited.includes(id))).toEqual([]);
  });

  it.each([
    ['GET', '/api/audit'],
    ['GET', '/api/webhooks'],
    ['GET', '/api/users'],
    ['POST', '/api/users'],
    ['POST', '/api/clients'],
    ['POST', '/api/credentials/rotate'],
    ['POST', '/api/shares/revoke-all'],
  ] as const)('refuses the account-wide route %s %s', async (method, path) => {
    const response = await call(path, { method, cookie: scopedCookie });
    expect(response.status).toBe(HTTP_STATUS.FORBIDDEN);
  });

  it('still reaches its own profile, another account’s picture, and the shared device library', async () => {
    await scoped('/api/users/me');
    await scoped('/api/presets');
    await scoped('/api/items/makes');
    const avatar = await call(`/api/users/${scopedAccount.id}/avatar`, { cookie: scopedCookie });
    expect(avatar.status).not.toBe(HTTP_STATUS.FORBIDDEN);
  });
});

describe('deleting a client that is an account’s scope', () => {
  it('is refused until the account is reassigned, so a scope never widens by a delete', async () => {
    const refused = await owner<{ message: string }>(
      `/api/clients/${own.client}`,
      { method: 'DELETE' },
      HTTP_STATUS.CONFLICT,
    );
    expect(refused.message).toContain('limited to this client');
    await owner(`/api/clients/${own.client}`);
    await env.DB.prepare('UPDATE memberships SET client_scope = NULL WHERE user_id = ?1')
      .bind(scopedAccount.id)
      .run();
    await owner(`/api/clients/${own.client}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });
});
