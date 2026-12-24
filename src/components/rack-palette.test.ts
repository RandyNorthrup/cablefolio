// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { ITEM_TYPE_DEFINITIONS, ITEM_TYPES } from '../../shared/item-types.ts';
import {
  droppedInput,
  droppedItemInput,
  droppedPresetInput,
  paletteDragId,
  paletteMatches,
  palettePickOf,
  presetDragId,
  rackPaletteOptions,
} from './rack-palette.ts';
import type { ItemPreset } from '../../shared/schemas/item-preset.ts';

const AT = '2026-09-15T09:00:00.000Z';
const PRESET_ID = '77777777-7777-4777-8777-777777777777';
const preset: ItemPreset = {
  id: PRESET_ID,
  name: 'Core 24',
  type: 'switch',
  make: 'Ubiquiti',
  model: 'USW-24-PoE',
  units: 1,
  details: { portCount: 24 },
  extras: [{ key: 'PoE budget', value: '95 W' }],
  pictureUpdatedAt: null,
  saleEnds: null,
  supportEnds: null,
  createdBy: null,
  username: 'randy',
  displayName: '',
  createdAt: AT,
  updatedAt: AT,
};

describe('rackPaletteOptions', () => {
  it('offers every item type, rack-only fittings included, each with its registry label', () => {
    const options = rackPaletteOptions();
    expect(options).toHaveLength(ITEM_TYPES.length);
    const values = options.map((option) => option.value);
    // Rack gear leads, so the few rows the palette shows hold what racks are filled with.
    expect(values.slice(0, 3)).toEqual(['switch', 'patch_panel', 'ups']);
    // A rack holds devices and rack-only parts alike; both are draggable.
    expect(values).toContain('switch');
    expect(values).toContain('blank_panel');
    expect(values).toContain('shelf');
    const shelf = options.find((option) => option.value === 'shelf');
    expect(shelf?.label).toBe(ITEM_TYPE_DEFINITIONS.shelf.label);
  });
});

describe('paletteMatches', () => {
  it('matches every chip on an empty box, and a chip holding every word typed, whatever the case', () => {
    expect(paletteMatches('', ['Switch'])).toBe(true);
    expect(paletteMatches(' '.repeat(3), ['Switch'])).toBe(true);
    expect(paletteMatches('ups', ['UPS'])).toBe(true);
    // "nas" finds "Server / NAS"; words may come in any order and from any name.
    expect(paletteMatches('NAS', ['Server / NAS'])).toBe(true);
    expect(paletteMatches('24 core', ['Core 24', 'Ubiquiti', 'USW-24-PoE'])).toBe(true);
    expect(paletteMatches('usw poe', ['Core 24', 'Ubiquiti', 'USW-24-PoE'])).toBe(true);
    // Every word must be there: one that is not leaves the chip out.
    expect(paletteMatches('core 48', ['Core 24', 'Ubiquiti', 'USW-24-PoE'])).toBe(false);
    expect(paletteMatches('router', ['Switch'])).toBe(false);
  });
});

describe('paletteDragId / presetDragId / palettePickOf', () => {
  it('round-trips a type and a preset through their drag ids', () => {
    expect(palettePickOf(paletteDragId('switch'))).toEqual({ kind: 'type', type: 'switch' });
    expect(palettePickOf(paletteDragId('blank_panel'))).toEqual({
      kind: 'type',
      type: 'blank_panel',
    });
    expect(palettePickOf(presetDragId(PRESET_ID))).toEqual({ kind: 'preset', id: PRESET_ID });
  });

  it('reads a mounted block id, an unknown type, or an empty preset as not a palette pick', () => {
    // A block's id is a bare UUID, never a palette drag id.
    expect(palettePickOf('66666666-6666-4666-8666-666666666666')).toBeNull();
    expect(palettePickOf('palette:not-a-real-type')).toBeNull();
    expect(palettePickOf('palette-preset:')).toBeNull();
  });
});

describe('droppedItemInput', () => {
  it('builds a create payload of the type, named for the type and the next free number', () => {
    const input = droppedItemInput('switch', ['Switch 1', 'Switch 2']);
    expect(input.type).toBe('switch');
    expect(input.name).toBe('Switch 3');
    // A switch's required port count is kept at its default, so the drop is a
    // real, drawable device rather than one with no ports.
    expect(typeof input.details['portCount']).toBe('number');
  });

  it('names the first of a type after its prefix when nothing is taken', () => {
    expect(droppedItemInput('other', []).name).toBe('Device 1');
  });
});

describe('droppedPresetInput', () => {
  it('carries the preset’s make, model, height, and details', () => {
    const input = droppedPresetInput(preset, ['Switch 1']);
    expect(input.make).toBe('Ubiquiti');
    expect(input.model).toBe('USW-24-PoE');
    expect(input.units).toBe(1);
    expect(input.details['portCount']).toBe(24);
    expect(input.extras).toEqual([{ key: 'PoE budget', value: '95 W' }]);
    // Named the way a bare type is, so the rack reads the same either way.
    expect(input.name).toBe('Switch 2');
  });
});

describe('droppedInput', () => {
  it('turns a type pick or a known preset pick into a payload, and an unknown preset into null', () => {
    expect(droppedInput({ kind: 'type', type: 'shelf' }, [preset], [])?.type).toBe('shelf');
    expect(droppedInput({ kind: 'preset', id: PRESET_ID }, [preset], [])?.model).toBe('USW-24-PoE');
    expect(droppedInput({ kind: 'preset', id: 'gone' }, [preset], [])).toBeNull();
  });
});
