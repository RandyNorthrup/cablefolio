// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { COMPLETENESS_MISSING_SHOWN } from './constants.ts';
import { addressText } from './directions.ts';
import { commonRecord } from './i18n/index.ts';
import { ADDRESSED_TYPES, isRackOnly } from './item-types.ts';
import { idSchema, nodeTypeSchema } from './schemas/common.ts';
import { PROPERTY_ACCESS_FIELDS } from './schemas/property.ts';
import { itemsIn, walkRooms } from './tree.ts';
import type { CableDrop } from './schemas/cable-drop.ts';
import type { NodeType } from './schemas/common.ts';
import type { Item } from './schemas/item.ts';
import type { Property } from './schemas/property.ts';
import type { RoomTree } from './schemas/responses.ts';

// How completely a property is documented: a score from facts the property tree
// already holds — each device's serial, MAC, and place, each run's cable ID,
// length, far end, and test, each room — plus three the tree does not carry
// (which devices have a photo, which rooms are drawn on a floor plan, how many
// contacts the property has), which the Worker counts beside it.
//
// The score is a set of checks, each a share of the things it is about: "of
// the 12 devices that should have a serial, 9 do". A check with nothing to be
// about (no runs, so no run is untested) does not apply and is left out, so a
// wireless-only site is not marked down for cabling it does not have. The
// percentage is the mean of the checks that apply, each weighted the same —
// one forgotten photo on a site with three devices weighs what it should,
// rather than vanishing into a hundred well-recorded runs — rounded down, so
// 100 means every check is complete and nothing less ever reads as 100.
//
// An empty property is not complete. Two checks ask whether there is anything
// recorded at all (a room, a device), and they always apply: without them a
// property with an address, a contact, and nothing else would score 100,
// because every check about devices and runs would have nothing to be about.

export const COMPLETENESS_CHECKS = [
  'address',
  'contacts',
  'access',
  'rooms',
  'devices',
  'deviceSerial',
  'deviceMac',
  'devicePhoto',
  'devicePlace',
  'runCableId',
  'runLength',
  'runFarEnd',
  'runTested',
  'roomOnPlan',
] as const;
export type CompletenessCheckKey = (typeof COMPLETENESS_CHECKS)[number];

/** What a check asks, said of what is missing: "Devices without a serial". */
export const COMPLETENESS_CHECK_LABELS: Readonly<Record<CompletenessCheckKey, string>> =
  commonRecord({
    address: 'label.completeness_check.address',
    contacts: 'label.completeness_check.contacts',
    access: 'label.completeness_check.access',
    rooms: 'label.completeness_check.rooms',
    devices: 'label.completeness_check.devices',
    deviceSerial: 'label.completeness_check.deviceserial',
    deviceMac: 'label.completeness_check.devicemac',
    devicePhoto: 'label.completeness_check.devicephoto',
    devicePlace: 'label.completeness_check.deviceplace',
    runCableId: 'label.completeness_check.runcableid',
    runLength: 'label.completeness_check.runlength',
    runFarEnd: 'label.completeness_check.runfarend',
    runTested: 'label.completeness_check.runtested',
    roomOnPlan: 'label.completeness_check.roomonplan',
  });

/** A node a check found missing something, named the way its page names it. */
export const completenessNodeSchema = z.object({
  type: nodeTypeSchema,
  id: idSchema,
  name: z.string(),
});
export type CompletenessNode = z.infer<typeof completenessNodeSchema>;

export const completenessCheckSchema = z.object({
  key: z.enum(COMPLETENESS_CHECKS),
  /** How many of the things the check is about are documented. */
  done: z.int(),
  /** How many things the check is about; a check that does not apply is not listed at all. */
  total: z.int(),
  /** The first COMPLETENESS_MISSING_SHOWN undocumented nodes, for links; empty for a property-level check. */
  missing: z.array(completenessNodeSchema),
});
export type CompletenessCheck = z.infer<typeof completenessCheckSchema>;

export const completenessSchema = z.object({
  /** 0–100, rounded down: 100 only when every check that applies is complete. */
  percent: z.int(),
  /** The checks that apply, in COMPLETENESS_CHECKS order. */
  checks: z.array(completenessCheckSchema),
});
export type Completeness = z.infer<typeof completenessSchema>;

export const completenessEnvelopeSchema = z.object({ completeness: completenessSchema });

/** Everything the score is made from: the property's tree and the counts the tree does not carry. */
export interface CompletenessFacts {
  readonly property: Pick<
    Property,
    | 'addressLine1'
    | 'addressLine2'
    | 'city'
    | 'region'
    | 'postalCode'
    | (typeof PROPERTY_ACCESS_FIELDS)[number]
  >;
  /** Whether sealed access codes are stored for the property (never the codes). */
  readonly accessCodes: boolean;
  readonly contacts: number;
  /** The property's rooms with everything in them. */
  readonly rooms: readonly RoomTree[];
  /** The property's devices that are in no room and no rack (its inventory). */
  readonly unplaced: readonly Item[];
  /** Ids of the nodes with at least one current photo. */
  readonly photographed: ReadonlySet<string>;
  /** Ids of the rooms outlined on one of the property's drawn floor plans. */
  readonly onPlan: ReadonlySet<string>;
}

/** A thing a check is about, and whether it is documented. */
interface Subject {
  readonly node: CompletenessNode | null;
  readonly ok: boolean;
}

function check(key: CompletenessCheckKey, subjects: readonly Subject[]): CompletenessCheck {
  return {
    key,
    done: subjects.filter((subject) => subject.ok).length,
    total: subjects.length,
    missing: subjects
      .filter((subject) => !subject.ok)
      .flatMap((subject) => (subject.node === null ? [] : [subject.node]))
      .slice(0, COMPLETENESS_MISSING_SHOWN),
  };
}

/** A yes-or-no fact of the property itself: one subject, documented or not. */
function fact(ok: boolean): Subject[] {
  return [{ node: null, ok }];
}

function node(type: NodeType, id: string, name: string): CompletenessNode {
  return { type, id, name };
}

/** A run as its page names it: the cable ID, else the label. */
function runName(drop: CableDrop): string {
  return drop.cableId === '' ? drop.label : drop.cableId;
}

/** Every device of the property worth documenting: no rack-only parts, nothing retired. */
function devicesOf(facts: CompletenessFacts): Item[] {
  const placed = itemsIn(facts.rooms).map((entry) => entry.item);
  return [...placed, ...facts.unplaced].filter(
    (item) => !isRackOnly(item.type) && item.status !== 'retired',
  );
}

/** Every room, nested ones included, and every active run in them. */
function roomsAndRuns(rooms: readonly RoomTree[]): {
  readonly rooms: RoomTree[];
  readonly runs: CableDrop[];
} {
  const all: RoomTree[] = [];
  const runs: CableDrop[] = [];
  walkRooms(rooms, '', (room) => {
    all.push(room);
    runs.push(...room.drops.filter((drop) => drop.status === 'active'));
  });
  return { rooms: all, runs };
}

/** The checks that apply to a property, and how complete each is. */
export function completenessChecks(facts: CompletenessFacts): CompletenessCheck[] {
  const devices = devicesOf(facts);
  const { rooms, runs } = roomsAndRuns(facts.rooms);
  const device = (item: Item, ok: boolean): Subject => ({
    node: node('item', item.id, item.name),
    ok,
  });
  const run = (drop: CableDrop, ok: boolean): Subject => ({
    node: node('drop', drop.id, runName(drop)),
    ok,
  });
  const subjects: Readonly<Record<CompletenessCheckKey, readonly Subject[]>> = {
    address: fact(addressText(facts.property) !== ''),
    contacts: fact(facts.contacts > 0),
    access: fact(
      facts.accessCodes || PROPERTY_ACCESS_FIELDS.some((key) => facts.property[key] !== ''),
    ),
    rooms: fact(rooms.length > 0),
    devices: fact(devices.length > 0),
    deviceSerial: devices.map((item) => device(item, item.serial !== '')),
    deviceMac: devices
      .filter((item) => ADDRESSED_TYPES.has(item.type))
      .map((item) => device(item, item.macAddress !== '')),
    devicePhoto: devices.map((item) => device(item, facts.photographed.has(item.id))),
    // A spare is meant to sit on the shelf: having no room is not a gap.
    devicePlace: devices
      .filter((item) => item.status !== 'spare')
      .map((item) => device(item, item.roomId !== null || item.rackId !== null)),
    runCableId: runs.map((drop) => run(drop, drop.cableId !== '')),
    runLength: runs.map((drop) => run(drop, drop.lengthValue !== null)),
    runFarEnd: runs.map((drop) => run(drop, drop.toNode !== null)),
    runTested: runs.map((drop) => run(drop, drop.testResult !== '' || drop.testedOn !== null)),
    roomOnPlan: rooms.map((room) => ({
      node: node('room', room.room.id, room.room.name),
      ok: facts.onPlan.has(room.room.id),
    })),
  };
  return COMPLETENESS_CHECKS.map((key) => check(key, subjects[key])).filter(
    (entry) => entry.total > 0,
  );
}

/** The percentage: the mean of the checks that apply, rounded down. */
export function completenessPercent(checks: readonly CompletenessCheck[]): number {
  if (checks.length === 0) {
    return 0;
  }
  const mean = checks.reduce((sum, entry) => sum + entry.done / entry.total, 0) / checks.length;
  return Math.floor(mean * 100);
}

/** A property's documentation score and what is missing from it. */
export function scoreProperty(facts: CompletenessFacts): Completeness {
  const checks = completenessChecks(facts);
  return { percent: completenessPercent(checks), checks };
}

/** The checks with something missing, in order: what the page and the report list. */
export function gapsOf(completeness: Completeness): CompletenessCheck[] {
  return completeness.checks.filter((entry) => entry.done < entry.total);
}
