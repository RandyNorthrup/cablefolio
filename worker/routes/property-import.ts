// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  CABLE_TYPE_LABELS,
  type CableType,
  DROP_COLOR_LABELS,
  DROP_STATUS_LABELS,
  type FiberMode,
  LENGTH_UNITS,
  type LengthUnit,
  TERMINATION_TYPE_LABELS,
} from '../../shared/cable.ts';
import {
  IMPORTS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
  RACK_KIND_LABELS,
} from '../../shared/constants.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { cableDropInputSchema, type DropOrigin } from '../../shared/schemas/cable-drop.ts';
import {
  CONNECTION_MEDIUM_LABELS,
  connectionInputSchema,
  type ConnectionMedium,
  FIBER_MODE_LABELS,
  LINK_TERMINATION_LABELS,
  type LinkTermination,
} from '../../shared/schemas/connection.ts';
import {
  type ImportSkip,
  PROPERTY_IMPORT_KIND_LABELS,
  type PropertyImportKind,
  propertyImportRequestSchema,
  type PropertyImportResult,
  type PropertyImportRow,
  propertyImportRowSchema,
} from '../../shared/schemas/import.ts';
import { floorNameSchema } from '../../shared/schemas/plan-floor.ts';
import { rackInputSchema } from '../../shared/schemas/rack.ts';
import { ROOM_SPACE_TYPE_LABELS, roomInputSchema } from '../../shared/schemas/room.ts';
import { walkRooms } from '../../shared/tree.ts';
import { createConnection } from '../db/connections.ts';
import { insertQueueRows, type NewQueueRow } from '../db/imports.ts';
import { listItemsByProperty } from '../db/items.ts';
import { createFloor, floorNamed } from '../db/plan-floors.ts';
import { getProperty } from '../db/properties.ts';
import { createRack } from '../db/racks.ts';
import { createRoom } from '../db/rooms.ts';
import { clientTree } from '../db/tree.ts';
import { AppError, invalid, notFound } from '../http/errors.ts';
import { perAccountQuota } from '../http/quota.ts';
import { parseJsonBody } from '../http/validate.ts';
import { logChange, logCreate, logLink } from './history.ts';
import { assertImportOrigin, firstIssue, openBatch, skippedRow } from './import.ts';
import { assertNewDrop, saveDrop } from './rooms.ts';
import { assertConnection, assertRoomFloor } from './rules.ts';
import { importTesterResults } from './tester-results.ts';
import type { ImportRowKind } from '../../shared/schemas/import-batch.ts';
import type { Property } from '../../shared/schemas/property.ts';
import type { ClientTree, PropertyTree } from '../../shared/schemas/responses.ts';
import type { Room } from '../../shared/schemas/room.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// POST /api/properties/:id/import  a one-time seed of a property's rooms,
// racks, cable runs, or links from a spreadsheet the browser has parsed and
// mapped (src/import/property-mapping.ts). Each row's values
// arrive as words and are read the way the matching form would read them:
// a room, device, or rack by its name among what the property holds (a name
// two nodes share is refused, since guessing would file the row under the
// wrong one), a cable type or a rack's form factor by its label or its key,
// a number as a number. Each row is created through the same repository
// call and rules the form uses, with the same history row; a row that
// cannot be is skipped with its reason and the rest go on; the property
// gets one `import_completed` row summing up. Rows are written one after
// another, so an error part-way answers with that error and nothing partial
// is reported as success. Devices are imported on a room's page
// (worker/routes/import.ts); this route is for everything around them.
//
// Tester results are read by worker/routes/tester-results.ts, and can be
// previewed first: POST /api/properties/:id/import/preview takes the same body
// and answers the same result with nothing written. The preview is outside the
// import quota, since it writes nothing and a person may check a file several
// times while mapping it.

export const propertyImportRoutes = new Hono<AppEnv>();

const PATH = '/properties/:id/import';
const PREVIEW_PATH = `${PATH}/preview`;

propertyImportRoutes.post(
  PATH,
  perAccountQuota({
    kind: 'import',
    max: IMPORTS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'imports',
  }),
);

/** One row's outcome: what was made, or why it was not. */
type Outcome = { readonly node: { id: string; name: string } } | { readonly reason: string };

/** A lookup's answer: the one node of that name, or why there is not one. */
type Found<T> = { readonly node: T } | { readonly reason: string };

/** The kinds that make new nodes, one per row; tester results add readings instead. */
type NodeImportKind = Exclude<PropertyImportKind, 'readings'>;

/** "2 rooms", "1 cable run": the count the history writes. */
const SINGULAR: Readonly<Record<NodeImportKind, string>> = {
  rooms: 'room',
  racks: 'rack',
  drops: 'cable run',
  links: 'link',
};

/** The queue's word for what each kind makes. */
const QUEUE_KIND: Readonly<Record<NodeImportKind, ImportRowKind>> = {
  rooms: 'room',
  racks: 'rack',
  drops: 'drop',
  links: 'link',
};

/** What a row of a kind is called before it is made: its name, label, or ends. */
function rowLabel(kind: NodeImportKind, row: PropertyImportRow): string {
  switch (kind) {
    case 'drops': {
      return text(row, 'label');
    }
    case 'links': {
      return [text(row, 'a'), text(row, 'b')].filter((end) => end !== '').join(' → ');
    }
    case 'rooms':
    case 'racks': {
      return text(row, 'name');
    }
  }
}

/** Text compared the way a person reads names: trimmed, case-folded. */
function fold(text: string): string {
  return text.trim().toLowerCase();
}

/** "Wall-mount", "wall_mount", "WALL MOUNT" as one: lower-case words. */
function words(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/[^a-z\d]+/gu, ' ')
    .trim();
}

function text(row: PropertyImportRow, key: string): string {
  return (row[key] ?? '').trim();
}

/** The key whose own name or label the words name, or why none does. */
function keyByWords<K extends string>(
  labels: Readonly<Record<K, string>>,
  raw: string,
  what: string,
): Found<K> {
  const wanted = words(raw);
  for (const [key, label] of Object.entries(labels) as [K, string][]) {
    if (words(key) === wanted || words(label) === wanted) {
      return { node: key };
    }
  }
  return { reason: `Unknown ${what} "${raw.trim()}"` };
}

/** A number the row gives, null for a blank, or why the text is not one. */
function numberOf(raw: string, what: string): Found<number | null> {
  if (raw === '') {
    return { node: null };
  }
  const value = Number(raw);
  return Number.isFinite(value) ? { node: value } : { reason: `${what} "${raw}" is not a number` };
}

/** A whole number the row gives, null for a blank, or why the text is not one. */
function integerOf(raw: string, what: string): Found<number | null> {
  const found = numberOf(raw, what);
  if ('reason' in found || found.node === null || Number.isInteger(found.node)) {
    return found;
  }
  return { reason: `${what} "${raw}" is not a whole number` };
}

/** The row's field read through a Zod schema, or the first thing wrong with it. */
function parse<T>(schema: z.ZodMiniType<T>, value: unknown): Found<T> {
  const parsed = z.safeParse(schema, value);
  return parsed.success ? { node: parsed.data } : { reason: firstIssue(parsed.error) };
}

/** A rule's refusal as a skip reason; anything else is the failure it is. */
function reasonOf(error: unknown): string {
  if (error instanceof AppError) {
    return error.message;
  }
  throw error;
}

interface Named {
  readonly id: string;
  readonly name: string;
}

interface RackNamed extends Named {
  readonly roomId: string;
}

/**
 * What the property already holds, by name, and what this import adds as it
 * goes: a room, rack, or device is found by its name among those, and a
 * name two share is refused rather than guessed.
 */
class Names {
  private readonly rooms = new Map<string, Room[]>();
  private readonly racks = new Map<string, RackNamed[]>();
  private readonly devices = new Map<string, Named[]>();
  /** A run under its label and under its cable ID, since a file may name either. */
  private readonly drops = new Map<string, Named[]>();

  constructor(property: PropertyTree, inventory: readonly Named[]) {
    walkRooms(property.rooms, property.property.id, (tree) => {
      this.rememberRoom(tree.room);
      for (const rack of tree.racks) {
        this.rememberRack(rack.rack);
        for (const item of rack.items) {
          this.rememberDevice(item);
        }
      }
      for (const item of tree.items) {
        this.rememberDevice(item);
      }
      for (const drop of tree.drops) {
        const run = { id: drop.id, name: drop.label };
        push(this.drops, drop.label, run);
        if (drop.cableId !== '' && fold(drop.cableId) !== fold(drop.label)) {
          push(this.drops, drop.cableId, run);
        }
      }
    });
    for (const item of inventory) {
      this.rememberDevice(item);
    }
  }

  rememberRoom(room: Room): void {
    push(this.rooms, room.name, room);
  }

  rememberRack(rack: RackNamed): void {
    push(this.racks, rack.name, rack);
  }

  private rememberDevice(item: Named): void {
    const known = this.devices.get(fold(item.name)) ?? [];
    if (!known.some((entry) => entry.id === item.id)) {
      push(this.devices, item.name, item);
    }
  }

  room(name: string): Found<Room> {
    return one(this.rooms, name, 'room');
  }

  rack(name: string): Found<RackNamed> {
    return one(this.racks, name, 'rack');
  }

  device(name: string): Found<Named> {
    return one(this.devices, name, 'device');
  }

  drop(name: string): Found<Named> {
    return one(this.drops, name, 'cable run');
  }

  /** Whether a room of this name already sits under this parent (null for the property itself). */
  roomExists(name: string, parentRoomId: string | null): boolean {
    return (this.rooms.get(fold(name)) ?? []).some((room) => room.parentRoomId === parentRoomId);
  }

  rackExists(name: string, roomId: string): boolean {
    return (this.racks.get(fold(name)) ?? []).some((rack) => rack.roomId === roomId);
  }

  /** What a run's end names: a device first, then a rack, then a room. */
  origin(name: string, port: number | null): Found<DropOrigin> {
    const device = this.device(name);
    if ('node' in device) {
      return { node: { type: 'item', id: device.node.id, port } };
    }
    const rack = this.rack(name);
    if ('node' in rack) {
      return { node: { type: 'rack', id: rack.node.id, port } };
    }
    const room = this.room(name);
    if ('node' in room) {
      return { node: { type: 'room', id: room.node.id, port } };
    }
    return { reason: `No device, rack, or room called "${name.trim()}" in this property` };
  }
}

function push<T>(map: Map<string, T[]>, name: string, entry: T): void {
  const key = fold(name);
  map.set(key, [...(map.get(key) ?? []), entry]);
}

function one<T>(map: ReadonlyMap<string, T[]>, name: string, what: string): Found<T> {
  const matches = map.get(fold(name)) ?? [];
  const [first] = matches;
  if (first === undefined) {
    return { reason: `No ${what} called "${name.trim()}" in this property` };
  }
  if (matches.length > 1) {
    return {
      reason: `${String(matches.length)} ${what}s are called "${name.trim()}"; make the name unique first`,
    };
  }
  return { node: first };
}

/** A blank short ID leaves the field out, so the naming scheme gives one, as the form does. */
function identifierOf(row: PropertyImportRow): { identifier?: string } {
  const identifier = text(row, 'identifier');
  return identifier === '' ? {} : { identifier };
}

async function importRoom(
  c: Context<AppEnv>,
  names: Names,
  property: Property,
  row: PropertyImportRow,
): Promise<Outcome> {
  const parentName = text(row, 'parent');
  let parentRoomId: string | null = null;
  if (parentName !== '') {
    const parent = names.room(parentName);
    if ('reason' in parent) {
      return parent;
    }
    parentRoomId = parent.node.id;
  }
  const spaceRaw = text(row, 'spaceType');
  const space =
    spaceRaw === '' ? { node: 'interior' } : keyByWords(ROOM_SPACE_TYPE_LABELS, spaceRaw, 'space');
  if ('reason' in space) {
    return space;
  }
  const name = text(row, 'name');
  if (names.roomExists(name, parentRoomId)) {
    return { reason: `A room called "${name}" is already there` };
  }
  // The Floor column names a floor of the property: an existing one matched by
  // name ignoring case and space, or a new floor raised for a story the sheet
  // is the first to mention. The text is kept beside the link so the sheet
  // still reads back exactly as it was imported.
  const floorLabel = text(row, 'floor');
  let floorId: string | null = null;
  if (floorLabel !== '') {
    const floorName = parse(floorNameSchema, floorLabel);
    if ('reason' in floorName) {
      return floorName;
    }
    const existing = await floorNamed(c.env.DB, property.id, floorName.node);
    const floor = existing ?? (await createFloor(c.env.DB, property.id, { name: floorName.node }));
    floorId = floor.id;
  }
  const input = parse(roomInputSchema, {
    name,
    ...identifierOf(row),
    spaceType: space.node,
    floorId,
    floor: floorLabel,
  });
  if ('reason' in input) {
    return input;
  }
  await assertRoomFloor(c.env.DB, property.id, input.node.floorId);
  const room = await createRoom(c.env.DB, property.id, parentRoomId, input.node);
  await logCreate(c, 'room', room.id, 'Room');
  names.rememberRoom(room);
  return { node: { id: room.id, name: room.name } };
}

async function importRack(
  c: Context<AppEnv>,
  names: Names,
  row: PropertyImportRow,
): Promise<Outcome> {
  const room = names.room(text(row, 'room'));
  if ('reason' in room) {
    return room;
  }
  const kindRaw = text(row, 'kind');
  const kind = kindRaw === '' ? { node: '' } : keyByWords(RACK_KIND_LABELS, kindRaw, 'form factor');
  if ('reason' in kind) {
    return kind;
  }
  const units = integerOf(text(row, 'units'), 'Height');
  if ('reason' in units) {
    return units;
  }
  const name = text(row, 'name');
  if (names.rackExists(name, room.node.id)) {
    return { reason: `A rack called "${name}" is already in ${room.node.name}` };
  }
  const input = parse(rackInputSchema, {
    name,
    ...identifierOf(row),
    depth: text(row, 'depth'),
    mountType: text(row, 'mountType'),
    kind: kind.node,
    role: text(row, 'role'),
    units: units.node,
  });
  if ('reason' in input) {
    return input;
  }
  const rack = await createRack(c.env.DB, room.node.id, input.node);
  await logCreate(c, 'rack', rack.id, 'Rack');
  names.rememberRack(rack);
  return { node: { id: rack.id, name: rack.name } };
}

/** A run's end from a name and a port column, or null when the row names none. */
function endOf(
  names: Names,
  row: PropertyImportRow,
  nameKey: string,
  portKey: string,
): Found<DropOrigin | null> {
  const name = text(row, nameKey);
  if (name === '') {
    return { node: null };
  }
  const port = integerOf(text(row, portKey), 'Port');
  if ('reason' in port) {
    return port;
  }
  return names.origin(name, port.node);
}

/** A choice column read by its label or key, or the default when blank. */
function choiceOf<K extends string>(
  labels: Readonly<Record<K, string>>,
  raw: string,
  what: string,
  fallback: K,
): Found<K> {
  return raw === '' ? { node: fallback } : keyByWords(labels, raw, what);
}

const LENGTH_UNIT_LABELS: Readonly<Record<LengthUnit, string>> = Object.fromEntries(
  LENGTH_UNITS.map((unit) => [unit, unit]),
) as Record<LengthUnit, string>;

/** A color column, or null when blank. */
function colorOf(raw: string): Found<string | null> {
  return raw === '' ? { node: null } : keyByWords(DROP_COLOR_LABELS, raw, 'color');
}

/** A cable-type column, or null when blank. */
function cableTypeOf(raw: string): Found<CableType | null> {
  return raw === '' ? { node: null } : keyByWords(CABLE_TYPE_LABELS, raw, 'cable type');
}

async function importDrop(
  c: Context<AppEnv>,
  names: Names,
  property: Property,
  row: PropertyImportRow,
): Promise<Outcome> {
  const room = names.room(text(row, 'room'));
  if ('reason' in room) {
    return room;
  }
  const cableType = choiceOf(CABLE_TYPE_LABELS, text(row, 'cableType'), 'cable type', 'cat6');
  const termination = choiceOf(
    TERMINATION_TYPE_LABELS,
    text(row, 'terminationType'),
    'termination',
    'rj45_keystone',
  );
  const lengthValue = numberOf(text(row, 'lengthValue'), 'Length');
  const lengthUnit = choiceOf(LENGTH_UNIT_LABELS, text(row, 'lengthUnit'), 'length unit', 'ft');
  const status = choiceOf(DROP_STATUS_LABELS, text(row, 'status'), 'status', 'active');
  const color = colorOf(text(row, 'color'));
  const fromNode = endOf(names, row, 'from', 'fromPort');
  const toNode = endOf(names, row, 'to', 'toPort');
  for (const found of [
    cableType,
    termination,
    lengthValue,
    lengthUnit,
    status,
    color,
    fromNode,
    toNode,
  ]) {
    if ('reason' in found) {
      return found;
    }
  }
  const input = parse(cableDropInputSchema, {
    cableId: text(row, 'cableId'),
    label: text(row, 'label'),
    ...identifierOf(row),
    lengthValue: 'node' in lengthValue ? lengthValue.node : null,
    lengthUnit: 'node' in lengthUnit ? lengthUnit.node : 'ft',
    cableType: 'node' in cableType ? cableType.node : 'cat6',
    terminationType: 'node' in termination ? termination.node : 'rj45_keystone',
    fromLocationText: text(row, 'fromLocationText'),
    fromNode: 'node' in fromNode ? fromNode.node : null,
    toNode: 'node' in toNode ? toNode.node : null,
    color: 'node' in color ? color.node : null,
    status: 'node' in status ? status.node : 'active',
  });
  if ('reason' in input) {
    return input;
  }
  try {
    await assertNewDrop(c.env.DB, room.node, input.node);
  } catch (error) {
    return { reason: reasonOf(error) };
  }
  const drop = await saveDrop(c, room.node, property.clientId, input.node);
  return { node: { id: drop.id, name: drop.label } };
}

async function importLink(
  c: Context<AppEnv>,
  names: Names,
  property: Property,
  row: PropertyImportRow,
): Promise<Outcome> {
  const a = names.device(text(row, 'a'));
  const b = names.device(text(row, 'b'));
  const aPort = integerOf(text(row, 'aPort'), 'Port A');
  const bPort = integerOf(text(row, 'bPort'), 'Port B');
  const medium = choiceOf<ConnectionMedium>(
    CONNECTION_MEDIUM_LABELS,
    text(row, 'medium'),
    'medium',
    'cable',
  );
  const cableType = cableTypeOf(text(row, 'cableType'));
  const color = colorOf(text(row, 'color'));
  const lengthValue = numberOf(text(row, 'lengthValue'), 'Length');
  const lengthUnit = choiceOf(LENGTH_UNIT_LABELS, text(row, 'lengthUnit'), 'length unit', 'ft');
  for (const found of [a, b, aPort, bPort, medium, cableType, color, lengthValue, lengthUnit]) {
    if ('reason' in found) {
      return found;
    }
  }
  if (!('node' in a) || !('node' in b) || !('node' in medium)) {
    return { reason: 'A link names two devices' };
  }
  // A cable ends in RJ45 unless the row says keystone; fiber in LC unless it
  // says SC, and carries a mode; a mesh or VPN link has neither, as the rules say.
  const wired = medium.node === 'cable' || medium.node === 'fiber';
  const termination = wired
    ? choiceOf<LinkTermination>(
        LINK_TERMINATION_LABELS,
        text(row, 'termination'),
        'termination',
        medium.node === 'cable' ? 'rj45' : 'lc',
      )
    : { node: null };
  const fiberRaw = text(row, 'fiberMode');
  const fiberMode =
    medium.node === 'fiber'
      ? choiceOf<FiberMode>(FIBER_MODE_LABELS, fiberRaw, 'fiber mode', 'single_mode')
      : fiberRaw === ''
        ? { node: null }
        : keyByWords(FIBER_MODE_LABELS, fiberRaw, 'fiber mode');
  if ('reason' in termination) {
    return termination;
  }
  if ('reason' in fiberMode) {
    return fiberMode;
  }
  // The run that carries a link between rooms, named by its label or cable ID.
  const dropName = text(row, 'drop');
  const drop = dropName === '' ? { node: null } : names.drop(dropName);
  if ('reason' in drop) {
    return drop;
  }
  const input = parse(connectionInputSchema, {
    a: { itemId: a.node.id, port: 'node' in aPort ? aPort.node : null },
    b: { itemId: b.node.id, port: 'node' in bPort ? bPort.node : null },
    medium: medium.node,
    fiberMode: fiberMode.node,
    termination: termination.node,
    dropId: drop.node === null ? null : drop.node.id,
    label: text(row, 'label'),
    cableType: 'node' in cableType ? cableType.node : null,
    color: 'node' in color ? color.node : null,
    lengthValue: 'node' in lengthValue ? lengthValue.node : null,
    lengthUnit: 'node' in lengthUnit ? lengthUnit.node : 'ft',
    notes: '',
  });
  if ('reason' in input) {
    return input;
  }
  try {
    await assertConnection(c.env.DB, property.clientId, input.node);
  } catch (error) {
    return { reason: reasonOf(error) };
  }
  const connection = await createConnection(c.env.DB, property.clientId, input.node);
  await logLink(c, 'linked', connection);
  return { node: { id: connection.id, name: `${a.node.name} → ${b.node.name}` } };
}

async function importOne(
  c: Context<AppEnv>,
  kind: NodeImportKind,
  names: Names,
  property: Property,
  row: PropertyImportRow,
): Promise<Outcome> {
  switch (kind) {
    case 'rooms': {
      return await importRoom(c, names, property, row);
    }
    case 'racks': {
      return await importRack(c, names, row);
    }
    case 'drops': {
      return await importDrop(c, names, property, row);
    }
    case 'links': {
      return await importLink(c, names, property, row);
    }
  }
}

/** The property a route names, its client's tree, and its own branch of it; 404 when there is none. */
async function propertyBranch(
  c: Context<AppEnv>,
  id: string,
): Promise<{ property: Property; tree: ClientTree; branch: PropertyTree }> {
  const property = await getProperty(c.env.DB, id);
  if (property === null) {
    throw notFound('Property');
  }
  const tree = await clientTree(c.env.DB, property.clientId);
  const branch = tree?.properties.find((entry) => entry.property.id === id);
  if (tree === null || branch === undefined) {
    throw notFound('Property');
  }
  return { property, tree, branch };
}

propertyImportRoutes.post(PREVIEW_PATH, async (c) => {
  const { kind, rows, dateOrder } = await parseJsonBody(c, propertyImportRequestSchema);
  if (kind !== 'readings') {
    throw invalid('Only tester results are previewed; the other kinds are imported directly');
  }
  const { tree, branch } = await propertyBranch(c, c.req.param('id'));
  return c.json(
    await importTesterResults(c, tree, branch, rows, {
      preview: true,
      dateOrder: dateOrder ?? null,
      fileName: '',
      asOf: undefined,
    }),
  );
});

propertyImportRoutes.post(PATH, async (c) => {
  const id = c.req.param('id');
  const { kind, rows, dateOrder, fileName, asOf, columns } = await parseJsonBody(
    c,
    propertyImportRequestSchema,
  );
  // A spreadsheet that is an IT Glue, Hudu, or Passportal export is a paid
  // plan's import whatever page read it.
  await assertImportOrigin(c, 'spreadsheet', columns);
  const { property, tree, branch } = await propertyBranch(c, id);
  if (kind === 'readings') {
    return c.json(
      await importTesterResults(c, tree, branch, rows, {
        preview: false,
        dateOrder: dateOrder ?? null,
        fileName,
        asOf,
      }),
    );
  }
  // Every row lands in a batch for the review: what was made waits to be
  // verified, and what was not says why.
  const batchId = await openBatch(c, {
    clientId: property.clientId,
    propertyId: property.id,
    source: 'spreadsheet',
    fileName,
    asOf,
  });
  const names = new Names(branch, await listItemsByProperty(c.env.DB, id));
  const skipped: ImportSkip[] = [];
  const nodes: PropertyImportResult['nodes'] = [];
  const queue: NewQueueRow[] = [];
  for (const [index, raw] of rows.entries()) {
    const row = z.safeParse(propertyImportRowSchema, raw);
    if (!row.success) {
      skipped.push({ index, reason: 'Not a row of text cells' });
      queue.push(skippedRow(index, QUEUE_KIND[kind], '', 'Not a row of text cells'));
      continue;
    }
    const outcome = await importOne(c, kind, names, property, row.data);
    if ('reason' in outcome) {
      skipped.push({ index, reason: outcome.reason });
      queue.push(skippedRow(index, QUEUE_KIND[kind], rowLabel(kind, row.data), outcome.reason));
    } else {
      nodes.push(outcome.node);
      queue.push({
        position: index,
        ref: '',
        kind: QUEUE_KIND[kind],
        action: 'create',
        targetId: outcome.node.id,
        label: outcome.node.name,
        detail: property.name,
        changes: [],
        sealed: null,
      });
    }
  }
  await insertQueueRows(c.env.DB, batchId, queue);
  if (nodes.length > 0) {
    const what =
      nodes.length === 1 ? SINGULAR[kind] : midSentence(PROPERTY_IMPORT_KIND_LABELS[kind]);
    const left =
      skipped.length === 0
        ? ''
        : `; ${String(skipped.length)} ${skipped.length === 1 ? 'row' : 'rows'} skipped`;
    await logChange(c, {
      action: 'import_completed',
      type: 'property',
      id,
      summary: `${String(nodes.length)} ${what} from a spreadsheet${left}`,
    });
  }
  const body: PropertyImportResult = {
    created: nodes.length,
    skipped,
    nodes,
    preview: false,
    matched: [],
    batchId,
    proposed: 0,
  };
  return c.json(body);
});
