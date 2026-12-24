// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { ItemType } from './item-types.ts';
import type { TemplateStepInput } from './schemas/checklist.ts';

// The template gallery: ready-made starting points a new account picks from
// instead of a blank page. Four kinds, each applied through the app's ordinary
// paths, so what they make is ordinary data edited like any other:
//
//   - device sets: the standard devices of a closet or a cabinet, added to a
//     rack in one action (POST /api/racks/:id/device-sets), or saved as presets;
//   - checklist templates: procedures copied into the account's own templates
//     (POST /api/checklist-templates), where they are edited and renamed;
//   - work-order templates: a planned job on a property — a rack in the room
//     picked, its devices added to it as planned, and its checklist — as one
//     work order;
//   - property templates: a whole site — rooms, a rack holding a device set,
//     the VLAN table, and a checklist — as one new property
//     (POST /api/clients/:id/properties/from-template).
//
// Nothing here is a real site's data, and nothing is invented about a site
// the template cannot know: devices are named and typed with their port
// counts and sizes but no make, model, address, or serial; VLANs carry a tag,
// a name, and a purpose but no subnet. Those are the facts a technician
// records once on site. shared/starter-templates.test.ts parses every entry
// through the same schemas the routes use, so a template that would be
// refused cannot ship.

/** One standard device of a set: its type, name, rack size, and the details its type takes. */
export interface StarterDevice {
  readonly type: ItemType;
  readonly name: string;
  readonly units: number | null;
  readonly fullDepth?: boolean;
  readonly details: Readonly<Record<string, unknown>>;
}

export const DEVICE_SET_KEYS = ['small-office-rack', 'retail-comms', 'home-network'] as const;
export type DeviceSetKey = (typeof DEVICE_SET_KEYS)[number];

export interface DeviceSet {
  readonly key: DeviceSetKey;
  readonly name: string;
  readonly description: string;
  readonly devices: readonly StarterDevice[];
}

export const CHECKLIST_GALLERY_KEYS = [
  'site-survey',
  'rack-build',
  'camera-install',
  'wifi-handover',
] as const;
export type ChecklistGalleryKey = (typeof CHECKLIST_GALLERY_KEYS)[number];

export interface ChecklistGalleryEntry {
  readonly key: ChecklistGalleryKey;
  readonly name: string;
  readonly description: string;
  readonly steps: readonly TemplateStepInput[];
}

export const WORK_ORDER_TEMPLATE_KEYS = ['network-install', 'home-network-install'] as const;
export type WorkOrderTemplateKey = (typeof WORK_ORDER_TEMPLATE_KEYS)[number];

export interface WorkOrderTemplate {
  readonly key: WorkOrderTemplateKey;
  readonly name: string;
  readonly description: string;
  /** The work order's title and notes as made. */
  readonly title: string;
  readonly notes: string;
  /** The rack it puts in the room picked, holding its devices. */
  readonly rack: StarterRackShape;
  /** The devices it plans, added to that rack as planned. */
  readonly deviceSet: DeviceSetKey;
  /** The checklist it walks, made on the property. */
  readonly checklist: ChecklistGalleryKey;
}

/** A rack's name, height, and form, as a template makes it. */
export interface StarterRackShape {
  readonly name: string;
  readonly units: number;
  readonly kind: 'wall_mount' | 'open_frame' | 'two_post' | 'cabinet';
  readonly mountType: 'Wall' | 'Floor-standing';
}

export interface StarterRoom {
  readonly name: string;
  readonly external?: boolean;
}

export interface StarterVlan {
  readonly tag: number;
  readonly name: string;
  readonly purpose: string;
}

export const PROPERTY_TEMPLATE_KEYS = ['small-office', 'retail-store', 'home'] as const;
export type PropertyTemplateKey = (typeof PROPERTY_TEMPLATE_KEYS)[number];

export interface PropertyTemplate {
  readonly key: PropertyTemplateKey;
  readonly name: string;
  readonly description: string;
  readonly kind: 'business' | 'residential';
  readonly rooms: readonly StarterRoom[];
  /** The rack, in the room it names, holding a device set. */
  readonly rack: StarterRackShape & {
    readonly room: string;
    readonly role: string;
    readonly deviceSet: DeviceSetKey;
  };
  readonly vlans: readonly StarterVlan[];
  readonly checklist: ChecklistGalleryKey;
}

export const DEVICE_SETS: readonly DeviceSet[] = [
  {
    key: 'small-office-rack',
    name: 'Small office rack',
    description:
      'A firewall, a 24-port PoE switch, a 24-port patch panel with cable management, a UPS, and a shelf for the ISP modem.',
    devices: [
      { type: 'patch_panel', name: 'PP-01', units: 1, details: { portCount: 24 } },
      { type: 'cable_manager', name: 'CM-01', units: 1, details: { sizeU: 1 } },
      {
        type: 'switch',
        name: 'SW-01',
        units: 1,
        details: { portCount: 24, poe: true, poeBudgetWatts: 370, managed: true },
      },
      { type: 'firewall', name: 'FW-01', units: 1, details: { portCount: 8 } },
      { type: 'shelf', name: 'Shelf 1', units: 1, details: { sizeU: 1 } },
      { type: 'ups', name: 'UPS-01', units: 2, fullDepth: true, details: { outlets: 8 } },
    ],
  },
  {
    key: 'retail-comms',
    name: 'Retail network closet',
    description:
      'A router, a 16-port PoE switch for the registers and cameras, a 24-port patch panel, an NVR, and a UPS.',
    devices: [
      { type: 'patch_panel', name: 'PP-01', units: 1, details: { portCount: 24 } },
      {
        type: 'switch',
        name: 'SW-01',
        units: 1,
        details: { portCount: 16, poe: true, poeBudgetWatts: 240, managed: true },
      },
      { type: 'router', name: 'RTR-01', units: 1, details: { portCount: 5 } },
      { type: 'nvr', name: 'NVR-01', units: 1, details: { channelCount: 8 } },
      { type: 'ups', name: 'UPS-01', units: 2, fullDepth: true, details: { outlets: 6 } },
    ],
  },
  {
    key: 'home-network',
    name: 'Home network cabinet',
    description:
      'A router, an 8-port PoE switch for access points and cameras, and a 12-port patch panel for the house runs.',
    devices: [
      { type: 'patch_panel', name: 'PP-01', units: 1, details: { portCount: 12 } },
      {
        type: 'switch',
        name: 'SW-01',
        units: 1,
        details: { portCount: 8, poe: true, poeBudgetWatts: 120, managed: true },
      },
      { type: 'router', name: 'RTR-01', units: 1, details: { portCount: 5 } },
    ],
  },
];

export const CHECKLIST_GALLERY: readonly ChecklistGalleryEntry[] = [
  {
    key: 'site-survey',
    name: 'Site survey',
    description: 'The first walk of a site: what is there, where it is, and what it needs.',
    steps: [
      { text: 'Photograph the building entrance and where to park', requiresPhoto: true },
      { text: 'Find the incoming service and the demarcation point', requiresPhoto: true },
      { text: 'Record every room that will hold equipment' },
      { text: 'Measure the longest run from the closet', answerKind: 'number', unit: 'ft' },
      { text: 'Note ceiling type and access for cable paths', answerKind: 'text' },
      { text: 'Check for an existing rack and its free units', allowNa: true },
      { text: 'Record the client contact for access and hours' },
    ],
  },
  {
    key: 'rack-build',
    name: 'Rack build',
    description: 'Fitting out a rack: power, panels, patching, labels, and a photo of the result.',
    steps: [
      { text: 'Mount the rack level and fix it to the wall or floor' },
      { text: 'Fit the UPS and confirm its runtime', answerKind: 'number', unit: 'min' },
      { text: 'Terminate every run on the patch panel in order' },
      { text: 'Label every panel port and switch port' },
      { text: 'Patch with the agreed colors and lengths' },
      { text: 'Dress the cables through the cable managers' },
      { text: 'Photograph the rack front and rear', requiresPhoto: true },
    ],
  },
  {
    key: 'camera-install',
    name: 'Camera install',
    description: 'Hanging and commissioning IP cameras on an NVR.',
    steps: [
      { text: 'Confirm each camera position with the client' },
      { text: 'Mount each camera and seal its cable entry' },
      { text: 'Give each camera an address and record it' },
      { text: 'Add each camera to the NVR on its own channel' },
      { text: 'Check the view from each camera in daylight', requiresPhoto: true },
      { text: 'Check the night view', allowNa: true },
      { text: 'Record the NVR retention in days', answerKind: 'number', unit: 'days' },
    ],
  },
  {
    key: 'wifi-handover',
    name: 'Wi-Fi handover',
    description: 'Handing over a wireless network: coverage, security, and the client’s keys.',
    steps: [
      { text: 'Walk the site and check signal in every room' },
      { text: 'Confirm each SSID is on its own VLAN' },
      { text: 'Turn on client isolation on the guest network', answerKind: 'yes-no' },
      { text: 'Record the admin login in the vault' },
      { text: 'Give the client the guest network key' },
      { text: 'Photograph each access point as mounted', requiresPhoto: true, allowNa: true },
    ],
  },
];

export const WORK_ORDER_TEMPLATES: readonly WorkOrderTemplate[] = [
  {
    key: 'network-install',
    name: 'Office network install',
    description:
      'A 12U rack in the room you pick with the small office rack planned in it, and the rack build checklist, as one work order.',
    title: 'Install the office network',
    notes:
      'Fit the rack, terminate the runs, and patch the switch. Walk the checklist before leaving site.',
    rack: { name: 'Rack 1', units: 12, kind: 'wall_mount', mountType: 'Wall' },
    deviceSet: 'small-office-rack',
    checklist: 'rack-build',
  },
  {
    key: 'home-network-install',
    name: 'Home network install',
    description:
      'A 6U cabinet in the room you pick with the home network set planned in it, and the Wi-Fi handover checklist.',
    title: 'Install the home network',
    notes: 'Fit the cabinet, patch the house runs, and hand over the Wi-Fi.',
    rack: { name: 'Network cabinet', units: 6, kind: 'wall_mount', mountType: 'Wall' },
    deviceSet: 'home-network',
    checklist: 'wifi-handover',
  },
];

export const PROPERTY_TEMPLATES: readonly PropertyTemplate[] = [
  {
    key: 'small-office',
    name: 'Small office',
    description:
      'A reception, an open office, a meeting room, and a server closet with a 12U rack, the small office rack, four VLANs, and the site survey.',
    kind: 'business',
    rooms: [
      { name: 'Reception' },
      { name: 'Open office' },
      { name: 'Meeting room' },
      { name: 'Server closet' },
    ],
    rack: {
      room: 'Server closet',
      name: 'Rack 1',
      units: 12,
      kind: 'wall_mount',
      mountType: 'Wall',
      role: 'MDF',
      deviceSet: 'small-office-rack',
    },
    vlans: [
      { tag: 10, name: 'Staff', purpose: 'Workstations and printers' },
      { tag: 20, name: 'Voice', purpose: 'Desk phones' },
      { tag: 30, name: 'Guest', purpose: 'Visitor Wi-Fi, internet only' },
      { tag: 99, name: 'Management', purpose: 'Switches, access points, UPS cards' },
    ],
    checklist: 'site-survey',
  },
  {
    key: 'retail-store',
    name: 'Retail store',
    description:
      'A sales floor, a stockroom, an office, and a network closet with a 9U rack, the retail network set, five VLANs, and the camera install.',
    kind: 'business',
    rooms: [
      { name: 'Sales floor' },
      { name: 'Stockroom' },
      { name: 'Office' },
      { name: 'Network closet' },
      { name: 'Parking lot', external: true },
    ],
    rack: {
      room: 'Network closet',
      name: 'Rack 1',
      units: 9,
      kind: 'wall_mount',
      mountType: 'Wall',
      role: 'Comms',
      deviceSet: 'retail-comms',
    },
    vlans: [
      { tag: 10, name: 'Staff', purpose: 'Back-office computers' },
      { tag: 20, name: 'Registers', purpose: 'Point of sale, kept apart from everything else' },
      { tag: 30, name: 'Cameras', purpose: 'IP cameras and the NVR' },
      { tag: 40, name: 'Guest', purpose: 'Customer Wi-Fi, internet only' },
      { tag: 99, name: 'Management', purpose: 'Switches and access points' },
    ],
    checklist: 'camera-install',
  },
  {
    key: 'home',
    name: 'Home',
    description:
      'A living room, a home office, and a utility room with a 6U cabinet, the home network set, three VLANs, and the Wi-Fi handover.',
    kind: 'residential',
    rooms: [{ name: 'Living room' }, { name: 'Home office' }, { name: 'Utility room' }],
    rack: {
      room: 'Utility room',
      name: 'Network cabinet',
      units: 6,
      kind: 'wall_mount',
      mountType: 'Wall',
      role: 'Network',
      deviceSet: 'home-network',
    },
    vlans: [
      { tag: 10, name: 'Home', purpose: 'Computers, phones, and tablets' },
      { tag: 20, name: 'Devices', purpose: 'TVs, speakers, and smart-home kit' },
      { tag: 30, name: 'Guest', purpose: 'Visitors, internet only' },
    ],
    checklist: 'wifi-handover',
  },
];

/** A gallery entry by its key; the keys are the closed lists above, so each is always found. */
export function deviceSetOf(key: DeviceSetKey): DeviceSet {
  const found = DEVICE_SETS.find((set) => set.key === key);
  if (found === undefined) {
    throw new Error(`No device set ${key}`);
  }
  return found;
}

export function checklistEntryOf(key: ChecklistGalleryKey): ChecklistGalleryEntry {
  const found = CHECKLIST_GALLERY.find((entry) => entry.key === key);
  if (found === undefined) {
    throw new Error(`No checklist template ${key}`);
  }
  return found;
}

/** How many rack units a set takes, counted as the rack draws them. */
export function deviceSetUnits(set: DeviceSet): number {
  return set.devices.reduce((sum, device) => sum + (device.units ?? 0), 0);
}
