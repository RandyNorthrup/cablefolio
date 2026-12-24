// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { ItemType } from './item-types.ts';

// The demo estate's dental practice, in one place. Two things build it: the
// docs harness's demo estate (e2e/docs/demo-estate.ts), which makes the whole
// fictional estate through the API for the README and the visual QC, and the
// sample client a new account adds and removes in one action
// (worker/db/sample-client.ts), which makes a compact copy of the practice's
// clinic straight through the repositories. Both read the practice's people,
// its clinic, its networks, its MDF, and its main devices from here, so the
// sample a new account sees is the practice the screenshots show, not a second
// invention.
//
// Every name is invented; emails are on example.com, phone numbers are
// 555-01xx, addresses are RFC 1918 / RFC 5737, and the makes are the
// well-known fictional companies (Contoso, Fabrikam, Litware, …).

export interface DemoContact {
  readonly name: string;
  readonly role: string;
  readonly phone: string;
  readonly email: string;
  readonly preferred?: boolean;
}

export interface DemoVlan {
  readonly tag: number;
  readonly name: string;
  /** The third octet of 10.<site>.<octet>.0/24. */
  readonly octet: number;
  readonly purpose: string;
}

/** A device's identity as the estate records it; each builder adds its own details and dates. */
export interface DemoDevice {
  readonly type: ItemType;
  readonly name: string;
  readonly make: string;
  readonly model: string;
  readonly ip?: string;
  readonly firmware?: string;
  readonly units?: number;
  readonly fullDepth?: boolean;
}

export const DEMO_DENTAL = {
  client: 'Brightwater Dental Group',
  /** The practice manager first: the estate makes her the one responsible for the MDF. */
  manager: {
    name: 'Dana Whitfield',
    role: 'Practice manager',
    phone: '555-0101',
    email: 'dana.whitfield@example.com',
    preferred: true,
  } satisfies DemoContact,
  /** The practice's other contacts. */
  contacts: [
    {
      name: 'Priya Raman',
      role: 'Office administrator',
      phone: '555-0102',
      email: 'priya.raman@example.com',
    },
    {
      name: 'Contoso Supply (demo vendor)',
      role: 'Hardware supplier',
      phone: '555-0170',
      email: 'orders@example.com',
    },
  ] satisfies readonly DemoContact[],
  clinic: {
    name: 'Fifth Avenue Clinic',
    address: {
      line1: '1211 SW 5th Ave',
      line2: 'Suite 200',
      city: 'Portland',
      region: 'OR',
      postalCode: '97204',
    },
    access: {
      parking: 'Staff lot behind the building; visitors use the street meters.',
      entry: 'Rear service door with a badge reader; front desk opens at 7:30.',
      hours: 'Mon–Fri 7:30–18:00. No work in operatories during patient hours.',
    },
    siteContact: {
      name: 'Front desk',
      role: 'Site contact during hours',
      phone: '555-0110',
      email: 'frontdesk@example.com',
      preferred: true,
    } satisfies DemoContact,
  },
  /** The second octet of the clinic's 10.x addressing. */
  site: 20,
  vlans: [
    { tag: 10, name: 'Staff', octet: 10, purpose: 'Workstations and printers' },
    { tag: 20, name: 'Voice', octet: 20, purpose: 'Desk phones' },
    { tag: 30, name: 'Cameras', octet: 30, purpose: 'IP cameras and the NVR' },
    { tag: 40, name: 'Guest', octet: 40, purpose: 'Patient Wi-Fi, internet only' },
    { tag: 99, name: 'Management', octet: 99, purpose: 'Switches, APs, UPS cards' },
  ] satisfies readonly DemoVlan[],
  wlans: {
    staff: {
      ssid: 'Brightwater-Staff',
      security: 'WPA2/WPA3',
      notes: 'Staff devices only; key rotated each January.',
      vlanTag: 10,
    },
    guest: {
      ssid: 'Brightwater-Guest',
      security: 'WPA2 Personal',
      notes: 'Patient Wi-Fi; client isolation on.',
      vlanTag: 40,
    },
  },
  circuit: {
    provider: 'ExampleNet Fiber (demo)',
    reference: 'EXN-555-0142',
    down: 500,
    up: 500,
    handoff: 'Single-mode fiber',
    z: 'Fifth Avenue Clinic, server room',
  },
  mdf: {
    name: 'MDF-A',
    units: 42,
    kind: 'cabinet',
    mount: 'Floor-standing',
    depth: '36 in',
    role: 'MDF',
  },
  /** The runs from patch panel PP-A1, port by port. */
  runLabels: [
    'AP Reception',
    'AP Operatories',
    'CAM Entrance',
    'CAM Parking lot',
    'CAM Rear door',
    'MFP Front desk',
    'Phone Front 1',
    'Phone Front 2',
    'WS Operatory 1',
    'WS Operatory 2',
    'WS Operatory 3',
    'WS Front desk',
    'Spare — Sterilization',
  ],
  devices: {
    panel: { type: 'patch_panel', name: 'PP-A1', make: 'Contoso', model: 'CP-24 Cat6', units: 1 },
    coreSwitch: {
      type: 'switch',
      name: 'SW-CORE',
      make: 'Contoso',
      model: 'CS-48P',
      ip: '10.20.99.2',
      firmware: '7.4.12',
      units: 1,
    },
    firewall: {
      type: 'firewall',
      name: 'FW-EDGE',
      make: 'Fabrikam',
      model: 'FG-200',
      ip: '10.20.99.1',
      firmware: '9.2.3',
      units: 1,
    },
    ups: {
      type: 'ups',
      name: 'UPS-01',
      make: 'Wingtip',
      model: 'WP-1500R',
      ip: '10.20.99.20',
      units: 2,
      fullDepth: true,
    },
    receptionAp: {
      type: 'access_point',
      name: 'AP-RECEPTION',
      make: 'Litware',
      model: 'LW-AP6 Pro',
      ip: '10.20.99.31',
      firmware: '6.6.55',
    },
    printer: {
      type: 'printer',
      name: 'MFP-FRONT',
      make: 'Fabrikam',
      model: 'FX-4200 MFP',
      ip: '10.20.10.40',
    },
  } satisfies Readonly<Record<string, DemoDevice>>,
} as const;

/**
 * What the sample client (worker/db/sample-client.ts) adds to the practice to
 * make a compact clinic that shows the app in use: its rooms, the camera out
 * on the lot, three of PP-A1's runs, each device's dates as days from today
 * (negative: past), the two certifier readings, and the records, runbook, and
 * checklist dates. Some fall due on purpose, so the dashboard, the attention
 * list, and the digest have something to show.
 */
export const DEMO_DENTAL_SAMPLE = {
  rooms: { reception: 'Reception', serverRoom: 'Server room', lot: 'Parking lot pole' },
  camera: {
    type: 'camera',
    name: 'CAM-LOT',
    make: 'Proseware',
    model: 'PD-4MP Dome',
    ip: '10.20.30.12',
  } satisfies DemoDevice,
  /** From PP-A1's port to the device each lands on, with the reading it got (none: never tested). */
  runs: [
    { port: 1, to: 'receptionAp', room: 'reception', feet: 85, result: 'pass' },
    { port: 4, to: 'camera', room: 'lot', feet: 160, result: 'fail' },
    { port: 6, to: 'printer', room: 'reception', feet: 80, result: null },
  ],
  readings: {
    pass: {
      nextDb: 6.8,
      attenuationDb: 9.1,
      notes: 'Cat 6 permanent link, passed.',
    },
    fail: {
      nextDb: -1.4,
      attenuationDb: 23.6,
      notes: 'NEXT failure at the far end — re-terminate the pole jack and retest.',
    },
    /** A reading's length over the run's: the patch cords at each end. */
    slackFeet: 2,
  },
  days: {
    coreSwitchInstalled: -420,
    coreSwitchWarrantyEnds: 940,
    firewallWarrantyEnds: 21,
    upsWarrantyEnded: -30,
    tested: -30,
    checklistDue: 7,
    circuitStarted: -400,
    circuitContractEnds: 60,
    domainExpires: 45,
    certificateExpired: -10,
    runbookReviewWasDue: -14,
  },
} as const;

/** The address of a VLAN's network on the clinic's plan: 10.<site>.<octet>. */
export function demoNetwork(site: number, octet: number): string {
  return `10.${String(site)}.${String(octet)}`;
}
