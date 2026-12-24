// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as z from 'zod/mini';
import { PLAN_UNITS_WIDE } from '../../shared/constants.ts';
import { DEMO_DENTAL, demoNetwork } from '../../shared/demo-estate.ts';
import { checklistDetailSchema } from '../../shared/schemas/checklist.ts';
import { clientListSchema } from '../../shared/schemas/responses.ts';
import { shareLinkCreatedSchema } from '../../shared/schemas/share-link.ts';
import { e2eCredentials, signIn } from '../auth.ts';
import { drawSitePhoto, type SitePhotoScene } from './site-photos.ts';
import type { Page } from '@playwright/test';

// The demo estate: three clearly fictional clients of a low-voltage
// integrator, built through the real API on a fresh local database so the
// README, the wiki, and the visual QC sweep show the product full of the kind
// of documentation it exists for. Every name is invented; emails are on
// example.com, phone numbers are 555-01xx, addresses are RFC 1918 / RFC 5737,
// MACs carry the locally administered 02: prefix, and every "secret" says it
// is a demo. Device makes are the well-known fictional companies (Contoso,
// Fabrikam, Litware, …) so no real vendor appears in a screenshot.
//
// The builder refuses any base URL that is not this machine and any database
// that already holds a client, so it can never write into real data. It is
// run by `npm run docs:seed` (e2e/docs/run.ts), which points the dev server at
// its own state directory and port.

const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);
const ESTATE_FILE_NAME = 'demo-estate.json';
const DAY_MS = 86_400_000;
const PASSWORD_BYTES = 18;
/** How many feet the studio's floor plans span across. */
const STUDIO_FEET_ACROSS = 110;
const LIBRARY_FEET_ACROSS = 140;

/** Ids the screenshot spec opens, by the part they play in the estate. */
export const demoEstateSchema = z.object({
  clients: z.object({ dental: z.string(), studio: z.string(), library: z.string() }),
  properties: z.object({
    clinic: z.string(),
    office: z.string(),
    studio: z.string(),
    library: z.string(),
  }),
  rooms: z.object({ serverRoom: z.string(), reception: z.string(), conference: z.string() }),
  racks: z.object({
    clinicMdf: z.string(),
    studioIdf: z.string(),
    studioIdfB: z.string(),
    libraryTr: z.string(),
  }),
  items: z.object({
    coreSwitch: z.string(),
    panel: z.string(),
    firewall: z.string(),
    receptionAp: z.string(),
    lotCamera: z.string(),
  }),
  drops: z.object({ passing: z.string(), failing: z.string() }),
  vlan: z.string(),
  checklist: z.string(),
  workOrder: z.string(),
  article: z.string(),
  preset: z.string(),
  /** The public share page's path, secret included (local, throwaway data). */
  sharePath: z.string(),
  /** A client-portal sign-in for the dental group, made for this database only. */
  portal: z.object({ username: z.string(), password: z.string() }),
});
export type DemoEstate = z.infer<typeof demoEstateSchema>;

/** Where a docs run keeps the estate's ids: beside its own local database. */
export function estateFile(): string {
  const stateDir = process.env['PM_STATE_DIR'];
  if (stateDir === undefined) {
    throw new Error('PM_STATE_DIR is not set: run the docs harness through `npm run docs:seed`');
  }
  return path.resolve(stateDir, ESTATE_FILE_NAME);
}

export function readEstate(): DemoEstate {
  const file = estateFile();
  if (!existsSync(file)) {
    throw new Error(`No demo estate at ${file}: run \`npm run docs:seed\` first`);
  }
  return z.parse(demoEstateSchema, JSON.parse(readFileSync(file, 'utf8')));
}

/** Refuse anything but this machine: the estate is never written to a real deployment. */
export function assertLocalBase(baseUrl: string): void {
  const { hostname } = new URL(baseUrl);
  if (!LOCAL_HOSTS.has(hostname)) {
    throw new Error(`Refusing to build the demo estate on ${hostname}: only localhost is allowed`);
  }
}

// --- API -------------------------------------------------------------------

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Container = `/api/racks/${string}` | `/api/rooms/${string}`;

const idOnlySchema = z.object({ id: z.string() });
const bodySchema = z.record(z.string(), z.unknown());

/** The id of the record a create answered with, under its envelope key. */
function idIn(json: unknown, key: string): string {
  return z.parse(idOnlySchema, z.parse(bodySchema, json)[key]).id;
}

/** The app's API as the signed-in page, with the Origin the CSRF check wants. */
class Api {
  private readonly page: Page;
  private readonly origin: string;

  constructor(page: Page) {
    this.page = page;
    this.origin = new URL(page.url()).origin;
  }

  async call(method: Method, url: string, body?: unknown): Promise<unknown> {
    const response = await this.page.request.fetch(`${this.origin}${url}`, {
      method,
      headers: { Origin: this.origin },
      ...(body === undefined ? {} : { data: body }),
    });
    const text = await response.text();
    if (!response.ok()) {
      throw new Error(`${method} ${url} → ${String(response.status())}: ${text.slice(0, 400)}`);
    }
    return text === '' ? null : JSON.parse(text);
  }

  async create(url: string, key: string, body: unknown): Promise<string> {
    return idIn(await this.call('POST', url, body), key);
  }

  async upload(url: string, parts: Record<string, string | MultipartFile>): Promise<void> {
    const response = await this.page.request.post(`${this.origin}${url}`, {
      headers: { Origin: this.origin },
      multipart: parts,
    });
    if (!response.ok()) {
      throw new Error(`POST ${url} → ${String(response.status())}: ${await response.text()}`);
    }
  }
}

interface MultipartFile {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

// --- Fictional identifiers ---------------------------------------------------

let deviceSerial = 0;

/** A made-up MAC with the locally administered bit set, unique in the estate. */
function fakeMac(): string {
  deviceSerial += 1;
  const low = deviceSerial.toString(16).padStart(4, '0').toUpperCase();
  return `02:5D:EE:00:${low.slice(0, 2)}:${low.slice(2)}`;
}

function fakeSerial(prefix: string): string {
  return `DEMO-${prefix}-${String(deviceSerial).padStart(5, '0')}`;
}

/** A calendar date this many days from today (negative: in the past). */
function dayFromNow(days: number): string {
  return new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
}

/** An instant this many days ago, for a photo's taken-at. */
function instantDaysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

// --- Building blocks -----------------------------------------------------------

interface Address {
  readonly line1: string;
  readonly line2?: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
}

interface DeviceSpec {
  readonly type: string;
  readonly name: string;
  readonly make?: string;
  readonly model?: string;
  readonly ip?: string;
  readonly firmware?: string;
  readonly location?: string;
  readonly units?: number;
  readonly face?: 'front' | 'back';
  readonly fullDepth?: boolean;
  readonly status?: 'planned' | 'installed' | 'spare' | 'retired';
  readonly parentItemId?: string;
  readonly installedOn?: string;
  readonly warrantyEnds?: string;
  readonly supplier?: string;
  readonly details?: Record<string, unknown>;
}

/** A device with every identifying field filled the way a technician would. */
async function device(api: Api, container: Container, spec: DeviceSpec): Promise<string> {
  const unmanaged = ['blank_panel', 'cable_manager', 'shelf', 'patch_panel', 'outlet'];
  const identified = !unmanaged.includes(spec.type);
  const mac = identified ? fakeMac() : '';
  return await api.create(`${container}/items`, 'item', {
    type: spec.type,
    name: spec.name,
    make: spec.make ?? '',
    model: spec.model ?? '',
    serial: identified ? fakeSerial(spec.type.slice(0, 3).toUpperCase()) : '',
    ipAddress: spec.ip ?? '',
    macAddress: mac,
    firmware: spec.firmware ?? '',
    locationNote: spec.location ?? '',
    details: spec.details ?? {},
    extras: [],
    units: spec.units ?? null,
    face: spec.face ?? 'front',
    fullDepth: spec.fullDepth ?? false,
    status: spec.status ?? 'installed',
    parentItemId: spec.parentItemId ?? null,
    installedOn: spec.installedOn ?? null,
    warrantyEnds: spec.warrantyEnds ?? null,
    supplier: spec.supplier ?? '',
  });
}

/** A rack fitting that only takes space: a blank, a cable manager, a shelf. */
async function fitting(
  api: Api,
  rack: string,
  type: 'blank_panel' | 'cable_manager' | 'shelf',
  name: string,
  units: number,
): Promise<string> {
  return await device(api, `/api/racks/${rack}`, {
    type,
    name,
    units,
    details: { sizeU: units },
  });
}

async function client(api: Api, name: string): Promise<string> {
  return await api.create('/api/clients', 'client', { name });
}

async function property(
  api: Api,
  clientId: string,
  name: string,
  address: Address,
  access: { parking: string; entry: string; hours: string },
): Promise<string> {
  return await api.create(`/api/clients/${clientId}/properties`, 'property', {
    name,
    kind: 'business',
    addressLine1: address.line1,
    addressLine2: address.line2 ?? '',
    city: address.city,
    region: address.region,
    postalCode: address.postalCode,
    ...access,
  });
}

async function room(
  api: Api,
  propertyId: string,
  name: string,
  options: { floorId?: string; external?: boolean } = {},
): Promise<string> {
  return await api.create(`/api/properties/${propertyId}/rooms`, 'room', {
    name,
    floor: '',
    floorId: options.floorId ?? null,
    spaceType: options.external === true ? 'external' : 'interior',
  });
}

async function subRoom(api: Api, parentId: string, name: string): Promise<string> {
  return await api.create(`/api/rooms/${parentId}/rooms`, 'room', { name, floor: '' });
}

async function rack(
  api: Api,
  roomId: string,
  spec: { name: string; units: number; kind: string; mount: string; depth: string; role: string },
): Promise<string> {
  return await api.create(`/api/rooms/${roomId}/racks`, 'rack', {
    name: spec.name,
    depth: spec.depth,
    mountType: spec.mount,
    kind: spec.kind,
    role: spec.role,
    units: spec.units,
  });
}

interface RunSpec {
  readonly label: string;
  readonly panel: string;
  readonly port: number;
  /** The device the run lands on, or null for a spare drop left in the room. */
  readonly to: string | null;
  readonly feet: number;
  readonly cable?: 'cat6' | 'cat6a' | 'fiber_os2';
  readonly color?: string;
}

/** A cable run from a panel port to a device, in the room where it ends. */
async function run(api: Api, roomId: string, spec: RunSpec): Promise<string> {
  return await api.create(`/api/rooms/${roomId}/drops`, 'drop', {
    label: spec.label,
    lengthValue: spec.feet,
    lengthUnit: 'ft',
    cableType: spec.cable ?? 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: { type: 'item', id: spec.panel, port: spec.port },
    toNode: spec.to === null ? null : { type: 'item', id: spec.to, port: null },
    color: spec.color ?? 'blue',
    status: spec.to === null ? 'spare' : 'active',
  });
}

/** A certifier reading: a pass a few dB inside the limit, or the one failure. */
async function reading(
  api: Api,
  dropId: string,
  feet: number,
  outcome: 'pass' | 'fail',
  daysAgo: number,
): Promise<void> {
  await api.call('POST', `/api/drops/${dropId}/readings`, {
    testedOn: dayFromNow(-daysAgo),
    result: outcome,
    wiremap: 'pass',
    lengthValue: feet + 2,
    lengthUnit: 'ft',
    nextDb: outcome === 'pass' ? 6.8 : -1.4,
    attenuationDb: outcome === 'pass' ? 9.1 : 23.6,
    tester: 'Certifier CT-2 (demo)',
    notes:
      outcome === 'pass'
        ? 'Cat 6 permanent link, passed.'
        : 'NEXT failure at the far end — re-terminate the pole jack and retest.',
  });
}

/**
 * A patch cord between two ports in the same rack, the switch on the a end
 * as a patch made from the switch's page would put it. (Either end order is
 * accepted since migration 0105: a panel port's front and rear each hold
 * their own link.)
 */
async function patch(
  api: Api,
  clientId: string,
  a: { item: string; port: number },
  /** A device with no numbered ports (an NVR, a NAS) links by its null port. */
  b: { item: string; port: number | null },
  options: { color?: string; feet?: number; medium?: 'cable' | 'vpn' } = {},
): Promise<void> {
  const vpn = options.medium === 'vpn';
  await api.call('POST', `/api/clients/${clientId}/connections`, {
    a: { itemId: a.item, port: vpn ? null : a.port },
    b: { itemId: b.item, port: vpn ? null : b.port },
    medium: options.medium ?? 'cable',
    fiberMode: null,
    termination: vpn ? null : 'rj45',
    dropId: null,
    cableType: vpn ? null : 'cat6',
    color: vpn ? null : (options.color ?? 'blue'),
    lengthValue: vpn ? null : (options.feet ?? 3),
    lengthUnit: 'ft',
    notes: vpn ? 'IPsec site-to-site, pre-shared key in the vault.' : '',
  });
}

async function feed(
  api: Api,
  clientId: string,
  source: string,
  outlet: number,
  fed: string,
): Promise<void> {
  await api.call('POST', `/api/clients/${clientId}/power`, {
    sourceItemId: source,
    outlet,
    fedItemId: fed,
  });
}

async function contact(
  api: Api,
  node: `clients/${string}` | `properties/${string}`,
  person: { name: string; role: string; phone: string; email: string; preferred?: boolean },
): Promise<string> {
  return await api.create(`/api/${node}/contacts`, 'contact', {
    ...person,
    preferred: person.preferred ?? false,
  });
}

async function note(api: Api, node: string, body: string): Promise<void> {
  await api.call('POST', `/api/${node}/notes`, { body });
}

async function tag(api: Api, type: string, id: string, name: string, color: string): Promise<void> {
  await api.call('POST', `/api/annotations/${type}/${id}/tags`, { name, color });
}

async function responsible(api: Api, type: string, id: string, contactId: string): Promise<void> {
  await api.call('PUT', `/api/annotations/${type}/${id}/responsible`, {
    kind: 'contact',
    id: contactId,
  });
}

interface VlanSpec {
  readonly tag: number;
  readonly name: string;
  readonly octet: number;
  readonly purpose: string;
}

/** A VLAN on 10.<site>.<octet>.0/24 with its gateway on .1 and DHCP in the hundreds. */
async function vlan(api: Api, node: string, site: number, spec: VlanSpec): Promise<string> {
  const net = demoNetwork(site, spec.octet);
  return await api.create(`/api/${node}/vlans`, 'vlan', {
    tag: spec.tag,
    name: spec.name,
    subnet: `${net}.0/24`,
    gateway: `${net}.1`,
    purpose: spec.purpose,
    notes: '',
    subnet6: '',
    gateway6: '',
    dhcpStart: spec.tag === 99 ? '' : `${net}.100`,
    dhcpEnd: spec.tag === 99 ? '' : `${net}.199`,
  });
}

async function wlan(
  api: Api,
  clientId: string,
  spec: { ssid: string; security: string; vlanId: string; notes: string },
): Promise<string> {
  return await api.create(`/api/clients/${clientId}/wlans`, 'wlan', {
    ssid: spec.ssid,
    band: '2.4 + 5 GHz',
    security: spec.security,
    vlanId: spec.vlanId,
    hidden: false,
    notes: spec.notes,
  });
}

async function circuit(
  api: Api,
  clientId: string,
  spec: {
    provider: string;
    reference: string;
    down: number;
    up: number;
    handoff: string;
    z: string;
  },
): Promise<string> {
  return await api.create(`/api/clients/${clientId}/circuits`, 'circuit', {
    provider: spec.provider,
    reference: spec.reference,
    bandwidthDownMbps: spec.down,
    bandwidthUpMbps: spec.up,
    handoff: spec.handoff,
    aEnd: 'Carrier point of presence',
    zEnd: spec.z,
    supportPhone: '555-0142',
    accountNumber: 'ACCT-0000-DEMO',
    contractStart: dayFromNow(-400),
    contractEnd: dayFromNow(700),
    notes: 'Demo circuit — not a real service.',
  });
}

const RADIOS = [
  { band: '2.4 GHz', channel: '6', width: '20', txPower: 'Auto' },
  { band: '5 GHz', channel: '36', width: '80', txPower: 'Auto' },
];

function apDetails(wlans: readonly string[], where: string): Record<string, unknown> {
  return {
    ssids: wlans,
    mountLocation: where,
    mountHeight: 9,
    mountHeightUnit: 'ft',
    antennaType: 'Internal',
    radios: RADIOS,
    poe: true,
  };
}

/** A ceiling dome on PoE, recording to an NVR channel (blank when there is no NVR). */
function cameraSpec(name: string, ip: string, channel: string): DeviceSpec {
  return {
    type: 'camera',
    name,
    make: 'Proseware',
    model: 'PD-4MP Dome',
    ip,
    firmware: '5.7.1',
    details: { resolution: '4 MP', poe: true, nvrChannel: channel, fieldOfView: '103°' },
  };
}

/** A desk phone on the voice VLAN. */
function phoneSpec(name: string, extension: string): DeviceSpec {
  return {
    type: 'phone',
    name,
    make: 'Tailspin',
    model: 'TS-410',
    details: { extension, pbx: 'pbx.example.com', assignedTo: 'Front desk', poe: true },
  };
}

/** A wired desktop at a desk. */
function workstationSpec(name: string, host: string, ip: string, who: string): DeviceSpec {
  return {
    type: 'computer',
    name,
    make: 'Northwind',
    model: 'NW-Mini 7',
    ip,
    details: {
      formFactor: 'Desktop',
      hostname: host,
      os: 'Desktop OS 11',
      assignedTo: who,
      connection: 'Wired',
    },
  };
}

/** Switch port rows: a label, a VLAN, and PoE where something is plugged in. */
/** What a port's powered device typically draws, by the label's kind: an AP, a dome, a desk phone. */
const DEMO_POE_WATTS: readonly (readonly [string, number])[] = [
  ['AP ', 13.5],
  ['CAM ', 6.5],
  ['Phone ', 4.8],
];

function switchPorts(
  labelled: Readonly<Record<number, { label: string; vlan: string; trunk?: string }>>,
): Record<string, unknown>[] {
  return Object.entries(labelled).map(([number, port]) => {
    const watts = DEMO_POE_WATTS.find(([prefix]) => port.label.startsWith(prefix))?.[1];
    return {
      number: Number(number),
      label: port.label,
      vlan: port.vlan,
      connectedTo: '',
      poe: port.vlan !== '' && port.vlan !== '10' ? true : port.trunk !== undefined,
      speed: '1G',
      ...(watts === undefined ? {} : { poeWatts: watts }),
      ...(port.trunk === undefined ? {} : { mode: 'trunk', taggedVlans: port.trunk }),
    };
  });
}

function panelPorts(labels: readonly string[]): Record<string, unknown>[] {
  return labels.map((label, index) => ({
    number: index + 1,
    label,
    vlan: '',
    connectedTo: '',
    poe: false,
  }));
}

interface PlanRoom {
  readonly room: string;
  readonly box: readonly [number, number, number, number];
}

interface PlanMarker {
  readonly marker: 'ap' | 'camera' | 'device' | 'outlet';
  readonly item: string;
  readonly at: readonly [number, number];
}

async function addFloor(
  api: Api,
  propertyId: string,
  name: string,
  level: number,
): Promise<string> {
  return await api.create(`/api/properties/${propertyId}/floors`, 'floor', { name, level });
}

/**
 * Draw a floor: set its scale from how many feet the plan spans, outline each
 * room, pin each device, and leave one note. A marker must sit inside its own
 * room's outline, or the plan moves the device to the room it landed in.
 */
async function drawFloor(
  api: Api,
  floorId: string,
  feetAcross: number,
  rooms: readonly PlanRoom[],
  markers: readonly PlanMarker[],
  noteText: string,
): Promise<void> {
  await api.call('PATCH', `/api/floors/${floorId}`, {
    scale: { unit: 'ft', factor: feetAcross / PLAN_UNITS_WIDE },
  });
  for (const { room: roomId, box } of rooms) {
    const [left, top, right, bottom] = box;
    await api.call('POST', `/api/floors/${floorId}/shapes`, {
      kind: 'room',
      points: [
        { x: left, y: top },
        { x: right, y: top },
        { x: right, y: bottom },
        { x: left, y: bottom },
      ],
      nodeType: 'room',
      nodeId: roomId,
    });
  }
  for (const { marker, item, at } of markers) {
    await api.call('POST', `/api/floors/${floorId}/shapes`, {
      kind: 'marker',
      markerKind: marker,
      points: [{ x: at[0], y: at[1] }],
      nodeType: 'item',
      nodeId: item,
    });
  }
  await api.call('POST', `/api/floors/${floorId}/shapes`, {
    kind: 'note',
    points: [{ x: 1180, y: 1080 }],
    label: noteText,
  });
}

async function photo(
  api: Api,
  page: Page,
  node: string,
  scene: SitePhotoScene,
  caption: string,
  daysAgo: number,
  tags: readonly string[],
): Promise<void> {
  const { full, thumb } = await drawSitePhoto(page, scene);
  await api.upload(`/api/${node}/photos`, {
    file: { name: `${scene}.jpg`, mimeType: 'image/jpeg', buffer: full },
    thumb: { name: `${scene}-thumb.jpg`, mimeType: 'image/jpeg', buffer: thumb },
    caption,
    takenAt: instantDaysAgo(daysAgo),
    tags: JSON.stringify(tags),
  });
}

/** Make a checklist from a template and check its first steps. */
async function checklist(
  api: Api,
  propertyId: string,
  name: string,
  template: string,
  ticked: number,
): Promise<string> {
  const id = await api.create(`/api/properties/${propertyId}/checklists`, 'checklist', {
    name,
    template,
  });
  const detail = z.parse(checklistDetailSchema, await api.call('GET', `/api/checklists/${id}`));
  // A step with rules wants a photo or an answer before its check; the demo
  // checks only the plain steps, so the check itself is never refused.
  const plain = detail.items.filter((step) => !step.requiresPhoto && step.answerKind === 'none');
  for (const step of plain.slice(0, ticked)) {
    await api.call('PATCH', `/api/checklist-items/${step.id}`, { done: true });
  }
  return id;
}

// --- Brightwater Dental Group: a clinic and an admin office ------------------

interface DentalGroup {
  readonly client: string;
  readonly clinic: string;
  readonly office: string;
  readonly serverRoom: string;
  readonly reception: string;
  readonly mdf: string;
  readonly coreSwitch: string;
  readonly panel: string;
  readonly firewall: string;
  readonly receptionAp: string;
  readonly lotCamera: string;
  readonly passing: string;
  readonly failing: string;
  readonly staffVlan: string;
  readonly checklist: string;
  readonly workOrder: string;
  readonly article: string;
  readonly sharePath: string;
}

async function buildDentalGroup(api: Api, page: Page): Promise<DentalGroup> {
  // The practice's people, clinic, networks, MDF, and main devices are the
  // ones the sample client is made from (shared/demo-estate.ts).
  const dental = await client(api, DEMO_DENTAL.client);
  const manager = await contact(api, `clients/${dental}`, DEMO_DENTAL.manager);
  for (const person of DEMO_DENTAL.contacts) {
    await contact(api, `clients/${dental}`, person);
  }

  const clinic = await property(
    api,
    dental,
    DEMO_DENTAL.clinic.name,
    DEMO_DENTAL.clinic.address,
    DEMO_DENTAL.clinic.access,
  );
  await api.call('PUT', `/api/properties/${clinic}/access`, {
    alarmCode: '0000 (demo — not a real code)',
    gateCode: '',
    lockboxCode: 'Lockbox by the rear door, code 0000 (demo)',
    notes: 'Alarm panel is in the break room; call the front desk before arming.',
  });
  const frontDesk = await contact(api, `properties/${clinic}`, DEMO_DENTAL.clinic.siteContact);

  // Rooms, with the operatories as sub-rooms of their wing.
  const reception = await room(api, clinic, 'Reception');
  const wing = await room(api, clinic, 'Operatory wing');
  const ops = [
    await subRoom(api, wing, 'Operatory 1'),
    await subRoom(api, wing, 'Operatory 2'),
    await subRoom(api, wing, 'Operatory 3'),
  ];
  const sterilization = await room(api, clinic, 'Sterilization');
  const serverRoom = await room(api, clinic, 'Server room');
  const breakRoom = await room(api, clinic, 'Break room');
  const lot = await room(api, clinic, 'Parking lot pole', { external: true });

  // Networks first, so the devices can name them.
  const node = `properties/${clinic}`;
  const vlanIds = new Map<number, string>();
  for (const spec of DEMO_DENTAL.vlans) {
    vlanIds.set(spec.tag, await vlan(api, node, DEMO_DENTAL.site, spec));
  }
  const staffVlan = vlanIds.get(10) ?? '';
  const staffWifi = await wlan(api, dental, { ...DEMO_DENTAL.wlans.staff, vlanId: staffVlan });
  const guestWifi = await wlan(api, dental, {
    ...DEMO_DENTAL.wlans.guest,
    vlanId: vlanIds.get(40) ?? '',
  });
  const fiber = await circuit(api, dental, DEMO_DENTAL.circuit);

  // The MDF: a 42U cabinet, filled top down.
  const mdf = await rack(api, serverRoom, DEMO_DENTAL.mdf);
  const r = `/api/racks/${mdf}` as const;
  const runLabels = DEMO_DENTAL.runLabels;
  // The rear PDUs hang at the top of the back, sharing U42–41 with the
  // patch panels on the front; the full-depth NAS and UPS take both faces.
  const pduA = await device(api, r, {
    type: 'pdu',
    name: 'PDU-A',
    make: 'Wingtip',
    model: 'WP-PDU8',
    units: 1,
    face: 'back',
    details: { outlets: 8, amperage: '15 A' },
  });
  const pduB = await device(api, r, {
    type: 'pdu',
    name: 'PDU-B',
    make: 'Wingtip',
    model: 'WP-PDU8',
    units: 1,
    face: 'back',
    details: { outlets: 8, amperage: '15 A' },
  });
  const panel = await device(api, r, {
    ...DEMO_DENTAL.devices.panel,
    details: { portCount: 24, ports: panelPorts(runLabels) },
  });
  await fitting(api, mdf, 'cable_manager', 'CM-1', 1);
  const coreSwitch = await device(api, r, {
    ...DEMO_DENTAL.devices.coreSwitch,
    installedOn: dayFromNow(-420),
    warrantyEnds: dayFromNow(940),
    supplier: 'Contoso Supply (demo vendor)',
    details: {
      portCount: 48,
      poe: true,
      poeBudgetWatts: 740,
      managed: true,
      ports: switchPorts({
        1: { label: 'AP Reception', vlan: '99', trunk: '10, 40' },
        2: { label: 'AP Operatories', vlan: '99', trunk: '10, 40' },
        3: { label: 'CAM Entrance', vlan: '30' },
        4: { label: 'CAM Parking lot', vlan: '30' },
        5: { label: 'CAM Rear door', vlan: '30' },
        6: { label: 'MFP Front desk', vlan: '10' },
        7: { label: 'Phone Front 1', vlan: '20' },
        8: { label: 'Phone Front 2', vlan: '20' },
        9: { label: 'WS Operatory 1', vlan: '10' },
        10: { label: 'WS Operatory 2', vlan: '10' },
        11: { label: 'WS Operatory 3', vlan: '10' },
        12: { label: 'WS Front desk', vlan: '10' },
        45: { label: 'Uplink SW-ACCESS', vlan: '99', trunk: '10, 20, 30, 40' },
        46: { label: 'NAS-01', vlan: '10' },
        47: { label: 'NVR-01', vlan: '30' },
        48: { label: 'Uplink FW-EDGE', vlan: '99', trunk: '10, 20, 30, 40' },
      }),
    },
  });
  await fitting(api, mdf, 'cable_manager', 'CM-2', 1);
  await device(api, r, {
    type: 'patch_panel',
    name: 'PP-A2',
    make: 'Contoso',
    model: 'CP-24 Cat6',
    units: 1,
    details: { portCount: 24, ports: panelPorts(['Admin office VPN test', 'Spare']) },
  });
  await fitting(api, mdf, 'cable_manager', 'CM-3', 1);
  const accessSwitch = await device(api, r, {
    type: 'switch',
    name: 'SW-ACCESS',
    make: 'Contoso',
    model: 'CS-24P',
    ip: '10.20.99.3',
    firmware: '7.4.12',
    units: 1,
    details: {
      portCount: 24,
      poe: true,
      poeBudgetWatts: 370,
      managed: true,
      ports: switchPorts({ 24: { label: 'Uplink SW-CORE', vlan: '99', trunk: '10, 20, 30, 40' } }),
    },
  });
  await fitting(api, mdf, 'blank_panel', 'Blank 1U', 1);
  const firewall = await device(api, r, {
    ...DEMO_DENTAL.devices.firewall,
    warrantyEnds: dayFromNow(21),
    details: {
      wans: [
        {
          label: 'WAN 1',
          isp: 'ExampleNet Fiber (demo)',
          mode: 'Static',
          ipAddress: '203.0.113.10/29',
          gateway: '203.0.113.9',
          vlan: '',
          interfaceName: 'wan1',
          circuitId: fiber,
        },
      ],
      portCount: 8,
      lanSubnets: '10.20.10.0/24, 10.20.20.0/24, 10.20.30.0/24, 10.20.40.0/24',
      vlans: '10, 20, 30, 40, 99',
      vpn: 'Site-to-site to the Admin Office',
    },
  });
  const shelf = await fitting(api, mdf, 'shelf', 'Shelf 1', 2);
  const ont = await device(api, r, {
    type: 'modem_ont',
    name: 'ONT-ISP',
    make: 'Wingtip',
    model: 'WT-ONT1',
    parentItemId: shelf,
    details: { accountNumber: 'ACCT-0000-DEMO', wanIp: '203.0.113.10', portCount: 1 },
  });
  await fitting(api, mdf, 'blank_panel', 'Blank 2U', 2);
  const nvr = await device(api, r, {
    type: 'nvr',
    name: 'NVR-01',
    make: 'Proseware',
    model: 'PV-NVR16',
    ip: '10.20.30.5',
    units: 2,
    details: { channelCount: 16, storage: '2 × 8 TB, mirrored', retentionDays: 30 },
  });
  const nas = await device(api, r, {
    type: 'server_nas',
    name: 'NAS-01',
    make: 'Adatum',
    model: 'AD-4R',
    ip: '10.20.10.5',
    units: 2,
    fullDepth: true,
    details: {
      roles: ['File share', 'Backup target'],
      os: 'NAS OS 7',
      storage: '4 × 4 TB, RAID 5',
      services: 'SMB shares, nightly imaging backup',
    },
  });
  await fitting(api, mdf, 'blank_panel', 'Blank 4U', 4);
  const ups = await device(api, r, {
    ...DEMO_DENTAL.devices.ups,
    warrantyEnds: dayFromNow(-30),
    details: { va: 1500, outlets: 8, runtimeMinutes: 22 },
  });
  await api.call('POST', `/api/racks/${mdf}/reservations`, {
    // The free units just below UPS-01, which the front face stacks down to U20.
    startUnit: 18,
    endUnit: 19,
    label: 'Second NVR (quoted)',
    owner: 'Dana Whitfield',
  });

  // Devices out in the rooms.
  const receptionAp = await device(api, `/api/rooms/${reception}`, {
    ...DEMO_DENTAL.devices.receptionAp,
    details: apDetails([staffWifi, guestWifi], 'Ceiling, center of the waiting area'),
  });
  const opsAp = await device(api, `/api/rooms/${ops[1] ?? wing}`, {
    type: 'access_point',
    name: 'AP-OPERATORIES',
    make: 'Litware',
    model: 'LW-AP6 Pro',
    ip: '10.20.99.32',
    firmware: '6.6.55',
    details: apDetails([staffWifi], 'Ceiling above the operatory 2 doorway'),
  });
  const entranceCam = await device(
    api,
    `/api/rooms/${reception}`,
    cameraSpec('CAM-ENTRANCE', '10.20.30.11', '1'),
  );
  const lotCamera = await device(
    api,
    `/api/rooms/${lot}`,
    cameraSpec('CAM-LOT', '10.20.30.12', '2'),
  );
  const rearCam = await device(
    api,
    `/api/rooms/${breakRoom}`,
    cameraSpec('CAM-REAR-DOOR', '10.20.30.13', '3'),
  );
  const printer = await device(api, `/api/rooms/${reception}`, {
    ...DEMO_DENTAL.devices.printer,
    details: {
      printerKind: 'Multifunction',
      color: true,
      connection: 'Wired',
      queueName: 'FrontDesk-MFP',
    },
  });
  const phone1 = await device(api, `/api/rooms/${reception}`, phoneSpec('PHONE-FRONT-1', '101'));
  const phone2 = await device(api, `/api/rooms/${reception}`, phoneSpec('PHONE-FRONT-2', '102'));
  const stations = [
    await device(
      api,
      `/api/rooms/${ops[0] ?? wing}`,
      workstationSpec('WS-OP1', 'BW-OP1', '10.20.10.51', 'Operatory 1'),
    ),
    await device(
      api,
      `/api/rooms/${ops[1] ?? wing}`,
      workstationSpec('WS-OP2', 'BW-OP2', '10.20.10.52', 'Operatory 2'),
    ),
    await device(
      api,
      `/api/rooms/${ops[2] ?? wing}`,
      workstationSpec('WS-OP3', 'BW-OP3', '10.20.10.53', 'Operatory 3'),
    ),
    await device(
      api,
      `/api/rooms/${reception}`,
      workstationSpec('WS-FRONT', 'BW-FRONT', '10.20.10.50', 'Front desk'),
    ),
  ];

  // Runs from PP-A1 to every device, in the room each one lands in.
  const ends: readonly (readonly [string, string | null, number])[] = [
    [reception, receptionAp, 85],
    [ops[1] ?? wing, opsAp, 120],
    [reception, entranceCam, 95],
    [lot, lotCamera, 160],
    [breakRoom, rearCam, 70],
    [reception, printer, 80],
    [reception, phone1, 78],
    [reception, phone2, 79],
    [ops[0] ?? wing, stations[0] ?? null, 102],
    [ops[1] ?? wing, stations[1] ?? null, 110],
    [ops[2] ?? wing, stations[2] ?? null, 118],
    [reception, stations[3] ?? null, 74],
    [sterilization, null, 96],
  ];
  const drops: string[] = [];
  for (const [index, [roomId, to, feet]] of ends.entries()) {
    drops.push(
      await run(api, roomId, {
        label: runLabels[index] ?? `Run ${String(index + 1)}`,
        panel,
        port: index + 1,
        to,
        feet,
        color: to === lotCamera ? 'orange' : 'blue',
      }),
    );
  }
  for (const [index, dropId] of drops.entries()) {
    const feet = ends[index]?.[2] ?? 0;
    await reading(api, dropId, feet, index === 3 ? 'fail' : 'pass', 30 + index);
  }
  // Patch cords: each panel port to the switch port of the same number.
  for (let port = 1; port <= ends.length - 1; port += 1) {
    await patch(api, dental, { item: coreSwitch, port }, { item: panel, port }, { feet: 2 });
  }
  await patch(
    api,
    dental,
    { item: coreSwitch, port: 48 },
    { item: firewall, port: 2 },
    { color: 'red' },
  );
  await patch(
    api,
    dental,
    { item: firewall, port: 1 },
    { item: ont, port: 1 },
    { color: 'yellow' },
  );
  await patch(
    api,
    dental,
    { item: coreSwitch, port: 47 },
    { item: nvr, port: null },
    { color: 'green' },
  );
  await patch(
    api,
    dental,
    { item: coreSwitch, port: 46 },
    { item: nas, port: null },
    { color: 'green' },
  );
  await patch(
    api,
    dental,
    { item: coreSwitch, port: 45 },
    { item: accessSwitch, port: 24 },
    { color: 'purple' },
  );

  // Power: the UPS feeds both PDUs, and the PDUs feed the gear.
  await feed(api, dental, ups, 1, pduA);
  await feed(api, dental, ups, 2, pduB);
  for (const [outlet, fed] of [coreSwitch, firewall, ont, accessSwitch].entries()) {
    await feed(api, dental, pduA, outlet + 1, fed);
  }
  for (const [outlet, fed] of [nvr, nas].entries()) {
    await feed(api, dental, pduB, outlet + 1, fed);
  }

  // The floor plan of the clinic, every device pinned in its own room.
  const opBoxes: readonly [number, number, number, number][] = [
    [560, 80, 860, 420],
    [860, 80, 1160, 420],
    [1160, 80, 1460, 420],
  ];
  await drawFloor(
    api,
    await addFloor(api, clinic, 'Ground floor', 0),
    96,
    [
      { room: reception, box: [80, 80, 560, 560] },
      ...ops.map((roomId, index) => ({ room: roomId, box: opBoxes[index] ?? [0, 0, 1, 1] })),
      { room: sterilization, box: [560, 520, 1000, 860] },
      { room: serverRoom, box: [1160, 520, 1460, 860] },
      { room: breakRoom, box: [80, 560, 560, 980] },
    ],
    [
      { marker: 'ap', item: receptionAp, at: [320, 300] },
      { marker: 'ap', item: opsAp, at: [1010, 150] },
      { marker: 'camera', item: entranceCam, at: [130, 130] },
      { marker: 'camera', item: rearCam, at: [130, 930] },
      { marker: 'camera', item: lotCamera, at: [1540, 1140] },
      { marker: 'device', item: printer, at: [500, 500] },
      { marker: 'device', item: stations[3] ?? printer, at: [220, 480] },
      { marker: 'device', item: stations[0] ?? printer, at: [710, 300] },
      { marker: 'device', item: stations[1] ?? printer, at: [1010, 300] },
      { marker: 'device', item: stations[2] ?? printer, at: [1310, 300] },
      { marker: 'device', item: panel, at: [1310, 700] },
    ],
    'Ceiling tray runs above the corridor; conduit to the lot pole.',
  );

  // Pathways the runs share.
  const tray = await api.create(`/api/properties/${clinic}/pathways`, 'pathway', {
    name: 'Ceiling tray — corridor',
    kind: 'tray',
    capacity: 48,
    tradeSize: '12 in',
    notes: 'Above the corridor drop ceiling, MDF to reception.',
  });
  const conduit = await api.create(`/api/properties/${clinic}/pathways`, 'pathway', {
    name: 'Conduit to the lot pole',
    kind: 'conduit',
    capacity: 4,
    tradeSize: '1 in',
    notes: 'Underground, pull string left in.',
  });
  for (const dropId of drops.filter((_, index) => index !== 3)) {
    await api.call('POST', `/api/pathways/${tray}/runs`, { dropId });
  }
  await api.call('POST', `/api/pathways/${conduit}/runs`, { dropId: drops[3] });

  // Photos for the timeline and the rack.
  await photo(api, page, `racks/${mdf}`, 'rack', 'MDF-A after the cable clean-up', 12, [
    'after',
    'rack',
  ]);
  await photo(api, page, `racks/${mdf}`, 'patch-panel', 'PP-A1 labeled and dressed', 12, [
    'labels',
  ]);
  await photo(api, page, `items/${receptionAp}`, 'ceiling-ap', 'AP-RECEPTION ceiling mount', 40, [
    'install',
  ]);
  await photo(api, page, `items/${lotCamera}`, 'camera', 'CAM-LOT on the lot pole', 75, [
    'install',
    'exterior',
  ]);
  await photo(api, page, `rooms/${serverRoom}`, 'closet', 'Server room before the rebuild', 140, [
    'before',
  ]);

  // The record around the gear.
  await note(
    api,
    `racks/${mdf}`,
    'Cable management redone in October. Spare velcro and labels are in the shelf drawer.',
  );
  await note(
    api,
    `properties/${clinic}`,
    'Front desk needs 24 hours notice before any outage; book after 18:00.',
  );
  await note(
    api,
    `items/${lotCamera}`,
    'The pole jack failed certification — see the run. Camera still streams at 100 Mb.',
  );
  await tag(api, 'rack', mdf, 'Critical', 'red');
  await tag(api, 'property', clinic, 'HIPAA', 'blue');
  await tag(api, 'item', firewall, 'Warranty soon', 'amber');
  await responsible(api, 'rack', mdf, manager);
  await responsible(api, 'property', clinic, frontDesk);
  await api.call('POST', `/api/clients/${dental}/vault`, {
    label: 'ExampleNet customer portal',
    category: 'isp',
    username: 'brightwater-admin',
    password: 'demo-only-not-a-real-password',
    totpSeed: '',
    notes: 'Demo entry. The real portal login lives with the practice manager.',
  });
  await api.call('PUT', `/api/items/${firewall}/credentials`, {
    username: 'admin',
    password: 'demo-only-not-a-real-password',
    sshUsername: 'admin',
    sshPort: '22',
    sshPassword: '',
    sshKey: '',
    notes: 'Demo credential.',
  });
  const article = await api.create(`/api/clients/${dental}/articles`, 'article', {
    title: 'Network overview and handover',
    template: '',
    body: [
      '## What is here',
      'Fifth Avenue Clinic runs from one 42U cabinet (**MDF-A**) in the server room. The admin office reaches it over a site-to-site VPN.',
      '',
      '## Networks',
      '- **Staff** (VLAN 10): workstations, the front-desk MFP, the NAS.',
      '- **Voice** (VLAN 20): the two front-desk phones.',
      '- **Cameras** (VLAN 30): three domes recording to NVR-01 for 30 days.',
      '- **Guest** (VLAN 40): patient Wi-Fi, internet only.',
      '',
      '## Before you change anything',
      '1. Call the front desk; outages are booked after 18:00.',
      '2. Check UPS-01 runtime on its card (`10.20.99.20`).',
      '3. Note the change on the rack so the history stays honest.',
    ].join('\n'),
  });
  const commissioning = await checklist(
    api,
    clinic,
    'Camera refresh commissioning',
    'commissioning',
    4,
  );
  const workOrder = await api.create(`/api/properties/${clinic}/work-orders`, 'workOrder', {
    title: 'Re-terminate the lot pole run',
    state: 'planned',
    scheduledOn: dayFromNow(6),
    assignee: 'Alex Moreno',
    notes: 'Bring a spare keystone and the certifier; the run failed NEXT.',
  });
  await api.call('POST', `/api/work-orders/${workOrder}/lines`, {
    kind: 'drop',
    subjectId: drops[3],
    note: 'Retest after re-termination',
  });
  await api.call('POST', `/api/work-orders/${workOrder}/lines`, {
    kind: 'item',
    subjectId: lotCamera,
    note: 'Confirm 1 Gb link',
  });
  await api.call('POST', `/api/work-orders/${workOrder}/lines`, {
    kind: 'checklist',
    subjectId: commissioning,
    note: '',
  });
  const share = z.parse(
    shareLinkCreatedSchema,
    await api.call('POST', `/api/properties/${clinic}/shares`, {
      label: 'Front desk handover',
      expiresInDays: 30,
    }),
  );
  await api.call('POST', `/api/clients/${dental}/service-requests`, {
    title: 'Guest Wi-Fi drops in the waiting room',
    body: 'Patients say the guest network disconnects every few minutes since Monday.',
    propertyId: clinic,
  });

  // The admin office: a small wall rack, reached over the VPN.
  const office = await property(
    api,
    dental,
    'Admin Office',
    {
      line1: '805 SW Broadway',
      line2: 'Floor 9',
      city: 'Portland',
      region: 'OR',
      postalCode: '97205',
    },
    {
      parking: 'Two visitor spaces at the front.',
      entry: 'Main door; key from the office manager.',
      hours: 'Mon–Fri 8:00–17:00',
    },
  );
  const frontOffice = await room(api, office, 'Front office');
  const closet = await room(api, office, 'Comms closet');
  const wall = await rack(api, closet, {
    name: 'WALL-1',
    units: 24,
    kind: 'wall_mount',
    mount: 'Wall',
    depth: '18 in',
    role: 'IDF',
  });
  const officePanel = await device(api, `/api/racks/${wall}`, {
    type: 'patch_panel',
    name: 'PP-B1',
    units: 1,
    details: {
      portCount: 12,
      ports: panelPorts(['AP Office', 'WS Billing', 'WS Manager', 'Printer']),
    },
  });
  await fitting(api, wall, 'cable_manager', 'CM-B1', 1);
  const officeSwitch = await device(api, `/api/racks/${wall}`, {
    type: 'switch',
    name: 'SW-OFFICE',
    make: 'Contoso',
    model: 'CS-24P',
    ip: '10.21.99.2',
    units: 1,
    details: { portCount: 24, poe: true, managed: true },
  });
  const router = await device(api, `/api/racks/${wall}`, {
    type: 'router',
    name: 'RTR-OFFICE',
    make: 'Fabrikam',
    model: 'FR-60',
    ip: '10.21.99.1',
    units: 1,
    details: { portCount: 4, lanSubnets: '10.21.10.0/24', vlans: '10, 99' },
  });
  const officeAp = await device(api, `/api/rooms/${frontOffice}`, {
    type: 'access_point',
    name: 'AP-OFFICE',
    make: 'Litware',
    model: 'LW-AP6 Lite',
    ip: '10.21.99.31',
    details: apDetails([staffWifi], 'Ceiling, center of the office'),
  });
  const billing = await device(
    api,
    `/api/rooms/${frontOffice}`,
    workstationSpec('WS-BILLING', 'BW-BILL', '10.21.10.51', 'Billing'),
  );
  for (const [index, to] of [officeAp, billing].entries()) {
    await run(api, frontOffice, {
      label: `Office run ${String(index + 1)}`,
      panel: officePanel,
      port: index + 1,
      to,
      feet: 45 + index * 10,
    });
    await patch(
      api,
      dental,
      { item: officeSwitch, port: index + 1 },
      { item: officePanel, port: index + 1 },
    );
  }
  await patch(
    api,
    dental,
    { item: officeSwitch, port: 24 },
    { item: router, port: 1 },
    { color: 'red' },
  );
  await patch(
    api,
    dental,
    { item: router, port: 1 },
    { item: firewall, port: 1 },
    { medium: 'vpn' },
  );

  return {
    client: dental,
    clinic,
    office,
    serverRoom,
    reception,
    mdf,
    coreSwitch,
    panel,
    firewall,
    receptionAp,
    lotCamera,
    passing: drops[0] ?? '',
    failing: drops[3] ?? '',
    staffVlan,
    checklist: commissioning,
    workOrder,
    article,
    sharePath: new URL(share.url).pathname,
  };
}

// --- Calder & Finch Architects: one studio on two floors ---------------------

interface Studio {
  readonly client: string;
  readonly studio: string;
  readonly conference: string;
  readonly idf: string;
  readonly idfB: string;
}

/**
 * The studio's second rack: the kit the other racks do not hold, at the heights
 * it is racked at, so the docs and the QC sweep show every device picture the
 * rack draws. Top to bottom.
 */
const STUDIO_RACK_B: readonly DeviceSpec[] = [
  { type: 'screen', name: 'KVM-1', make: 'Contoso', model: 'KC-117', units: 1 },
  { type: 'router', name: 'RTR-EDGE', make: 'Fabrikam', model: 'FR-2200', units: 2 },
  { type: 'media_converter', name: 'MC-FIBER', make: 'Litware', model: 'LM-1G', units: 1 },
  { type: 'cable_manager', name: 'CM-B1', units: 2 },
  { type: 'pdu', name: 'PDU-B', make: 'Wingtip', model: 'WP-16S', units: 2 },
  { type: 'nvr', name: 'NVR-LOBBY', make: 'Contoso', model: 'CN-104', units: 1 },
  { type: 'nvr', name: 'NVR-ARCHIVE', make: 'Contoso', model: 'CN-408', units: 4 },
  { type: 'server_nas', name: 'SRV-RENDER', make: 'Fabrikam', model: 'FS-4024', units: 4 },
  { type: 'server_nas', name: 'NAS-B', make: 'Fabrikam', model: 'FS-1004', units: 1 },
  { type: 'computer', name: 'WS-RACK', make: 'Contoso', model: 'CW-2R', units: 2 },
  { type: 'drawer', name: 'DRW-1', units: 1 },
  { type: 'drawer', name: 'DRW-2', units: 2 },
  { type: 'drawer', name: 'DRW-3', units: 3 },
  { type: 'drawer', name: 'DRW-4', units: 4 },
  { type: 'amplifier', name: 'AMP-PAGE', make: 'Wingtip', model: 'WA-120', units: 1 },
  { type: 'amplifier', name: 'AMP-ZONES', make: 'Wingtip', model: 'WA-4800', units: 3 },
  { type: 'receiver', name: 'RCV-LOBBY', make: 'Wingtip', model: 'WR-1S', units: 1 },
  { type: 'ups', name: 'UPS-B1', make: 'Wingtip', model: 'WP-500R', units: 1 },
  { type: 'ups', name: 'UPS-B3', make: 'Wingtip', model: 'WP-3000R', units: 3 },
];

async function buildStudio(api: Api, page: Page): Promise<Studio> {
  const studioClient = await client(api, 'Calder & Finch Architects');
  await contact(api, `clients/${studioClient}`, {
    name: 'Morgan Calder',
    role: 'Principal',
    phone: '555-0121',
    email: 'morgan.calder@example.com',
    preferred: true,
  });
  await contact(api, `clients/${studioClient}`, {
    name: 'Jules Finch',
    role: 'Studio manager',
    phone: '555-0122',
    email: 'jules.finch@example.com',
  });
  const studio = await property(
    api,
    studioClient,
    'Water Avenue Studio',
    { line1: '1515 SE Water Ave', city: 'Portland', region: 'OR', postalCode: '97214' },
    {
      parking: 'Loading bay off the alley; ask before blocking it.',
      entry: 'Street door buzzer, studio is on both floors.',
      hours: 'Mon–Fri 9:00–18:30',
    },
  );
  const floor1 = await addFloor(api, studio, 'Floor 1', 1);
  const floor2 = await addFloor(api, studio, 'Floor 2', 2);
  const lobby = await room(api, studio, 'Reception', { floorId: floor1 });
  const openStudio = await room(api, studio, 'Open studio', { floorId: floor1 });
  const modelShop = await room(api, studio, 'Model shop', { floorId: floor1 });
  const conference = await room(api, studio, 'Conference room', { floorId: floor2 });
  const printRoom = await room(api, studio, 'Print room', { floorId: floor2 });
  const idfRoom = await room(api, studio, 'IDF closet', { floorId: floor2 });

  const node = `clients/${studioClient}`;
  const staff = await vlan(api, node, 30, {
    tag: 10,
    name: 'Studio',
    octet: 10,
    purpose: 'Workstations, plotters, NAS',
  });
  const guest = await vlan(api, node, 30, {
    tag: 40,
    name: 'Guest',
    octet: 40,
    purpose: 'Client visitors',
  });
  const studioWifi = await wlan(api, studioClient, {
    ssid: 'CalderFinch',
    security: 'WPA3 Personal',
    vlanId: staff,
    notes: '',
  });
  const guestWifi = await wlan(api, studioClient, {
    ssid: 'CalderFinch-Guest',
    security: 'WPA2 Personal',
    vlanId: guest,
    notes: 'Captive portal off.',
  });
  await circuit(api, studioClient, {
    provider: 'Example Broadband (demo)',
    reference: 'EXB-555-0177',
    down: 1000,
    up: 50,
    handoff: 'Coax',
    z: 'Water Avenue Studio, IDF closet',
  });

  const idf = await rack(api, idfRoom, {
    name: 'IDF-1',
    units: 24,
    kind: 'open_frame',
    mount: 'Floor-standing',
    depth: '24 in',
    role: 'IDF',
  });
  const r = `/api/racks/${idf}` as const;
  const panel = await device(api, r, {
    type: 'patch_panel',
    name: 'PP-1',
    units: 1,
    details: {
      portCount: 24,
      ports: panelPorts([
        'AP Studio',
        'AP Conference',
        'Plotter',
        'WS 1',
        'WS 2',
        'WS 3',
        'WS 4',
        'Projector',
      ]),
    },
  });
  await fitting(api, idf, 'cable_manager', 'CM-1', 1);
  const core = await device(api, r, {
    type: 'switch',
    name: 'SW-STUDIO',
    make: 'Contoso',
    model: 'CS-24P',
    ip: '10.30.10.2',
    units: 1,
    details: { portCount: 24, poe: true, poeBudgetWatts: 370, managed: true },
  });
  await fitting(api, idf, 'cable_manager', 'CM-2', 1);
  const gateway = await device(api, r, {
    type: 'firewall',
    name: 'FW-STUDIO',
    make: 'Fabrikam',
    model: 'FG-60',
    ip: '10.30.10.1',
    units: 1,
    details: { portCount: 8, lanSubnets: '10.30.10.0/24, 10.30.40.0/24', vlans: '10, 40' },
  });
  const nas = await device(api, r, {
    type: 'server_nas',
    name: 'NAS-STUDIO',
    make: 'Adatum',
    model: 'AD-2R',
    ip: '10.30.10.5',
    units: 2,
    details: {
      roles: ['File share'],
      os: 'NAS OS 7',
      storage: '4 × 8 TB, RAID 6',
      services: 'Project archive',
    },
  });
  // The conference room's audio, racked here so the rack shows AV gear too.
  await device(api, r, {
    type: 'receiver',
    name: 'AVR-CONF',
    make: 'Proseware',
    model: 'PA-700',
    units: 2,
    details: { inputs: 'HDMI × 4, Dante', outputs: 'Zone A, Zone B', zones: 'Conference room' },
  });
  await device(api, r, {
    type: 'amplifier',
    name: 'AMP-CONF',
    make: 'Proseware',
    model: 'PA-2120',
    units: 2,
    details: { channels: 2, powerWatts: 120, zones: 'Conference room ceiling speakers' },
  });
  await fitting(api, idf, 'blank_panel', 'Blank 2U', 2);
  await device(api, r, {
    type: 'ups',
    name: 'UPS-STUDIO',
    make: 'Wingtip',
    model: 'WP-1000R',
    units: 2,
    details: { va: 1000, outlets: 6, runtimeMinutes: 15 },
  });

  const apStudio = await device(api, `/api/rooms/${openStudio}`, {
    type: 'access_point',
    name: 'AP-STUDIO',
    make: 'Litware',
    model: 'LW-AP7',
    ip: '10.30.10.31',
    details: apDetails([studioWifi, guestWifi], 'Ceiling, over the long desks'),
  });
  const apConference = await device(api, `/api/rooms/${conference}`, {
    type: 'access_point',
    name: 'AP-CONFERENCE',
    make: 'Litware',
    model: 'LW-AP7',
    ip: '10.30.10.32',
    details: apDetails([studioWifi, guestWifi], 'Ceiling, by the screen wall'),
  });
  const plotter = await device(api, `/api/rooms/${printRoom}`, {
    type: 'printer',
    name: 'PLOTTER-1',
    make: 'Fabrikam',
    model: 'FX-T36 Plotter',
    ip: '10.30.10.40',
    details: { printerKind: 'Plotter', color: true, connection: 'Wired', queueName: 'Plotter-36' },
  });
  const projector = await device(api, `/api/rooms/${conference}`, {
    type: 'projector',
    name: 'PROJ-CONF',
    make: 'Proseware',
    model: 'PX-5000',
    ip: '10.30.10.60',
    details: {
      resolution: '1920 × 1200',
      lumens: 5000,
      throwDistance: '14 ft',
      screenMount: 'Ceiling',
      connection: 'Wired',
    },
  });
  const desks: string[] = [];
  for (let index = 1; index <= 4; index += 1) {
    desks.push(
      await device(api, `/api/rooms/${openStudio}`, {
        type: 'computer',
        name: `WS-STUDIO-${String(index)}`,
        make: 'Northwind',
        model: 'NW-Tower 9',
        ip: `10.30.10.${String(50 + index)}`,
        details: {
          formFactor: 'Workstation',
          hostname: `CF-WS${String(index)}`,
          os: 'Desktop OS 11',
          assignedTo: `Desk ${String(index)}`,
          connection: 'Wired',
        },
      }),
    );
  }
  const cam = await device(api, `/api/rooms/${lobby}`, cameraSpec('CAM-LOBBY', '10.30.10.70', ''));
  const targets: readonly (readonly [string, string, number])[] = [
    [openStudio, apStudio, 140],
    [conference, apConference, 40],
    [printRoom, plotter, 35],
    ...desks.map((desk, index): readonly [string, string, number] => [
      openStudio,
      desk,
      120 + index * 6,
    ]),
    [conference, projector, 45],
  ];
  for (const [index, [roomId, to, feet]] of targets.entries()) {
    const dropId = await run(api, roomId, {
      label: `Studio run ${String(index + 1)}`,
      panel,
      port: index + 1,
      to,
      feet,
      cable: index < 2 ? 'cat6a' : 'cat6',
      color: index < 2 ? 'green' : 'blue',
    });
    await reading(api, dropId, feet, 'pass', 60);
    await patch(
      api,
      studioClient,
      { item: core, port: index + 1 },
      { item: panel, port: index + 1 },
    );
  }
  await patch(
    api,
    studioClient,
    { item: core, port: 24 },
    { item: gateway, port: 2 },
    { color: 'red' },
  );
  await patch(
    api,
    studioClient,
    { item: core, port: 23 },
    { item: nas, port: null },
    { color: 'green' },
  );

  await drawFloor(
    api,
    floor1,
    STUDIO_FEET_ACROSS,
    [
      { room: lobby, box: [80, 80, 520, 520] },
      { room: openStudio, box: [520, 80, 1500, 760] },
      { room: modelShop, box: [80, 520, 520, 1000] },
    ],
    [
      { marker: 'ap', item: apStudio, at: [1000, 400] },
      { marker: 'camera', item: cam, at: [140, 140] },
      ...desks.map((desk, index): PlanMarker => ({
        marker: 'device',
        item: desk,
        at: [640 + index * 220, 650],
      })),
    ],
    'Desks re-planned in spring; floor boxes under desks 1–4.',
  );
  await drawFloor(
    api,
    floor2,
    STUDIO_FEET_ACROSS,
    [
      { room: conference, box: [80, 80, 760, 640] },
      { room: printRoom, box: [760, 80, 1200, 640] },
      { room: idfRoom, box: [1200, 80, 1500, 400] },
    ],
    [
      { marker: 'ap', item: apConference, at: [420, 200] },
      { marker: 'device', item: projector, at: [420, 420] },
      { marker: 'device', item: plotter, at: [980, 360] },
      { marker: 'device', item: panel, at: [1350, 240] },
    ],
    'Riser to Floor 1 is in the IDF closet corner.',
  );
  await api.call('POST', `/api/clients/${studioClient}/views`, {
    name: 'Studio core',
    propertyId: studio,
    roomIds: [],
    media: ['cable', 'fiber'],
    passthrough: true,
    runStates: ['active'],
    positions: {},
  });
  await photo(api, page, `racks/${idf}`, 'rack', 'IDF-1 open frame, Floor 2', 20, ['rack']);
  await note(
    api,
    `racks/${idf}`,
    'Plotter jobs saturate port 3 on Fridays; consider a 2.5 Gb link.',
  );
  await checklist(api, studio, 'Studio handover', 'handover', 2);
  const idfB = await rack(api, idfRoom, {
    name: 'IDF-B',
    units: 42,
    kind: 'cabinet',
    mount: 'Floor-standing',
    depth: '36 in',
    role: 'Server',
  });
  for (const kit of STUDIO_RACK_B) {
    await device(api, `/api/racks/${idfB}`, kit);
  }
  return { client: studioClient, studio, conference, idf, idfB };
}

// --- Maple Hollow Community Library: one branch, a public lab ----------------

interface Library {
  readonly client: string;
  readonly library: string;
  readonly telecom: string;
  readonly tr: string;
}

async function buildLibrary(api: Api, page: Page, van: string): Promise<Library> {
  const libraryClient = await client(api, 'Maple Hollow Community Library');
  await contact(api, `clients/${libraryClient}`, {
    name: 'Robin Hale',
    role: 'Branch manager',
    phone: '555-0131',
    email: 'robin.hale@example.com',
    preferred: true,
  });
  await contact(api, `clients/${libraryClient}`, {
    name: 'Theo Marsh',
    role: 'IT volunteer',
    phone: '555-0132',
    email: 'theo.marsh@example.com',
  });
  const library = await property(
    api,
    libraryClient,
    'Main Branch',
    { line1: '111 SW Columbia St', city: 'Portland', region: 'OR', postalCode: '97201' },
    {
      parking: 'Public lot; staff park at the far end by the book drop.',
      entry: 'Staff door on the east side; telecom room key on the circulation ring.',
      hours: 'Tue–Sat 10:00–19:00; work before opening by arrangement.',
    },
  );
  const circulation = await room(api, library, 'Circulation desk');
  const children = await room(api, library, 'Children’s area');
  const readingRoom = await room(api, library, 'Reading room');
  const lab = await room(api, library, 'Computer lab');
  const telecom = await room(api, library, 'Telecom room');
  const workroom = await room(api, library, 'Staff workroom');

  const node = `clients/${libraryClient}`;
  const staff = await vlan(api, node, 40, {
    tag: 10,
    name: 'Staff',
    octet: 10,
    purpose: 'Staff PCs, circulation, printers',
  });
  const publicNet = await vlan(api, node, 40, {
    tag: 50,
    name: 'Public',
    octet: 50,
    purpose: 'Public PCs and Wi-Fi, filtered',
  });
  await vlan(api, node, 40, { tag: 30, name: 'Cameras', octet: 30, purpose: 'Cameras' });
  await vlan(api, node, 40, { tag: 99, name: 'Management', octet: 99, purpose: 'Network gear' });
  const publicWifi = await wlan(api, libraryClient, {
    ssid: 'MapleHollow-Public',
    security: 'Open',
    vlanId: publicNet,
    notes: 'Content filter on the firewall; 2-hour sessions.',
  });
  const staffWifi = await wlan(api, libraryClient, {
    ssid: 'MapleHollow-Staff',
    security: 'WPA2 Enterprise',
    vlanId: staff,
    notes: '',
  });
  await circuit(api, libraryClient, {
    provider: 'Example Broadband (demo)',
    reference: 'EXB-555-0188',
    down: 300,
    up: 30,
    handoff: 'Coax',
    z: 'Main Branch, telecom room',
  });

  const tr = await rack(api, telecom, {
    name: 'TR-1',
    units: 24,
    kind: 'two_post',
    mount: 'Floor-standing',
    depth: '24 in',
    role: 'MDF',
  });
  const r = `/api/racks/${tr}` as const;
  const panel = await device(api, r, {
    type: 'patch_panel',
    name: 'PP-L1',
    units: 1,
    details: { portCount: 48 },
  });
  await fitting(api, tr, 'cable_manager', 'CM-1', 1);
  const core = await device(api, r, {
    type: 'switch',
    name: 'SW-LIBRARY',
    make: 'Contoso',
    model: 'CS-48P',
    ip: '10.40.99.2',
    units: 1,
    details: { portCount: 48, poe: true, poeBudgetWatts: 740, managed: true },
  });
  await fitting(api, tr, 'cable_manager', 'CM-2', 1);
  const gateway = await device(api, r, {
    type: 'firewall',
    name: 'FW-LIBRARY',
    make: 'Fabrikam',
    model: 'FG-100',
    ip: '10.40.99.1',
    units: 1,
    details: { portCount: 8, lanSubnets: '10.40.10.0/24, 10.40.50.0/24', vlans: '10, 30, 50, 99' },
  });
  await fitting(api, tr, 'blank_panel', 'Blank 1U', 1);
  const ups = await device(api, r, {
    type: 'ups',
    name: 'UPS-LIBRARY',
    make: 'Wingtip',
    model: 'WP-1500R',
    units: 2,
    fullDepth: true,
    details: { va: 1500, outlets: 8, runtimeMinutes: 25 },
  });
  await feed(api, libraryClient, ups, 1, core);
  await feed(api, libraryClient, ups, 2, gateway);

  const ap = (name: string, ip: string, where: string): DeviceSpec => ({
    type: 'access_point',
    name,
    make: 'Litware',
    model: 'LW-AP6 Pro',
    ip,
    details: apDetails([publicWifi, staffWifi], where),
  });
  const endpoints: (readonly [string, string, number])[] = [
    [
      readingRoom,
      await device(
        api,
        `/api/rooms/${readingRoom}`,
        ap('AP-READING', '10.40.99.31', 'Center aisle'),
      ),
      130,
    ],
    [
      children,
      await device(api, `/api/rooms/${children}`, ap('AP-CHILDREN', '10.40.99.32', 'Story rug')),
      110,
    ],
    [
      lab,
      await device(api, `/api/rooms/${lab}`, ap('AP-LAB', '10.40.99.33', 'Back of the lab')),
      60,
    ],
    [
      circulation,
      await device(
        api,
        `/api/rooms/${circulation}`,
        cameraSpec('CAM-CIRCULATION', '10.40.30.11', ''),
      ),
      90,
    ],
    [
      circulation,
      await device(api, `/api/rooms/${circulation}`, {
        type: 'computer',
        name: 'KIOSK-SELFCHECK',
        make: 'Northwind',
        model: 'NW-Kiosk 2',
        ip: '10.40.10.60',
        details: {
          formFactor: 'All-in-one',
          hostname: 'MH-KIOSK',
          os: 'Kiosk OS',
          assignedTo: 'Self-checkout',
          connection: 'Wired',
        },
      }),
      88,
    ],
    [
      circulation,
      await device(api, `/api/rooms/${circulation}`, {
        type: 'printer',
        name: 'PRN-RECEIPT',
        make: 'Fabrikam',
        model: 'FR-80 Receipt',
        ip: '10.40.10.41',
        details: {
          printerKind: 'Receipt',
          color: false,
          connection: 'Wired',
          queueName: 'Circ-Receipt',
        },
      }),
      86,
    ],
    [
      workroom,
      await device(api, `/api/rooms/${workroom}`, {
        type: 'printer',
        name: 'PRN-STAFF',
        make: 'Fabrikam',
        model: 'FX-3100',
        ip: '10.40.10.40',
        details: {
          printerKind: 'Laser',
          color: false,
          connection: 'Wired',
          queueName: 'Staff-Laser',
        },
      }),
      40,
    ],
  ];
  for (let index = 1; index <= 6; index += 1) {
    const host = String(index);
    endpoints.push([
      lab,
      await device(
        api,
        `/api/rooms/${lab}`,
        workstationSpec(
          `PUB-${host.padStart(2, '0')}`,
          `MH-PUB${host}`,
          `10.40.50.${String(20 + index)}`,
          'Public',
        ),
      ),
      55 + index * 4,
    ]);
  }
  for (const [index, [roomId, to, feet]] of endpoints.entries()) {
    const port = index + 1;
    const dropId = await run(api, roomId, {
      label: `Library run ${String(port)}`,
      panel,
      port,
      to,
      feet,
    });
    await reading(api, dropId, feet, 'pass', 200);
    await patch(api, libraryClient, { item: core, port }, { item: panel, port });
  }
  await patch(
    api,
    libraryClient,
    { item: core, port: 48 },
    { item: gateway, port: 2 },
    { color: 'red' },
  );

  const markerSpots: readonly (readonly [number, number])[] = [
    [880, 380],
    [320, 700],
    [1360, 200],
    [140, 140],
    [300, 300],
    [480, 300],
  ];
  await drawFloor(
    api,
    await addFloor(api, library, 'Main floor', 0),
    LIBRARY_FEET_ACROSS,
    [
      { room: circulation, box: [80, 80, 560, 440] },
      { room: children, box: [80, 440, 560, 1000] },
      { room: readingRoom, box: [560, 80, 1200, 700] },
      { room: lab, box: [1200, 80, 1520, 560] },
      { room: telecom, box: [1200, 560, 1520, 760] },
      { room: workroom, box: [560, 700, 1200, 1000] },
    ],
    markerSpots.map((at, index): PlanMarker => ({
      marker: index < 3 ? 'ap' : index === 3 ? 'camera' : 'device',
      item: endpoints[index]?.[1] ?? '',
      at,
    })),
    'Book drop camera planned for spring.',
  );

  // A spare AP loaded in the van, and an old switch taken out of service.
  const spare = await device(api, `/api/rooms/${telecom}`, {
    ...ap('AP-SPARE-01', '', 'In the van, boxed'),
    status: 'spare',
  });
  await api.call('POST', `/api/items/${spare}/stock`, { stockPlaceId: van });
  const retired = await device(api, `/api/rooms/${workroom}`, {
    type: 'switch',
    name: 'Old 8-port switch',
    make: 'Contoso',
    model: 'CS-8',
    details: { portCount: 8 },
  });
  await api.call('DELETE', `/api/items/${retired}`);

  await photo(api, page, `rooms/${telecom}`, 'closet', 'Telecom room backboard', 260, ['before']);
  await note(
    api,
    `properties/${library}`,
    'Public PCs re-image every night at 02:00; do not power them off.',
  );
  await checklist(api, library, 'Annual service', 'annual_service', 5);
  return { client: libraryClient, library, telecom, tr };
}

// --- The account: people, presets, stock, branding ---------------------------

interface Account {
  readonly preset: string;
  readonly van: string;
}

async function buildAccount(api: Api): Promise<Account> {
  // The signed-in owner is the developer's own e2e login; in this database it
  // goes by a made-up name, which is what the header, notes, and history show.
  await api.call('PATCH', '/api/users/me', {
    displayName: 'Jordan Ellis',
    title: 'Lead technician',
    phone: '555-0100',
    email: 'jordan.ellis@example.com',
    currentPassword: e2eCredentials().password,
  });
  await api.call('PUT', '/api/report-settings', {
    company: 'Harborline Low Voltage (demo)',
    cover: 'Network and cabling documentation',
    footer: 'Prepared by Harborline Low Voltage · support@example.com · 555-0199',
  });
  const preset = await api.create('/api/presets', 'preset', {
    name: '48-port PoE switch — Contoso CS-48P',
    type: 'switch',
    make: 'Contoso',
    model: 'CS-48P',
    units: 1,
    details: { portCount: 48, poe: true, poeBudgetWatts: 740, managed: true },
    extras: [],
  });
  await api.create('/api/presets', 'preset', {
    name: 'Ceiling AP — Litware LW-AP6 Pro',
    type: 'access_point',
    make: 'Litware',
    model: 'LW-AP6 Pro',
    units: null,
    details: { radios: RADIOS, poe: true, antennaType: 'Internal' },
    extras: [],
  });
  await api.create('/api/presets', 'preset', {
    name: 'Dome camera — Proseware PD-4MP',
    type: 'camera',
    make: 'Proseware',
    model: 'PD-4MP Dome',
    units: null,
    details: { resolution: '4 MP', poe: true, fieldOfView: '103°' },
    extras: [],
  });
  await api.create('/api/stock-places', 'place', {
    name: 'Main warehouse',
    kind: 'warehouse',
    notes: 'Shelving bay 3 holds cable and keystones.',
  });
  const van = await api.create('/api/stock-places', 'place', {
    name: 'Van 2',
    kind: 'van',
    notes: 'Restocked on Mondays.',
  });
  for (const person of [
    { username: 'alex.moreno', email: 'alex.moreno@example.com', role: 'user' },
    { username: 'sam.okafor', email: 'sam.okafor@example.com', role: 'admin' },
  ]) {
    await api.call('POST', '/api/users', {
      ...person,
      password: randomBytes(PASSWORD_BYTES).toString('base64url'),
      mustChangePassword: true,
      clientScope: null,
    });
  }
  return { preset, van };
}

/**
 * Sign in, check that this is an empty local database, build the estate,
 * and record its ids beside the database for the screenshot spec.
 */
export async function buildDemoEstate(page: Page, baseUrl: string): Promise<DemoEstate> {
  assertLocalBase(baseUrl);
  await signIn(page);
  const api = new Api(page);
  const { clients } = z.parse(clientListSchema, await api.call('GET', '/api/clients'));
  if (clients.length > 0) {
    throw new Error(
      `Refusing to build the demo estate: this database already has ${String(clients.length)} client(s). ` +
        'Delete the docs state directory (.wrangler/docs-state) and run `npm run docs:seed` again.',
    );
  }
  const account = await buildAccount(api);
  const dental = await buildDentalGroup(api, page);
  const studio = await buildStudio(api, page);
  const library = await buildLibrary(api, page, account.van);
  const portal = {
    username: 'brightwater.portal',
    password: randomBytes(PASSWORD_BYTES).toString('base64url'),
  };
  await api.call('POST', '/api/users', {
    username: portal.username,
    email: 'portal@example.com',
    role: 'client',
    password: portal.password,
    mustChangePassword: false,
    clientScope: dental.client,
  });
  const estate: DemoEstate = {
    clients: { dental: dental.client, studio: studio.client, library: library.client },
    properties: {
      clinic: dental.clinic,
      office: dental.office,
      studio: studio.studio,
      library: library.library,
    },
    rooms: {
      serverRoom: dental.serverRoom,
      reception: dental.reception,
      conference: studio.conference,
    },
    racks: {
      clinicMdf: dental.mdf,
      studioIdf: studio.idf,
      studioIdfB: studio.idfB,
      libraryTr: library.tr,
    },
    items: {
      coreSwitch: dental.coreSwitch,
      panel: dental.panel,
      firewall: dental.firewall,
      receptionAp: dental.receptionAp,
      lotCamera: dental.lotCamera,
    },
    drops: { passing: dental.passing, failing: dental.failing },
    vlan: dental.staffVlan,
    checklist: dental.checklist,
    workOrder: dental.workOrder,
    article: dental.article,
    preset: account.preset,
    sharePath: dental.sharePath,
    portal,
  };
  writeFileSync(estateFile(), `${JSON.stringify(estate, null, 2)}\n`);
  return estate;
}
