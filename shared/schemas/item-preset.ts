// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { PRESET_IMPORT_MAX, PRESET_NAME_MAX_LENGTH } from '../constants.ts';
import { detailsMatchType, extrasSchema, itemTypeSchema } from '../item-types.ts';
import { dateSchema, idSchema, shortTextSchema, timestampSchema } from './common.ts';
import { type Item, rackUnitsSchema } from './item.ts';
import { templateLayoutSchema } from './template-layout.ts';

// A device model preset (migration 0034): the typing a device of one model
// always needs, saved under a name so the next one is a pick instead. It
// carries what a model has — type, make, model, height in rack units, the
// typed `details` of that type, and any extra fields — and nothing that
// belongs to one device: no name, serial, address, MAC, or credentials.
// `details` is typed loosely here and checked against detailsSchemaFor(type)
// by the form and the Worker, exactly as an item's is.

const detailsSchema = z.record(z.string(), z.unknown());

/** A model's vendor date, 'YYYY-MM-DD', or null when nobody has recorded it. */
const modelDateSchema = z.nullable(dateSchema);

export const presetNameSchema = z
  .string()
  .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(PRESET_NAME_MAX_LENGTH));

export const itemPresetSchema = z.object({
  id: idSchema,
  name: z.string(),
  type: itemTypeSchema,
  make: z.string(),
  model: z.string(),
  /** Height in rack units (half-U steps), or null for a device that is not mounted. */
  units: rackUnitsSchema,
  details: detailsSchema,
  extras: extrasSchema,
  /**
   * The face layout that turns the preset into a template the rack renderer
   * draws; absent or null on a preset without one. Optional so a preset
   * recorded before templates reads unchanged.
   */
  layout: z.optional(z.nullable(templateLayoutSchema)),
  /**
   * When the model's product picture was last uploaded, or null for a preset
   * without one. The bytes' bucket key never leaves the Worker; this keys the
   * address the app reads them from, so a picture can be cached for good and
   * still change when it is replaced.
   */
  pictureUpdatedAt: z.nullable(timestampSchema),
  /**
   * The vendor's end of sale and end of support for the model, shown on every
   * device of this make and model. Defaulted so a preset read before they
   * existed (a kept offline copy) reads as having none.
   */
  saleEnds: z._default(modelDateSchema, null),
  supportEnds: z._default(modelDateSchema, null),
  /** Who saved it; null once their account is removed. */
  createdBy: z.nullable(idSchema),
  /** Their username as it was, so the row still reads once the account is gone. */
  username: z.string(),
  /**
   * The saving account's display name as it is now ('' when none, or the account is gone):
   * name the person with `shownName`. Defaulted so a reply kept from before it
   * existed still reads.
   */
  displayName: z._default(z.string(), ''),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type ItemPreset = z.infer<typeof itemPresetSchema>;

const presetFields = {
  name: presetNameSchema,
  type: itemTypeSchema,
  make: shortTextSchema,
  model: shortTextSchema,
  units: rackUnitsSchema,
  details: detailsSchema,
  extras: extrasSchema,
  /** The B1 face layout, or null to clear one; absent leaves it as it was. */
  layout: z.optional(z.nullable(templateLayoutSchema)),
  saleEnds: modelDateSchema,
  supportEnds: modelDateSchema,
};

export const itemPresetInputSchema = z.object({
  ...presetFields,
  units: z._default(presetFields.units, null),
  details: z._default(presetFields.details, {}),
  extras: z._default(presetFields.extras, []),
  // A library written before the model's dates existed reads as having none.
  saleEnds: z._default(presetFields.saleEnds, null),
  supportEnds: z._default(presetFields.supportEnds, null),
});
export type ItemPresetInput = z.infer<typeof itemPresetInputSchema>;

/**
 * The input with `details` checked against its type's own schema, so the
 * preset form reports a bad port row on the field itself instead of after
 * the round trip. The Worker runs the same per-type check.
 */
export const itemPresetFormSchema =
  itemPresetInputSchema.check(detailsMatchType<ItemPresetInput>());

// A patch is a partial of the plain fields, so an edit that leaves the
// height out does not reset it.
export const itemPresetPatchSchema = z.partial(z.object(presetFields));
export type ItemPresetPatch = z.infer<typeof itemPresetPatchSchema>;

export const itemPresetListSchema = z.object({
  /** Every preset, by name without regard to case. */
  presets: z.array(itemPresetSchema),
});

export const itemPresetEnvelopeSchema = z.object({ preset: itemPresetSchema });

/**
 * A preset library: the file the presets download as and the body `POST
 * /api/presets/import` takes. The same inputs a preset is saved from, so a
 * library made on one install saves unchanged on another.
 */
export const presetLibrarySchema = z.object({
  presets: z.array(itemPresetInputSchema).check(z.maxLength(PRESET_IMPORT_MAX)),
});
export type PresetLibrary = z.infer<typeof presetLibrarySchema>;

/** What an import made and what it left out, each by name with its reason. */
export const presetImportResultSchema = z.object({
  created: z.array(itemPresetSchema),
  skipped: z.array(z.object({ name: z.string(), reason: z.string() })),
});
export type PresetImportResult = z.infer<typeof presetImportResultSchema>;

/**
 * Body of POST /api/items/:id/preset: the name to save it under. Everything
 * else is read off the device, and only what a model has is taken.
 */
export const presetFromItemSchema = z.strictObject({ name: presetNameSchema });

/**
 * The key a model is known by, so a device can be shown its model's product
 * picture without recording which preset it came from: the make and the model
 * together, trimmed and without regard to case or inner spacing. '' when either
 * is blank — an unnamed model is not a model, and matching on the blank would
 * put one picture on every untyped device.
 */
export function modelKey(of: Pick<ItemPreset, 'make' | 'model'>): string {
  const parts = [of.make, of.model].map((part) =>
    part.trim().toLowerCase().replaceAll(/\s+/gu, ' '),
  );
  return parts.includes('') ? '' : parts.join('|');
}

/**
 * What the presets of one make and model say about its life: the day the vendor
 * stops selling it and the day it stops supporting it. Two presets of one model
 * (a 24-port and a PoE variant saved under their own names) may disagree; the
 * earlier date wins, since a date that has already passed for one of them is
 * the one worth being warned by.
 */
export interface ModelLifecycle {
  readonly saleEnds: string | null;
  readonly supportEnds: string | null;
}

type ModelDates = Pick<ItemPreset, 'make' | 'model' | 'saleEnds' | 'supportEnds'>;

/** The earlier of two optional dates; 'YYYY-MM-DD' text compares as dates. */
function earlier(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  return b === null || a <= b ? a : b;
}

/**
 * Each model's dates by its `modelKey`, from every preset that records one. A
 * preset with no make or no model names no model, so it dates nothing.
 */
export function modelLifecycles(presets: readonly ModelDates[]): Map<string, ModelLifecycle> {
  const models = new Map<string, ModelLifecycle>();
  for (const preset of presets) {
    const key = modelKey(preset);
    if (key === '' || (preset.saleEnds === null && preset.supportEnds === null)) {
      continue;
    }
    const known = models.get(key);
    models.set(key, {
      saleEnds: earlier(known?.saleEnds ?? null, preset.saleEnds),
      supportEnds: earlier(known?.supportEnds ?? null, preset.supportEnds),
    });
  }
  return models;
}

/** The support end a device goes by, and whether it is the model's rather than its own. */
export interface EffectiveSupportEnd {
  readonly date: string;
  readonly fromModel: boolean;
}

/**
 * The device's own support end when one is set — a contract for this one unit
 * outranks the vendor's date for the model — and otherwise its model's; null
 * when neither is known.
 */
export function effectiveSupportEnd(
  item: Pick<Item, 'make' | 'model' | 'supportEnds'>,
  models: ReadonlyMap<string, ModelLifecycle>,
): EffectiveSupportEnd | null {
  if (item.supportEnds !== null) {
    return { date: item.supportEnds, fromModel: false };
  }
  const model = models.get(modelKey(item))?.supportEnds ?? null;
  return model === null ? null : { date: model, fromModel: true };
}

/**
 * "2027-01-31", or "2027-01-31 (model)" when the date is the model's; '' for
 * none. A page passes `day` to write the date as its reader's locale does; a
 * table for export or paper keeps the stored day.
 */
export function supportEndText(
  effective: EffectiveSupportEnd | null,
  day: (stored: string) => string = (stored) => stored,
): string {
  if (effective === null) {
    return '';
  }
  return effective.fromModel ? `${day(effective.date)} (model)` : day(effective.date);
}

/** "Switch · Ubiquiti USW-24-PoE · 1U": what a preset is, in one line. */
export function describePreset(
  preset: Pick<ItemPreset, 'make' | 'model' | 'units'> & Partial<Pick<ItemPreset, 'layout'>>,
  typeLabel: string,
): string {
  const units = preset.layout?.heightU ?? preset.units;
  return [
    typeLabel,
    [preset.make, preset.model].filter((part) => part !== '').join(' '),
    units === null ? '' : `${String(units)}U`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}
