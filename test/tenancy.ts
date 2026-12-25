// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { HTTP_STATUS } from '../shared/constants.ts';
import { BLANK_LINK_DETAILS } from '../shared/schemas/connection.ts';
import { hashPassword } from '../worker/auth/password.ts';
import { createInvitation } from '../worker/db/invitations.ts';
import { createOrganization, type NewOrganization } from '../worker/db/organizations.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { createUser } from '../worker/db/users.ts';
import { S3_ACCESS_KEY, S3_ORIGIN, S3_SECRET } from './backups/fake-s3.ts';
import { type ApiClient, apiClient, signInAs } from './helpers.ts';
import { jpegHeader, pngHeader } from './images.ts';
import { addItem, addRoom, attachmentForm, createSite, DEVICE, photoForm } from './site.ts';
import { RECEIVER_ORIGIN } from './webhooks/fake-receiver.ts';

// Two organizations with the same shapes, for the tenancy tests. The default
// organization is the one the test owner signs into; another is made here the
// way a sign-up makes one — the organization with its settings rows, and its
// owner as a member — without going through the mail. `buildEstate` then makes
// one of every record kind the API addresses by id, each name carrying a
// marker, so a reply can be searched for anything of the other organization's.

const PHOTO_EDGE = 320;
const THUMB_EDGE = 80;
const PLAN_WIDTH = 800;
const PLAN_HEIGHT = 600;
const UPS_OUTLETS = 4;

/** An organization as the tests sign into it. */
export interface Tenant {
  readonly organizationId: string;
  readonly ownerId: string;
  readonly cookie: string;
  readonly api: ApiClient;
}

/** A new organization, its owner, and a session of that owner; plan puts it on a tier. */
export async function createTenant(
  slug: string,
  password: string,
  plan: Pick<NewOrganization, 'tier' | 'trialEndsAt'> = {},
): Promise<Tenant> {
  const organization = await createOrganization(env.DB, { name: `Tenant ${slug}`, slug, ...plan });
  const owner = await createUser(env.DB, organization.id, {
    username: `${slug}-owner`,
    email: `${slug}-owner-${crypto.randomUUID().slice(0, 8)}@tenant.test`,
    emailVerified: true,
    role: 'owner',
    passwordHash: await hashPassword(password),
    mustChangePassword: false,
    clientScope: null,
    invitedBy: null,
  });
  const cookie = await signInAs(owner.username, password);
  return { organizationId: organization.id, ownerId: owner.id, cookie, api: apiClient(cookie) };
}

/**
 * Write an organization's plan or subscription columns straight to D1, as time,
 * a tier change, or Stripe's events would.
 */
export async function setOrganizationColumns(
  organizationId: string,
  columns: Readonly<Record<string, string | number | null>>,
): Promise<void> {
  const names = Object.keys(columns);
  await env.DB.prepare(
    `UPDATE organizations SET ${names.map((name, index) => `${name} = ?${String(index + 2)}`).join(', ')} WHERE id = ?1`,
  )
    .bind(organizationId, ...Object.values(columns))
    .run();
}

/** One record of every kind the API addresses by id, in one organization. */
export interface Estate {
  readonly marker: string;
  /** Where the organization's webhook delivers, on the fake receiver: every change and audit event. */
  readonly hookPath: string;
  readonly client: string;
  readonly property: string;
  readonly room: string;
  readonly office: string;
  readonly rack: string;
  readonly item: string;
  readonly ap: string;
  readonly ups: string;
  readonly drop: string;
  readonly reading: string;
  readonly connection: string;
  readonly feed: string;
  readonly portGroup: string;
  readonly stack: string;
  readonly photo: string;
  readonly plan: string;
  readonly floor: string;
  readonly shape: string;
  readonly view: string;
  readonly note: string;
  readonly contact: string;
  readonly template: string;
  readonly checklist: string;
  readonly checklistItem: string;
  readonly workOrder: string;
  readonly workOrderLine: string;
  readonly signoff: string;
  readonly serviceRequest: string;
  readonly vlan: string;
  readonly ipReservation: string;
  readonly circuit: string;
  readonly wlan: string;
  readonly pathway: string;
  readonly rackReservation: string;
  readonly article: string;
  readonly record: string;
  readonly serviceEntry: string;
  readonly tag: string;
  readonly relationship: string;
  readonly preset: string;
  readonly customType: string;
  readonly stockPlace: string;
  readonly webhook: string;
  readonly member: string;
  readonly binEntry: string;
  readonly change: string;
  /** The organization itself, and an open invitation of it. */
  readonly organization: string;
  readonly invitation: string;
  /**
   * An account-wide import batch, which names no client and is placed
   * by its organization alone (0124), and a backup destination (0125).
   */
  readonly importBatch: string;
  readonly backup: string;
  /** A sealed point-in-time property snapshot (0137). */
  readonly snapshot: string;
  /** A Dante audio route of the property (0135). */
  readonly danteRoute: string;
}

/** The ids of an estate, for searching a reply for any of them. */
export function estateIds(estate: Estate): string[] {
  const { marker: _marker, hookPath: _hookPath, ...ids } = estate;
  return Object.values(ids);
}

/** The record a route group's `:id` names, of an estate. */
const GROUP_RECORD: Readonly<Record<string, keyof Omit<Estate, 'marker' | 'hookPath'>>> = {
  clients: 'client',
  properties: 'property',
  rooms: 'room',
  racks: 'rack',
  items: 'item',
  drops: 'drop',
  pathways: 'pathway',
  contacts: 'contact',
  articles: 'article',
  records: 'record',
  service: 'serviceEntry',
  connections: 'connection',
  'port-groups': 'portGroup',
  stacks: 'stack',
  power: 'feed',
  vlans: 'vlan',
  'ip-reservations': 'ipReservation',
  circuits: 'circuit',
  wlans: 'wlan',
  photos: 'photo',
  attachments: 'plan',
  floors: 'floor',
  shapes: 'shape',
  checklists: 'checklist',
  'checklist-items': 'checklistItem',
  'work-orders': 'workOrder',
  'work-order-lines': 'workOrderLine',
  signoffs: 'signoff',
  snapshots: 'snapshot',
  'dante-routes': 'danteRoute',
  'service-requests': 'serviceRequest',
  views: 'view',
  reservations: 'rackReservation',
  notes: 'note',
  presets: 'preset',
  'custom-types': 'customType',
  'checklist-templates': 'template',
  'stock-places': 'stockPlace',
  webhooks: 'webhook',
  users: 'member',
  invitations: 'invitation',
  'recycle-bin': 'binEntry',
  changes: 'change',
  annotations: 'item',
  imports: 'importBatch',
  backups: 'backup',
};
/** The other parameters a route path names, of an estate. */
const PARAM_RECORD: Readonly<Record<string, keyof Omit<Estate, 'marker' | 'hookPath'>>> = {
  tagId: 'tag',
  relationshipId: 'relationship',
  readingId: 'reading',
  dropId: 'drop',
  nodeId: 'item',
};
/** The kinds a typed parameter is filled with. */
const PARAM_WORD: Readonly<Record<string, string>> = { type: 'item', nodeType: 'item' };
/** A path parameter limited to the words it names: `:kind{racks|rooms}`. */
export const ALTERNATIVES = /^:(?<name>\w+)\{(?<options>[\w|-]+)\}$/u;
const PARAMETER = /^:(?<name>\w+)$/u;

/** Every concrete path of a route pattern, its ids taken from `estate`: one per alternative it allows. */
export function pathsOf(pattern: string, estate: Estate): string[] {
  let paths = [''];
  let group = '';
  for (const segment of pattern.split('/').slice(1)) {
    const choice = ALTERNATIVES.exec(segment)?.groups;
    if (choice !== undefined) {
      const options = (choice['options'] ?? '').split('|');
      paths = paths.flatMap((path) => options.map((option) => `${path}/${option}`));
      continue;
    }
    const name = PARAMETER.exec(segment)?.groups?.['name'];
    if (name === undefined) {
      group = segment;
      paths = paths.map((path) => `${path}/${segment}`);
      continue;
    }
    paths = paths.map((path) => {
      const kind = path.split('/').at(-1) ?? group;
      const word = PARAM_WORD[name];
      if (word !== undefined) {
        return `${path}/${word}`;
      }
      const record =
        name === 'id' ? (GROUP_RECORD[kind] ?? GROUP_RECORD[group]) : PARAM_RECORD[name];
      if (record === undefined) {
        throw new Error(`No record fills :${name} in ${pattern}`);
      }
      return `${path}/${estate[record]}`;
    });
  }
  return paths;
}

/** Build one of everything through `api`, every name carrying `marker`. */
export async function buildEstate(api: ApiClient, marker: string): Promise<Estate> {
  const created = async <T>(path: string, init: { json?: unknown; body?: BodyInit }): Promise<T> =>
    await api<T>(path, { method: 'POST', ...init }, HTTP_STATUS.CREATED);
  // The webhook first, so it hears every change the rest of the estate makes.
  const hookPath = `/ok/${marker.toLowerCase()}-${crypto.randomUUID()}`;
  const { webhook } = await created<{ webhook: { id: string } }>('/api/webhooks', {
    json: { url: `${RECEIVER_ORIGIN}${hookPath}`, events: ['change', 'audit'] },
  });
  const site = await createSite(api, {
    client: `${marker} Co`,
    property: `${marker} Depot`,
    room: `${marker} Closet`,
    rack: `${marker} Rack`,
    item: `${marker} Core`,
  });
  const office = await addRoom(api, site.property, `${marker} Office`);
  const ap = await addItem(api, `/api/rooms/${office.id}`, 'access_point', `${marker} AP`);
  const ups = await addItem(api, `/api/racks/${site.rack}`, 'ups', `${marker} UPS`, {
    outlets: UPS_OUTLETS,
  });
  await api(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { ...DEVICE, type: 'switch', name: `${marker} Core`, details: { portCount: 8 } },
  });
  const second = await addItem(api, `/api/racks/${site.rack}`, 'switch', `${marker} Second`, {
    portCount: 8,
  });
  const { drop } = await created<{ drop: { id: string } }>(`/api/rooms/${office.id}/drops`, {
    json: {
      label: `${marker}-D1`,
      cableId: '',
      lengthValue: null,
      lengthUnit: 'ft',
      cableType: 'cat6',
      terminationType: 'rj45_keystone',
      fromLocationText: '',
      fromNode: null,
      toNode: { type: 'item', id: ap.id, port: null },
    },
  });
  const { readings } = await created<{ readings: { id: string }[] }>(
    `/api/drops/${drop.id}/readings`,
    {
      json: {
        testedOn: '2026-09-04',
        result: 'pass',
        wiremap: 'pass',
        lengthValue: 24.5,
        lengthUnit: 'm',
        nextDb: 3.1,
        tester: `${marker} tester`,
      },
    },
  );
  const reading = readings[0];
  if (reading === undefined) {
    throw new Error('the reading was not recorded');
  }
  const { connection } = await created<{ connection: { id: string } }>(
    `/api/clients/${site.client}/connections`,
    {
      json: {
        a: { itemId: site.item, port: 5 },
        b: { itemId: second.id, port: 5 },
        medium: 'cable',
        fiberMode: null,
        termination: 'rj45',
        dropId: null,
        ...BLANK_LINK_DETAILS,
        notes: `${marker} uplink`,
      },
    },
  );
  const { feed } = await created<{ feed: { id: string } }>(`/api/clients/${site.client}/power`, {
    json: { sourceItemId: ups.id, outlet: 2, fedItemId: site.item },
  });
  const { portGroup } = await created<{ portGroup: { id: string } }>(
    `/api/clients/${site.client}/port-groups`,
    {
      json: {
        itemId: site.item,
        kind: 'lag',
        label: 'ag0',
        memberPorts: [1, 2],
        monitorPort: null,
        notes: `${marker} lag`,
      },
    },
  );
  const { stack } = await created<{ stack: { id: string } }>(`/api/clients/${site.client}/stacks`, {
    json: {
      name: `${marker} stack`,
      members: [
        { itemId: site.item, position: 1, master: true },
        { itemId: second.id, position: 2, master: false },
      ],
    },
  });
  const { photo } = await created<{ photo: { id: string } }>(`/api/rooms/${site.room}/photos`, {
    body: photoForm(
      jpegHeader(PHOTO_EDGE, PHOTO_EDGE),
      jpegHeader(THUMB_EDGE, THUMB_EDGE),
      `${marker} wall`,
    ),
  });
  const { attachment: plan } = await created<{ attachment: { id: string } }>(
    `/api/rooms/${site.room}/attachments`,
    { body: attachmentForm(pngHeader(PLAN_WIDTH, PLAN_HEIGHT), `${marker}.png`, 'plan') },
  );
  await api(`/api/attachments/${plan.id}/pins/item/${site.item}`, {
    method: 'PUT',
    json: { x: 0.25, y: 0.75 },
  });
  const { floor } = await created<{ floor: { id: string } }>(
    `/api/properties/${site.property}/floors`,
    { json: { name: `${marker} Ground` } },
  );
  const { shape } = await created<{ shape: { id: string } }>(`/api/floors/${floor.id}/shapes`, {
    json: {
      kind: 'wall',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    },
  });
  const { view } = await created<{ view: { id: string } }>(`/api/clients/${site.client}/views`, {
    json: {
      name: `${marker} view`,
      propertyId: site.property,
      roomIds: [site.room],
      media: ['cable'],
      passthrough: true,
      runStates: ['active'],
    },
  });
  const { note } = await created<{ note: { id: string } }>(`/api/rooms/${site.room}/notes`, {
    json: { body: `${marker} note` },
  });
  const { contact } = await created<{ contact: { id: string } }>(
    `/api/properties/${site.property}/contacts`,
    { json: { name: `${marker} Ana`, role: '', phone: '', email: '' } },
  );
  const { template } = await created<{ template: { id: string } }>('/api/checklist-templates', {
    json: {
      name: `${marker} procedure`,
      steps: [
        {
          text: `${marker} step`,
          requiresPhoto: false,
          allowNa: false,
          answerKind: 'none',
          unit: '',
          hint: '',
        },
      ],
    },
  });
  const { checklist } = await created<{ checklist: { id: string } }>(
    `/api/properties/${site.property}/checklists`,
    { json: { name: `${marker} handover`, template: template.id } },
  );
  const { item: checklistItem } = await created<{ item: { id: string } }>(
    `/api/checklists/${checklist.id}/items`,
    { json: { text: `${marker} label the panel` } },
  );
  const { workOrder } = await created<{ workOrder: { id: string } }>(
    `/api/properties/${site.property}/work-orders`,
    { json: { title: `${marker} fit-out` } },
  );
  const { line: workOrderLine } = await created<{ line: { id: string } }>(
    `/api/work-orders/${workOrder.id}/lines`,
    { json: { kind: 'item', subjectId: site.item } },
  );
  const signature = new FormData();
  signature.set('signerName', `${marker} signer`);
  signature.set('signerRole', '');
  signature.set('method', 'drawn');
  signature.set('file', new File([pngHeader(PLAN_WIDTH, PLAN_HEIGHT)], 'signature.png'));
  const { signoff } = await created<{ signoff: { id: string } }>(
    `/api/checklists/${checklist.id}/signoff`,
    { body: signature },
  );
  const { serviceRequest } = await created<{ serviceRequest: { id: string } }>(
    `/api/clients/${site.client}/service-requests`,
    { json: { title: `${marker} Wi-Fi drops` } },
  );
  const { vlan } = await created<{ vlan: { id: string } }>(
    `/api/properties/${site.property}/vlans`,
    {
      json: {
        tag: 10,
        name: `${marker} staff`,
        subnet: '10.0.10.0/24',
        gateway: '10.0.10.1',
        purpose: '',
        notes: '',
        subnet6: '',
        gateway6: '',
        dhcpStart: '',
        dhcpEnd: '',
      },
    },
  );
  const { reservation: ipReservation } = await created<{ reservation: { id: string } }>(
    `/api/vlans/${vlan.id}/reservations`,
    {
      json: {
        address: '10.0.10.9',
        purpose: `${marker} printer`,
        itemId: null,
        mac: '',
        notes: '',
      },
    },
  );
  const { circuit } = await created<{ circuit: { id: string } }>(
    `/api/clients/${site.client}/circuits`,
    {
      json: {
        provider: `${marker} ISP`,
        reference: `${marker}-1`,
        bandwidthDownMbps: 500,
        bandwidthUpMbps: 50,
        handoff: '',
        aEnd: '',
        zEnd: '',
        supportPhone: '',
        accountNumber: '',
        contractStart: '',
        contractEnd: '',
        notes: '',
      },
    },
  );
  const { wlan } = await created<{ wlan: { id: string } }>(`/api/clients/${site.client}/wlans`, {
    json: {
      ssid: `${marker} WiFi`,
      band: '',
      security: '',
      vlanId: null,
      hidden: false,
      notes: '',
    },
  });
  const { pathway } = await created<{ pathway: { id: string } }>(
    `/api/properties/${site.property}/pathways`,
    { json: { name: `${marker} riser`, kind: 'conduit', capacity: 4 } },
  );
  await api(`/api/pathways/${pathway.id}/runs`, { method: 'POST', json: { dropId: drop.id } });
  const { reservation: rackReservation } = await created<{ reservation: { id: string } }>(
    `/api/racks/${site.rack}/reservations`,
    { json: { startUnit: 30, endUnit: 31, label: `${marker} future`, owner: '' } },
  );
  const { article } = await created<{ article: { id: string } }>(
    `/api/clients/${site.client}/articles`,
    { json: { title: `${marker} summary`, body: `${marker} body`, template: '' } },
  );
  const { customType } = await created<{ customType: { id: string } }>('/api/custom-types', {
    json: {
      // Custom type names are still unique across the installation (0107's recorded limit).
      name: `${marker} layout`,
      target: 'record',
      fields: [{ key: 'code', label: 'Code', kind: 'text', required: false, options: [] }],
    },
  });
  const { record } = await created<{ record: { id: string } }>(
    `/api/clients/${site.client}/records`,
    {
      json: {
        kind: 'domain',
        name: `${marker.toLowerCase()}.example.com`,
        identifier: '',
        expiresOn: '2030-01-01',
        renewalNotes: '',
      },
    },
  );
  const { entry: serviceEntry } = await created<{ entry: { id: string } }>(
    `/api/items/${site.item}/service`,
    { json: { kind: 'deficiency', status: 'open', summary: `${marker} fault` } },
  );
  const { tag } = await created<{ tag: { id: string } }>(
    `/api/annotations/item/${site.item}/tags`,
    {
      json: { name: `${marker} tag`, color: 'blue' },
    },
  );
  await api(`/api/annotations/item/${site.item}/responsible`, {
    method: 'PUT',
    json: { kind: 'contact', id: contact.id },
  });
  const { relationship } = await created<{ relationship: { id: string } }>(
    `/api/annotations/item/${site.item}/relationships`,
    { json: { kind: 'documents', toType: 'article', toId: article.id, note: '' } },
  );
  const { preset } = await created<{ preset: { id: string } }>(`/api/items/${site.item}/preset`, {
    json: { name: `${marker} switch preset` },
  });
  const { place: stockPlace } = await created<{ place: { id: string } }>('/api/stock-places', {
    json: { name: `${marker} warehouse`, kind: 'warehouse', notes: '' },
  });
  await api(`/api/items/${ap.id}/stock`, { method: 'POST', json: { stockPlaceId: stockPlace.id } });
  const { user: member } = await created<{ user: { id: string } }>('/api/users', {
    json: {
      username: `${marker.toLowerCase()}-member`,
      email: '',
      role: 'user',
      password: `isolation-${marker}-crew-pass-1`,
      mustChangePassword: false,
    },
  });
  const spare = await addRoom(api, site.property, `${marker} Spare`);
  await api(`/api/rooms/${spare.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  const { entries } = await api<{ entries: { id: string; nodeId: string }[] }>('/api/recycle-bin');
  const binEntry = entries.find((entry) => entry.nodeId === spare.id);
  const { changes } = await api<{ changes: { id: string; action: string }[] }>(
    `/api/rooms/${site.room}/history`,
  );
  const change = changes.find((entry) => entry.action === 'created');
  if (binEntry === undefined || change === undefined) {
    throw new Error('the estate has no recycle bin entry or no change');
  }
  // An invitation is a mail, which the test Worker cannot send, so it is
  // made the way the route makes it, beside the mail.
  const { organization } = await api<{ organization: { id: string } }>('/api/organization');
  const { invitation } = await createInvitation(
    env.DB,
    organization.id,
    {
      email: `${marker.toLowerCase()}-invitee@example.test`,
      role: 'user',
      clientScope: null,
      invitedBy: { id: member.id, username: `${marker.toLowerCase()}-member` },
    },
    nowSeconds(),
  );
  const { batch: importBatch } = await api<{ batch: { id: string } }>(
    '/api/imports',
    {
      method: 'POST',
      json: { source: 'itglue-export', fileName: `${marker}-export.zip`, asOf: '2026-11-01' },
    },
    HTTP_STATUS.CREATED,
  );
  const { destination: backup } = await api<{ destination: { id: string } }>(
    '/api/backups',
    {
      method: 'POST',
      json: {
        name: `${marker} offsite`,
        provider: 'r2',
        endpoint: S3_ORIGIN,
        region: 'auto',
        bucket: `${marker.toLowerCase()}-backups`,
        prefix: '',
        accessKeyId: S3_ACCESS_KEY,
        secretAccessKey: S3_SECRET,
        passphrase: `${marker} backup passphrase, long enough`,
        keep: 7,
        hourUtc: 3,
      },
    },
    HTTP_STATUS.CREATED,
  );
  const { snapshot } = await created<{ snapshot: { id: string } }>(
    `/api/properties/${site.property}/snapshots`,
    {
      json: {
        label: `${marker} Handover Snapshot`,
        purpose: 'audit',
        notes: `${marker} isolation seed`,
      },
    },
  );
  const { route: danteRoute } = await created<{ route: { id: string } }>(
    `/api/properties/${site.property}/dante-routes`,
    {
      json: {
        txDevice: `${marker} stagebox`,
        txChannel: 'Out 1',
        rxDevice: `${marker} amplifier`,
        rxChannel: 'In 1',
      },
    },
  );
  return {
    marker,
    hookPath,
    client: site.client,
    property: site.property,
    room: site.room,
    office: office.id,
    rack: site.rack,
    item: site.item,
    ap: ap.id,
    ups: ups.id,
    drop: drop.id,
    reading: reading.id,
    connection: connection.id,
    feed: feed.id,
    portGroup: portGroup.id,
    stack: stack.id,
    photo: photo.id,
    plan: plan.id,
    floor: floor.id,
    shape: shape.id,
    view: view.id,
    note: note.id,
    contact: contact.id,
    template: template.id,
    checklist: checklist.id,
    checklistItem: checklistItem.id,
    workOrder: workOrder.id,
    workOrderLine: workOrderLine.id,
    signoff: signoff.id,
    serviceRequest: serviceRequest.id,
    vlan: vlan.id,
    ipReservation: ipReservation.id,
    circuit: circuit.id,
    wlan: wlan.id,
    pathway: pathway.id,
    rackReservation: rackReservation.id,
    article: article.id,
    record: record.id,
    serviceEntry: serviceEntry.id,
    tag: tag.id,
    relationship: relationship.id,
    preset: preset.id,
    customType: customType.id,
    stockPlace: stockPlace.id,
    webhook: webhook.id,
    member: member.id,
    binEntry: binEntry.id,
    change: change.id,
    organization: organization.id,
    invitation: invitation.id,
    importBatch: importBatch.id,
    backup: backup.id,
    snapshot: snapshot.id,
    danteRoute: danteRoute.id,
  };
}
