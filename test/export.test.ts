// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, EXPORT_FORMAT_VERSION, HTTP_STATUS } from '../shared/constants.ts';
import { exportFileName } from '../shared/report.ts';
import { MEMBERSHIP_COLUMNS } from '../worker/db/export-columns.ts';
import { EXCLUDED_COLUMNS, EXCLUDED_TABLES } from '../worker/db/export.ts';
import { SCOPED_TABLES } from '../worker/db/scope.ts';
import { nowIso, nowSeconds } from '../worker/db/time.ts';
import { createResetToken, getAccountByUsername } from '../worker/db/users.ts';
import { API_SECURITY_HEADERS } from '../worker/http/security-headers.ts';
import { TEST_USERNAME } from './fixtures.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  login,
  schemaTables,
  sessionTokenFrom,
  signInAs,
  tableColumns,
  ORGANIZATION_FOLDER,
} from './helpers.ts';
import { jpegHeader, pngHeader } from './images.ts';
import {
  addItem,
  attachmentForm,
  createPanelSite,
  createSite,
  DEVICE,
  type PanelSite,
  photoForm,
  type Site,
} from './site.ts';
import type { Attention } from '../shared/schemas/attention.ts';
import type { CableDrop } from '../shared/schemas/cable-drop.ts';
import type { CableReading } from '../shared/schemas/cable-reading.ts';
import type { Connection } from '../shared/schemas/connection.ts';
import type { Contact } from '../shared/schemas/contact.ts';
import type { ItemPreset } from '../shared/schemas/item-preset.ts';
import type { Item } from '../shared/schemas/item.ts';
import type { Note } from '../shared/schemas/note.ts';
import type { Overview } from '../shared/schemas/overview.ts';
import type { Photo } from '../shared/schemas/photo.ts';
import type { PowerFeed } from '../shared/schemas/power.ts';
import type { StockPlace } from '../shared/schemas/stock-place.ts';
import type { TopologyView } from '../shared/schemas/topology-view.ts';
import type { User } from '../shared/schemas/user.ts';
import type { Vlan } from '../shared/schemas/vlan.ts';
import type { ExportBody, ExportRow, ExportTableName } from '../worker/db/export.ts';

// The full-data export against the real Worker: one JSON download of every
// table for admins and the owner, with JSON columns decoded, rows in a
// fixed order, and nothing secret in it; every table and column of the
// migrated schema either in it or named as never leaving; and, for an account
// limited to one client, that client's rows alone.

const USER_PASSWORD = 'export-phrase-1';
const ISO_DATE_LENGTH = 'YYYY-MM-DD'.length;
const PHOTO_WIDTH = 320;
const PHOTO_HEIGHT = 240;
const THUMB_EDGE = 80;
const PHOTO_TAKEN_AT = '2026-09-03T14:12:07.000Z';
const UPS_OUTLETS = 4;

/** The columns the database keeps as JSON text, by their exported names. */
const JSON_KEYS = [
  'details',
  'extras',
  'extraMacs',
  'roomIds',
  'media',
  'runStates',
  'fields',
  'path',
  'tags',
  'geometry',
  'memberPorts',
  'sections',
  'positions',
  'before',
];
/** Names that would only appear if something secret had leaked. */
const SECRET_WORDS = [
  'password_hash',
  'passwordHash',
  'session_epoch',
  'sessionEpoch',
  'password_resets',
  'token_hash',
  'tokenHash',
  'login_attempts',
  'item_credentials',
  'property_access',
  'client_credentials',
  'sessions',
  'sshPassword',
  'sshKey',
  'alarmCode',
  'gateCode',
  'lockboxCode',
  'sealed_secret',
  'sealedSecret',
  'secret_sealed',
  'secretSealed',
  'code_sealed',
  'codeSealed',
  'api_tokens',
  'share_links',
  'webhook_deliveries',
  'recycle_bin',
  'audit_events',
  'idempotency_keys',
  'user_mfa',
  'mfa_recovery_codes',
  'organization_keys',
  'key_sealed',
  'keySealed',
  'previous_key_sealed',
  'previousKeySealed',
  'pbkdf2',
];
const DEVICE_SECRET = 'export-must-not-carry-this-9f2c';
const GATE_SECRET = 'gate-code-must-stay-sealed-4411';
const VAULT_SECRET = 'vault-secret-must-stay-sealed-2f7a';
const BIN_DEVICE_SECRET = 'binned-device-secret-must-stay-sealed-61d0';
/** A chat webhook's URL carries its credential in the path, so the URL itself is a secret. */
const WEBHOOK_URL = 'https://hooks.example.com/services/T000/B000/url-is-the-credential-77d1';
const WEBHOOK_SEALED = 'v1.AAAAAAAAAAAAAAAA.webhook-sealed-secret-must-not-leave';
const DELIVERY_PAYLOAD = '{"event":"change","marker":"queued-delivery-must-not-leave"}';
/** A sealed value as a whole JSON string: direct `v1.` or enveloped `e1.<version>.v1.` (aead.ts). */
const SEALED_VALUE = /"(?:e1\.\d+\.)?v1\.[\w-]{16}\.[\w-]+"/u;
/** A SHA-256 digest in hex: the shape of every token and reset hash. */
const HEX_DIGEST = /[0-9a-f]{64}/u;

const TABLE_NAMES: readonly ExportTableName[] = [
  'organization_naming',
  'organization_report_settings',
  'stock_places',
  'clients',
  'properties',
  'rooms',
  'racks',
  'rack_reservations',
  'items',
  'switch_stacks',
  'switch_stack_members',
  'port_groups',
  'cable_drops',
  'cable_readings',
  'pathways',
  'pathway_runs',
  'connections',
  'power_feeds',
  'photos',
  'attachments',
  'plan_pins',
  'floors',
  'plan_shapes',
  'notes',
  'checklist_templates',
  'checklists',
  'checklist_items',
  'work_orders',
  'work_order_lines',
  'signoffs',
  'service_requests',
  'contacts',
  'articles',
  'article_reviews',
  'custom_types',
  'records',
  'item_service_entries',
  'item_presets',
  'vlans',
  'ip_reservations',
  'wlans',
  'dante_routes',
  'circuits',
  'topology_views',
  'users',
  'changes',
  'tags',
  'node_tags',
  'relationships',
  'responsibilities',
];

const SWITCH_DETAILS = {
  portCount: 8,
  poe: true,
  managed: false,
  ports: [{ number: 1, label: 'To panel', vlan: '10', connectedTo: 'Panel A', poe: false }],
};

const RUN_INPUT = {
  label: 'D-07',
  fromLocationText: '',
  lengthUnit: 'm',
  lengthValue: 25,
  terminationType: 'rj45_keystone',
  cableType: 'cat6a',
  color: 'green',
};

let ownerCookie = '';
let owner: ApiClient;
let userCookie = '';
let member: User;
let site: PanelSite;
let run: CableDrop;
let link: Connection;
let ups: Item;
let feed: PowerFeed;
let photo: Photo;
let view: TopologyView;
let note: Note;
let contact: Contact;
let preset: ItemPreset;
let stockPlace: StockPlace;
let vlan: Vlan;
let planFloor: { id: string };
let planShape: { id: string };
let resetToken = '';
let reading: CableReading;
let pathway: { id: string };
let rackReservation: { id: string };
let ipReservation: { id: string };
let stack: { id: string };
let stackA: Item;
let stackB: Item;
let portGroup: { id: string };
let tokenSecret = '';
let shareSecret = '';
let binnedSealed = '';
let binnedId = '';

async function download(): Promise<{ response: Response; text: string; body: ExportBody }> {
  const response = await call('/api/export', { cookie: ownerCookie });
  const text = await response.text();
  expect(response.status).toBe(HTTP_STATUS.OK);
  return { response, text, body: JSON.parse(text) as ExportBody };
}

/** The download with its timestamp blanked, so two of them can be compared byte for byte. */
function timeless(text: string, body: ExportBody): string {
  return text.replace(body.exportedAt, '');
}

/** A column's spelling in the file (`r2_key` → `r2Key`), worked out here rather than taken from the export. */
function fileSpelling(column: string): string {
  return column.replaceAll(/_([a-z0-9])/gu, (_match, next: string) => next.toUpperCase());
}

function rowWithId(rows: readonly ExportRow[], id: string): ExportRow {
  const row = rows.find((entry) => entry['id'] === id);
  if (row === undefined) {
    throw new Error(`no row ${id}`);
  }
  return row;
}

beforeAll(async () => {
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  ({ user: member } = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: 'exporter',
        email: 'exporter@example.com',
        role: 'user',
        password: USER_PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  ));
  userCookie = sessionTokenFrom(
    await call('/api/auth/login', {
      method: 'POST',
      json: { username: member.username, password: USER_PASSWORD },
    }),
  );
  site = await createPanelSite(owner, {
    client: 'Export Co',
    property: 'Depot',
    room: 'Closet',
    item: 'Core switch',
  });
  // The edit leaves an "updated" change row with its fields spelled out.
  await owner(`/api/items/${site.site.item}`, {
    method: 'PATCH',
    json: { ...DEVICE, type: 'switch', name: 'Core switch', details: SWITCH_DETAILS },
  });
  // The AP is a spare with a warranty and a supplier, so the export carries a lifecycle.
  await owner(`/api/items/${site.ap.id}`, {
    method: 'PATCH',
    json: { status: 'spare', warrantyEnds: '2029-08-15', supplier: 'Ingram' },
  });
  // And a service entry on it, so the export carries the history J4 added.
  await owner(
    `/api/items/${site.ap.id}/service`,
    {
      method: 'POST',
      json: { kind: 'inspection', status: 'closed', summary: 'Annual inspection' },
    },
    HTTP_STATUS.CREATED,
  );
  ({ drop: run } = await owner<{ drop: CableDrop }>(
    `/api/rooms/${site.office.id}/drops`,
    {
      method: 'POST',
      json: { ...RUN_INPUT, fromNode: { type: 'item', id: site.panel.id, port: 2 } },
    },
    HTTP_STATUS.CREATED,
  ));
  ({ connection: link } = await owner<{ connection: Connection }>(
    `/api/clients/${site.site.client}/connections`,
    {
      method: 'POST',
      json: {
        a: { itemId: site.site.item, port: 1 },
        b: { itemId: site.panel.id, port: 1 },
        medium: 'cable',
        fiberMode: null,
        termination: 'rj45',
        dropId: null,
        notes: 'Uplink',
      },
    },
    HTTP_STATUS.CREATED,
  ));
  ups = await addItem(owner, `/api/racks/${site.site.rack}`, 'ups', 'UPS 1', {
    outlets: UPS_OUTLETS,
  });
  ({ feed } = await owner<{ feed: PowerFeed }>(
    `/api/clients/${site.site.client}/power`,
    { method: 'POST', json: { sourceItemId: ups.id, outlet: 2, fedItemId: site.site.item } },
    HTTP_STATUS.CREATED,
  ));
  ({ photo } = await owner<{ photo: Photo }>(
    `/api/rooms/${site.site.room}/photos`,
    {
      method: 'POST',
      body: photoForm(
        jpegHeader(PHOTO_WIDTH, PHOTO_HEIGHT),
        jpegHeader(THUMB_EDGE, THUMB_EDGE),
        'Closet wall',
        'image/jpeg',
        { takenAt: PHOTO_TAKEN_AT, tags: '["rack front"]' },
      ),
    },
    HTTP_STATUS.CREATED,
  ));
  await owner(
    `/api/items/${site.site.item}/attachments`,
    {
      method: 'POST',
      body: attachmentForm(new TextEncoder().encode('%PDF-1.4'), 'manual.pdf', 'manual'),
    },
    HTTP_STATUS.CREATED,
  );
  // A floor plan on the closet with the switch pinned on it, so the export
  // carries a plan_pins row beside its attachment.
  const { attachment: plan } = await owner<{ attachment: { id: string } }>(
    `/api/rooms/${site.site.room}/attachments`,
    { method: 'POST', body: attachmentForm(pngHeader(800, 600), 'closet.png', 'plan') },
    HTTP_STATUS.CREATED,
  );
  await owner(`/api/attachments/${plan.id}/pins/item/${site.site.item}`, {
    method: 'PUT',
    json: { x: 0.25, y: 0.75 },
  });
  // A drawn floor with one shape fills the floors and plan_shapes tables.
  ({ floor: planFloor } = await owner<{ floor: { id: string } }>(
    `/api/properties/${site.site.property}/floors`,
    { method: 'POST', json: { name: 'Ground' } },
    HTTP_STATUS.CREATED,
  ));
  ({ shape: planShape } = await owner<{ shape: { id: string } }>(
    `/api/floors/${planFloor.id}/shapes`,
    {
      method: 'POST',
      json: {
        kind: 'wall',
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      },
    },
    HTTP_STATUS.CREATED,
  ));
  ({ view } = await owner<{ view: TopologyView }>(
    `/api/clients/${site.site.client}/views`,
    {
      method: 'POST',
      json: {
        name: 'Depot closet',
        propertyId: site.site.property,
        roomIds: [site.site.room],
        media: ['cable', 'fiber'],
        passthrough: true,
        runStates: ['active'],
      },
    },
    HTTP_STATUS.CREATED,
  ));
  ({ note } = await owner<{ note: Note }>(
    `/api/drops/${run.id}/notes`,
    { method: 'POST', json: { body: 'Pulled through the ceiling' } },
    HTTP_STATUS.CREATED,
  ));
  // A checklist from a template fills both checklist tables.
  await owner(
    `/api/properties/${site.site.property}/checklists`,
    { method: 'POST', json: { name: 'Handover', template: 'handover' } },
    HTTP_STATUS.CREATED,
  );
  // A work order with one line fills both work-order tables.
  const { workOrder } = await owner<{ workOrder: { id: string } }>(
    `/api/properties/${site.site.property}/work-orders`,
    { method: 'POST', json: { title: 'Fit-out' } },
    HTTP_STATUS.CREATED,
  );
  await owner(
    `/api/work-orders/${workOrder.id}/lines`,
    { method: 'POST', json: { kind: 'item', subjectId: site.site.item } },
    HTTP_STATUS.CREATED,
  );
  // The customer's typed sign-off on it fills the sign-off table.
  const signoff = new FormData();
  signoff.set('signerName', 'Ana Ruiz');
  signoff.set('signerRole', '');
  signoff.set('method', 'typed');
  await owner(
    `/api/work-orders/${workOrder.id}/signoff`,
    { method: 'POST', body: signoff },
    HTTP_STATUS.CREATED,
  );
  // A service request fills the portal's table.
  await owner(
    `/api/clients/${site.site.client}/service-requests`,
    { method: 'POST', json: { title: 'Wi-Fi drops in the lobby' } },
    HTTP_STATUS.CREATED,
  );
  ({ contact } = await owner<{ contact: Contact }>(
    `/api/properties/${site.site.property}/contacts`,
    {
      method: 'POST',
      json: { name: 'Ana Ruiz', role: 'Office manager', phone: '555-0100', email: '' },
    },
    HTTP_STATUS.CREATED,
  ));
  // The switch saved as a device preset fills item_presets.
  ({ preset } = await owner<{ preset: ItemPreset }>(
    `/api/items/${site.site.item}/preset`,
    { method: 'POST', json: { name: 'Export switch 8' } },
    HTTP_STATUS.CREATED,
  ));
  // The account's warehouse, with the switch waiting in it, fills stock_places
  // and the device's stock_place_id.
  ({ place: stockPlace } = await owner<{ place: StockPlace }>(
    '/api/stock-places',
    { method: 'POST', json: { name: 'Export warehouse', kind: 'warehouse', notes: 'Bay 1' } },
    HTTP_STATUS.CREATED,
  ));
  await owner(`/api/items/${site.site.item}/stock`, {
    method: 'POST',
    json: { stockPlaceId: stockPlace.id },
  });
  ({ vlan } = await owner<{ vlan: Vlan }>(
    `/api/properties/${site.site.property}/vlans`,
    {
      method: 'POST',
      json: {
        tag: 10,
        name: 'Staff',
        subnet: '10.0.10.0/24',
        gateway: '10.0.10.1',
        purpose: 'Desks',
        notes: '',
        subnet6: '',
        gateway6: '',
        dhcpStart: '',
        dhcpEnd: '',
      },
    },
    HTTP_STATUS.CREATED,
  ));
  // A Dante audio route on the property (migration 0135).
  await owner(
    `/api/properties/${site.site.property}/dante-routes`,
    {
      method: 'POST',
      json: {
        txDevice: 'SHURE-ULXD-01',
        txChannel: 'Ch 01',
        rxDevice: 'FOH-DSP-01',
        rxChannel: 'Mic 1',
        sampleRate: '48 kHz',
        encoding: 'PCM 24',
        multicastFlow: '',
        notes: 'Podium mic',
      },
    },
    HTTP_STATUS.CREATED,
  );
  // A circuit of the same client, so the export carries it too.
  await owner(
    `/api/clients/${site.site.client}/circuits`,
    {
      method: 'POST',
      json: {
        provider: 'Export ISP',
        reference: 'EXP-1',
        bandwidthDownMbps: 500,
        bandwidthUpMbps: 50,
        handoff: 'RJ45 copper',
        aEnd: '',
        zEnd: '',
        supportPhone: '',
        accountNumber: '',
        contractStart: '',
        contractEnd: '',
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
  // A WLAN of the same client, so the export carries that table too.
  await owner(
    `/api/clients/${site.site.client}/wlans`,
    {
      method: 'POST',
      json: {
        ssid: 'Export Wi-Fi',
        band: '5 GHz',
        security: 'WPA3 Personal',
        vlanId: null,
        hidden: false,
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
  // A typed tester reading on the run, the riser it is pulled through, units
  // held on the rack, an address set aside on the VLAN, a two-switch stack,
  // a LAG, and the report branding fill the tables format 3 added.
  const { readings } = await owner<{ readings: CableReading[] }>(
    `/api/drops/${run.id}/readings`,
    {
      method: 'POST',
      json: {
        testedOn: '2026-09-04',
        result: 'pass',
        wiremap: 'pass',
        lengthValue: 24.5,
        lengthUnit: 'm',
        nextDb: 3.1,
        tester: 'Export tester',
      },
    },
    HTTP_STATUS.CREATED,
  );
  const [typed] = readings;
  if (typed === undefined) {
    throw new Error('the reading was not recorded');
  }
  reading = typed;
  ({ pathway } = await owner<{ pathway: { id: string } }>(
    `/api/properties/${site.site.property}/pathways`,
    { method: 'POST', json: { name: 'Riser 1', kind: 'conduit', capacity: 4 } },
    HTTP_STATUS.CREATED,
  ));
  await owner(`/api/pathways/${pathway.id}/runs`, { method: 'POST', json: { dropId: run.id } });
  ({ reservation: rackReservation } = await owner<{ reservation: { id: string } }>(
    `/api/racks/${site.site.rack}/reservations`,
    {
      method: 'POST',
      json: { startUnit: 30, endUnit: 31, label: 'Future firewall', owner: 'Ops' },
    },
    HTTP_STATUS.CREATED,
  ));
  ({ reservation: ipReservation } = await owner<{ reservation: { id: string } }>(
    `/api/vlans/${vlan.id}/reservations`,
    {
      method: 'POST',
      json: { address: '10.0.10.9', purpose: 'Printer', itemId: null, mac: '', notes: '' },
    },
    HTTP_STATUS.CREATED,
  ));
  stackA = await addItem(owner, `/api/racks/${site.site.rack}`, 'switch', 'Stack A', {
    portCount: 8,
  });
  stackB = await addItem(owner, `/api/racks/${site.site.rack}`, 'switch', 'Stack B', {
    portCount: 8,
  });
  ({ stack } = await owner<{ stack: { id: string } }>(
    `/api/clients/${site.site.client}/stacks`,
    {
      method: 'POST',
      json: {
        name: 'Core stack',
        // Listed second-first, so the file's order by position is the file's own.
        members: [
          { itemId: stackB.id, position: 2, master: false },
          { itemId: stackA.id, position: 1, master: true },
        ],
      },
    },
    HTTP_STATUS.CREATED,
  ));
  ({ portGroup } = await owner<{ portGroup: { id: string } }>(
    `/api/clients/${site.site.client}/port-groups`,
    {
      method: 'POST',
      json: {
        itemId: stackA.id,
        kind: 'lag',
        label: 'ag0',
        memberPorts: [1, 2],
        monitorPort: null,
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  ));
  await owner('/api/report-settings', {
    method: 'PUT',
    json: {
      company: 'Export Ltd',
      cover: 'Network as built',
      footer: '',
      sections: { photos: false },
    },
  });
  await owner(
    '/api/custom-types',
    {
      method: 'POST',
      json: {
        name: 'Export layout',
        target: 'record',
        fields: [
          { key: 'siteCode', label: 'Site code', kind: 'text', required: false, options: [] },
        ],
      },
    },
    HTTP_STATUS.CREATED,
  );
  // A client-level article and a client record fill the two 0042 tables.
  const { article } = await owner<{ article: { id: string } }>(
    `/api/clients/${site.site.client}/articles`,
    {
      method: 'POST',
      json: {
        title: 'Site summary',
        body: '# Site summary\n\nCore switch lives in the closet.',
        template: 'site_summary',
      },
    },
    HTTP_STATUS.CREATED,
  );
  // Its review fills the 0103 review log.
  await owner(
    `/api/articles/${article.id}/reviews`,
    { method: 'POST', json: { nextReviewBy: '2030-01-31', note: 'Read on site' } },
    HTTP_STATUS.CREATED,
  );
  await owner(
    `/api/clients/${site.site.client}/records`,
    {
      method: 'POST',
      json: {
        kind: 'domain',
        name: 'export.example.com',
        identifier: 'REG-1',
        expiresOn: '2030-01-01',
        renewalNotes: 'Auto-renews at the registrar',
      },
    },
    HTTP_STATUS.CREATED,
  );
  await owner(`/api/properties/${site.site.property}`, {
    method: 'PATCH',
    json: { parking: 'Loading dock', entry: 'Side door', hours: 'Weekdays 8–5' },
  });
  await owner(`/api/properties/${site.site.property}/access`, {
    method: 'PUT',
    json: { alarmCode: '', gateCode: GATE_SECRET, lockboxCode: '', notes: '' },
  });
  await owner(
    `/api/clients/${site.site.client}/vault`,
    {
      method: 'POST',
      json: {
        label: 'ISP portal',
        category: 'isp',
        username: 'ops@export.example',
        password: VAULT_SECRET,
        totpSeed: '',
        notes: '',
      },
    },
    HTTP_STATUS.CREATED,
  );
  await owner(
    `/api/annotations/item/${site.site.item}/tags`,
    { method: 'POST', json: { name: 'Export verified', color: 'green' } },
    HTTP_STATUS.CREATED,
  );
  await owner(`/api/annotations/item/${site.site.item}/responsible`, {
    method: 'PUT',
    json: { kind: 'contact', id: contact.id },
  });
  await owner(
    `/api/annotations/item/${site.site.item}/relationships`,
    { method: 'POST', json: { kind: 'depends_on', toType: 'rack', toId: site.site.rack } },
    HTTP_STATUS.CREATED,
  );
  resetToken = await createResetToken(env.DB, member, nowSeconds());
  await owner(`/api/items/${site.site.item}/credentials`, {
    method: 'PUT',
    json: {
      username: 'admin',
      password: DEVICE_SECRET,
      sshUsername: '',
      sshPort: '',
      sshPassword: '',
      sshKey: '',
      notes: '',
    },
  });
  // The account and security tables the file never carries, each holding
  // something that must not leak: an API token, a share link, a webhook with
  // its URL, its sealed secret, and a queued delivery, and a recycle-bin
  // entry whose rows include a removed device's sealed credentials.
  ({ secret: tokenSecret } = await owner<{ secret: string }>(
    '/api/users/me/tokens',
    { method: 'POST', json: { name: 'Export script', scope: 'read' } },
    HTTP_STATUS.CREATED,
  ));
  const { url: shareUrl } = await owner<{ url: string }>(
    `/api/properties/${site.site.property}/shares`,
    { method: 'POST', json: { label: 'For the landlord', expiresInDays: 7 } },
    HTTP_STATUS.CREATED,
  );
  shareSecret = shareUrl.split('/').at(-1) ?? '';
  const webhookId = crypto.randomUUID();
  const now = nowIso();
  await env.DB.batch([
    // Disabled and subscribed to nothing, so no delivery is ever attempted.
    env.DB.prepare(
      `INSERT INTO webhooks (id, url, events, sealed_secret, enabled, created_at, updated_at, organization_id)
       VALUES (?1, ?2, '[]', ?3, 0, ?4, ?4, (SELECT id FROM organizations WHERE slug = 'default'))`,
    ).bind(webhookId, WEBHOOK_URL, WEBHOOK_SEALED, now),
    env.DB.prepare(
      `INSERT INTO webhook_deliveries (id, webhook_id, event, payload, created_at)
       VALUES (?1, ?2, 'change', ?3, ?4)`,
    ).bind(crypto.randomUUID(), webhookId, DELIVERY_PAYLOAD, now),
  ]);
  const binned = await addItem(owner, `/api/racks/${site.site.rack}`, 'router', 'Binned router');
  binnedId = binned.id;
  await owner(`/api/items/${binned.id}/credentials`, {
    method: 'PUT',
    json: {
      username: 'admin',
      password: BIN_DEVICE_SECRET,
      sshUsername: '',
      sshPort: '',
      sshPassword: '',
      sshKey: '',
      notes: '',
    },
  });
  const binnedRow = await env.DB.prepare('SELECT sealed FROM item_credentials WHERE item_id = ?1')
    .bind(binned.id)
    .first<{ sealed: string }>();
  binnedSealed = binnedRow?.sealed ?? '';
  await owner(`/api/items/${binned.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
});

describe('GET /api/export', () => {
  it('needs a session, and a manager behind it', async () => {
    const anonymous = await call('/api/export');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await anonymous.json()).toMatchObject({ error: API_ERROR.UNAUTHENTICATED });

    const asUser = await call('/api/export', { cookie: userCookie });
    expect(asUser.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await asUser.json()).toMatchObject({
      error: API_ERROR.FORBIDDEN,
      message: 'Only an admin or the owner can export the data',
    });
  });

  it('downloads a dated JSON file with the standard security headers', async () => {
    const { response, body } = await download();
    expect(response.headers.get('Content-Type')).toMatch(/^application\/json/u);
    const day = body.exportedAt.slice(0, ISO_DATE_LENGTH);
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="${exportFileName(env.APP_NAME, day)}"`,
    );
    const security = Object.fromEntries(
      Object.keys(API_SECURITY_HEADERS).map((name) => [name, response.headers.get(name)]),
    );
    expect(security).toEqual(API_SECURITY_HEADERS);
    expect(body.format).toBe(EXPORT_FORMAT_VERSION);
    expect(body.app).toBe(env.APP_NAME);
    expect(new Date(body.exportedAt).toISOString()).toBe(body.exportedAt);
  });

  it('holds every table, populated, in a fixed order', async () => {
    const { body } = await download();
    expect(Object.keys(body.tables)).toEqual(TABLE_NAMES);
    expect(TABLE_NAMES.filter((name) => body.tables[name].length === 0)).toEqual([]);
    const { tables } = body;
    // The organization's one naming row (0107), without the id it never needed.
    expect(tables.organization_naming).toHaveLength(1);
    expect(tables.organization_naming[0]).toMatchObject({
      pad: 2,
      enforced: 1,
      prefixes: { switch: 'SW', room: 'RM' },
    });
    expect(rowWithId(tables.clients, site.site.client)).toMatchObject({ name: 'Export Co' });
    expect(rowWithId(tables.properties, site.site.property)).toMatchObject({
      clientId: site.site.client,
      name: 'Depot',
      parking: 'Loading dock',
      entry: 'Side door',
      hours: 'Weekdays 8–5',
    });
    expect(rowWithId(tables.contacts, contact.id)).toEqual({
      id: contact.id,
      nodeType: 'property',
      nodeId: site.site.property,
      name: 'Ana Ruiz',
      role: 'Office manager',
      phone: '555-0100',
      email: '',
      preferred: 0,
      sortOrder: 0,
      createdAt: contact.createdAt,
      updatedAt: contact.updatedAt,
    });
    expect(rowWithId(tables.item_presets, preset.id)).toEqual({
      layout: null,
      id: preset.id,
      name: 'Export switch 8',
      type: 'switch',
      make: '',
      model: '',
      units: null,
      details: SWITCH_DETAILS,
      extras: [],
      saleEnds: null,
      supportEnds: null,
      pictureKey: null,
      pictureUpdatedAt: null,
      createdBy: preset.createdBy,
      username: TEST_USERNAME,
      createdAt: preset.createdAt,
      updatedAt: preset.updatedAt,
    });
    expect(rowWithId(tables.stock_places, stockPlace.id)).toEqual({
      id: stockPlace.id,
      name: 'Export warehouse',
      kind: 'warehouse',
      notes: 'Bay 1',
      sortOrder: stockPlace.sortOrder,
      createdAt: stockPlace.createdAt,
      updatedAt: stockPlace.updatedAt,
    });
    // The device names the place it waits in, so a restore keeps the two together.
    expect(rowWithId(tables.items, site.site.item)['stockPlaceId']).toBe(stockPlace.id);
    expect(rowWithId(tables.floors, planFloor.id)).toMatchObject({
      propertyId: site.site.property,
      name: 'Ground',
      width: 1600,
      height: 1200,
      scaleUnit: '',
      scaleFactor: null,
    });
    // The shape's geometry is exported as a decoded array of points, not JSON text.
    expect(rowWithId(tables.plan_shapes, planShape.id)).toMatchObject({
      floorId: planFloor.id,
      kind: 'wall',
      geometry: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    });
    expect(rowWithId(tables.vlans, vlan.id)).toEqual({
      id: vlan.id,
      clientId: site.site.client,
      propertyId: site.site.property,
      tag: 10,
      name: 'Staff',
      subnet: '10.0.10.0/24',
      gateway: '10.0.10.1',
      purpose: 'Desks',
      notes: '',
      subnet6: '',
      gateway6: '',
      dhcpStart: '',
      dhcpEnd: '',
      sortOrder: 0,
      createdAt: vlan.createdAt,
      updatedAt: vlan.updatedAt,
    });
    // The tables format 3 added, each with the row the API made.
    expect(tables.organization_report_settings).toHaveLength(1);
    expect(tables.organization_report_settings[0]).toMatchObject({
      company: 'Export Ltd',
      cover: 'Network as built',
      footer: '',
      logoKey: null,
      sections: { photos: false },
    });
    expect(rowWithId(tables.cable_readings, reading.id)).toEqual({
      id: reading.id,
      dropId: run.id,
      testedOn: '2026-09-04',
      testedAt: null,
      result: 'pass',
      wiremap: 'pass',
      lengthValue: 24.5,
      lengthUnit: 'm',
      nextDb: 3.1,
      attenuationDb: null,
      tester: 'Export tester',
      calibratedOn: null,
      notes: '',
      createdAt: reading.createdAt,
    });
    expect(rowWithId(tables.pathways, pathway.id)).toMatchObject({
      propertyId: site.site.property,
      name: 'Riser 1',
      kind: 'conduit',
      capacity: 4,
      tradeSize: '',
    });
    expect(tables.pathway_runs).toEqual([
      { pathwayId: pathway.id, dropId: run.id, createdAt: expect.any(String) },
    ]);
    expect(rowWithId(tables.rack_reservations, rackReservation.id)).toMatchObject({
      rackId: site.site.rack,
      startUnit: 30,
      endUnit: 31,
      label: 'Future firewall',
      owner: 'Ops',
    });
    expect(rowWithId(tables.ip_reservations, ipReservation.id)).toMatchObject({
      vlanId: vlan.id,
      address: '10.0.10.9',
      purpose: 'Printer',
      itemId: null,
      mac: '',
    });
    expect(rowWithId(tables.switch_stacks, stack.id)).toMatchObject({
      clientId: site.site.client,
      name: 'Core stack',
    });
    // A member has no id: it is ordered by its stack and its position there.
    expect(tables.switch_stack_members).toEqual([
      { stackId: stack.id, itemId: stackA.id, position: 1, isMaster: 1 },
      { stackId: stack.id, itemId: stackB.id, position: 2, isMaster: 0 },
    ]);
    expect(rowWithId(tables.port_groups, portGroup.id)).toMatchObject({
      clientId: site.site.client,
      itemId: stackA.id,
      kind: 'lag',
      label: 'ag0',
      memberPorts: [1, 2],
      monitorPort: null,
    });
    expect(rowWithId(tables.rooms, site.office.id)).toMatchObject({
      propertyId: site.site.property,
      parentRoomId: null,
      name: 'Office',
      spaceType: 'interior',
    });
    expect(rowWithId(tables.racks, site.site.rack)).toMatchObject({
      roomId: site.site.room,
      name: 'Rack A',
      // The rack's kind and role travel too (format 3), blank until chosen.
      kind: '',
      role: '',
    });
    // As do the face a device is mounted on and the module it may fill.
    expect(rowWithId(tables.items, stackA.id)).toMatchObject({
      face: 'front',
      fullDepth: 0,
      portParentItemId: null,
      portParentPort: null,
    });
    expect(rowWithId(tables.items, site.site.item)).toMatchObject({
      propertyId: site.site.property,
      roomId: null,
      rackId: site.site.rack,
      type: 'switch',
      name: 'Core switch',
      // The lifecycle columns travel with the item, camel-cased like the API.
      status: 'installed',
      purchasedOn: null,
      installedOn: null,
      warrantyEnds: null,
      supportEnds: null,
      supplier: '',
      orderRef: '',
    });
    expect(rowWithId(tables.items, site.ap.id)).toMatchObject({
      status: 'spare',
      warrantyEnds: '2029-08-15',
      supplier: 'Ingram',
    });
    expect(rowWithId(tables.cable_drops, run.id)).toMatchObject({
      roomId: site.office.id,
      label: 'D-07',
      lengthValue: 25,
      lengthUnit: 'm',
      cableType: 'cat6a',
      fromNodeType: 'item',
      fromNodeId: site.panel.id,
      fromPort: 2,
      toNodeType: null,
      color: 'green',
      status: 'active',
      // The typed reading rolled up into the run's own verdict.
      testedOn: '2026-09-04',
      testResult: 'pass',
      measuredLength: 24.5,
    });
    expect(rowWithId(tables.connections, link.id)).toMatchObject({
      clientId: site.site.client,
      aItemId: site.site.item,
      aPort: 1,
      bItemId: site.panel.id,
      bPort: 1,
      medium: 'cable',
      termination: 'rj45',
      notes: 'Uplink',
      // A link's own details travel with it (format 3).
      label: '',
      linkStatus: 'connected',
      aPosition: null,
      bPosition: null,
      lengthValue: null,
      testedOn: null,
    });
    expect(rowWithId(tables.power_feeds, feed.id)).toEqual({
      id: feed.id,
      clientId: site.site.client,
      sourceItemId: ups.id,
      outlet: 2,
      fedItemId: site.site.item,
      createdAt: feed.createdAt,
    });
    // Notes are their own table now; the entity rows no longer carry a notes column.
    expect(rowWithId(tables.notes, note.id)).toEqual({
      id: note.id,
      nodeType: 'drop',
      nodeId: run.id,
      userId: note.userId,
      username: TEST_USERNAME,
      displayName: '',
      body: 'Pulled through the ceiling',
      level: 'info',
      pinned: 0,
      ticketRef: '',
      ticketUrl: '',
      createdAt: note.createdAt,
    });
    for (const table of ['clients', 'rooms', 'racks', 'items', 'cable_drops'] as const) {
      expect(Object.keys(tables[table][0] ?? {})).not.toContain('notes');
    }
    expect(rowWithId(tables.users, member.id)).toEqual({
      id: member.id,
      username: 'exporter',
      email: 'exporter@example.com',
      role: 'user',
      // An account's limits travel with it, so a restore never widens it.
      clientScope: null,
      portal: 0,
      // So does its membership's field seat.
      field: 0,
      revealGranted: 0,
      mustChangePassword: 0,
      displayName: '',
      title: '',
      phone: '',
      locale: null,
      avatarKey: null,
      avatarUpdatedAt: null,
      createdAt: member.createdAt,
      updatedAt: member.updatedAt,
    });
    const created = tables.changes.filter((row) => row['action'] === 'created');
    expect(created.map((row) => row['nodeName'])).toContain('Export Co');
  });

  it('exports a photo as metadata with its keys, never its bytes', async () => {
    const { body } = await download();
    const row = rowWithId(body.tables.photos, photo.id);
    expect(Object.keys(row).toSorted()).toEqual([
      'accuracyM',
      'archiveReason',
      'archivedAt',
      'archivedBy',
      'archivedByUsername',
      'caption',
      'clientId',
      'contentType',
      'createdAt',
      'height',
      'id',
      'latitude',
      'longitude',
      'nodeId',
      'nodeName',
      'nodeType',
      'path',
      'r2Key',
      'sizeBytes',
      'tags',
      'takenAt',
      'thumbKey',
      'width',
    ]);
    expect(row).toMatchObject({ archivedAt: null, path: [], clientId: site.site.client });
    expect(row).toMatchObject({
      nodeType: 'room',
      nodeId: site.site.room,
      // A new object sits in its organization's folder.
      r2Key: `${ORGANIZATION_FOLDER}photos/room/${site.site.room}/${photo.id}.jpg`,
      thumbKey: `${ORGANIZATION_FOLDER}photos/room/${site.site.room}/${photo.id}.thumb.jpg`,
      contentType: 'image/jpeg',
      sizeBytes: photo.sizeBytes,
      width: PHOTO_WIDTH,
      height: PHOTO_HEIGHT,
      caption: 'Closet wall',
      takenAt: PHOTO_TAKEN_AT,
      tags: ['rack front'],
      // Where it was taken travels with it; this one recorded no position, and
      // the export says so rather than leaving the columns out.
      latitude: null,
      longitude: null,
      accuracyM: null,
    });
  });

  it('decodes JSON columns into objects and arrays rather than strings', async () => {
    const { body } = await download();
    const item = rowWithId(body.tables.items, site.site.item);
    expect(item['details']).toEqual(SWITCH_DETAILS);
    expect(item['extras']).toEqual([]);
    // A device's other MACs come out as a list, empty here.
    expect(item['extraMacs']).toEqual([]);
    const panel = rowWithId(body.tables.items, site.panel.id);
    expect(panel['details']).toEqual({ portCount: 12 });

    const saved = rowWithId(body.tables.topology_views, view.id);
    expect(saved).toMatchObject({
      clientId: site.site.client,
      name: 'Depot closet',
      propertyId: site.site.property,
      roomIds: [site.site.room],
      media: ['cable', 'fiber'],
      passthrough: 1,
      runStates: ['active'],
      // Nobody has dragged a node on it yet: an empty object, not '{}' text.
      positions: {},
    });

    const edit = body.tables.changes.find(
      (row) => row['action'] === 'updated' && row['nodeId'] === site.site.item,
    );
    expect(edit).toBeDefined();
    expect(edit?.['username']).toBe(TEST_USERNAME);
    expect(edit?.['fields']).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Port count', after: '8' })]),
    );
    expect(edit?.['path']).toEqual([
      { type: 'client', id: site.site.client, name: 'Export Co', identifier: 'CL01' },
      { type: 'property', id: site.site.property, name: 'Depot', identifier: 'PR01' },
      { type: 'room', id: site.site.room, name: 'Closet', identifier: 'RM01' },
      { type: 'rack', id: site.site.rack, name: 'Rack A', identifier: 'RK01' },
      { type: 'item', id: site.site.item, name: 'Core switch', identifier: 'SW01' },
    ]);
    expect(edit?.['pathIds']).toBe(
      `/${[site.site.client, site.site.property, site.site.room, site.site.rack, site.site.item].join('/')}/`,
    );
    // The raw values the edit replaced, which its revert puts back.
    expect(edit?.['before']).toMatchObject({ details: {} });
    // Nothing that was JSON in the database is still a string here.
    const rows = [
      ...body.tables.items,
      ...body.tables.topology_views,
      ...body.tables.changes,
      ...body.tables.plan_shapes,
      ...body.tables.port_groups,
      ...body.tables.organization_report_settings,
    ];
    const stillText = rows.flatMap((row) =>
      JSON_KEYS.filter((key) => key in row && typeof row[key] !== 'object'),
    );
    expect(stillText).toEqual([]);
  });

  it('leaves out password hashes, session epochs, reset tokens, and login attempts', async () => {
    const { text, body } = await download();
    const ownerRecord = await getAccountByUsername(env.DB, TEST_USERNAME);
    expect(ownerRecord?.passwordHash).toContain('pbkdf2');
    expect(text).not.toContain(ownerRecord?.passwordHash ?? 'never');
    const reset = await env.DB.prepare('SELECT token_hash FROM password_resets WHERE user_id = ?1')
      .bind(member.id)
      .first<{ token_hash: string }>();
    expect(reset?.token_hash).toHaveLength(64);
    expect(text).not.toContain(reset?.token_hash ?? 'never');
    expect(text).not.toContain(resetToken);
    const attempt = await env.DB.prepare('SELECT id FROM login_attempts LIMIT 1').first<{
      id: string;
    }>();
    expect(attempt?.id).toBeDefined();
    expect(text).not.toContain(attempt?.id ?? 'never');
    // Device credentials: neither the plaintext nor the sealed value.
    expect(text).not.toContain(DEVICE_SECRET);
    const sealed = await env.DB.prepare('SELECT sealed FROM item_credentials WHERE item_id = ?1')
      .bind(site.site.item)
      .first<{ sealed: string }>();
    expect(sealed?.sealed).toMatch(/^e1\.\d+\.v1\./u);
    expect(text).not.toContain(sealed?.sealed ?? 'never');
    // A property's access codes: the same, neither the code nor the sealed row.
    expect(text).not.toContain(GATE_SECRET);
    const access = await env.DB.prepare('SELECT sealed FROM property_access WHERE property_id = ?1')
      .bind(site.site.property)
      .first<{ sealed: string }>();
    expect(access?.sealed).toMatch(/^e1\.\d+\.v1\./u);
    expect(text).not.toContain(access?.sealed ?? 'never');
    // A client vault entry: neither the plaintext nor the sealed value.
    expect(text).not.toContain(VAULT_SECRET);
    const vault = await env.DB.prepare(
      'SELECT sealed FROM client_credentials WHERE client_id = ?1 LIMIT 1',
    )
      .bind(site.site.client)
      .first<{ sealed: string }>();
    expect(vault?.sealed).toMatch(/^e1\.\d+\.v1\./u);
    expect(text).not.toContain(vault?.sealed ?? 'never');
    // Sessions: not a row of them either.
    const session = await env.DB.prepare('SELECT id FROM sessions LIMIT 1').first<{ id: string }>();
    expect(session?.id).toBeDefined();
    expect(text).not.toContain(session?.id ?? 'never');
    expect(SECRET_WORDS.filter((word) => text.includes(word))).toEqual([]);
    for (const row of body.tables.users) {
      expect(Object.keys(row).toSorted()).toEqual([
        'avatarKey',
        'avatarUpdatedAt',
        'clientScope',
        'createdAt',
        'displayName',
        'email',
        'field',
        'id',
        'locale',
        'mustChangePassword',
        'phone',
        'portal',
        'revealGranted',
        'role',
        'title',
        'updatedAt',
        'username',
      ]);
    }
  });

  it('leaves out API tokens, share links, webhooks, the recycle bin, and anything shaped like a secret', async () => {
    const { text, body } = await download();
    // An API token: neither the secret it was minted as nor its hash.
    expect(tokenSecret).not.toBe('');
    expect(text).not.toContain(tokenSecret);
    const token = await env.DB.prepare('SELECT token_hash FROM api_tokens LIMIT 1').first<{
      token_hash: string;
    }>();
    expect(token?.token_hash).toMatch(HEX_DIGEST);
    expect(text).not.toContain(token?.token_hash ?? 'never');
    // A share link: neither the secret in its URL nor the hash it is kept as.
    expect(shareSecret.length).toBeGreaterThan(20);
    expect(text).not.toContain(shareSecret);
    const share = await env.DB.prepare('SELECT token_hash FROM share_links LIMIT 1').first<{
      token_hash: string;
    }>();
    expect(share?.token_hash).toMatch(HEX_DIGEST);
    expect(text).not.toContain(share?.token_hash ?? 'never');
    // A webhook: not its URL, its sealed secret, or a delivery waiting to go.
    expect(text).not.toContain(WEBHOOK_URL);
    expect(text).not.toContain('hooks.example.com');
    expect(text).not.toContain(WEBHOOK_SEALED);
    expect(text).not.toContain('queued-delivery-must-not-leave');
    // The recycle bin keeps the removed router's sealed credentials to restore
    // them with it; the file carries neither the entry nor those rows.
    expect(binnedSealed).toMatch(/^e1\.\d+\.v1\./u);
    const bin = await env.DB.prepare('SELECT row FROM recycle_bin_rows WHERE instr(row, ?1) > 0')
      .bind(binnedSealed)
      .first<{ row: string }>();
    expect(bin?.row).toContain(binnedSealed);
    expect(text).not.toContain(binnedSealed);
    expect(text).not.toContain(BIN_DEVICE_SECRET);
    expect(body.tables.items.map((row) => row['id'])).not.toContain(binnedId);
    // Whatever a later table holds, nothing in the file has the shape of a
    // sealed value or a SHA-256 hash, and none of those tables is in it.
    expect(text).not.toMatch(SEALED_VALUE);
    expect(text).not.toMatch(HEX_DIGEST);
    expect(Object.keys(body.tables).filter((table) => table in EXCLUDED_TABLES)).toEqual([]);
  });

  it('carries every table of the schema, or names why it never leaves', async () => {
    const { body } = await download();
    const schema = await schemaTables();
    const exported = Object.keys(body.tables);
    const excluded = Object.keys(EXCLUDED_TABLES);
    // A table in neither list was added without anyone deciding about it.
    expect(
      schema.filter((table) => !exported.includes(table) && !excluded.includes(table)),
    ).toEqual([]);
    // And neither list names a table the schema does not have, or names one twice.
    expect([...exported, ...excluded].filter((table) => !schema.includes(table))).toEqual([]);
    expect(exported.filter((table) => excluded.includes(table))).toEqual([]);
    // The tables a migration builds and drops on the way (`items_new`, `ssid_names`) are gone.
    expect(schema.filter((table) => /_new$|_next$|^ssid_names$/u.test(table))).toEqual([]);
    // Each exclusion says why in a sentence.
    expect(
      Object.values(EXCLUDED_TABLES).filter((reason) => !/^[A-Z].{20,}\.$/u.test(reason)),
    ).toEqual([]);
  });

  it('carries every column of each table it holds, or names why the column never leaves', async () => {
    const { body } = await download();
    // Each table's keys as the file has them, against the schema's columns
    // less the ones named as never leaving (a table with no row misses all).
    const missing: string[] = [];
    const extra: string[] = [];
    for (const table of TABLE_NAMES) {
      const left = Object.keys(EXCLUDED_COLUMNS[table] ?? {});
      const columns = await tableColumns(table);
      // An account also carries its membership's field seat and grant (0111).
      const fromMembership = Object.keys(MEMBERSHIP_COLUMNS[table] ?? {});
      const owed = [...columns.filter((column) => !left.includes(column)), ...fromMembership].map(
        (column) => fileSpelling(column),
      );
      const carried = Object.keys(body.tables[table][0] ?? {});
      missing.push(...owed.filter((key) => !carried.includes(key)).map((key) => `${table}.${key}`));
      extra.push(...carried.filter((key) => !owed.includes(key)).map((key) => `${table}.${key}`));
    }
    expect({ missing, extra }).toEqual({ missing: [], extra: [] });
    // Every column left out is a real column of a table the file carries.
    const carriedTables: readonly string[] = TABLE_NAMES;
    const stale: string[] = [];
    for (const [table, columns] of Object.entries(EXCLUDED_COLUMNS)) {
      const real = await tableColumns(table);
      stale.push(
        ...Object.keys(columns)
          .filter((column) => !real.includes(column) || !carriedTables.includes(table))
          .map((column) => `${table}.${column}`),
      );
    }
    expect(stale).toEqual([]);
  });

  it('narrows, or passes whole on purpose, every table it carries for a limited account', () => {
    // worker/db/scope.ts has a same-named CTE for each, so no table is ever
    // read whole by an account limited to one client by being forgotten there.
    expect(TABLE_NAMES.filter((table) => !SCOPED_TABLES.includes(table))).toEqual([]);
  });

  it('is byte-identical across two downloads, until the data changes', async () => {
    const first = await download();
    const second = await download();
    expect(second.body.exportedAt >= first.body.exportedAt).toBe(true);
    expect(timeless(second.text, second.body)).toBe(timeless(first.text, first.body));

    await owner(
      '/api/clients',
      { method: 'POST', json: { name: 'Newcomer LLC' } },
      HTTP_STATUS.CREATED,
    );
    const third = await download();
    expect(timeless(third.text, third.body)).not.toBe(timeless(first.text, first.body));
    expect(third.body.tables.clients).toHaveLength(first.body.tables.clients.length + 1);
    expect(third.body.tables.changes).toHaveLength(first.body.tables.changes.length + 1);
  });

  it('orders rows by creation and then id, not by name', async () => {
    const insert = env.DB.prepare(
      `INSERT INTO clients (id, name, created_at, updated_at, organization_id) VALUES (?1, ?2, ?3, ?3, (SELECT id FROM organizations WHERE slug = 'default'))`,
    );
    await env.DB.batch([
      insert.bind('00000000-0000-4000-8000-00000000000b', 'Tie second', '2000-01-01T00:00:00.000Z'),
      insert.bind('00000000-0000-4000-8000-00000000000a', 'Tie first', '2000-01-01T00:00:00.000Z'),
      insert.bind('00000000-0000-4000-8000-000000000002', 'Alpha', '2002-01-01T00:00:00.000Z'),
      insert.bind('00000000-0000-4000-8000-000000000001', 'Zulu', '2001-01-01T00:00:00.000Z'),
    ]);
    const { body } = await download();
    // The back-dated rows lead, oldest first with the tie broken by id; the
    // rows the API made in this file all follow, being newer.
    const names = body.tables.clients.map((row) => row['name']);
    expect(names.slice(0, 4)).toEqual(['Tie first', 'Tie second', 'Zulu', 'Alpha']);
    expect(names.slice(4)).toContain('Export Co');
    expect(names.slice(4)).not.toContain('Alpha');
  });
});

/**
 * The tables format 3 added, and the service log a limited account's export
 * once read whole: each checked for a limited account's export.
 */
type ScopedTable =
  | 'rack_reservations'
  | 'switch_stacks'
  | 'switch_stack_members'
  | 'port_groups'
  | 'cable_readings'
  | 'pathways'
  | 'pathway_runs'
  | 'ip_reservations'
  | 'item_service_entries';

/** Each table, and what names a row as one client's: its id, or for a row with none, its stack or pathway. */
const ROW_KEYS: readonly (readonly [ScopedTable, string])[] = [
  ['rack_reservations', 'id'],
  ['switch_stacks', 'id'],
  ['switch_stack_members', 'stackId'],
  ['port_groups', 'id'],
  ['cable_readings', 'id'],
  ['pathways', 'id'],
  ['pathway_runs', 'pathwayId'],
  ['ip_reservations', 'id'],
  ['item_service_entries', 'id'],
];

const SCOPED_PASSWORD = 'scoped-export-P@ssw0rd-9b3e';

/** The scoped tables a condition holds for. */
function tablesWhere(holds: (table: ScopedTable, key: string) => boolean): ScopedTable[] {
  return ROW_KEYS.filter(([table, key]) => holds(table, key)).map(([table]) => table);
}

/** One row of every scoped table on `site`, made through the owner's session; each row's key. */
async function placeEverything(site: Site, suffix: string): Promise<Record<ScopedTable, string>> {
  const created = async <T>(path: string, json: unknown): Promise<T> =>
    await owner<T>(path, { method: 'POST', json }, HTTP_STATUS.CREATED);
  await owner(`/api/items/${site.item}`, {
    method: 'PATCH',
    json: { ...DEVICE, type: 'switch', name: `Core ${suffix}`, details: { portCount: 8 } },
  });
  const { drop } = await created<{ drop: CableDrop }>(`/api/rooms/${site.room}/drops`, {
    ...RUN_INPUT,
    label: `D-${suffix}`,
    fromNode: null,
  });
  const { readings } = await created<{ readings: CableReading[] }>(
    `/api/drops/${drop.id}/readings`,
    { result: 'pass', tester: `Tester ${suffix}` },
  );
  const { pathway: riser } = await created<{ pathway: { id: string } }>(
    `/api/properties/${site.property}/pathways`,
    { name: `Riser ${suffix}`, kind: 'conduit', capacity: 2 },
  );
  await owner(`/api/pathways/${riser.id}/runs`, { method: 'POST', json: { dropId: drop.id } });
  const { reservation: held } = await created<{ reservation: { id: string } }>(
    `/api/racks/${site.rack}/reservations`,
    { startUnit: 20, endUnit: 21, label: `Held ${suffix}`, owner: '' },
  );
  const { vlan: subnet } = await created<{ vlan: { id: string } }>(
    `/api/properties/${site.property}/vlans`,
    {
      tag: 20,
      name: `Staff ${suffix}`,
      subnet: '10.0.20.0/24',
      gateway: '',
      purpose: '',
      notes: '',
      subnet6: '',
      gateway6: '',
      dhcpStart: '',
      dhcpEnd: '',
    },
  );
  const { reservation: address } = await created<{ reservation: { id: string } }>(
    `/api/vlans/${subnet.id}/reservations`,
    { address: '10.0.20.9', purpose: `Printer ${suffix}`, itemId: null, mac: '', notes: '' },
  );
  const second = await addItem(owner, `/api/racks/${site.rack}`, 'switch', `Second ${suffix}`, {
    portCount: 8,
  });
  const { stack: pair } = await created<{ stack: { id: string } }>(
    `/api/clients/${site.client}/stacks`,
    {
      name: `Stack ${suffix}`,
      members: [
        { itemId: site.item, position: 1, master: true },
        { itemId: second.id, position: 2, master: false },
      ],
    },
  );
  const { portGroup: lag } = await created<{ portGroup: { id: string } }>(
    `/api/clients/${site.client}/port-groups`,
    {
      itemId: site.item,
      kind: 'lag',
      label: `ag-${suffix}`,
      memberPorts: [1, 2],
      monitorPort: null,
      notes: '',
    },
  );
  const { entry } = await created<{ entry: { id: string } }>(`/api/items/${site.item}/service`, {
    kind: 'inspection',
    status: 'closed',
    summary: `Inspected ${suffix}`,
  });
  return {
    rack_reservations: held.id,
    switch_stacks: pair.id,
    switch_stack_members: pair.id,
    port_groups: lag.id,
    cable_readings: readings[0]?.id ?? '',
    pathways: riser.id,
    pathway_runs: riser.id,
    ip_reservations: address.id,
    item_service_entries: entry.id,
  };
}

describe('GET /api/export for an account limited to one client', () => {
  let ownRows: Record<ScopedTable, string>;
  let foreignRows: Record<ScopedTable, string>;
  let scoped: ApiClient;

  beforeAll(async () => {
    const own = await createSite(owner, { client: 'Scoped Export Co', property: 'Own HQ' });
    const foreign = await createSite(owner, { client: 'Other Export Co', property: 'Their HQ' });
    ownRows = await placeEverything(own, 'own');
    foreignRows = await placeEverything(foreign, 'theirs');
    // A fault nobody has closed, on the other client's switch alone.
    await owner(
      `/api/items/${foreign.item}/service`,
      { method: 'POST', json: { kind: 'deficiency', status: 'open', summary: 'Fan failing' } },
      HTTP_STATUS.CREATED,
    );
    const account = await addAccount(owner, 'scopedexporter', SCOPED_PASSWORD, 'admin');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(account.id, own.client)
      .run();
    scoped = apiClient(await signInAs('scopedexporter', SCOPED_PASSWORD));
  });

  it('holds its own client’s rows of each of these tables, and nobody else’s', async () => {
    const mine = await scoped<ExportBody>('/api/export');
    const whole = await owner<ExportBody>('/api/export');
    // A row of anybody but the client's own (the other client's, the first site's) leaked in.
    const leaked = tablesWhere((table, key) =>
      mine.tables[table].some((row) => row[key] !== ownRows[table]),
    );
    // The client's own row is there.
    const absent = tablesWhere(
      (table, key) => !mine.tables[table].some((row) => row[key] === ownRows[table]),
    );
    // And the other client's row was there to leave out: the whole account's file has it.
    const unplaced = tablesWhere(
      (table, key) => !whole.tables[table].some((row) => row[key] === foreignRows[table]),
    );
    expect(leaked).toEqual([]);
    expect(absent).toEqual([]);
    expect(unplaced).toEqual([]);
  });

  it('carries the account’s own settings and libraries whole, and no accounts', async () => {
    const mine = await scoped<ExportBody>('/api/export');
    const whole = await owner<ExportBody>('/api/export');
    const shared = [
      'organization_naming',
      'organization_report_settings',
      'stock_places',
      'checklist_templates',
      'custom_types',
      'item_presets',
    ] as const;
    const of = (body: ExportBody) =>
      Object.fromEntries(shared.map((table) => [table, body.tables[table]]));
    expect(shared.filter((table) => whole.tables[table].length === 0)).toEqual([]);
    expect(of(mine)).toEqual(of(whole));
    expect(mine.tables.users).toEqual([]);
    expect(whole.tables.users.length).toBeGreaterThan(0);
  });

  it('counts only its own client’s open faults on the dashboard, as its list shows them', async () => {
    // The same narrowing of the service log reaches the dashboard's count,
    // which once counted every client's faults beside a list of its own.
    const mine = await scoped<Overview>('/api/overview');
    const { openDeficiencies: mineListed } = await scoped<Attention>('/api/attention');
    expect([mine.gaps.openDeficiencies, mineListed.total, mineListed.rows.length]).toEqual([
      0, 0, 0,
    ]);
    const whole = await owner<Overview>('/api/overview');
    expect(whole.gaps.openDeficiencies).toBeGreaterThan(0);
  });
});
