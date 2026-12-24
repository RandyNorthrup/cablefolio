// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  CABLE_TYPE_LABELS,
  DROP_COLOR_LABELS,
  DROP_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
  TEST_RESULT_LABELS,
} from './cable.ts';
import { HISTORY_VALUE_MAX_LENGTH } from './constants.ts';
import {
  type Extra,
  ITEM_TYPE_DEFINITIONS,
  type ItemType,
  type Port,
  type Radio,
  transceiverText,
  type Wan,
} from './item-types.ts';
import { isRadioList, RADIO_FIELD_LABELS, radioName } from './radio.ts';
import { ARTICLE_FIELD_LABELS, type ArticleInput, type ArticlePatch } from './schemas/article.ts';
import { CIRCUIT_FIELD_LABELS, type CircuitInput, type CircuitPatch } from './schemas/circuit.ts';
import { CONTACT_FIELD_LABELS, type ContactInput, type ContactPatch } from './schemas/contact.ts';
import { customValuesSchema } from './schemas/custom-type.ts';
import {
  IP_RESERVATION_FIELD_LABELS,
  type IpReservationInput,
  type IpReservationPatch,
} from './schemas/ip.ts';
import { describeExtraMacs, extraMacSchema, ITEM_STATUS_LABELS } from './schemas/item.ts';
import { PROPERTY_ACCESS_LABELS, PROPERTY_KIND_LABELS } from './schemas/property.ts';
import {
  RECORD_FIELD_LABELS,
  RECORD_KIND_LABELS,
  type RecordInput,
  type RecordPatch,
} from './schemas/record.ts';
import { ROOM_SPACE_TYPE_LABELS } from './schemas/room.ts';
import {
  SERVICE_FIELD_LABELS,
  SERVICE_KIND_LABELS,
  SERVICE_STATUS_LABELS,
  type ServiceEntry,
  type ServiceEntryInput,
  type ServiceEntryPatch,
} from './schemas/service-entry.ts';
import { VLAN_FIELD_LABELS, type VlanInput, type VlanPatch } from './schemas/vlan.ts';
import { WLAN_FIELD_LABELS, type WlanInput, type WlanPatch } from './schemas/wlan.ts';
import { isWanList, WAN_FIELD_LABELS, wanName } from './wan.ts';
import type { NodeType } from './schemas/common.ts';
import type { FieldChange } from './schemas/history.ts';
import type { CascadeCounts } from './schemas/responses.ts';

// What an edit changed, said the way the forms say it: "IP address: 10.0.0.1
// → 10.0.0.2", "Port 3 label: (empty) → Uplink". The Worker compares the row
// before and after a PATCH and keeps only the fields whose shown value
// differs, so a save that changed nothing records nothing.

/** Field key → the label its form shows, per node type. */
const FIELD_LABELS: Readonly<Record<NodeType, Readonly<Record<string, string>>>> = {
  client: { name: 'Name' },
  property: {
    name: 'Name',
    kind: 'Type',
    addressLine1: 'Address',
    addressLine2: 'Address line 2',
    city: 'City',
    region: 'Region',
    postalCode: 'Postal code',
    ...PROPERTY_ACCESS_LABELS,
  },
  room: { name: 'Name', spaceType: 'Type', floor: 'Floor' },
  rack: {
    name: 'Name',
    depth: 'Depth',
    mountType: 'Mount type',
    units: 'Height (U)',
    numbering: 'U numbering',
  },
  item: {
    type: 'Type',
    name: 'Name',
    make: 'Make',
    model: 'Model',
    serial: 'Serial',
    ipAddress: 'IP address',
    macAddress: 'MAC address',
    extraMacs: 'Other MACs',
    firmware: 'Firmware',
    locationNote: 'Location',
    units: 'Height (U)',
    status: 'Status',
    purchasedOn: 'Purchased',
    installedOn: 'Installed on',
    warrantyEnds: 'Warranty ends',
    supportEnds: 'Support ends',
    supplier: 'Supplier',
    orderRef: 'Order reference',
    operationStart: 'In service from',
    decommissionedOn: 'Decommissioned',
    costCents: 'Cost',
    poNumber: 'PO number',
    supplierContactId: 'Vendor contact',
  },
  drop: {
    label: 'Label',
    lengthValue: 'Length',
    lengthUnit: 'Length unit',
    cableType: 'Cable',
    terminationType: 'Termination',
    fromLocationText: 'From location',
    fromNode: 'Comes from',
    toNode: 'Goes to',
    color: 'Color',
    status: 'Status',
    testedOn: 'Tested on',
    testResult: 'Test result',
    measuredLength: 'Measured length',
  },
};

/** Enumerated values shown the way their dropdowns label them, per node type (a drop's status is not an item's). */
const VALUE_LABELS: Readonly<
  Partial<Record<NodeType, Readonly<Record<string, Readonly<Record<string, string>>>>>>
> = {
  property: { kind: PROPERTY_KIND_LABELS },
  room: { spaceType: ROOM_SPACE_TYPE_LABELS },
  item: { status: ITEM_STATUS_LABELS },
  drop: {
    cableType: CABLE_TYPE_LABELS,
    terminationType: TERMINATION_TYPE_LABELS,
    color: DROP_COLOR_LABELS,
    status: DROP_STATUS_LABELS,
    testResult: TEST_RESULT_LABELS,
  },
};

const PORT_FIELD_LABELS: Readonly<Record<keyof Omit<Port, 'number'>, string>> = {
  label: 'label',
  vlan: 'VLAN',
  connectedTo: 'connected to',
  poe: 'PoE',
  poeWatts: 'PoE W',
  connector: 'connector',
  speed: 'speed',
  duplex: 'duplex',
  enabled: 'enabled',
  mode: 'mode',
  taggedVlans: 'tagged VLANs',
  poeMode: 'PoE mode',
  positions: 'positions',
  module: 'module',
};

/** A port's field as the history compares it; the module as its one line. */
function portValue(port: Omit<Port, 'number'>, key: keyof typeof PORT_FIELD_LABELS): unknown {
  return key === 'module' ? transceiverText(port.module) : port[key];
}

/** A value as a person would read it; long text is cut with an ellipsis. */
export function showValue(value: unknown): string {
  let text: string;
  if (value === null || value === undefined) {
    text = '';
  } else if (typeof value === 'boolean') {
    text = value ? 'Yes' : 'No';
  } else if (typeof value === 'number') {
    text = String(value);
  } else if (typeof value === 'string') {
    text = value;
  } else if (Array.isArray(value)) {
    text = value.map((entry) => showValue(entry)).join(', ');
  } else {
    text = JSON.stringify(value);
  }
  return text.length > HISTORY_VALUE_MAX_LENGTH
    ? `${text.slice(0, HISTORY_VALUE_MAX_LENGTH - 1)}…`
    : text;
}

function changed(label: string, before: unknown, after: unknown): FieldChange | null {
  const shownBefore = showValue(before);
  const shownAfter = showValue(after);
  return shownBefore === shownAfter ? null : { label, before: shownBefore, after: shownAfter };
}

function labelled(type: NodeType, key: string, value: unknown): unknown {
  const labels = VALUE_LABELS[type]?.[key];
  return labels === undefined || typeof value !== 'string' ? value : (labels[value] ?? value);
}

/** Ports by number; a port with nothing set is the same as no port. */
function portsByNumber(ports: unknown): Map<number, Port> {
  const map = new Map<number, Port>();
  if (Array.isArray(ports)) {
    for (const port of ports as Port[]) {
      map.set(port.number, port);
    }
  }
  return map;
}

const EMPTY_PORT: Omit<Port, 'number'> = { label: '', vlan: '', connectedTo: '', poe: false };

function portChanges(before: unknown, after: unknown): FieldChange[] {
  const was = portsByNumber(before);
  const now = portsByNumber(after);
  const numbers = [...new Set([...was.keys(), ...now.keys()])].toSorted((a, b) => a - b);
  const changes: FieldChange[] = [];
  for (const number of numbers) {
    const old = was.get(number) ?? EMPTY_PORT;
    const current = now.get(number) ?? EMPTY_PORT;
    for (const key of Object.keys(PORT_FIELD_LABELS) as (keyof typeof PORT_FIELD_LABELS)[]) {
      const change = changed(
        `Port ${String(number)} ${PORT_FIELD_LABELS[key]}`,
        portValue(old, key),
        portValue(current, key),
      );
      if (change !== null) {
        changes.push(change);
      }
    }
  }
  return changes;
}

const EMPTY_WAN: Wan = {
  label: '',
  isp: '',
  mode: '',
  ipAddress: '',
  gateway: '',
  vlan: '',
  interfaceName: '',
  accountNumber: '',
  supportPhone: '',
};

/** WAN links compared position by position: "WAN 2 VLAN tag: 201 → 202". */
function wanChanges(before: unknown, after: unknown): FieldChange[] {
  const was = isWanList(before) ? before : [];
  const now = isWanList(after) ? after : [];
  const changes: FieldChange[] = [];
  for (let index = 0; index < Math.max(was.length, now.length); index += 1) {
    const old = was[index] ?? EMPTY_WAN;
    const current = now[index] ?? EMPTY_WAN;
    const name = wanName(current.label === '' ? old : current, index);
    for (const key of Object.keys(WAN_FIELD_LABELS) as (keyof Wan)[]) {
      const change = changed(`${name} ${WAN_FIELD_LABELS[key]}`, old[key], current[key]);
      if (change !== null) {
        changes.push(change);
      }
    }
  }
  return changes;
}

const EMPTY_RADIO: Radio = { band: '', channel: '', width: '', txPower: '' };

/** Radios compared position by position: "Radio 1 channel: 36 → 44". */
function radioChanges(before: unknown, after: unknown): FieldChange[] {
  const was = isRadioList(before) ? before : [];
  const now = isRadioList(after) ? after : [];
  const changes: FieldChange[] = [];
  for (let index = 0; index < Math.max(was.length, now.length); index += 1) {
    const old = was[index] ?? EMPTY_RADIO;
    const current = now[index] ?? EMPTY_RADIO;
    for (const key of Object.keys(RADIO_FIELD_LABELS) as (keyof Radio)[]) {
      const change = changed(
        `${radioName(index)} ${RADIO_FIELD_LABELS[key]}`,
        old[key],
        current[key],
      );
      if (change !== null) {
        changes.push(change);
      }
    }
  }
  return changes;
}

/** Type-specific details, labeled by the type's field registry; ports port by port. */
export function detailChanges(
  type: ItemType,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): FieldChange[] {
  const changes: FieldChange[] = [];
  const wasCustom = customValuesSchema.parse(before['custom'] ?? {});
  const nowCustom = customValuesSchema.parse(after['custom'] ?? {});
  for (const key of new Set([...Object.keys(wasCustom), ...Object.keys(nowCustom)])) {
    const change = changed(`Custom ${key}`, wasCustom[key], nowCustom[key]);
    if (change !== null) changes.push(change);
  }
  for (const field of ITEM_TYPE_DEFINITIONS[type].fields) {
    if (field.kind === 'ports') {
      changes.push(...portChanges(before[field.key], after[field.key]));
      continue;
    }
    if (field.kind === 'wans') {
      changes.push(...wanChanges(before[field.key], after[field.key]));
      continue;
    }
    if (field.kind === 'radios') {
      changes.push(...radioChanges(before[field.key], after[field.key]));
      continue;
    }
    const change = changed(field.label, before[field.key], after[field.key]);
    if (change !== null) {
      changes.push(change);
    }
  }
  return changes;
}

/**
 * The fields of a record edited through a patch, compared by label in the
 * order the labels are declared (form order). `after` is the patch, so keys
 * it leaves out are not compared; booleans read as Yes/No like anywhere
 * else. Contacts and VLANs are both edited this way.
 */
function patchChanges<T extends Record<string, unknown>>(
  labels: Readonly<Record<keyof T & string, string>>,
  before: T,
  after: { readonly [K in keyof T]?: T[K] | undefined },
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const [key, label] of Object.entries(labels) as [keyof T & string, string][]) {
    if (after[key] === undefined) {
      continue;
    }
    const change = changed(label, before[key], after[key]);
    if (change !== null) {
      changes.push(change);
    }
  }
  return changes;
}

/** A contact's fields as its form lists them: name, role, phone, email, preferred. */
export function contactChanges(before: ContactInput, after: ContactPatch): FieldChange[] {
  return patchChanges(CONTACT_FIELD_LABELS, before, after);
}

/** A VLAN's fields as its form lists them: tag, name, subnet, gateway, purpose. */
export function vlanChanges(before: VlanInput, after: VlanPatch): FieldChange[] {
  return patchChanges(VLAN_FIELD_LABELS, before, after);
}

/**
 * A WLAN's fields as its form lists them. The VLAN it maps to is an id, which
 * says nothing on its own, so it is shown as the VLAN's own "tag · name" where
 * one is known and as "none" where the mapping is cleared.
 */
export function wlanChanges(
  before: WlanInput,
  after: WlanPatch,
  vlanNames: ReadonlyMap<string, string> = new Map(),
): FieldChange[] {
  const named = (id: string | null): string =>
    id === null ? 'none' : (vlanNames.get(id) ?? 'a VLAN');
  /** Every cell as it reads, so the VLAN is its name rather than its id. */
  type Shown = Record<keyof WlanInput, boolean | string>;
  const shownBefore: Shown = { ...before, vlanId: named(before.vlanId) };
  // Only the VLAN needs translating; the rest are already text or a flag, and
  // a key the patch leaves out stays out so nothing unchanged is compared.
  const { vlanId, ...plain } = after;
  const shownAfter: { [K in keyof Shown]?: Shown[K] | undefined } = {
    ...plain,
    ...(vlanId === undefined ? {} : { vlanId: named(vlanId) }),
  };
  return patchChanges<Shown>(WLAN_FIELD_LABELS, shownBefore, shownAfter);
}

/** A circuit's fields as its form lists them. */
export function circuitChanges(before: CircuitInput, after: CircuitPatch): FieldChange[] {
  return patchChanges(CIRCUIT_FIELD_LABELS, before, after);
}

/** An address reservation's fields as its form lists them. */
export function reservationChanges(
  before: IpReservationInput,
  after: IpReservationPatch,
): FieldChange[] {
  return patchChanges(IP_RESERVATION_FIELD_LABELS, before, after);
}

/** An article's fields as its editor lists them: title, body, template. */
export function articleChanges(before: ArticleInput, after: ArticlePatch): FieldChange[] {
  return patchChanges(ARTICLE_FIELD_LABELS, before, after);
}

/**
 * A service entry's fields as its form lists them; the kind and the status are
 * shown by their labels, not their keys, so "Deficiency → Repair" reads as
 * words.
 */
export function serviceChanges(
  before: Pick<ServiceEntry, keyof ServiceEntryInput>,
  after: ServiceEntryPatch,
): FieldChange[] {
  const shownBefore: Record<keyof ServiceEntryInput, string> = {
    kind: SERVICE_KIND_LABELS[before.kind],
    status: SERVICE_STATUS_LABELS[before.status],
    occurredOn: before.occurredOn ?? '',
    summary: before.summary,
    notes: before.notes,
    technician: before.technician,
  };
  const shownAfter: { [K in keyof ServiceEntryInput]?: string } = {};
  if (after.kind !== undefined) shownAfter.kind = SERVICE_KIND_LABELS[after.kind];
  if (after.status !== undefined) shownAfter.status = SERVICE_STATUS_LABELS[after.status];
  if (after.occurredOn !== undefined) shownAfter.occurredOn = after.occurredOn ?? '';
  if (after.summary !== undefined) shownAfter.summary = after.summary;
  if (after.notes !== undefined) shownAfter.notes = after.notes;
  if (after.technician !== undefined) shownAfter.technician = after.technician;
  return patchChanges(SERVICE_FIELD_LABELS, shownBefore, shownAfter);
}

/** A record's fields as its form lists them; the kind is shown by its label, not its key. */
export function recordChanges(before: RecordInput, after: RecordPatch): FieldChange[] {
  const shownBefore: Record<keyof RecordInput, string> = {
    kind: RECORD_KIND_LABELS[before.kind],
    name: before.name,
    identifier: before.identifier,
    expiresOn: before.expiresOn,
    renewalNotes: before.renewalNotes,
    customTypeId: before.customTypeId ?? '',
    customValues: JSON.stringify(before.customValues ?? {}),
  };
  const shownAfter: { [K in keyof RecordInput]?: string } = {};
  if (after.customTypeId !== undefined) shownAfter.customTypeId = after.customTypeId ?? '';
  if (after.customValues !== undefined)
    shownAfter.customValues = JSON.stringify(after.customValues);
  if (after.kind !== undefined) {
    shownAfter.kind = RECORD_KIND_LABELS[after.kind];
  }
  if (after.name !== undefined) {
    shownAfter.name = after.name;
  }
  if (after.identifier !== undefined) {
    shownAfter.identifier = after.identifier;
  }
  if (after.expiresOn !== undefined) {
    shownAfter.expiresOn = after.expiresOn;
  }
  if (after.renewalNotes !== undefined) {
    shownAfter.renewalNotes = after.renewalNotes;
  }
  return patchChanges(RECORD_FIELD_LABELS, shownBefore, shownAfter);
}

/** Extra fields compared by key; a removed extra ends as empty. */
export function extraChanges(before: readonly Extra[], after: readonly Extra[]): FieldChange[] {
  const was = new Map(before.map((extra) => [extra.key, extra.value]));
  const now = new Map(after.map((extra) => [extra.key, extra.value]));
  const changes: FieldChange[] = [];
  for (const key of new Set([...was.keys(), ...now.keys()])) {
    const change = changed(key, was.get(key), now.get(key));
    if (change !== null) {
      changes.push(change);
    }
  }
  return changes;
}

/**
 * Every field of `after` whose shown value differs from `before`, in form
 * order. `after` is the patch: keys it leaves out are not compared. Items
 * also compare their details and extras; a type change relabels the type.
 */
export function fieldChanges(
  type: NodeType,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const [key, label] of Object.entries(FIELD_LABELS[type])) {
    if (!Object.hasOwn(after, key) || after[key] === undefined) {
      continue;
    }
    const change =
      type === 'item' && key === 'type'
        ? changed(label, typeLabel(before[key]), typeLabel(after[key]))
        : type === 'item' && key === 'extraMacs'
          ? changed(label, macsText(before[key]), macsText(after[key]))
          : changed(label, labelled(type, key, before[key]), labelled(type, key, after[key]));
    if (change !== null) {
      changes.push(change);
    }
  }
  if (type === 'item') {
    const itemType = after['type'] ?? before['type'];
    if (after['details'] !== undefined && isItemType(itemType)) {
      changes.push(
        ...detailChanges(itemType, asRecord(before['details']), asRecord(after['details'])),
      );
    }
    if (after['extras'] !== undefined) {
      changes.push(...extraChanges(asExtras(before['extras']), asExtras(after['extras'])));
    }
  }
  return changes;
}

function isItemType(value: unknown): value is ItemType {
  return typeof value === 'string' && Object.hasOwn(ITEM_TYPE_DEFINITIONS, value);
}

function typeLabel(value: unknown): string {
  return isItemType(value) ? ITEM_TYPE_DEFINITIONS[value].label : showValue(value);
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** A device's other MACs as the item page shows them: "aa:bb:… (NIC 2), …". */
function macsText(value: unknown): string {
  const list = z.safeParse(z.array(extraMacSchema), value ?? []);
  return list.success ? describeExtraMacs(list.data) : showValue(value);
}

function asExtras(value: unknown): readonly Extra[] {
  return Array.isArray(value) ? (value as Extra[]) : [];
}

/** "Name, IP address" for a list line. */
export function changedLabels(fields: readonly FieldChange[]): string {
  return fields.map((field) => field.label).join(', ');
}

const COUNT_WORDS: Readonly<Record<keyof CascadeCounts, readonly [string, string]>> = {
  properties: ['property', 'properties'],
  rooms: ['room', 'rooms'],
  racks: ['rack', 'racks'],
  items: ['device', 'devices'],
  drops: ['cable run', 'cable runs'],
  photos: ['photo', 'photos'],
  checklists: ['checklist', 'checklists'],
};

/** "2 rooms, 1 rack, 3 devices": what a delete removes besides the node; '' when nothing. */
export function describeCounts(counts: CascadeCounts): string {
  return (Object.keys(COUNT_WORDS) as (keyof CascadeCounts)[])
    .filter((key) => counts[key] > 0)
    .map((key) => `${String(counts[key])} ${COUNT_WORDS[key][counts[key] === 1 ? 0 : 1]}`)
    .join(', ');
}
