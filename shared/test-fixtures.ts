// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { CableDrop } from './schemas/cable-drop.ts';
import type { CustomField } from './schemas/custom-type.ts';
import type { Item } from './schemas/item.ts';
import type { PlanPolicy, TierConfig, TierLimits } from './schemas/organization.ts';
import type { PropertyTree, RoomTree } from './schemas/responses.ts';

// Builders for tree fixtures used by the shared-module tests.

export const FIXTURE_AT = '2026-09-02T00:00:00.000Z';

export function itemFixture(id: string, type: Item['type'], overrides: Partial<Item> = {}): Item {
  return {
    identifier: '',
    id,
    roomId: null,
    rackId: null,
    parentItemId: null,
    portParentItemId: null,
    portParentPort: null,
    units: null,
    face: 'front',
    fullDepth: false,
    type,
    name: id,
    make: '',
    model: '',
    serial: '',
    ipAddress: '',
    macAddress: '',
    extraMacs: [],
    firmware: '',
    locationNote: '',
    status: 'installed',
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
    details: {},
    extras: [],
    sortOrder: 0,
    createdAt: FIXTURE_AT,
    updatedAt: FIXTURE_AT,
    ...overrides,
  };
}

export function roomFixture(id: string, parts: Partial<RoomTree> = {}): RoomTree {
  return {
    room: {
      identifier: '',
      id,
      propertyId: 'p',
      parentRoomId: null,
      name: id,
      spaceType: 'interior',
      floorId: null,
      floor: '',
      sortOrder: 0,
      createdAt: FIXTURE_AT,
      updatedAt: FIXTURE_AT,
    },
    rooms: [],
    racks: [],
    items: [],
    drops: [],
    ...parts,
  };
}

/** A rack of a room holding the given items; everything else blank. */
export function rackFixture(id: string, roomId: string, name: string, items: readonly Item[]) {
  return {
    rack: {
      identifier: '',
      id,
      roomId,
      name,
      depth: '',
      mountType: '',
      kind: '' as const,
      role: '',
      units: null,
      numbering: 'bottom' as const,
      sortOrder: 0,
      createdAt: FIXTURE_AT,
      updatedAt: FIXTURE_AT,
    },
    items,
  };
}

/** A cable run of a room with the given cable ID and label; everything else blank. */
export function dropFixture(
  id: string,
  roomId: string,
  cableId: string,
  overrides: Partial<CableDrop> = {},
): CableDrop {
  return {
    identifier: '',
    id,
    roomId,
    cableId,
    label: id,
    lengthValue: null,
    lengthUnit: 'ft',
    cableType: 'cat6',
    terminationType: 'rj45_keystone',
    fromLocationText: '',
    fromNode: null,
    toNode: null,
    color: null,
    status: 'active',
    testedOn: null,
    testResult: '',
    measuredLength: null,
    sortOrder: 0,
    createdAt: FIXTURE_AT,
    updatedAt: FIXTURE_AT,
    ...overrides,
  };
}

/** A property with the given rooms; everything else blank. */
export function propertyFixture(
  id: string,
  name: string,
  rooms: PropertyTree['rooms'],
): PropertyTree {
  return {
    property: {
      identifier: '',
      id,
      clientId: 'c',
      kind: 'business',
      latitude: null,
      longitude: null,
      placedAt: null,
      name,
      addressLine1: '',
      addressLine2: '',
      city: '',
      region: '',
      postalCode: '',
      parking: '',
      entry: '',
      hours: '',
      sortOrder: 0,
      createdAt: FIXTURE_AT,
      updatedAt: FIXTURE_AT,
    },
    rooms,
  };
}

/** All six custom field kinds, shared by the schema and real Worker contract tests. */
export function customFieldsFixture(): CustomField[] {
  return [
    { key: 'provider', label: 'Provider', kind: 'text', required: true, options: [] },
    { key: 'speed', label: 'Speed', kind: 'number', required: false, options: [] },
    { key: 'renewal', label: 'Renewal', kind: 'date', required: false, options: [] },
    { key: 'tier', label: 'Tier', kind: 'choice', required: false, options: ['Basic', 'Pro'] },
    { key: 'website', label: 'Website', kind: 'url', required: false, options: [] },
    { key: 'enabled', label: 'Enabled', kind: 'boolean', required: true, options: [] },
  ];
}

// The plan matrix and its policies shaped as wrangler.jsonc ships them, for the
// plan matrix's own tests and for Billing's: one copy, so both read the same
// tiers. No support address is set here, so the words that stand in for one are
// what the tests read. wrangler.jsonc's own figures are checked by
// scripts/vite-app-name.test.ts.
const PAID_LIMITS: Omit<TierLimits, 'seats' | 'trialSeats' | 'features'> = {
  fieldSeats: 0,
  fieldTrialSeats: 0,
  storage: { gb: 10, perSeat: true },
  recycleBinDays: 30,
  maxProperties: null,
  maxShareLinks: 1,
  madeWithFooter: false,
  support: { response: 'one_business_day', namedContact: false },
};

export const TIER_CONFIG_FIXTURE: TierConfig = {
  free: {
    ...PAID_LIMITS,
    seats: 1,
    trialSeats: 1,
    features: ['share_links'],
    storage: { gb: 2, perSeat: false },
    maxProperties: 3,
    madeWithFooter: true,
    support: { response: 'community', namedContact: false },
  },
  starter: {
    ...PAID_LIMITS,
    seats: null,
    trialSeats: 5,
    features: ['share_links', 'competitor_imports', 'scheduled_backups'],
  },
  pro: {
    ...PAID_LIMITS,
    seats: null,
    trialSeats: 5,
    fieldSeats: 100,
    fieldTrialSeats: 5,
    features: [
      'share_links',
      'competitor_imports',
      'scheduled_backups',
      'field_seats',
      'client_portal',
    ],
    storage: { gb: 50, perSeat: true },
    maxShareLinks: null,
    support: { response: 'same_business_day', namedContact: false },
  },
  business: {
    ...PAID_LIMITS,
    seats: null,
    trialSeats: 5,
    fieldSeats: 1000,
    fieldTrialSeats: 5,
    features: [
      'share_links',
      'competitor_imports',
      'scheduled_backups',
      'field_seats',
      'client_portal',
      'audit_export',
    ],
    storage: { gb: 150, perSeat: true },
    recycleBinDays: 90,
    maxShareLinks: null,
    support: { response: 'four_business_hours', namedContact: true },
  },
};

export const PLAN_POLICY_FIXTURE: PlanPolicy = {
  priceLockMonths: 24,
  priceRiseMaxPercent: 5,
  priceRiseNoticeDays: 90,
  foundingOrganizations: 100,
  moneyBackDays: 60,
  trialExtensionDays: 30,
  migrationHelp: { minSeats: 5, hoursCap: 4 },
  supportEmail: null,
};
