// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { PLAN_UNITS_HIGH, PLAN_UNITS_WIDE } from '../../shared/constants.ts';
import {
  cameraFovSchema,
  type CameraFovValue,
  type FloorInput,
  type FloorAlignment,
  floorAlignmentSchema,
  type FloorKind,
  floorKindSchema,
  type FloorPatch,
  type PlanMarkerKind,
  type PlanScale,
  planMarkerKindSchema,
  type PlanShapeInput,
  type PlanShapeKind,
  planShapeKindSchema,
  type PlanShapeNodeType,
  planShapeNodeTypeSchema,
  type PlanShapePatch,
  type PlanPointValue,
  planPointsSchema,
} from '../../shared/schemas/plan-floor.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { PlanSize } from '../../shared/plan-geometry.ts';

// The one repository for the floors and plan_shapes tables (migration 0044). A
// floor is a drawing space under a property; a shape is a room outline, a
// wall, a marker, or a note drawn on it. A shape may name a node the way a pin
// does — polymorphically, with no foreign key — so the node's name is read
// from the node itself when the shapes are listed, and a deleted or moved
// node's shape reads back with an empty name (detached) rather than a stale
// one. SQL lives only here.

interface FloorRow {
  id: string;
  property_id: string;
  name: string;
  kind: string;
  level: number;
  sort_order: number;
  underlay_attachment_id: string | null;
  width: number;
  height: number;
  scale_unit: string;
  scale_factor: number | null;
  alignment: string | null;
  created_at: string;
  updated_at: string;
}

/** A floor as the table holds it, with its scale composed for the API. */
export interface StoredFloor {
  readonly id: string;
  readonly propertyId: string;
  readonly name: string;
  /** A story of the building, or the site's own picture. */
  readonly kind: FloorKind;
  readonly level: number;
  readonly sortOrder: number;
  readonly underlayAttachmentId: string | null;
  readonly width: number;
  readonly height: number;
  readonly scale: PlanScale | null;
  /** Where this floor sits on the earth; null until it is aligned. */
  readonly alignment: FloorAlignment | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const FLOOR_COLUMNS =
  'id, property_id, name, kind, level, sort_order, underlay_attachment_id, width, height, scale_unit, scale_factor, alignment, created_at, updated_at';
/** Lowest sort first, then by story and age, so a property's floors read ground-up. */
const FLOOR_ORDER = 'ORDER BY sort_order, level, created_at, id';

const scaleUnitSchema = z.enum(['ft', 'm']);

function toFloor(row: FloorRow): StoredFloor {
  return {
    id: row.id,
    propertyId: row.property_id,
    name: row.name,
    kind: z.parse(floorKindSchema, row.kind),
    level: row.level,
    sortOrder: row.sort_order,
    underlayAttachmentId: row.underlay_attachment_id,
    width: row.width,
    height: row.height,
    scale:
      row.scale_factor === null
        ? null
        : { unit: z.parse(scaleUnitSchema, row.scale_unit), factor: row.scale_factor },
    // Stored as JSON text and validated by the column's json_valid() CHECK;
    // parsed through the schema so a hand-edited row cannot reach the API.
    alignment:
      row.alignment === null
        ? null
        : z.parse(floorAlignmentSchema, JSON.parse(row.alignment) as unknown),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every floor of one property, ground-up. */
export async function listFloors(db: D1Database, propertyId: string): Promise<StoredFloor[]> {
  const rows = await selectAll<FloorRow>(
    db
      .prepare(`SELECT ${FLOOR_COLUMNS} FROM floors WHERE property_id = ?1 ${FLOOR_ORDER}`)
      .bind(propertyId),
  );
  return rows.map((row) => toFloor(row));
}

/** Every floor of every property of one client, ground-up, for the tree. */
export async function listFloorsByClient(db: D1Database, clientId: string): Promise<StoredFloor[]> {
  const rows = await selectAll<FloorRow>(
    db
      .prepare(
        `SELECT ${FLOOR_COLUMNS} FROM floors
         WHERE property_id IN (SELECT id FROM properties WHERE client_id = ?1) ${FLOOR_ORDER}`,
      )
      .bind(clientId),
  );
  return rows.map((row) => toFloor(row));
}

export async function getFloor(db: D1Database, id: string): Promise<StoredFloor | null> {
  const row = await selectOne<FloorRow>(
    db.prepare(`SELECT ${FLOOR_COLUMNS} FROM floors WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toFloor(row);
}

/**
 * The floor of `propertyId` with this id, or null when there is no such floor
 * or it belongs to another property. A room sits on a floor of its own property
 * and SQLite cannot say so in a foreign key, so every write that files a room
 * on a floor asks this first.
 */
export async function floorOfProperty(
  db: D1Database,
  propertyId: string,
  id: string,
): Promise<StoredFloor | null> {
  const floor = await getFloor(db, id);
  return floor !== null && floor.propertyId === propertyId ? floor : null;
}

/**
 * The floor of a property whose name matches `name` ignoring case and
 * surrounding space, or null when none does — the same comparison migration
 * 0065 used to turn free-text story labels into floors, so an import that
 * writes "Ground" twice files both rooms on one floor.
 */
export async function floorNamed(
  db: D1Database,
  propertyId: string,
  name: string,
): Promise<StoredFloor | null> {
  const row = await selectOne<FloorRow>(
    db
      .prepare(
        `SELECT ${FLOOR_COLUMNS} FROM floors
         WHERE property_id = ?1 AND lower(trim(name)) = lower(trim(?2)) ${FLOOR_ORDER} LIMIT 1`,
      )
      .bind(propertyId, name),
  );
  return row === null ? null : toFloor(row);
}

/** The count and the next free sort order for a property's floors, for a new one's name and place. */
async function floorTally(db: D1Database, propertyId: string): Promise<{ count: number }> {
  const row = await selectOne<{ count: number }>(
    db.prepare('SELECT count(*) AS count FROM floors WHERE property_id = ?1').bind(propertyId),
  );
  return { count: row?.count ?? 0 };
}

/** Add a floor to a property; its name defaults to "Floor N" and it sits after the rest. */
export async function createFloor(
  db: D1Database,
  propertyId: string,
  input: FloorInput,
): Promise<StoredFloor> {
  const { count } = await floorTally(db, propertyId);
  const id = newId();
  const now = nowIso();
  const kind = input.kind ?? 'floor';
  // A site is named for what it is; a story is numbered.
  const name = input.name ?? (kind === 'site' ? 'Site' : `Floor ${String(count + 1)}`);
  const level = input.level ?? count;
  await db
    .prepare(
      `INSERT INTO floors
         (id, property_id, name, kind, level, sort_order, underlay_attachment_id, width, height, scale_unit, scale_factor, alignment, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?8, '', NULL, NULL, ?9, ?9)`,
    )
    .bind(id, propertyId, name, kind, level, count, PLAN_UNITS_WIDE, PLAN_UNITS_HIGH, now)
    .run();
  const floor = await getFloor(db, id);
  if (floor === null) {
    throw new Error('The floor that was just written cannot be read back');
  }
  return floor;
}

/**
 * Change a floor's name, level, order, underlay, or scale; null when there is no
 * such floor. `size` is the shape of a new underlay, which a floor with nothing
 * drawn on it takes. One that has shapes keeps its own, so no wall moves.
 */
export async function updateFloor(
  db: D1Database,
  id: string,
  patch: FloorPatch,
  size: PlanSize | null = null,
): Promise<StoredFloor | null> {
  const existing = await getFloor(db, id);
  if (existing === null) {
    return null;
  }
  const name = patch.name ?? existing.name;
  const kind = patch.kind ?? existing.kind;
  const level = patch.level ?? existing.level;
  const sortOrder = patch.sortOrder ?? existing.sortOrder;
  const underlay =
    'underlayAttachmentId' in patch ? patch.underlayAttachmentId : existing.underlayAttachmentId;
  const scale = ('scale' in patch ? patch.scale : existing.scale) ?? null;
  const alignment = ('alignment' in patch ? patch.alignment : existing.alignment) ?? null;
  await db
    .prepare(
      `UPDATE floors
         SET name = ?2, kind = ?9, level = ?3, sort_order = ?4, underlay_attachment_id = ?5,
             scale_unit = ?6, scale_factor = ?7, alignment = ?10, updated_at = ?8,
             width = CASE WHEN ?11 IS NULL OR EXISTS (SELECT 1 FROM plan_shapes WHERE floor_id = ?1)
               THEN width ELSE ?11 END,
             height = CASE WHEN ?12 IS NULL OR EXISTS (SELECT 1 FROM plan_shapes WHERE floor_id = ?1)
               THEN height ELSE ?12 END
       WHERE id = ?1`,
    )
    .bind(
      id,
      name,
      level,
      sortOrder,
      underlay ?? null,
      scale === null ? '' : scale.unit,
      scale === null ? null : scale.factor,
      nowIso(),
      kind,
      alignment === null ? null : JSON.stringify(alignment),
      size?.width ?? null,
      size?.height ?? null,
    )
    .run();
  return await getFloor(db, id);
}

/**
 * Point every floor that traced `fromId` at `toId` instead: a new revision of a
 * plan image becomes the underlay of whatever was drawn over the sheet it
 * replaced, so the drawing keeps the picture beneath it rather than standing
 * over the superseded one. Returns how many floors followed.
 */
export async function repointUnderlay(
  db: D1Database,
  fromId: string,
  toId: string,
): Promise<number> {
  const result = await db
    .prepare(
      'UPDATE floors SET underlay_attachment_id = ?2, updated_at = ?3 WHERE underlay_attachment_id = ?1',
    )
    .bind(fromId, toId, nowIso())
    .run();
  return result.meta.changes;
}

/** Reorder a property's floors to match the given ids; ids of other properties are ignored. */
export async function reorderFloors(
  db: D1Database,
  propertyId: string,
  ids: readonly string[],
): Promise<StoredFloor[]> {
  const now = nowIso();
  const statement = db.prepare(
    'UPDATE floors SET sort_order = ?2, updated_at = ?3 WHERE id = ?1 AND property_id = ?4',
  );
  await db.batch(ids.map((id, index) => statement.bind(id, index, now, propertyId)));
  return await listFloors(db, propertyId);
}

/** Remove a floor and its shapes (the cascade); false when there was no such floor. */
export async function deleteFloor(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM floors WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}

interface ShapeRow {
  id: string;
  floor_id: string;
  kind: string;
  geometry: string;
  node_type: string | null;
  node_id: string | null;
  marker_kind: string | null;
  checklist_item_id: string | null;
  checklist_item_text: string | null;
  fov: string | null;
  label: string;
  z: number;
  node_name: string | null;
  created_at: string;
  updated_at: string;
}

/** A shape as the API returns it: its geometry parsed and its node's current name resolved. */
export interface StoredShape {
  readonly id: string;
  readonly floorId: string;
  readonly kind: PlanShapeKind;
  readonly points: PlanPointValue[];
  readonly nodeType: PlanShapeNodeType | null;
  readonly nodeId: string | null;
  readonly markerKind: PlanMarkerKind | null;
  /** The checklist step a punch pin stands for; null when it stands alone. */
  readonly checklistItemId: string | null;
  /** That step's words right now; '' when no step is named, or it has since gone. */
  readonly checklistItemText: string;
  /** Optional field-of-view cone on a camera marker; null otherwise. */
  readonly fov: CameraFovValue | null;
  readonly label: string;
  readonly z: number;
  readonly nodeName: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * The shape columns with the linked node's current name joined in. The name
 * is null when the shape names nothing, and — because the join matches by id —
 * also when the node it named has since been deleted or moved out of reach, so
 * the shape reads back detached rather than carrying a name it no longer has.
 */
const SHAPE_SELECT = `SELECT s.id, s.floor_id, s.kind, s.geometry, s.node_type, s.node_id,
    s.marker_kind, s.checklist_item_id, s.fov, s.label, s.z, s.created_at, s.updated_at,
    checklist_items.text AS checklist_item_text,
    CASE s.node_type
      WHEN 'room' THEN rooms.name
      WHEN 'item' THEN items.name
      WHEN 'rack' THEN racks.name
      WHEN 'drop' THEN cable_drops.label
    END AS node_name
  FROM plan_shapes s
  JOIN floors f ON f.id = s.floor_id
  LEFT JOIN rooms ON s.node_type = 'room' AND rooms.id = s.node_id
    AND rooms.property_id = f.property_id
  LEFT JOIN items ON s.node_type = 'item' AND items.id = s.node_id
    AND items.property_id = f.property_id
    AND (items.room_id IS NULL OR EXISTS (
      SELECT 1 FROM rooms ir WHERE ir.id = items.room_id AND ir.property_id = f.property_id))
    AND (items.rack_id IS NULL OR EXISTS (
      SELECT 1 FROM racks ik JOIN rooms ir ON ir.id = ik.room_id
      WHERE ik.id = items.rack_id AND ir.property_id = f.property_id))
  LEFT JOIN racks ON s.node_type = 'rack' AND racks.id = s.node_id
    AND EXISTS (SELECT 1 FROM rooms kr WHERE kr.id = racks.room_id AND kr.property_id = f.property_id)
  LEFT JOIN cable_drops ON s.node_type = 'drop' AND cable_drops.id = s.node_id
    AND EXISTS (SELECT 1 FROM rooms dr WHERE dr.id = cable_drops.room_id AND dr.property_id = f.property_id)
  LEFT JOIN checklist_items ON checklist_items.id = s.checklist_item_id
    AND EXISTS (
      SELECT 1 FROM checklists cl
      WHERE cl.id = checklist_items.checklist_id AND cl.property_id = f.property_id)`;

function toShape(row: ShapeRow): StoredShape {
  return {
    id: row.id,
    floorId: row.floor_id,
    kind: z.parse(planShapeKindSchema, row.kind),
    points: z.parse(planPointsSchema, JSON.parse(row.geometry)),
    nodeType: row.node_type === null ? null : z.parse(planShapeNodeTypeSchema, row.node_type),
    nodeId: row.node_id,
    markerKind: row.marker_kind === null ? null : z.parse(planMarkerKindSchema, row.marker_kind),
    checklistItemId: row.checklist_item_id,
    checklistItemText: row.checklist_item_text ?? '',
    fov: row.fov === null ? null : z.parse(cameraFovSchema, JSON.parse(row.fov) as unknown),
    label: row.label,
    z: row.z,
    nodeName: row.node_name ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every shape on one floor, in draw order, each with its node's current name. */
export async function listShapes(db: D1Database, floorId: string): Promise<StoredShape[]> {
  const rows = await selectAll<ShapeRow>(
    db
      .prepare(`${SHAPE_SELECT} WHERE s.floor_id = ?1 ORDER BY s.z, s.created_at, s.id`)
      .bind(floorId),
  );
  return rows.map((row) => toShape(row));
}

/** One shape with its node name, or null when there is no such shape. */
export async function getShape(db: D1Database, id: string): Promise<StoredShape | null> {
  const row = await selectOne<ShapeRow>(db.prepare(`${SHAPE_SELECT} WHERE s.id = ?1`).bind(id));
  return row === null ? null : toShape(row);
}

/** The floor a shape sits on, so a shape write can be scoped to its property; null when absent. */
export async function shapeFloorId(db: D1Database, id: string): Promise<string | null> {
  const row = await selectOne<{ floor_id: string }>(
    db.prepare('SELECT floor_id FROM plan_shapes WHERE id = ?1').bind(id),
  );
  return row?.floor_id ?? null;
}

/** The next free draw order on a floor, so a new shape lands on top of the rest. */
async function nextShapeZ(db: D1Database, floorId: string): Promise<number> {
  const row = await selectOne<{ top: number | null }>(
    db.prepare('SELECT max(z) AS top FROM plan_shapes WHERE floor_id = ?1').bind(floorId),
  );
  return (row?.top ?? -1) + 1;
}

/** Draw a shape on a floor. */
export async function createShape(
  db: D1Database,
  floorId: string,
  input: PlanShapeInput,
): Promise<StoredShape> {
  const id = newId();
  const now = nowIso();
  const z = input.z ?? (await nextShapeZ(db, floorId));
  await db
    .prepare(
      `INSERT INTO plan_shapes
         (id, floor_id, kind, geometry, node_type, node_id, marker_kind, checklist_item_id, fov, label, z, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
    )
    .bind(
      id,
      floorId,
      input.kind,
      JSON.stringify(input.points),
      input.nodeType ?? null,
      input.nodeId ?? null,
      input.markerKind ?? null,
      input.checklistItemId ?? null,
      input.fov == null ? null : JSON.stringify(input.fov),
      input.label ?? '',
      z,
      now,
    )
    .run();
  const shape = await getShape(db, id);
  if (shape === null) {
    throw new Error('The shape that was just written cannot be read back');
  }
  return shape;
}

/** Change a shape's geometry, label, order, or link; null when there is no such shape. */
export async function updateShape(
  db: D1Database,
  id: string,
  patch: PlanShapePatch,
): Promise<StoredShape | null> {
  const existing = await getShape(db, id);
  if (existing === null) {
    return null;
  }
  const points = patch.points ?? existing.points;
  const label = patch.label ?? existing.label;
  const z = patch.z ?? existing.z;
  const nodeType = 'nodeType' in patch ? (patch.nodeType ?? null) : existing.nodeType;
  const nodeId = 'nodeId' in patch ? (patch.nodeId ?? null) : existing.nodeId;
  const markerKind = 'markerKind' in patch ? (patch.markerKind ?? null) : existing.markerKind;
  const checklistItemId =
    'checklistItemId' in patch ? (patch.checklistItemId ?? null) : existing.checklistItemId;
  const fov = 'fov' in patch ? (patch.fov ?? null) : existing.fov;
  await db
    .prepare(
      `UPDATE plan_shapes
         SET geometry = ?2, label = ?3, z = ?4, node_type = ?5, node_id = ?6, marker_kind = ?7,
             checklist_item_id = ?9, fov = ?10, updated_at = ?8
       WHERE id = ?1`,
    )
    .bind(
      id,
      JSON.stringify(points),
      label,
      z,
      nodeType,
      nodeId,
      markerKind,
      nowIso(),
      checklistItemId,
      fov === null ? null : JSON.stringify(fov),
    )
    .run();
  return await getShape(db, id);
}

/** Erase a shape; false when there was none. */
export async function deleteShape(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM plan_shapes WHERE id = ?1').bind(id).run();
  return result.meta.changes > 0;
}
