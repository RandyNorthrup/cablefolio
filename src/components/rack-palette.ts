// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { nextItemName } from '../../shared/item-names.ts';
import {
  ITEM_TYPE_DEFINITIONS,
  ITEM_TYPES,
  type ItemType,
  RACK_ITEM_TYPES,
} from '../../shared/item-types.ts';
import { fromPreset, initialItemState, toItemInput } from './forms/item-form-state.ts';
import type { ItemPreset } from '../../shared/schemas/item-preset.ts';
import type { ItemInput } from '../../shared/schemas/item.ts';

// The rack device palette's vocabulary: what a device can be dragged in as — a
// bare type, or a saved preset with its make, model, height, and face layout —
// and the payload a drop turns into. Kept apart from the component so the
// palette, the elevation's drop handler, and the tests name a pick the same way
// — the rack mirror of plan-tools.ts for the floor plan.

export interface RackPaletteOption {
  readonly value: ItemType;
  readonly label: string;
}

/** What a palette chip stands for: a type at its defaults, or a saved preset. */
export type PalettePick =
  | { readonly kind: 'type'; readonly type: ItemType }
  | { readonly kind: 'preset'; readonly id: string };

/** How a palette drag names its draggable, so the elevation can tell one from a mounted block. */
const TYPE_DRAG_PREFIX = 'palette:';
const PRESET_DRAG_PREFIX = 'palette-preset:';

/** The draggable id for a palette type: prefixed so it never collides with an item's UUID. */
export function paletteDragId(type: ItemType): string {
  return `${TYPE_DRAG_PREFIX}${type}`;
}

/** The draggable id for a saved preset's chip. */
export function presetDragId(id: string): string {
  return `${PRESET_DRAG_PREFIX}${id}`;
}

/**
 * Whether a chip answers what was typed in the palette's find box: every word
 * typed is somewhere in the chip's names (a type's label; a preset's name,
 * make, and model), whatever the case. An empty box matches every chip.
 */
export function paletteMatches(query: string, names: readonly string[]): boolean {
  const haystack = names.join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/u)
    .every((word) => haystack.includes(word));
}

/**
 * How many whole rows of chips each palette group shows before its "more" cell:
 * enough to reach the common types and presets, few enough that the palette
 * never towers over a small rack.
 */
export const PALETTE_ROWS = 2;

/** The pick a palette draggable stands for, or null when the id is a mounted block, not a palette chip. */
export function palettePickOf(dragId: string): PalettePick | null {
  if (dragId.startsWith(PRESET_DRAG_PREFIX)) {
    const id = dragId.slice(PRESET_DRAG_PREFIX.length);
    return id === '' ? null : { kind: 'preset', id };
  }
  if (!dragId.startsWith(TYPE_DRAG_PREFIX)) {
    return null;
  }
  const type = dragId.slice(TYPE_DRAG_PREFIX.length);
  return (ITEM_TYPES as readonly string[]).includes(type)
    ? { kind: 'type', type: type as ItemType }
    : null;
}

/**
 * The types the rack palette offers, rack gear first: every item type, since a
 * rack holds both devices and rack-only fittings (blank panels,
 * shelves, cable managers). A drop reuses the same create path the "Add device"
 * form uses, so anything the form can add, the palette can drop.
 */
export function rackPaletteOptions(): readonly RackPaletteOption[] {
  return RACK_ITEM_TYPES.map((type) => ({ value: type, label: ITEM_TYPE_DEFINITIONS[type].label }));
}

/**
 * The payload a palette drop of `type` becomes: a fresh item of that type, its
 * required fields at their defaults (a switch keeps a port count), named after
 * its type and the next free number at the property (`nextItemName`), so the
 * dropped device is mounted and named in one move without opening the form.
 */
export function droppedItemInput(type: ItemType, existingNames: readonly string[]): ItemInput {
  return toItemInput({ ...initialItemState(type), name: nextItemName(type, existingNames) });
}

/**
 * The payload a dropped preset becomes: the device the form would make from
 * that preset — its type, make, model, height, details, and face layout —
 * named the way a bare type is.
 */
export function droppedPresetInput(
  preset: ItemPreset,
  existingNames: readonly string[],
): ItemInput {
  return toItemInput({
    ...fromPreset(initialItemState(preset.type), preset),
    name: nextItemName(preset.type, existingNames),
  });
}

/** The payload for a pick, or null for a preset that is no longer in the list. */
export function droppedInput(
  pick: PalettePick,
  presets: readonly ItemPreset[],
  existingNames: readonly string[],
): ItemInput | null {
  if (pick.kind === 'type') {
    return droppedItemInput(pick.type, existingNames);
  }
  const preset = presets.find((entry) => entry.id === pick.id);
  return preset === undefined ? null : droppedPresetInput(preset, existingNames);
}
