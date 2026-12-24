// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { PRESET_IMPORT_MAX } from './constants.ts';
import {
  netboxTypeOptions,
  parsePresetLibrary,
  presetLibraryOf,
  presetLibraryParts,
} from './preset-library.ts';
import { presetLibrarySchema } from './schemas/item-preset.ts';

/** The deployment's name the messages call the app by; any name will do. */
const APP = 'Northwind Docs';

// The preset library file: the product's own shape round-trips, a NetBox
// device type maps with the type the person chose, and everything that does
// not fit is named rather than dropped in silence.

const OWN = {
  presets: [
    {
      name: 'UniFi USW-24-PoE',
      type: 'switch',
      make: 'Ubiquiti',
      model: 'USW-24-PoE',
      units: 1,
      details: { portCount: 24, poe: true, managed: true },
      extras: [],
    },
    {
      name: 'Bad height',
      type: 'switch',
      make: 'X',
      model: 'Y',
      units: 0.3,
      details: {},
      extras: [],
    },
  ],
};

const NETBOX = {
  manufacturer: 'Ubiquiti',
  model: 'USW-Lite-8-PoE',
  slug: 'ubiquiti-usw-lite-8-poe',
  u_height: 0,
  is_full_depth: false,
  interfaces: Array.from({ length: 8 }, (_, index) => ({
    name: `Port ${String(index + 1)}`,
    type: '1000base-t',
  })),
};

describe('parsePresetLibrary', () => {
  it('reads the product’s own library, keeping what fits and naming what does not', () => {
    const parsed = parsePresetLibrary(JSON.stringify(OWN), null, APP);
    expect(parsed.format).toBe('project-map');
    expect(parsed.presets.map((preset) => preset.name)).toEqual(['UniFi USW-24-PoE']);
    expect(parsed.problems).toHaveLength(1);
    expect(parsed.problems[0]).toMatch(/^Bad height: units: A height/u);
  });

  it('maps a NetBox device type with the chosen type, its interfaces as the port count', () => {
    const parsed = parsePresetLibrary(
      JSON.stringify([NETBOX, { ...NETBOX, u_height: 1.5 }]),
      'switch',
      APP,
    );
    expect(parsed.format).toBe('netbox');
    expect(parsed.presets).toHaveLength(2);
    expect(parsed.presets[0]).toMatchObject({
      name: 'Ubiquiti USW-Lite-8-PoE',
      type: 'switch',
      make: 'Ubiquiti',
      model: 'USW-Lite-8-PoE',
      units: null,
      details: { portCount: 8 },
    });
    expect(parsed.presets[1]?.units).toBe(1.5);
    // A type with no ports takes no port count from the interfaces.
    const camera = parsePresetLibrary(JSON.stringify(NETBOX), 'camera', APP);
    expect(camera.presets[0]?.details).toEqual({});
    expect(parsed.problems).toEqual([]);
  });

  it('refuses a NetBox file with no type chosen, YAML, and a file that is neither shape', () => {
    expect(() => parsePresetLibrary(JSON.stringify(NETBOX), null, APP)).toThrow(
      'A NetBox device-type file carries no Northwind Docs device type; choose the type these devices are.',
    );
    expect(() => parsePresetLibrary('manufacturer: Ubiquiti\nmodel: X\n', 'switch', APP)).toThrow(
      /not JSON/u,
    );
    expect(() => parsePresetLibrary(JSON.stringify({ hello: 'world' }), 'switch', APP)).toThrow(
      /^The file is neither a Northwind Docs preset library/u,
    );
  });

  it('names a NetBox entry that is not a device type beside the ones that are', () => {
    const parsed = parsePresetLibrary(JSON.stringify([NETBOX, { slug: 'nothing' }]), 'router', APP);
    expect(parsed.presets).toHaveLength(1);
    expect(parsed.problems).toEqual(['entry 2: not a device type']);
  });

  it('caps a library at the import limit', () => {
    const many = { presets: Array.from({ length: PRESET_IMPORT_MAX + 1 }, () => OWN.presets[0]) };
    const parsed = parsePresetLibrary(JSON.stringify(many), null, APP);
    // The reader sifts every entry; the Worker's schema refuses the oversize body.
    expect(parsed.presets).toHaveLength(PRESET_IMPORT_MAX + 1);
  });
});

describe('presetLibraryOf', () => {
  it('writes the inputs and nothing that names an account, round-tripping through the reader', () => {
    const library = presetLibraryOf([
      { ...OWN.presets[0]!, layout: undefined, saleEnds: '2025-06-30', supportEnds: null },
    ] as Parameters<typeof presetLibraryOf>[0]);
    expect(library.presets[0]).toEqual({
      ...OWN.presets[0],
      layout: null,
      saleEnds: '2025-06-30',
      supportEnds: null,
    });
    expect(JSON.stringify(library)).not.toContain('createdBy');
    const back = parsePresetLibrary(JSON.stringify(library), null, APP);
    expect(back.presets).toHaveLength(1);
    // The model's vendor dates travel with the library.
    expect(back.presets[0]).toMatchObject({ saleEnds: '2025-06-30', supportEnds: null });
  });

  it('reads a library written before the model dates existed as having none', () => {
    const [first] = parsePresetLibrary(JSON.stringify(OWN), null, APP).presets;
    expect(first).toMatchObject({ name: 'UniFi USW-24-PoE', saleEnds: null, supportEnds: null });
    expect(first?.saleEnds).not.toBeUndefined();
  });
});

describe('netboxTypeOptions', () => {
  it('offers every device type by its label', () => {
    const options = netboxTypeOptions();
    expect(options.find((option) => option.value === 'switch')?.label).toBe('Switch');
    expect(new Set(options.map((option) => option.value)).size).toBe(options.length);
  });
});

/** A library of `count` presets, each named by its place so the order can be read back. */
function libraryOf(count: number) {
  const [first] = parsePresetLibrary(JSON.stringify(OWN), null, APP).presets;
  if (first === undefined) {
    throw new Error('the fixture has a good preset');
  }
  return {
    presets: Array.from({ length: count }, (_, index) => ({
      ...first,
      name: `Preset ${String(index + 1)}`,
    })),
  };
}

describe('presetLibraryParts', () => {
  it('sends a library past the import limit in parts the Worker takes, in order, nothing lost', () => {
    const library = libraryOf(2 * PRESET_IMPORT_MAX + 1);
    const parts = presetLibraryParts(library);
    expect(parts.map((part) => part.presets.length)).toEqual([
      PRESET_IMPORT_MAX,
      PRESET_IMPORT_MAX,
      1,
    ]);
    expect(parts.flatMap((part) => part.presets.map((preset) => preset.name))).toEqual(
      library.presets.map((preset) => preset.name),
    );
    for (const part of parts) {
      expect(z.safeParse(presetLibrarySchema, part).success).toBe(true);
    }
    // The whole library in one request is still past what the Worker takes.
    expect(z.safeParse(presetLibrarySchema, library).success).toBe(false);
  });

  it('sends a library at the limit as one part, and an empty one as none', () => {
    expect(presetLibraryParts(libraryOf(PRESET_IMPORT_MAX))).toHaveLength(1);
    expect(presetLibraryParts(libraryOf(0))).toEqual([]);
  });
});
