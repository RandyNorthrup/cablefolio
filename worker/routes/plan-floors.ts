// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { DEFAULT_ITEM_FACE, HTTP_STATUS, PLAN_SHEET_HEADER_BYTES } from '../../shared/constants.ts';
import { isRackOnly, type ItemType, ITEM_TYPE_DEFINITIONS } from '../../shared/item-types.ts';
import {
  BLANK_PLAN_SIZE,
  enclosingRooms,
  type PlanSize,
  sheetPlanSize,
} from '../../shared/plan-geometry.ts';
import { DEFAULT_ITEM_STATUS, type ItemInput } from '../../shared/schemas/item.ts';
import { photoContentTypeSchema } from '../../shared/schemas/photo.ts';
import {
  floorInputSchema,
  floorOrderSchema,
  floorPatchSchema,
  type PlanMarkerKind,
  type PlanPointValue,
  type PlanShapeInput,
  type PlanShapeKind,
  planShapeInputSchema,
  type PlanShapePatch,
  planShapePatchSchema,
  shapeLinkIsWhole,
} from '../../shared/schemas/plan-floor.ts';
import { isPlanImage } from '../../shared/schemas/plan.ts';
import { getAttachment } from '../db/attachments.ts';
import { getChecklist, getChecklistItem } from '../db/checklists.ts';
import { createItem, getItem, moveItem } from '../db/items.ts';
import { pathFor } from '../db/paths.ts';
import {
  createFloor,
  createShape,
  deleteFloor,
  deleteShape,
  getFloor,
  getShape,
  listFloors,
  listShapes,
  reorderFloors,
  shapeFloorId,
  updateFloor,
  updateShape,
} from '../db/plan-floors.ts';
import { getProperty } from '../db/properties.ts';
import { getRoom } from '../db/rooms.ts';
import { canReach } from '../http/client-scope.ts';
import {
  AppError,
  invalid,
  isIdentifierTaken,
  notFound,
  unsupportedMedia,
} from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { shownDimensions } from '../photos/dimensions.ts';
import { logChange, logCreate } from './history.ts';
import { resolveItemName } from './rules.ts';
import type { NodeType } from '../../shared/schemas/common.ts';
import type { Room } from '../../shared/schemas/room.ts';
import type { AppEnv } from '../app-env.ts';
import type { StoredFloor, StoredShape } from '../db/plan-floors.ts';
import type { Context } from 'hono';

// The floors of a property and the shapes drawn on them (migration 0044):
//   GET    /api/properties/:id/floors            every floor, ground-up
//   POST   /api/properties/:id/floors            add one { name?, level? }
//   PUT    /api/properties/:id/floors/order      reorder { ids }
//   PATCH  /api/floors/:id                       rename, re-level, set underlay or scale
//   DELETE /api/floors/:id                        remove it and its shapes
//   GET    /api/floors/:id/shapes                every shape, in draw order
//   POST   /api/floors/:id/shapes                draw one
//   PATCH  /api/shapes/:id                        move, relabel, reorder, or relink one
//   DELETE /api/shapes/:id                        erase one
//
// A floor belongs to a property and cascades away with it; a shape belongs to
// a floor and cascades with the floor. A shape may name a node (a room it
// outlines, or the device/rack/run its marker stands for); the link is whole
// or absent, and the named node must belong to the floor's property. An
// underlay must be a plan image belonging to that property too. Global floor
// and shape URLs enforce their owning client's access before reading or writing.
//
// Two rules tie the drawing to the tree. A marker dropped inside a room with no
// node of its own raises a real device in that room and links to it: an outlet
// marker raises an outlet, and a marker carrying a chosen device type raises a
// device of that type (D7, the palette that creates on drop). And a device or
// outlet marker that lands inside a room outline belongs to that room in the
// tree: drawing or dragging it into a room's outline moves the item there
// (D3/D4, the plan side of E3/E4).

export const planFloorRoutes = new Hono<AppEnv>();

function idParam(c: Context<AppEnv>, name: string): string {
  return z.parse(z.string(), c.req.param(name));
}

/** The property named by :id, or a 404 when there is none. */
async function requireProperty(c: Context<AppEnv>, id = idParam(c, 'id')): Promise<string> {
  const property = await getProperty(c.env.DB, id);
  if (property === null || !(await canReach(c, property.clientId))) {
    throw notFound('Property');
  }
  return id;
}

/** The floor named by :id, or a 404 when there is none. */
async function requireFloor(c: Context<AppEnv>, id = idParam(c, 'id')): Promise<StoredFloor> {
  const floor = await getFloor(c.env.DB, id);
  if (floor === null) {
    throw notFound('Floor');
  }
  await requireProperty(c, floor.propertyId);
  return floor;
}

async function requireShapeFloor(c: Context<AppEnv>): Promise<StoredFloor> {
  const floorId = await shapeFloorId(c.env.DB, idParam(c, 'id'));
  if (floorId === null) throw notFound('The shape');
  return await requireFloor(c, floorId);
}

/** Resolve current ownership before a linked name, file, or device can affect a floor. */
async function checkPropertyPath(
  c: Context<AppEnv>,
  propertyId: string,
  type: NodeType,
  id: string,
): Promise<void> {
  const path = await pathFor(c.env.DB, type, id);
  const clientId = path?.[0]?.id;
  if (path === null || clientId === undefined || !(await canReach(c, clientId))) {
    throw notFound('The linked record');
  }
  if (!path.some((entry) => entry.type === 'property' && entry.id === propertyId)) {
    throw invalid('A floor links only to places and devices in its own property');
  }
}

/**
 * Check a shape's node link: it is whole (both ends or neither), and the named
 * node is accessible in the floor's property. A dangling half-link or missing
 * node is refused before it can create a shape or move a device.
 */
async function checkLink(
  c: Context<AppEnv>,
  propertyId: string,
  link: PlanShapeInput | PlanShapePatch,
): Promise<void> {
  if (!shapeLinkIsWhole(link)) {
    throw invalid('A shape names a record with both a type and an id, or with neither');
  }
  if (link.nodeType == null || link.nodeId == null) {
    return;
  }
  await checkPropertyPath(c, propertyId, link.nodeType, link.nodeId);
}

/**
 * A punch pin may name one step of one of the property's own checklists. A step
 * of another property's list is refused rather than stored: the foreign key
 * added by migration 0067 can only promise the step exists. Only a punch marker
 * may name one at all — an outlet has no task.
 */
async function checkChecklistStep(
  c: Context<AppEnv>,
  propertyId: string,
  shape: {
    readonly kind?: PlanShapeKind | undefined;
    readonly markerKind?: PlanMarkerKind | null | undefined;
  },
  stepId: string,
): Promise<void> {
  if (shape.kind !== 'marker' || shape.markerKind !== 'punch') {
    throw invalid('Only a punch pin stands for a checklist step');
  }
  const step = await getChecklistItem(c.env.DB, stepId);
  if (step === null) {
    throw notFound('The checklist step');
  }
  const checklist = await getChecklist(c.env.DB, step.checklistId);
  if (checklist?.propertyId !== propertyId) {
    throw invalid('A punch pin names a step of one of its own property’s checklists');
  }
}

/**
 * The drawing space an underlay calls for: its own proportions, or a blank
 * sheet's when it is taken away. Refuses a file that is not a plan image of
 * this property.
 */
async function underlaySize(
  c: Context<AppEnv>,
  propertyId: string,
  attachmentId: string | null,
): Promise<PlanSize> {
  if (attachmentId === null) {
    return BLANK_PLAN_SIZE;
  }
  const stored = await getAttachment(c.env.DB, attachmentId);
  if (stored === null) {
    throw notFound('File');
  }
  await checkPropertyPath(c, propertyId, stored.attachment.nodeType, stored.attachment.nodeId);
  if (!isPlanImage(stored.attachment)) {
    throw unsupportedMedia('Only a plan that is an image can be a floor underlay');
  }
  const file = await c.env.PHOTOS.get(stored.r2Key, {
    range: { offset: 0, length: PLAN_SHEET_HEADER_BYTES },
  });
  const type = photoContentTypeSchema.safeParse(stored.attachment.contentType);
  return sheetPlanSize(
    file === null || !type.success ? null : shownDimensions(type.data, await file.bytes()),
  );
}

/** What the room lookup needs of a marker, whether it is arriving or already stored. */
interface MarkerLike {
  readonly kind: PlanShapeKind;
  readonly points: readonly PlanPointValue[];
  /** The room chosen where outlines overlap; absent on a stored shape and on an unprompted write. */
  readonly roomId?: string | undefined;
}

/**
 * The room a marker sits in: of the room outlines enclosing its point, topmost
 * first, the one the request names — the app asks which when more than one
 * does, and the answer must be one of them — or the topmost when it names none,
 * which is what a technician sees. Even an old outline is validated before it
 * can create or move a real device.
 */
async function roomForMarker(
  c: Context<AppEnv>,
  floor: StoredFloor,
  shape: MarkerLike,
  excludeShapeId: string | null = null,
): Promise<Room | null> {
  const point = shape.points[0];
  if (shape.kind !== 'marker' || point === undefined) return null;
  const candidates = enclosingRooms(point, await listShapes(c.env.DB, floor.id), excludeShapeId);
  if (shape.roomId !== undefined && !candidates.includes(shape.roomId)) {
    throw invalid('The marker does not sit inside that room’s outline');
  }
  const roomId = shape.roomId ?? candidates[0] ?? null;
  if (roomId === null) return null;
  await checkPropertyPath(c, floor.propertyId, 'room', roomId);
  const room = await getRoom(c.env.DB, roomId);
  if (room === null) throw notFound('Room');
  return room;
}

/**
 * A blank device of the given type, named for its room. An outlet keeps its
 * single jack so a run can land on it the moment it is drawn; every other type
 * starts with empty details the technician fills in later.
 */
function blankItemInput(type: ItemType, name: string): ItemInput {
  return {
    type,
    name,
    make: '',
    model: '',
    serial: '',
    ipAddress: '',
    macAddress: '',
    firmware: '',
    locationNote: '',
    status: DEFAULT_ITEM_STATUS,
    purchasedOn: null,
    installedOn: null,
    warrantyEnds: null,
    supportEnds: null,
    supplier: '',
    orderRef: '',
    details: type === 'outlet' ? { portCount: 1 } : {},
    extras: [],
    units: null,
    parentItemId: null,
    portParentItemId: null,
    portParentPort: null,
    face: DEFAULT_ITEM_FACE,
    fullDepth: false,
  };
}

/**
 * A marker placed inside a room with no node named of its own creates a real
 * device in that room and links to it, so a plan marker stands for a device
 * rather than a free pin. The type is the one dropped from the palette, or
 * `outlet` for the outlet tool that has always created its device on drop. A
 * marker with a node already, one carrying no type to create, or one dropped
 * outside every room, is left as it was drawn. Returns the input, augmented
 * with the new item's link when one was made.
 */
async function withCreatedDevice(
  c: Context<AppEnv>,
  room: Room | null,
  input: PlanShapeInput,
): Promise<PlanShapeInput> {
  if (input.kind !== 'marker' || input.nodeId != null) {
    return input;
  }
  const type = input.createType ?? (input.markerKind === 'outlet' ? 'outlet' : null);
  if (type === null) {
    return input;
  }
  if (room === null) {
    return input;
  }
  const name = await resolveItemName(c.env.DB, room.propertyId, type, '');
  const item = await createItem(c.env.DB, { roomId: room.id }, blankItemInput(type, name));
  await logCreate(c, 'item', item.id, ITEM_TYPE_DEFINITIONS[type].label);
  return { ...input, nodeType: 'item', nodeId: item.id };
}

/**
 * A device or outlet drawn inside a room outline belongs to that room in the
 * tree (the plan side of E3/E4): when a marker naming a room-placed item lands
 * in a different room's outline, the item moves there, one history entry
 * recording it. Only a device sitting directly in a room is moved — a
 * rack-mounted one keeps its rack — and only within the floor's own property,
 * so the plan never re-homes an item across a boundary the tree move would
 * refuse. A room-to-room move never invalidates a link, so no links are cut
 * here, unlike a rack move.
 */
async function inheritRoom(
  c: Context<AppEnv>,
  shape: StoredShape,
  room: Room | null,
): Promise<boolean> {
  if (shape.kind !== 'marker' || shape.nodeType !== 'item' || shape.nodeId === null) {
    return false;
  }
  const item = await getItem(c.env.DB, shape.nodeId);
  if (item === null) {
    return false;
  }
  // A rack-mounted device keeps its rack; only a room-placed one inherits a room.
  if (item.rackId !== null) {
    return false;
  }
  if (room === null || room.id === item.roomId) {
    return false;
  }
  await moveItem(c.env.DB, item.id, { roomId: room.id });
  await logChange(c, {
    action: 'moved',
    type: 'item',
    id: item.id,
    summary: `Moved to ${room.name} on the floor plan`,
  });
  return true;
}

/** What a redrawn outline did to the devices under it. */
interface Recheck {
  /** Devices moved into the room their marker now sits in. */
  readonly rehomed: number;
  /** Devices that stayed because their short ID is already used in that room. */
  readonly held: number;
}

const NOTHING_RECHECKED: Recheck = { rehomed: 0, held: 0 };

/**
 * After a room outline is redrawn or relinked, every device marker on the floor
 * is checked again: one now inside the outline — or inside another, once this
 * one no longer covers it — files its device in that room, with the same
 * history row a drag writes. A marker left outside every outline keeps its
 * room, and where outlines overlap the topmost wins: a redraw is one gesture,
 * with no one to ask for each marker. A device whose short ID is already taken
 * in the room it would move to stays where it is and is counted, so the redraw
 * goes through and the reply says what was left.
 */
async function recheckMarkers(c: Context<AppEnv>, floor: StoredFloor): Promise<Recheck> {
  let rehomed = 0;
  let held = 0;
  for (const shape of await listShapes(c.env.DB, floor.id)) {
    if (shape.kind !== 'marker') {
      continue;
    }
    const room = await roomForMarker(c, floor, shape, shape.id);
    try {
      if (await inheritRoom(c, shape, room)) {
        rehomed += 1;
      }
    } catch (error) {
      if (
        isIdentifierTaken(error) ||
        (error instanceof AppError && error.status === HTTP_STATUS.CONFLICT)
      ) {
        held += 1;
      } else {
        throw error;
      }
    }
  }
  return { rehomed, held };
}

planFloorRoutes.get('/properties/:id/floors', async (c) => {
  const propertyId = await requireProperty(c);
  return c.json({ floors: await listFloors(c.env.DB, propertyId) });
});

planFloorRoutes.post('/properties/:id/floors', async (c) => {
  const propertyId = await requireProperty(c);
  const input = await parseJsonBody(c, floorInputSchema);
  const floor = await createFloor(c.env.DB, propertyId, input);
  return c.json({ floor }, HTTP_STATUS.CREATED);
});

planFloorRoutes.put('/properties/:id/floors/order', async (c) => {
  const propertyId = await requireProperty(c);
  const { ids } = await parseJsonBody(c, floorOrderSchema);
  return c.json({ floors: await reorderFloors(c.env.DB, propertyId, ids) });
});

planFloorRoutes.patch('/floors/:id', async (c) => {
  const patch = await parseJsonBody(c, floorPatchSchema);
  const owned = await requireFloor(c);
  const size =
    patch.underlayAttachmentId === undefined
      ? null
      : await underlaySize(c, owned.propertyId, patch.underlayAttachmentId);
  const floor = await updateFloor(c.env.DB, idParam(c, 'id'), patch, size);
  if (floor === null) {
    throw notFound('Floor');
  }
  return c.json({ floor });
});

planFloorRoutes.delete('/floors/:id', async (c) => {
  await requireFloor(c);
  if (!(await deleteFloor(c.env.DB, idParam(c, 'id')))) {
    throw notFound('Floor');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

planFloorRoutes.get('/floors/:id/shapes', async (c) => {
  const floor = await requireFloor(c);
  return c.json({ shapes: await listShapes(c.env.DB, floor.id) });
});

planFloorRoutes.post('/floors/:id/shapes', async (c) => {
  const floor = await requireFloor(c);
  const input = await parseJsonBody(c, planShapeInputSchema);
  if (input.kind !== 'marker' && input.markerKind != null) {
    throw invalid('Only a marker draws a marker kind');
  }
  if (input.fov != null && !(input.kind === 'marker' && input.markerKind === 'camera')) {
    throw invalid('Only a camera marker carries a field of view');
  }
  if (input.checklistItemId != null) {
    await checkChecklistStep(c, floor.propertyId, input, input.checklistItemId);
  }
  if (input.kind !== 'marker' && input.createType != null) {
    throw invalid('Only a marker creates a device');
  }
  if (input.createType != null && isRackOnly(input.createType)) {
    throw invalid('A rack-only device is not placed on the floor plan');
  }
  // A marker with no node may raise a real device to name (an outlet, D6; or
  // the device type dropped from the palette).
  await checkLink(c, floor.propertyId, input);
  const room = await roomForMarker(c, floor, input);
  const linked = await withCreatedDevice(c, room, input);
  const shape = await createShape(c.env.DB, floor.id, linked);
  await inheritRoom(c, shape, room);
  return c.json({ shape }, HTTP_STATUS.CREATED);
});

planFloorRoutes.patch('/shapes/:id', async (c) => {
  const patch = await parseJsonBody(c, planShapePatchSchema);
  const id = idParam(c, 'id');
  const floor = await requireShapeFloor(c);
  const existing = await getShape(c.env.DB, id);
  if (existing === null) {
    throw notFound('The shape');
  }
  if (!shapeLinkIsWhole(patch)) {
    throw invalid('A shape names a record with both a type and an id, or with neither');
  }
  const next = { ...existing, ...patch, points: patch.points ?? existing.points };
  if (patch.fov != null && !(next.kind === 'marker' && next.markerKind === 'camera')) {
    throw invalid('Only a camera marker carries a field of view');
  }
  const normalizedPatch: PlanShapePatch =
    !(next.kind === 'marker' && next.markerKind === 'camera') && existing.fov !== null
      ? { ...patch, fov: null }
      : patch;
  if (patch.checklistItemId != null) {
    await checkChecklistStep(c, floor.propertyId, next, patch.checklistItemId);
  }
  await checkLink(c, floor.propertyId, next);
  const room = await roomForMarker(c, floor, next, id);
  const shape = await updateShape(c.env.DB, id, normalizedPatch);
  if (shape === null) {
    throw notFound('The shape');
  }
  // A marker dragged into another room's outline takes its device with it.
  await inheritRoom(c, shape, room);
  // A room outline redrawn or relinked re-checks every marker on the floor.
  const outlineChanged =
    existing.kind === 'room' &&
    existing.nodeType === 'room' &&
    (patch.points !== undefined || 'nodeId' in patch);
  const recheck = outlineChanged ? await recheckMarkers(c, floor) : NOTHING_RECHECKED;
  return c.json({ shape, ...recheck });
});

planFloorRoutes.delete('/shapes/:id', async (c) => {
  await requireShapeFloor(c);
  if (!(await deleteShape(c.env.DB, idParam(c, 'id')))) {
    throw notFound('The shape');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
