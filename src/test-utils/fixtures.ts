// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BACKUP_MAX_OBJECTS,
  DEFAULT_ORGANIZATION_ID,
  FILES_ZIP_MAX_BYTES,
  ORGANIZATION_DELETION_WAIT_DAYS,
} from '../../shared/constants.ts';
import { planMatrix } from '../../shared/plan-matrix.ts';
import { BLANK_LINK_DETAILS } from '../../shared/schemas/connection.ts';
import {
  type Organization,
  type OrganizationBilling,
  type PlanCatalog,
  PLAN_FEATURES,
} from '../../shared/schemas/organization.ts';
import { PLAN_POLICY_FIXTURE, TIER_CONFIG_FIXTURE } from '../../shared/test-fixtures.ts';
import type { ReportSettings } from '../../shared/report-settings.ts';
import type { LocationCard } from '../../shared/schemas/annotations.ts';
import type { Attention } from '../../shared/schemas/attention.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Client } from '../../shared/schemas/client.ts';
import type { PathEntry } from '../../shared/schemas/common.ts';
import type { Connection } from '../../shared/schemas/connection.ts';
import type { DigestSettings } from '../../shared/schemas/digest.ts';
import type { ItemInput, Item } from '../../shared/schemas/item.ts';
import type { Overview } from '../../shared/schemas/overview.ts';
import type { Photo } from '../../shared/schemas/photo.ts';
import type { PowerFeed } from '../../shared/schemas/power.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { Rack } from '../../shared/schemas/rack.ts';
import type {
  ClientListEntry,
  ClientTree,
  PropertyTree,
  RoomTree,
} from '../../shared/schemas/responses.ts';
import type { Room } from '../../shared/schemas/room.ts';
import type { FirstRun } from '../../shared/schemas/starter.ts';
import type { User } from '../../shared/schemas/user.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';
import type { Wlan } from '../../shared/schemas/wlan.ts';
import type { FormMutation } from '../components/form/use-submit.ts';
import type { FakeHandler } from './fake-api.ts';

// Sample entities for component tests. Ids are fixed UUIDs so tests can
// assert on links; every shape matches the shared schemas exactly, because
// the API client validates responses before rendering.

const AT = '2026-09-02T00:00:00.000Z';

export const IDS = {
  owner: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  connection: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  client: '11111111-1111-4111-8111-111111111111',
  property: '22222222-2222-4222-8222-222222222222',
  room: '33333333-3333-4333-8333-333333333333',
  subRoom: '44444444-4444-4444-8444-444444444444',
  rack: '55555555-5555-4555-8555-555555555555',
  switchItem: '66666666-6666-4666-8666-666666666666',
  panel: '77777777-7777-4777-8777-777777777777',
  ap: '88888888-8888-4888-8888-888888888888',
  drop: '99999999-9999-4999-8999-999999999999',
  photo: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  archivedPhoto: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  ups: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  powerFeed: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  vlanStaff: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a',
  vlanCameras: '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b',
  wlan: '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d',
} as const;

export const client: Client = {
  identifier: '',
  id: IDS.client,
  name: 'Acme Dental',
  createdAt: AT,
  updatedAt: AT,
};

/**
 * An estate of `count` clients, in the order the API sends them (by name): each
 * named and identified for the place it holds in the list, and carrying as many
 * devices as that place, so a test can say which page a client is on and a sort
 * by devices reverses the whole set. For the lists that page a large estate:
 * the dashboard's table, its cards, and the rail.
 */
export function manyClients(count: number): ClientListEntry[] {
  return Array.from({ length: count }, (_, index) => {
    const place = String(index).padStart(2, '0');
    return {
      ...client,
      id: `${IDS.client.slice(0, IDS.client.length - place.length)}${place}`,
      name: `Client ${place}`,
      identifier: `C-${place}`,
      summary: { properties: 1, residential: 0, rooms: 1, items: index, drops: 0 },
    };
  });
}

export const property: Property = {
  identifier: '',
  id: IDS.property,
  clientId: IDS.client,
  kind: 'business',
  latitude: null,
  longitude: null,
  placedAt: null,
  name: 'Clinic',
  addressLine1: '1 Main St',
  addressLine2: '',
  city: 'Springfield',
  region: 'OR',
  postalCode: '97477',
  parking: '',
  entry: '',
  hours: '',
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

export const room: Room = {
  identifier: '',
  id: IDS.room,
  propertyId: IDS.property,
  parentRoomId: null,
  name: 'Server closet',
  spaceType: 'interior',
  floorId: null,
  floor: '1',
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

export const subRoom: Room = {
  ...room,
  id: IDS.subRoom,
  parentRoomId: IDS.room,
  name: 'Under the desk',
  floor: '',
};

export const rack: Rack = {
  identifier: '',
  id: IDS.rack,
  roomId: IDS.room,
  name: 'Rack 1',
  depth: '18 in',
  mountType: 'Wall',
  kind: '',
  role: '',
  units: null,
  numbering: 'bottom',
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

const itemBase = {
  parentItemId: null,
  portParentItemId: null,
  portParentPort: null,
  units: null,
  face: 'front' as const,
  fullDepth: false,
  make: '',
  model: '',
  serial: '',
  ipAddress: '',
  macAddress: '',
  extraMacs: [],
  firmware: '',
  locationNote: '',
  status: 'installed' as const,
  purchasedOn: null,
  installedOn: null,
  warrantyEnds: null,
  supportEnds: null,
  supplier: '',
  orderRef: '',
  operationStart: null,
  decommissionedOn: null,
  costCents: null,
  poNumber: '',
  supplierContactId: null,
  stockPlaceId: null,
  extras: [],
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

export const switchItem: Item = {
  identifier: '',
  ...itemBase,
  id: IDS.switchItem,
  roomId: null,
  rackId: IDS.rack,
  type: 'switch',
  name: 'Core switch',
  make: 'Ubiquiti',
  ipAddress: '10.0.0.2',
  details: {
    portCount: 24,
    poe: true,
    managed: true,
    ports: [{ number: 1, label: 'AP Lobby', vlan: '10', connectedTo: 'AP-1', poe: true }],
  },
  extras: [{ key: 'Warranty', value: '2028' }],
};

export const panel: Item = {
  identifier: '',
  ...itemBase,
  id: IDS.panel,
  roomId: null,
  rackId: IDS.rack,
  type: 'patch_panel',
  name: 'Panel A',
  details: { portCount: 24 },
  sortOrder: 1,
};

export const ap: Item = {
  identifier: '',
  ...itemBase,
  id: IDS.ap,
  roomId: IDS.subRoom,
  rackId: null,
  type: 'access_point',
  name: 'AP Lobby',
  // The WLANs it broadcasts are ids from the client's table.
  details: { ssids: [IDS.wlan] },
};

/** The fixture client's one WLAN, broadcast by the access point above. */
export const wlan: Wlan = {
  id: IDS.wlan,
  clientId: IDS.client,
  ssid: 'Acme',
  band: '',
  security: '',
  vlanId: null,
  hidden: false,
  notes: '',
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

/** A four-outlet UPS in the rack; the power tests place it in their own tree. */
export const UPS_OUTLETS = 4;

export const ups: Item = {
  identifier: '',
  ...itemBase,
  id: IDS.ups,
  roomId: null,
  rackId: IDS.rack,
  type: 'ups',
  name: 'UPS 1',
  details: { outlets: UPS_OUTLETS, va: 1500 },
  sortOrder: 2,
};

/** UPS 1 outlet 1 powers the core switch. */
export const powerFeed: PowerFeed = {
  id: IDS.powerFeed,
  clientId: IDS.client,
  sourceItemId: IDS.ups,
  outlet: 1,
  fedItemId: IDS.switchItem,
  createdAt: AT,
};

export const drop: CableDrop = {
  identifier: '',
  id: IDS.drop,
  roomId: IDS.subRoom,
  cableId: 'CBL-0001',
  label: 'D-01',
  lengthValue: 75,
  lengthUnit: 'ft',
  cableType: 'cat6',
  terminationType: 'rj45_keystone',
  fromLocationText: 'Port 1',
  fromNode: { type: 'item', id: IDS.panel, port: null },
  toNode: null,
  color: null,
  status: 'active',
  testedOn: null,
  testResult: '',
  measuredLength: null,
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

/** Core switch port 1 patched to Panel A port 12, inside the rack. */
export const connection: Connection = {
  id: IDS.connection,
  clientId: IDS.client,
  a: { itemId: IDS.switchItem, port: 1 },
  b: { itemId: IDS.panel, port: 12 },
  medium: 'cable',
  fiberMode: null,
  termination: 'rj45',
  dropId: null,
  ...BLANK_LINK_DETAILS,
  notes: '',
  createdAt: switchItem.createdAt,
  updatedAt: switchItem.updatedAt,
};

/** The cells a VLAN row leaves blank until someone records them. */
const BLANK_VLAN = {
  subnet: '',
  gateway: '',
  purpose: '',
  notes: '',
  subnet6: '',
  gateway6: '',
  dhcpStart: '',
  dhcpEnd: '',
} as const;

/** The fixture property's VLAN table: VLAN 10 is the tag its switch port carries. */
export const vlans: Vlan[] = [
  {
    id: IDS.vlanStaff,
    clientId: IDS.client,
    propertyId: IDS.property,
    tag: 10,
    name: 'Staff',
    ...BLANK_VLAN,
    subnet: '10.0.10.0/24',
    gateway: '10.0.10.1',
    purpose: 'Desks and printers',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  },
  {
    id: IDS.vlanCameras,
    clientId: IDS.client,
    propertyId: IDS.property,
    tag: 20,
    name: 'Cameras',
    ...BLANK_VLAN,
    sortOrder: 1,
    createdAt: AT,
    updatedAt: AT,
  },
];

export const clientPath: PathEntry[] = [{ type: 'client', id: IDS.client, name: client.name }];
export const propertyPath: PathEntry[] = [
  ...clientPath,
  { type: 'property', id: IDS.property, name: property.name },
];
export const roomPath: PathEntry[] = [
  ...propertyPath,
  { type: 'room', id: IDS.room, name: room.name },
];
export const subRoomPath: PathEntry[] = [
  ...roomPath,
  { type: 'room', id: IDS.subRoom, name: subRoom.name },
];
export const rackPath: PathEntry[] = [...roomPath, { type: 'rack', id: IDS.rack, name: rack.name }];

/** A current photo of the server closet. */
export const photo: Photo = {
  id: IDS.photo,
  nodeType: 'room',
  nodeId: IDS.room,
  contentType: 'image/jpeg',
  sizeBytes: 1234,
  width: 2048,
  height: 1536,
  caption: 'Front of rack',
  takenAt: '2026-09-01T09:15:00.000Z',
  tags: ['rack front'],
  point: { latitude: 37.77493, longitude: -122.41942, accuracyMeters: 12 },
  createdAt: AT,
  archivedAt: null,
  archivedBy: null,
  archivedByUsername: '',
  archivedByDisplayName: '',
  archiveReason: '',
  nodeName: '',
  path: [],
};

export const ARCHIVED_AT = '2026-09-04T10:30:00.000Z';

/** The same closet's photo once archived, with the record the Worker wrote. */
export const archivedPhoto: Photo = {
  ...photo,
  id: IDS.archivedPhoto,
  caption: 'Old panel',
  archivedAt: ARCHIVED_AT,
  archivedBy: IDS.owner,
  archivedByUsername: 'randy',
  archivedByDisplayName: '',
  archiveReason: 'Panel replaced',
  nodeName: room.name,
  path: roomPath,
};

export const tree: ClientTree = {
  client,
  properties: [
    {
      property,
      rooms: [
        {
          room,
          rooms: [{ room: subRoom, rooms: [], racks: [], items: [ap], drops: [drop] }],
          racks: [{ rack, items: [switchItem, panel] }],
          items: [],
          drops: [],
        },
      ],
    },
  ],
};

/** The fixture property, its closet, and the sub-room under the desk. */
export function fixtureRooms(): { property: PropertyTree; closet: RoomTree; desk: RoomTree } {
  const first = tree.properties[0];
  if (first === undefined) {
    throw new Error('fixture tree has no property');
  }
  const closet = first.rooms[0];
  if (closet === undefined) {
    throw new Error('fixture tree has no closet');
  }
  const desk = closet.rooms[0];
  if (desk === undefined) {
    throw new Error('fixture closet has no sub-room');
  }
  return { property: first, closet, desk };
}

/** The fixture client with its closet's rack holding `items` (in place of the switch and panel alone). */
export function treeWithRackItems(items: Item[]): ClientTree {
  const { property, closet } = fixtureRooms();
  return {
    ...tree,
    properties: [{ ...property, rooms: [{ ...closet, racks: [{ rack, items }] }] }],
  };
}

export const emptyCounts = {
  properties: 0,
  rooms: 0,
  racks: 0,
  items: 0,
  drops: 0,
  photos: 0,
  checklists: 0,
};

/** The owner's own account, as /api/users and /api/users/me answer for it. */
export const ownerUser: User = {
  id: IDS.owner,
  username: 'randy',
  email: '',
  role: 'owner',
  mustChangePassword: false,
  mfaEnabled: false,
  displayName: '',
  title: '',
  phone: '',
  avatarUpdatedAt: null,
  clientScope: null,
  revealGranted: false,
  createdAt: AT,
  updatedAt: AT,
};

/** A signed-in session with no clients yet. */
/** The owner, signed in, as /api/auth/session reports it. */
export const signedInSession = {
  authenticated: true,
  userId: IDS.owner,
  username: 'randy',
  role: 'owner' as const,
  clientScope: null,
  email: '',
  mail: false,
};

/** The two seats short of managing the organization: a user, and an admin limited to one client. */
export const nonManagerSessions = [
  { account: 'user', session: { ...signedInSession, role: 'user' as const } },
  {
    account: 'one-client admin',
    session: { ...signedInSession, role: 'admin' as const, clientScope: IDS.client },
  },
];

/** The dashboard's figures for a map with nothing in it yet. */
export const emptyOverview: Overview = {
  clients: 0,
  business: 0,
  residential: 0,
  rooms: 0,
  racks: 0,
  items: 0,
  drops: 0,
  spareDrops: 0,
  links: 0,
  photos: 0,
  itemsByType: [],
  dropsByCable: [],
  cableFeet: 0,
  cableMeters: 0,
  dropsWithoutLength: 0,
  switchPorts: { capacity: 0, used: 0 },
  rackUnits: { capacity: 0, used: 0 },
  poeWatts: { capacity: 0, used: 0 },
  activity: [],
  gaps: {
    devicesWithoutIp: 0,
    warrantyEndingSoon: 0,
    pastSupportEnd: 0,
    dropsWithoutFarEnd: 0,
    propertiesWithoutAddress: 0,
    propertiesUnplaced: 0,
    dropsNeverTested: 0,
    dropsFailedTest: 0,
    dropsMarginalTest: 0,
    duplicateIps: 0,
    devicesOutOfSubnet: 0,
    portsOnUnknownVlans: 0,
    recordsExpiringSoon: 0,
    recordsExpired: 0,
    portsFree: 0,
    portsLandedNotLinked: 0,
    portsNeverUsed: 0,
    runsOverLength: 0,
    pathwaysOverCapacity: 0,
    powerOverCapacity: 0,
    articlesReviewOverdue: 0,
    openDeficiencies: 0,
    dangerFlags: 0,
    devicesNotVerified: 0,
    checklistsOverdue: 0,
    backupsFailed: 0,
  },
};

/** The dashboard's figures for a small, busy map. */
export const overview: Overview = {
  clients: 2,
  business: 2,
  residential: 1,
  rooms: 7,
  racks: 2,
  items: 31,
  drops: 12,
  spareDrops: 2,
  links: 9,
  photos: 4,
  itemsByType: [
    { type: 'camera', count: 12 },
    { type: 'access_point', count: 6 },
    { type: 'switch', count: 4 },
    { type: 'patch_panel', count: 3 },
    { type: 'router', count: 2 },
    { type: 'computer', count: 2 },
    { type: 'modem_ont', count: 1 },
    { type: 'ups', count: 1 },
  ],
  dropsByCable: [
    { cableType: 'cat6', count: 9 },
    { cableType: 'fiber_os2', count: 3 },
  ],
  cableFeet: 640,
  cableMeters: 0,
  dropsWithoutLength: 3,
  switchPorts: { capacity: 72, used: 37 },
  rackUnits: { capacity: 42, used: 12 },
  poeWatts: { capacity: 740, used: 185 },
  activity: [
    { slot: '2026-09-01T12:00', changes: 4 },
    { slot: '2026-09-02T12:30', changes: 9 },
  ],
  gaps: {
    devicesWithoutIp: 5,
    warrantyEndingSoon: 2,
    pastSupportEnd: 0,
    dropsWithoutFarEnd: 1,
    propertiesWithoutAddress: 0,
    propertiesUnplaced: 1,
    dropsNeverTested: 2,
    dropsFailedTest: 1,
    dropsMarginalTest: 0,
    duplicateIps: 2,
    devicesOutOfSubnet: 0,
    portsOnUnknownVlans: 1,
    recordsExpiringSoon: 1,
    recordsExpired: 1,
    portsFree: 0,
    portsLandedNotLinked: 0,
    portsNeverUsed: 0,
    runsOverLength: 0,
    pathwaysOverCapacity: 0,
    powerOverCapacity: 0,
    articlesReviewOverdue: 0,
    openDeficiencies: 0,
    dangerFlags: 0,
    devicesNotVerified: 0,
    checklistsOverdue: 0,
    backupsFailed: 0,
  },
};

const NO_GAPS = { rows: [], total: 0 };

/** Nothing behind any "Needs attention" count. */
export const emptyAttention: Attention = {
  devicesWithoutIp: NO_GAPS,
  warrantyEndingSoon: NO_GAPS,
  pastSupportEnd: NO_GAPS,
  dropsWithoutFarEnd: NO_GAPS,
  dropsWithoutLength: NO_GAPS,
  propertiesWithoutAddress: NO_GAPS,
  propertiesUnplaced: NO_GAPS,
  dropsNeverTested: NO_GAPS,
  dropsFailedTest: NO_GAPS,
  dropsMarginalTest: NO_GAPS,
  duplicateIps: NO_GAPS,
  devicesOutOfSubnet: NO_GAPS,
  portsOnUnknownVlans: NO_GAPS,
  recordsExpiringSoon: NO_GAPS,
  recordsExpired: NO_GAPS,
  portsFree: NO_GAPS,
  portsLandedNotLinked: NO_GAPS,
  portsNeverUsed: NO_GAPS,
  runsOverLength: NO_GAPS,
  pathwaysOverCapacity: NO_GAPS,
  powerOverCapacity: NO_GAPS,
  articlesReviewOverdue: NO_GAPS,
  openDeficiencies: NO_GAPS,
  dangerFlags: NO_GAPS,
  devicesNotVerified: NO_GAPS,
  checklistsOverdue: NO_GAPS,
  backupsFailed: NO_GAPS,
};

const acmePath = [
  { type: 'client' as const, id: IDS.client, name: 'Acme Dental' },
  { type: 'property' as const, id: IDS.property, name: 'Main Clinic' },
];

/** A few nodes behind the counts: an unaddressed AP, a run twice, and the clinic itself. */
export const attention: Attention = {
  devicesWithoutIp: {
    rows: [
      {
        type: 'item',
        id: IDS.ap,
        name: 'Lobby AP',
        detail: 'Access point',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 5,
  },
  warrantyEndingSoon: {
    rows: [
      {
        type: 'item',
        id: IDS.switchItem,
        name: 'Core switch',
        detail: 'Switch · warranty ends 2026-10-01',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 2,
  },
  pastSupportEnd: NO_GAPS,
  dropsWithoutFarEnd: {
    rows: [
      {
        type: 'drop',
        id: IDS.drop,
        name: 'D-07',
        detail: 'Cat6',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 1,
  },
  dropsWithoutLength: {
    rows: [
      {
        type: 'drop',
        id: IDS.drop,
        name: 'D-07',
        detail: 'Cat6',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 1,
  },
  duplicateIps: {
    rows: [
      {
        type: 'item',
        id: IDS.switchItem,
        name: 'Core switch',
        detail: 'Switch · 10.0.0.2 also on Lobby AP',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 2,
  },
  devicesOutOfSubnet: NO_GAPS,
  portsOnUnknownVlans: {
    rows: [
      {
        type: 'item',
        id: IDS.switchItem,
        name: 'Core switch',
        detail: 'Switch · VLAN 30 on port 4, not in the table',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 1,
  },
  propertiesWithoutAddress: NO_GAPS,
  propertiesUnplaced: {
    rows: [
      {
        type: 'property',
        id: IDS.property,
        name: 'Main Clinic',
        detail: '1 Nowhere St, Springfield, OR',
        path: acmePath.slice(0, 1),
      },
    ],
    total: 1,
  },
  dropsNeverTested: {
    rows: [
      {
        type: 'drop',
        id: IDS.drop,
        name: 'D-07',
        detail: 'Cat6',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 2,
  },
  dropsFailedTest: NO_GAPS,
  dropsMarginalTest: NO_GAPS,
  recordsExpiringSoon: {
    rows: [
      {
        type: 'client',
        id: IDS.client,
        name: 'wildcard.acme.example',
        detail: 'SSL certificate · expires 2026-11-01',
        path: acmePath.slice(0, 1),
      },
    ],
    total: 1,
  },
  recordsExpired: {
    rows: [
      {
        type: 'client',
        id: IDS.client,
        name: 'acme.example',
        detail: 'Domain · expired 2026-08-01',
        path: acmePath.slice(0, 1),
      },
    ],
    total: 1,
  },
  portsFree: NO_GAPS,
  portsLandedNotLinked: NO_GAPS,
  portsNeverUsed: NO_GAPS,
  runsOverLength: {
    rows: [
      {
        type: 'drop',
        id: IDS.drop,
        name: 'D-07',
        detail: 'Cat6, 130 m · over 100 m',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 1,
  },
  pathwaysOverCapacity: NO_GAPS,
  powerOverCapacity: NO_GAPS,
  articlesReviewOverdue: NO_GAPS,
  openDeficiencies: {
    rows: [
      {
        type: 'item',
        id: IDS.switchItem,
        name: 'Core switch',
        detail: 'Switch · Fan noisy under load · 2026-09-01 · Sam',
        path: [...acmePath, { type: 'room', id: IDS.room, name: 'Server room' }],
      },
    ],
    total: 1,
  },
  dangerFlags: NO_GAPS,
  devicesNotVerified: NO_GAPS,
  checklistsOverdue: NO_GAPS,
  backupsFailed: NO_GAPS,
};

/** The expiry digest's setting as an account that never opted in, on a deployment with mail. */
export const digestOff: DigestSettings = {
  frequency: 'off',
  mail: true,
  email: '',
  lastSentAt: null,
  lastCount: 0,
};

/**
 * The guided path with every step done and no sample client, so a page that
 * shows it draws nothing unless a test says otherwise.
 */
export const firstRunDone: FirstRun = {
  sample: null,
  steps: { client: true, property: true, devices: true, runs: true, shared: true },
  clientId: IDS.client,
  propertyId: IDS.property,
};

export function signedInEmptyRoutes() {
  return {
    ...emptyHistoryRoutes(),
    ...emptyAnnotationRoutes(),
    'GET /api/auth/session': { status: 200, body: signedInSession },
    'GET /api/clients': { status: 200, body: { clients: [] } },
    'GET /api/overview': { status: 200, body: emptyOverview },
    'GET /api/users/me/digest': { status: 200, body: digestOff },
    'GET /api/first-run': { status: 200, body: firstRunDone },
    // The person's one organization, and its plan: the installation's own, with
    // no tier and no cap.
    'GET /api/users/me/organizations': {
      status: 200,
      body: {
        organizations: [
          {
            organizationId: DEFAULT_ORGANIZATION_ID,
            name: 'Default organization',
            role: 'owner',
            current: true,
          },
        ],
      },
    },
    'GET /api/organization': { status: 200, body: { organization: organizationFixture() } },
    'GET /api/organization/keys': {
      status: 200,
      body: {
        available: true,
        configured: true,
        version: 1,
        rotatedAt: AT,
        rotating: false,
        shreddedAt: null,
      },
    },
    'GET /api/organization/export': {
      status: 200,
      body: {
        tables: 48,
        rows: 0,
        files: 0,
        fileBytes: 0,
        maxFiles: BACKUP_MAX_OBJECTS,
        maxBytes: FILES_ZIP_MAX_BYTES,
      },
    },
    'GET /api/organization/deletion': {
      status: 200,
      body: {
        state: 'none',
        requestedAt: null,
        scheduledFor: null,
        requestedBy: null,
        reason: '',
        notifiedAt: null,
        canCancel: false,
        canDelete: false,
        waitDays: ORGANIZATION_DELETION_WAIT_DAYS,
      },
    },
    'GET /api/organization/support-grants': { status: 200, body: { grants: [] } },
  };
}

/** The billing state of an organization nobody bills: the installation's own, without Stripe. */
export const unbilledFixture: OrganizationBilling = {
  available: false,
  standing: 'unbilled',
  status: null,
  interval: null,
  paidSeats: null,
  paidFieldSeats: null,
  periodEnd: null,
  cancelAtPeriodEnd: false,
  graceEndsAt: null,
  keptUntil: null,
  offers: [],
  portal: false,
  subscriberNumber: null,
  founding: false,
  trialExtendsTo: null,
};

/** The plans and policies Billing shows (GET /api/organization/billing/plans), shaped as shipped. */
export const planCatalogFixture: PlanCatalog = {
  plans: planMatrix(TIER_CONFIG_FIXTURE),
  policy: PLAN_POLICY_FIXTURE,
};

/** No field seat in use and none to be had: a tier without them, or a fixture that says nothing of them. */
export const noFieldSeats = { used: 0, cap: 0, max: 0 };

/**
 * GET /api/organization's organization: the installation's own, with no tier,
 * no cap, and every feature, unless `overrides` says otherwise.
 */
export function organizationFixture(overrides: Partial<Organization> = {}): Organization {
  return {
    id: DEFAULT_ORGANIZATION_ID,
    name: 'Default organization',
    tier: null,
    trialEndsAt: null,
    seats: { used: 1, cap: null, max: null, field: { used: 0, cap: null, max: null } },
    features: [...PLAN_FEATURES],
    availableIn: {},
    limits: {
      storageBytes: null,
      storageUsedBytes: 0,
      recycleBinDays: 30,
      properties: { used: 1, cap: null },
      shareLinks: { used: 0, cap: null },
    },
    madeWithFooter: false,
    billing: unbilledFixture,
    terms: null,
    trustProviderMfa: false,
    ...overrides,
  };
}

const NO_HISTORY = { status: 200, body: { changes: [], truncated: false } };

/** An empty history for every fixture node, so pages render their History section. */
export function emptyHistoryRoutes() {
  const segments: Record<string, string> = {
    clients: IDS.client,
    properties: IDS.property,
    rooms: IDS.room,
    racks: IDS.rack,
    items: IDS.switchItem,
    drops: IDS.drop,
  };
  return {
    'GET /api/history': NO_HISTORY,
    ...Object.fromEntries(
      Object.entries(segments).map(([segment, id]) => [
        `GET /api/${segment}/${id}/history`,
        NO_HISTORY,
      ]),
    ),
    [`GET /api/rooms/${IDS.subRoom}/history`]: NO_HISTORY,
    [`GET /api/items/${IDS.panel}/history`]: NO_HISTORY,
    [`GET /api/items/${IDS.ap}/history`]: NO_HISTORY,
  };
}

/** Empty annotation reads for existing node fixtures; feature tests replace the exact endpoint. */
/** The answer the card view reads, with one card and nothing recorded on it per place named. */
export function locationCardsRoute(
  type: LocationCard['type'],
  places: readonly { readonly id: string; readonly name: string }[],
): Record<string, FakeHandler> {
  const locations: LocationCard[] = places.map(({ id, name }) => ({
    type,
    id,
    name,
    address: '',
    floors: 0,
    rooms: 0,
    devices: 0,
    hasNotes: false,
  }));
  return { 'GET /api/location-cards': { status: 200, body: { locations } } };
}

function emptyAnnotationRoutes(): Record<string, FakeHandler> {
  const routes: Record<string, FakeHandler> = {
    'GET /api/annotations': { status: 200, body: { nodes: [] } },
  };
  const nodes = [
    ['client', IDS.client],
    ['property', IDS.property],
    ['room', IDS.room],
    ['room', IDS.subRoom],
    ['rack', IDS.rack],
    ['item', IDS.switchItem],
    ['item', IDS.panel],
    ['item', IDS.ap],
    ['drop', IDS.drop],
  ] as const;
  for (const [type, id] of nodes) {
    const path = `GET /api/annotations/${type}/${id}`;
    routes[`${path}/tags`] = { status: 200, body: { tags: [] } };
    routes[`${path}/responsible`] = { status: 200, body: { responsible: null } };
    routes[`${path}/relationships`] = { status: 200, body: { relationships: [] } };
  }
  return routes;
}

/** The report settings before anyone touches them: no words, no logo, every section on. */
export const emptyReportSettings: ReportSettings = {
  company: '',
  cover: '',
  footer: '',
  logoUpdatedAt: null,
  sections: {},
};

/** Routes every page needs: a signed-in session and this client's tree. */
export function baseRoutes() {
  return {
    ...emptyHistoryRoutes(),
    ...emptyAnnotationRoutes(),
    'GET /api/auth/session': { status: 200, body: signedInSession },
    'GET /api/overview': { status: 200, body: emptyOverview },
    [`GET /api/clients/${IDS.client}/views`]: { status: 200, body: { views: [] } },
    // The property page's Share section, which only a manager's session asks for.
    [`GET /api/properties/${IDS.property}/shares`]: { status: 200, body: { shares: [] } },
    [`GET /api/properties/${IDS.property}/guests`]: { status: 200, body: { guests: [] } },
    [`GET /api/properties/${IDS.property}/snapshots`]: { status: 200, body: { snapshots: [] } },
    // The property page lists its checklists the way it lists its rooms, and
    // the property, device, and ports pages all read its VLAN table.
    [`GET /api/properties/${IDS.property}/checklists`]: { status: 200, body: { checklists: [] } },
    [`GET /api/properties/${IDS.property}/work-orders`]: { status: 200, body: { workOrders: [] } },
    [`GET /api/properties/${IDS.property}/dante-routes`]: { status: 200, body: { routes: [] } },
    // The property page's aside scores how documented it is.
    [`GET /api/properties/${IDS.property}/completeness`]: {
      status: 200,
      body: {
        completeness: {
          percent: 50,
          checks: [
            { key: 'address', done: 1, total: 1, missing: [] },
            { key: 'contacts', done: 0, total: 1, missing: [] },
          ],
        },
      },
    },
    // The client page lists its service requests beside its contacts.
    [`GET /api/clients/${IDS.client}/service-requests`]: {
      status: 200,
      body: { serviceRequests: [] },
    },
    // The report card reads the section defaults: blank branding, every section
    // on.
    'GET /api/report-settings': { status: 200, body: emptyReportSettings },
    // Every page that adds a device offers the saved presets and known makes.
    'GET /api/custom-types': { status: 200, body: { types: [] } },
    [`GET /api/properties/${IDS.property}/records`]: { status: 200, body: { records: [] } },
    'GET /api/presets': { status: 200, body: { presets: [] } },
    // The device page names the stock place a device is waiting in, so every
    // page that can reach one asks for the account's places.
    'GET /api/stock-places': { status: 200, body: { places: [], items: [] } },
    'GET /api/items/makes': { status: 200, body: { makes: [] } },
    [`GET /api/properties/${IDS.property}/vlans`]: { status: 200, body: { vlans: [] } },
    // The client page's own VLAN section lists every row of the client, and its
    // WLAN table is read wherever a wireless field is offered.
    [`GET /api/clients/${IDS.client}/vlans`]: { status: 200, body: { vlans: [] } },
    [`GET /api/clients/${IDS.client}/wlans`]: { status: 200, body: { wlans: [] } },
    [`GET /api/clients/${IDS.client}/tree`]: { status: 200, body: tree },
    [`GET /api/clients/${IDS.client}/connections`]: {
      status: 200,
      body: { connections: [connection] },
    },
    [`GET /api/clients/${IDS.client}/power`]: { status: 200, body: { feeds: [] } },
  };
}

/** A form mutation that records what it was given and reports success at once. */
export function fakeItemMutation(): FormMutation<ItemInput> & { readonly calls: ItemInput[] } {
  const calls: ItemInput[] = [];
  return {
    calls,
    isPending: false,
    mutate(variables, options) {
      calls.push(variables);
      options?.onSuccess?.();
    },
  };
}
