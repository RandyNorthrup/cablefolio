// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { extrasSchema, itemTypeSchema } from '../../shared/item-types.ts';
import {
  type ItemPreset,
  type ItemPresetPatch,
  modelLifecycles,
  type ModelLifecycle,
} from '../../shared/schemas/item-preset.ts';
import { templateLayoutSchema } from '../../shared/schemas/template-layout.ts';
import { validateItemCustomValues } from './custom-types.ts';
import { newId } from './ids.ts';
import { parseDetails } from './items.ts';
import { displayNameColumn, patchRow, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { TemplateLayout } from '../../shared/schemas/template-layout.ts';

// Device model presets (migration 0034): the typing one model always needs,
// saved under a name. A preset belongs to no client and is not a node of
// the map — every account sees the same list — so there is no scope to
// filter by and nothing here writes change history. Names are unique
// without regard to case (idx_item_presets_name), and the routes ask
// `presetNameTaken` first so a collision is a 409 rather than a 500.

interface PresetRow {
  id: string;
  name: string;
  type: string;
  make: string;
  model: string;
  units: number | null;
  details: string;
  extras: string;
  created_by: string | null;
  username: string;
  display_name: string;
  created_at: string;
  updated_at: string;
  layout: string | null;
  picture_key: string | null;
  picture_updated_at: string | null;
  sale_ends: string | null;
  support_ends: string | null;
}

/** What a preset records about a model, apart from its name. */
export interface PresetShape {
  readonly type: ItemPreset['type'];
  readonly make: string;
  readonly model: string;
  readonly units: number | null;
  readonly details: Readonly<Record<string, unknown>>;
  readonly extras: ItemPreset['extras'];
  /** The B1 face layout, or null for a preset that is not a template. */
  readonly layout: TemplateLayout | null;
}

export interface NewPreset extends PresetShape {
  readonly name: string;
  /**
   * The model's vendor dates. Never read off a device: a device's own support
   * end is its contract, not the model's.
   */
  readonly saleEnds: string | null;
  readonly supportEnds: string | null;
  /** The account saving it, and its username copied for the row. */
  readonly createdBy: string;
  readonly username: string;
}

/** What a read selects: the stored columns, and the saving account's display name as it is now. */
const COLUMNS = `id, name, type, make, model, units, details, extras, created_by, username, created_at, updated_at, layout, picture_key, picture_updated_at, sale_ends, support_ends,
  ${displayNameColumn('item_presets.created_by', 'display_name')}`;
/** The columns a create writes; the product picture has its own write. */
const INSERT_COLUMNS =
  'id, name, type, make, model, units, details, extras, created_by, username, created_at, updated_at, layout, sale_ends, support_ends';
const ORDER = 'ORDER BY name COLLATE NOCASE, id';
/** The patch fields kept as JSON text. `layout` is stringified by the writers themselves. */
const JSON_FIELDS = ['details', 'extras'];
const PATCH_COLUMNS = {
  name: 'name',
  type: 'type',
  make: 'make',
  model: 'model',
  units: 'units',
  details: 'details',
  extras: 'extras',
  layout: 'layout',
  saleEnds: 'sale_ends',
  supportEnds: 'support_ends',
} as const;

/** A stored layout string, or null for none; a preset's layout is validated on read. */
function parseLayout(text: string | null): TemplateLayout | null {
  return text === null ? null : z.parse(templateLayoutSchema, JSON.parse(text));
}

/** The stored form of a layout: its JSON, or SQL NULL for none. */
function layoutColumn(layout: TemplateLayout | null | undefined): string | null {
  return layout === undefined || layout === null ? null : JSON.stringify(layout);
}

function toPreset(row: PresetRow): ItemPreset {
  return {
    id: row.id,
    name: row.name,
    type: z.parse(itemTypeSchema, row.type),
    make: row.make,
    model: row.model,
    units: row.units,
    details: parseDetails(row.details),
    extras: z.parse(extrasSchema, JSON.parse(row.extras)),
    createdBy: row.created_by,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    layout: parseLayout(row.layout),
    pictureUpdatedAt: row.picture_updated_at,
    saleEnds: row.sale_ends,
    supportEnds: row.support_ends,
  };
}

/** Every preset of the organization's device library, by name without regard to case. */
export async function listPresets(db: D1Database, organizationId: string): Promise<ItemPreset[]> {
  const rows = await selectAll<PresetRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM item_presets WHERE organization_id = ?1 ${ORDER}`)
      .bind(organizationId),
  );
  return rows.map((row) => toPreset(row));
}

/** One of the organization's presets; null for another organization's, as for one that is not there. */
export async function getPreset(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<ItemPreset | null> {
  const row = await selectOne<PresetRow>(
    db
      .prepare(`SELECT ${COLUMNS} FROM item_presets WHERE id = ?1 AND organization_id = ?2`)
      .bind(id, organizationId),
  );
  return row === null ? null : toPreset(row);
}

/** Whether a preset holds this id in any organization: a replayed create must not take another's id. */
export async function presetIdTaken(db: D1Database, id: string): Promise<boolean> {
  return (
    (await selectOne(db.prepare('SELECT 1 FROM item_presets WHERE id = ?1').bind(id))) !== null
  );
}

/**
 * Whether another of the organization's presets already goes by this name,
 * ignoring case (0107: the name is unique per organization). `exclude` is the
 * one being renamed.
 */
export async function presetNameTaken(
  db: D1Database,
  organizationId: string,
  name: string,
  exclude: string | null = null,
): Promise<boolean> {
  const row = await selectOne<{ id: string }>(
    db
      .prepare(
        'SELECT id FROM item_presets WHERE organization_id = ?3 AND lower(name) = lower(?1) AND id IS NOT ?2',
      )
      .bind(name, exclude, organizationId),
  );
  return row !== null;
}

/** `id` is the row's id; a replayed create passes the one the client already used. */
export async function createPreset(
  db: D1Database,
  organizationId: string,
  input: NewPreset,
  id: string = newId(),
): Promise<ItemPreset> {
  await validateItemCustomValues(db, organizationId, input.details);
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO item_presets (${INSERT_COLUMNS}, organization_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11, ?12, ?13, ?14, ?15)`,
    )
    .bind(
      id,
      input.name,
      input.type,
      input.make,
      input.model,
      input.units,
      JSON.stringify(input.details),
      JSON.stringify(input.extras),
      input.createdBy,
      input.username,
      now,
      layoutColumn(input.layout),
      input.saleEnds,
      input.supportEnds,
      organizationId,
    )
    .run();
  const created = await getPreset(db, organizationId, id);
  if (created === null) {
    throw new Error(`The preset just saved as ${input.name} is not in the list`);
  }
  return created;
}

/**
 * Change one of the organization's presets in place; null when there is no such
 * preset of its, or no row matched, which `ifMatch` makes mean "stale".
 */
export async function updatePreset(
  db: D1Database,
  organizationId: string,
  id: string,
  patch: ItemPresetPatch,
  ifMatch: string | null = null,
): Promise<ItemPreset | null> {
  const existing = await getPreset(db, organizationId, id);
  if (existing === null) return null;
  if (patch.details !== undefined) {
    await validateItemCustomValues(db, organizationId, patch.details, existing.details);
  }
  // `layout` is one JSON column, stringified here rather than field by field.
  const stored: Record<string, unknown> =
    patch.layout === undefined ? { ...patch } : { ...patch, layout: layoutColumn(patch.layout) };
  return (await patchRow(db, 'item_presets', id, stored, PATCH_COLUMNS, JSON_FIELDS, ifMatch))
    ? await getPreset(db, organizationId, id)
    : null;
}

/**
 * Every model's vendor dates by its make-and-model key, read from the
 * organization's presets that record one: what a device with no support end of
 * its own goes by, on the dashboard, the Resources table, and the report. Only
 * the few dated presets are read, and only the columns the dates need.
 */
export async function listModelLifecycles(
  db: D1Database,
  organizationId: string,
): Promise<Map<string, ModelLifecycle>> {
  const rows = await selectAll<Pick<PresetRow, 'make' | 'model' | 'sale_ends' | 'support_ends'>>(
    db
      .prepare(
        'SELECT make, model, sale_ends, support_ends FROM item_presets WHERE organization_id = ?1 AND (sale_ends IS NOT NULL OR support_ends IS NOT NULL)',
      )
      .bind(organizationId),
  );
  return modelLifecycles(
    rows.map((row) => ({
      make: row.make,
      model: row.model,
      saleEnds: row.sale_ends,
      supportEnds: row.support_ends,
    })),
  );
}

/**
 * The bucket key of a preset's product picture, or null for a preset without
 * one — read only by the routes that serve or replace the bytes, since the key
 * never leaves the Worker. Null too when there is no such preset, which those
 * routes have already refused.
 */
export async function presetPictureKey(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<string | null> {
  const row = await selectOne<{ picture_key: string | null }>(
    db
      .prepare('SELECT picture_key FROM item_presets WHERE id = ?1 AND organization_id = ?2')
      .bind(id, organizationId),
  );
  return row?.picture_key ?? null;
}

/**
 * Point a preset at new picture bytes in the bucket, or at none. The previous
 * key is the caller's to remove, as the report logo's is. Null when no row
 * matched, so a removed preset is not reported as written.
 */
export async function setPresetPicture(
  db: D1Database,
  organizationId: string,
  id: string,
  key: string | null,
): Promise<ItemPreset | null> {
  const now = nowIso();
  const result = await db
    .prepare(
      'UPDATE item_presets SET picture_key = ?1, picture_updated_at = ?2, updated_at = ?3 WHERE id = ?4 AND organization_id = ?5',
    )
    .bind(key, key === null ? null : now, now, id, organizationId)
    .run();
  return result.meta.changes > 0 ? await getPreset(db, organizationId, id) : null;
}

/** Remove one of the organization's presets; false when it had none by that id. */
export async function deletePreset(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM item_presets WHERE id = ?1 AND organization_id = ?2')
    .bind(id, organizationId)
    .run();
  return result.meta.changes > 0;
}

/**
 * What a preset would carry if it were saved from this device: the model's
 * own facts and nothing that identifies the one in front of you. The
 * device's name, serial, IP address, MAC address, firmware, location note,
 * lifecycle dates, and credentials are all deliberately left behind — a
 * preset is a template, and copying any of them would put one site's
 * details into every site that used it.
 */
export function presetShapeOf(
  item: Pick<ItemPreset, 'type' | 'make' | 'model' | 'units' | 'details' | 'extras'> &
    Partial<Pick<ItemPreset, 'layout'>>,
): PresetShape {
  const { templateLayout, ...details } = item.details;
  return {
    type: item.type,
    make: item.make,
    model: item.model,
    units: item.units,
    details,
    extras: item.extras,
    layout:
      item.layout === undefined
        ? templateLayout === undefined
          ? null
          : templateLayoutSchema.parse(templateLayout)
        : item.layout,
  };
}
