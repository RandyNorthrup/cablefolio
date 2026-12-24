// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import { EVERY_SECTION } from '../../shared/report-settings.ts';
import { FIXTURE_AT, itemFixture } from '../../shared/test-fixtures.ts';
import type { DanteRoute } from '../../shared/dante.ts';
import type { CableDrop } from '../../shared/schemas/cable-drop.ts';
import type { Contact } from '../../shared/schemas/contact.ts';
import type { CustomType } from '../../shared/schemas/custom-type.ts';
import type { Item } from '../../shared/schemas/item.ts';
import type { Note } from '../../shared/schemas/note.ts';
import type { ExpiringRecord } from '../../shared/schemas/record.ts';
import type { PropertyTree, RoomTree } from '../../shared/schemas/responses.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';
import type { WorkOrder, WorkOrderLineView } from '../../shared/schemas/work-order.ts';
import type { WorkOrderWithLines } from '../db/work-orders.ts';
import type { ReportInput, ReportPhoto } from './html.ts';

// The report fixture the HTML and Word tests share: one client with one
// property, a room with a rack, a switch and a panel in it, a sub-room, a
// drop, notes, contacts, a VLAN, files, a photo, and a link, with the
// characters each writer must escape.

export const AT = FIXTURE_AT;
export const IDS = {
  client: '00000000-0000-4000-8000-000000000001',
  property: '00000000-0000-4000-8000-000000000002',
  room: '00000000-0000-4000-8000-000000000003',
  subRoom: '00000000-0000-4000-8000-000000000004',
  rack: '00000000-0000-4000-8000-000000000005',
  switch: '00000000-0000-4000-8000-000000000006',
  panel: '00000000-0000-4000-8000-000000000007',
  ap: '00000000-0000-4000-8000-000000000008',
  drop: '00000000-0000-4000-8000-000000000009',
};
/** The client's one WLAN, which the access point below broadcasts. */
export const WLAN_ID = '00000000-0000-4000-8000-00000000000a';
/** The client's one ISP circuit. */
const CIRCUIT_ID = '00000000-0000-4000-8000-00000000000b';
export const DEEP_ROOMS = 8;
const CAMERA_VLAN = 20;

export function item(
  id: string,
  type: Item['type'],
  name: string,
  overrides: Partial<Item> = {},
): Item {
  return itemFixture(id, type, { rackId: IDS.rack, name, ...overrides });
}

/** A note by `author` (a display name, a bare username when lowercase, or nobody when ''). */
export function note(
  nodeId: string,
  nodeType: Note['nodeType'],
  body: string,
  author: string,
  createdAt = AT,
): Note {
  const imported = author === '';
  return {
    id: `${nodeId}-${String(body.length)}`,
    nodeType,
    nodeId,
    userId: imported ? null : IDS.client,
    username: imported ? '' : author.toLowerCase(),
    displayName: author === author.toLowerCase() ? '' : author,
    body,
    level: 'info',
    pinned: false,
    ticketRef: '',
    ticketUrl: '',
    createdAt,
  };
}

/** One Dante subscription with a flow and a note the team wrote about it. */
export const DANTE_ROUTE: DanteRoute = {
  id: 'd4d4d4d4-0000-4000-8000-000000000001',
  propertyId: IDS.property,
  txDevice: 'Stage box',
  txChannel: 'Out 1',
  rxDevice: 'Amp rack',
  rxChannel: 'In 1',
  sampleRate: '48 kHz',
  encoding: 'PCM 24',
  multicastFlow: '239.69.1.10',
  notes: 'Installer left the lock PIN at 1234',
  sortOrder: 0,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
};

/** One row of the fixture property's VLAN table. */
function vlan(tag: number, name: string, subnet: string, gateway: string, purpose: string): Vlan {
  return {
    id: `${IDS.property}-${String(tag)}`,
    clientId: IDS.client,
    propertyId: IDS.property,
    tag,
    name,
    subnet,
    gateway,
    purpose,
    notes: '',
    subnet6: '',
    gateway6: '',
    dhcpStart: '',
    dhcpEnd: '',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

function contact(
  nodeId: string,
  nodeType: Contact['nodeType'],
  name: string,
  role: string,
  preferred: boolean,
  phone = '',
  email = '',
): Contact {
  return {
    id: `${nodeId}-${name}`,
    nodeType,
    nodeId,
    name,
    role,
    phone,
    email,
    preferred,
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

export function room(id: string, name: string, children: Partial<RoomTree> = {}): RoomTree {
  return {
    room: {
      identifier: '',
      id,
      propertyId: IDS.property,
      parentRoomId: null,
      name,
      spaceType: 'interior',
      floorId: null,
      floor: '',
      sortOrder: 0,
      createdAt: AT,
      updatedAt: AT,
    },
    rooms: [],
    racks: [],
    items: [],
    drops: [],
    ...children,
  };
}

const portsKey = ITEM_TYPE_DEFINITIONS.switch.fields.find((field) => field.kind === 'ports')?.key;

/** The first entry of a fixture list, which the fixture is known to hold. */
export function first<T>(list: readonly T[], what: string): T {
  const [entry] = list;
  if (entry === undefined) {
    throw new Error(`fixture has no ${what}`);
  }
  return entry;
}

export function fixture(overrides: Partial<ReportInput> = {}): ReportInput {
  const drop: CableDrop = {
    identifier: '',
    id: IDS.drop,
    roomId: IDS.room,
    cableId: 'CBL-0001',
    label: 'Drop 1',
    lengthValue: 50,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: 'Above the desk',
    fromNode: { type: 'rack', id: IDS.rack, port: null },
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
  const property: PropertyTree = {
    property: {
      identifier: '',
      id: IDS.property,
      clientId: IDS.client,
      kind: 'business',
      latitude: null,
      longitude: null,
      placedAt: null,
      name: 'Clinic & Lab',
      addressLine1: '1 Main St',
      addressLine2: '',
      city: 'Springfield',
      region: 'OR',
      postalCode: '97477',
      parking: 'Lot behind the <lab>',
      entry: '',
      hours: 'Weekdays 8–5',
      sortOrder: 0,
      createdAt: AT,
      updatedAt: AT,
    },
    rooms: [
      room(IDS.room, '<script>alert(1)</script> closet', {
        room: {
          identifier: '',
          id: IDS.room,
          propertyId: IDS.property,
          parentRoomId: null,
          name: '<script>alert(1)</script> closet',
          spaceType: 'interior',
          floorId: null,
          floor: '2',
          sortOrder: 0,
          createdAt: AT,
          updatedAt: AT,
        },
        items: [
          item(IDS.ap, 'access_point', 'AP-1', {
            roomId: IDS.room,
            rackId: null,
            ipAddress: '10.0.0.5',
            // The mounting fields read as one line, so the fixture carries them
            // to prove the line rather than the raw keys.
            details: {
              ssids: [WLAN_ID],
              poe: true,
              mountLocation: 'Above the <desk>',
              mountHeight: 3,
              mountHeightUnit: 'm',
              antennaType: 'Omni',
              antennaOrientation: 'Down (ceiling)',
            },
            extras: [{ key: 'Mount', value: 'Ceiling <tile>' }],
          }),
        ],
        racks: [
          {
            rack: {
              identifier: '',
              id: IDS.rack,
              roomId: IDS.room,
              name: 'Rack A',
              depth: '18 in',
              mountType: 'Wall',
              kind: '',
              role: '',
              units: null,
              numbering: 'bottom' as const,
              sortOrder: 0,
              createdAt: AT,
              updatedAt: AT,
            },
            items: [
              item(IDS.panel, 'patch_panel', 'Panel'),
              item(IDS.switch, 'switch', 'Core switch', {
                details:
                  portsKey === undefined
                    ? {}
                    : {
                        [portsKey]: [
                          {
                            number: 1,
                            label: 'Uplink',
                            vlan: '10',
                            connectedTo: 'ISP',
                            poe: false,
                          },
                        ],
                      },
              }),
            ],
          },
        ],
        drops: [drop],
        rooms: [room(IDS.subRoom, 'Under the desk')],
      }),
    ],
  };
  const photo: ReportPhoto = {
    caption: 'Front "view"',
    takenAt: '2026-09-03T14:12:07.000Z',
    point: { latitude: 37.77493, longitude: -122.41942, accuracyMeters: 12 },
    dataUri: 'data:image/jpeg;base64,AAAA',
    width: 320,
    height: 240,
  };
  return {
    appName: 'Northwind Docs',
    title: 'Acme <Dental>',
    generatedAt: AT,
    audience: 'internal',
    banner: '',
    // The app's own report links to no gallery; only a share link has one.
    galleryHref: '',
    client: { identifier: '', id: IDS.client, name: 'Acme <Dental>', createdAt: AT, updatedAt: AT },
    properties: [property],
    photos: new Map([[IDS.room, [photo]]]),
    notes: new Map([
      [IDS.client, [note(IDS.client, 'client', 'Main & co', 'Randy')]],
      [
        IDS.room,
        [
          note(IDS.room, 'room', 'Key in "lockbox"', ''),
          note(IDS.room, 'room', 'Moved the key\nto the desk', 'sam', '2026-09-03T10:30:00.000Z'),
        ],
      ],
      [IDS.drop, [note(IDS.drop, 'drop', 'Blue jacket', 'Randy')]],
    ]),
    checklists: new Map(),
    contacts: new Map([
      [IDS.client, [contact(IDS.client, 'client', 'Dr <Ana> Ruiz', 'Owner', true)]],
      [
        IDS.property,
        [
          contact(IDS.property, 'property', 'Front desk', '', false, '555-0100'),
          contact(IDS.property, 'property', 'Sam Lee', 'Office manager', true, '', 'sam@x.test'),
        ],
      ],
    ]),
    wlans: [
      {
        id: WLAN_ID,
        clientId: IDS.client,
        ssid: 'Guest',
        band: '5 GHz',
        security: 'WPA2 Personal',
        vlanId: null,
        hidden: false,
        notes: '',
        sortOrder: 0,
        createdAt: AT,
        updatedAt: AT,
      },
    ],
    circuits: [
      {
        id: CIRCUIT_ID,
        clientId: IDS.client,
        provider: 'Quantum',
        reference: 'QF-2201',
        bandwidthDownMbps: 1000,
        bandwidthUpMbps: 1000,
        handoff: 'Single-mode fiber',
        aEnd: 'MDF',
        zEnd: 'Provider POP',
        supportPhone: '800-555-0100',
        accountNumber: '8841-2207',
        monthlyCostCents: null,
        contractStart: '',
        contractEnd: '2029-01-31',
        notes: '',
        sortOrder: 0,
        createdAt: AT,
        updatedAt: AT,
      },
    ],
    vlans: new Map([
      [IDS.property, [vlan(CAMERA_VLAN, 'Cameras <&>', '10.0.20.0/24', '10.0.20.1', 'NVR')]],
    ]),
    files: new Map([
      [
        IDS.switch,
        [
          { kind: 'manual', title: 'Switch <manual>', filename: 'core-switch.pdf' },
          { kind: 'config', title: '', filename: 'running-config.cfg' },
        ],
      ],
      [IDS.drop, [{ kind: 'test', title: '', filename: 'D-01 "cert".flw' }]],
    ]),
    plans: new Map(),
    floorPlans: new Map(),
    omittedPhotos: 0,
    topology: '',
    wiring: '',
    panelSchedule: [],
    branding: { company: '', cover: '', footer: '', logoDataUri: '' },
    sections: EVERY_SECTION,
    power: new Map(),
    nodeNames: new Map([[IDS.rack, 'Rack A']]),
    links: new Map([
      [
        IDS.switch,
        [
          {
            id: 'l1',
            medium: 'cable',
            mediumLabel: 'Ethernet cable',
            localPort: 1,
            otherId: IDS.panel,
            otherName: 'Panel',
            otherPort: 12,
            otherPlace: 'Rack A',
            dropLabel: null,
            detail: 'RJ45',
            label: 'PP1-12',
            cableTypeLabel: 'Cat6',
            color: 'blue',
            lengthText: '25 ft',
            overLength: false,
            shortCord: '',
            groupNote: '',
            statusLabel: '',
            status: 'connected',
            testText: '',
            notes: '',
          },
        ],
      ],
    ]),
    ...overrides,
  };
}

/** A work order on the fixture property with a line of each kind. */
export const WORK_ORDER_ID = '00000000-0000-4000-8000-00000000000c';
/** A record with a custom type on the fixture property. */
export const RECORD_ID = '00000000-0000-4000-8000-00000000000d';
export const CUSTOM_TYPE_ID = '00000000-0000-4000-8000-00000000000e';
const LINE_IDS = [
  '00000000-0000-4000-8000-000000000010',
  '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000012',
] as const;
const CHECKLIST_ID = '00000000-0000-4000-8000-000000000013';
const WORK_ORDER_LINE_TOTAL = 2;

function line(
  position: number,
  kind: WorkOrderLineView['kind'],
  subject: WorkOrderLineView['subject'],
  done: boolean,
  note = '',
): WorkOrderLineView {
  return {
    id: LINE_IDS[position] ?? LINE_IDS[0],
    workOrderId: WORK_ORDER_ID,
    position,
    kind,
    subjectId: subject.id,
    note,
    done,
    createdAt: AT,
    subject,
  };
}

/** A scheduled, assigned order with a device, a run, and a checklist on it; overrides for the order itself. */
export function workOrderFixture(overrides: Partial<WorkOrder> = {}): WorkOrderWithLines {
  return {
    workOrder: {
      id: WORK_ORDER_ID,
      propertyId: IDS.property,
      title: 'Fit-out <phase 2>',
      state: 'in_progress',
      scheduledOn: '2026-09-20',
      assignee: 'Sam',
      notes: 'Bring the <long> ladder',
      userId: IDS.client,
      username: 'randy',
      displayName: 'Randy N',
      createdAt: AT,
      updatedAt: AT,
      completedAt: null,
      closeReason: '',
      ticketRef: '',
      ticketUrl: '',
      ...overrides,
    },
    lines: [
      line(
        0,
        'item',
        {
          kind: 'item',
          id: IDS.switch,
          name: 'Core switch',
          status: 'planned',
          item: { type: 'switch', make: 'Ubiquiti', model: 'USW-24' },
        },
        true,
        'Rack it at U10',
      ),
      line(
        1,
        'drop',
        {
          kind: 'drop',
          id: IDS.drop,
          name: 'Drop 1',
          status: 'active',
          drop: { cableType: 'cat6', lengthValue: 50, lengthUnit: 'ft' },
        },
        false,
      ),
      line(
        2,
        'checklist',
        {
          kind: 'checklist',
          id: CHECKLIST_ID,
          name: 'Handover',
          status: '',
          checklist: { done: 1, na: 0, total: WORK_ORDER_LINE_TOTAL },
        },
        false,
      ),
    ],
  };
}

/** The custom type the fixture record uses: one field of each kind the report prints differently. */
export function customTypeFixture(): CustomType {
  return {
    id: CUSTOM_TYPE_ID,
    name: 'Certificate <details>',
    target: 'record',
    fields: [
      { key: 'issuer', label: 'Issuer', kind: 'text', required: false, options: [] },
      { key: 'wildcard', label: 'Wildcard', kind: 'boolean', required: false, options: [] },
      { key: 'renewed', label: 'Renewed', kind: 'text', required: false, options: [] },
    ],
    archived: false,
    createdAt: AT,
    updatedAt: AT,
  };
}

/** A certificate filed on the fixture property, with custom values (one left blank). */
export function recordFixture(overrides: Partial<ExpiringRecord> = {}): ExpiringRecord {
  return {
    id: RECORD_ID,
    clientId: IDS.client,
    propertyId: IDS.property,
    customTypeId: CUSTOM_TYPE_ID,
    customValues: { issuer: "Let's <Encrypt>", wildcard: true, renewed: '' },
    kind: 'ssl_certificate',
    name: 'clinic.example <wildcard>',
    identifier: 'SHA-1 ab:cd',
    expiresOn: '2027-01-31',
    renewalNotes: 'Auto-renews via <acme>',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}
