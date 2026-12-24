// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { ITEM_MAX_UNITS, PRESET_NAME_MAX_LENGTH } from '../constants.ts';
import { emptyLayout } from '../template.ts';
import {
  describePreset,
  effectiveSupportEnd,
  itemPresetFormSchema,
  itemPresetInputSchema,
  modelKey,
  modelLifecycles,
  itemPresetPatchSchema,
  itemPresetListSchema,
  presetFromItemSchema,
  supportEndText,
} from './item-preset.ts';

const SWITCH = {
  name: 'UniFi USW-24-PoE',
  type: 'switch',
  make: 'Ubiquiti',
  model: 'USW-24-PoE',
  units: 1,
  details: { portCount: 24, poe: true, poeBudgetWatts: 400 },
  extras: [{ key: 'Warranty', value: '5 years' }],
};

describe('item preset input', () => {
  it('takes a whole model and fills in the parts a model need not have', () => {
    // A model with no vendor dates recorded has none.
    expect(z.parse(itemPresetInputSchema, SWITCH)).toEqual({
      ...SWITCH,
      saleEnds: null,
      supportEnds: null,
    });
    expect(
      z.parse(itemPresetInputSchema, {
        name: ' Blank panel ',
        type: 'blank_panel',
        make: '',
        model: '',
      }),
    ).toEqual({
      // The name is trimmed; a model with no height, details, or extras is still a model.
      name: 'Blank panel',
      type: 'blank_panel',
      make: '',
      model: '',
      units: null,
      details: {},
      extras: [],
      saleEnds: null,
      supportEnds: null,
    });
  });

  it('refuses a nameless preset, an unknown type, and a height out of range', () => {
    for (const bad of [
      { ...SWITCH, name: '' },
      { ...SWITCH, name: 'n'.repeat(PRESET_NAME_MAX_LENGTH + 1) },
      { ...SWITCH, type: 'toaster' },
      { ...SWITCH, units: 0 },
      { ...SWITCH, units: ITEM_MAX_UNITS + 1 },
    ]) {
      expect(z.safeParse(itemPresetInputSchema, bad).success).toBe(false);
    }
  });
});

describe('item preset form', () => {
  it('checks the details against the preset’s own type and reports them on the field', () => {
    expect(z.safeParse(itemPresetFormSchema, SWITCH).success).toBe(true);
    // An access point has no port count, so the switch's details do not fit it.
    const wrong = z.safeParse(itemPresetFormSchema, { ...SWITCH, type: 'access_point' });
    expect(wrong.success).toBe(false);
    expect(wrong.error?.issues[0]?.path).toEqual(['details']);
    expect(wrong.error?.issues[0]?.code).toBe('unrecognized_keys');
    // A switch's PoE budget must be a number, not a word.
    const typed = z.safeParse(itemPresetFormSchema, {
      ...SWITCH,
      details: { ...SWITCH.details, poeBudgetWatts: 'lots' },
    });
    expect(typed.success).toBe(false);
    expect(typed.error?.issues[0]?.path).toEqual(['details', 'poeBudgetWatts']);
  });
});

describe('item preset patch', () => {
  it('changes only what it mentions and still bounds every field', () => {
    expect(z.parse(itemPresetPatchSchema, { model: 'USW-48' })).toEqual({ model: 'USW-48' });
    expect(z.parse(itemPresetPatchSchema, {})).toEqual({});
    expect(z.safeParse(itemPresetPatchSchema, { units: 0 }).success).toBe(false);
    expect(z.safeParse(itemPresetPatchSchema, { name: '' }).success).toBe(false);
  });
});

describe('item preset layout', () => {
  const layout = {
    heightU: 1,
    enforceNames: true,
    front: {
      groups: [{ prefix: 'SW', direction: 'ltr', rows: 1, cols: 24, startNumber: 1 }],
      texts: [],
      icons: [],
    },
    back: { groups: [], texts: [], icons: [] },
  };

  it('carries an optional face layout, keeps a preset without one unchanged, and can clear it', () => {
    // A preset without a layout parses without one (no layout key added).
    const parsed = z.parse(itemPresetInputSchema, SWITCH);
    expect(parsed).toEqual({ ...SWITCH, saleEnds: null, supportEnds: null });
    expect(Object.keys(parsed)).not.toContain('layout');
    expect(z.parse(itemPresetInputSchema, { ...SWITCH, layout }).layout).toEqual(layout);
    // A patch may clear the layout with null.
    expect(z.parse(itemPresetPatchSchema, { layout: null }).layout).toBeNull();
    // A layout with a bad height is refused.
    expect(
      z.safeParse(itemPresetInputSchema, { ...SWITCH, layout: { ...layout, heightU: 0 } }).success,
    ).toBe(false);
  });
});

describe('the preset made from an item', () => {
  it('takes a name and nothing else, so no device field can be smuggled in', () => {
    expect(z.parse(presetFromItemSchema, { name: 'U6-Pro' })).toEqual({ name: 'U6-Pro' });
    expect(z.safeParse(presetFromItemSchema, { name: 'U6-Pro', serial: 'SN-1' }).success).toBe(
      false,
    );
    expect(z.safeParse(presetFromItemSchema, { name: '' }).success).toBe(false);
  });
});

describe('the list envelope', () => {
  it('parses a list of presets and refuses a row that is not one', () => {
    const preset = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      ...SWITCH,
      pictureUpdatedAt: null,
      createdBy: null,
      username: 'randy',
      createdAt: '2026-09-06T00:00:00.000Z',
      updatedAt: '2026-09-06T00:00:00.000Z',
    };
    expect(z.parse(itemPresetListSchema, { presets: [preset] }).presets).toHaveLength(1);
    expect(
      z.safeParse(itemPresetListSchema, { presets: [{ ...preset, id: 'not-a-uuid' }] }).success,
    ).toBe(false);
  });
});

describe('describePreset', () => {
  it('shows the layout height used by new copies and the fallback after removal', () => {
    const preset = { make: 'Maker', model: 'Device', units: 1 };
    expect(describePreset({ ...preset, layout: { ...emptyLayout(), heightU: 2 } }, 'Switch')).toBe(
      'Switch · Maker Device · 2U',
    );
    expect(describePreset({ ...preset, layout: null }, 'Switch')).toBe(
      'Switch · Maker Device · 1U',
    );
  });
  it('names the type, the model, and the height, leaving out what is not set', () => {
    expect(describePreset({ make: 'Ubiquiti', model: 'USW-24', units: 1 }, 'Switch')).toBe(
      'Switch · Ubiquiti USW-24 · 1U',
    );
    expect(describePreset({ make: '', model: '', units: null }, 'Blank panel')).toBe('Blank panel');
    expect(describePreset({ make: 'Aruba', model: '', units: null }, 'Access point')).toBe(
      'Access point · Aruba',
    );
  });
});

describe('modelKey', () => {
  it('matches a device to its model’s picture whatever the spacing or case', () => {
    const preset = { make: 'Ubiquiti', model: 'USW-24-PoE' };
    expect(modelKey(preset)).toBe('ubiquiti|usw-24-poe');
    expect(modelKey({ make: '  UBIQUITI ', model: 'USW-24-PoE' })).toBe(modelKey(preset));
    expect(modelKey({ make: 'Ubi  quiti', model: 'USW-24-PoE' })).toBe('ubi quiti|usw-24-poe');
    // Another model is another key, so one picture never spreads to everything.
    expect(modelKey({ make: 'Ubiquiti', model: 'USW-48' })).not.toBe(modelKey(preset));
  });

  it('is no key at all when either half is blank, so a bare device matches nothing', () => {
    expect(modelKey({ make: '', model: 'USW-24' })).toBe('');
    expect(modelKey({ make: 'Ubiquiti', model: '  ' })).toBe('');
    expect(modelKey({ make: '', model: '' })).toBe('');
  });
});

/** A preset's make, model, and vendor dates. */
const dated = (
  make: string,
  model: string,
  saleEnds: string | null,
  supportEnds: string | null,
) => ({
  make,
  model,
  saleEnds,
  supportEnds,
});

describe('model lifecycle', () => {
  it('dates each model by the earliest of its presets, matched like its picture', () => {
    const models = modelLifecycles([
      dated('Ubiquiti', 'USW-24-PoE', '2023-06-30', '2025-01-01'),
      dated('  UBIQUITI ', 'usw-24-poe', null, '2024-06-30'),
      dated('Ubiquiti', 'U7-Pro', null, null),
      dated('', 'Nameless', '2020-01-01', '2020-01-01'),
    ]);
    expect(models.get('ubiquiti|usw-24-poe')).toEqual({
      saleEnds: '2023-06-30',
      supportEnds: '2024-06-30',
    });
    // An undated preset and a preset with no make date nothing.
    expect(models.has('ubiquiti|u7-pro')).toBe(false);
    expect([...models.keys()]).toEqual(['ubiquiti|usw-24-poe']);
  });

  it('goes by the device’s own support end first, then its model’s, then none', () => {
    const models = modelLifecycles([dated('Ubiquiti', 'USW-24-PoE', null, '2024-06-30')]);
    const device = { make: 'ubiquiti', model: 'USW-24-POE', supportEnds: null };
    expect(effectiveSupportEnd(device, models)).toEqual({ date: '2024-06-30', fromModel: true });
    // The device's own contract outranks the vendor's date for its model.
    const own = effectiveSupportEnd({ ...device, supportEnds: '2030-01-01' }, models);
    expect(own?.date).toBe('2030-01-01');
    expect(own?.fromModel).toBe(false);
    expect(effectiveSupportEnd({ ...device, model: 'USW-48' }, models)).toBeNull();
  });

  it('marks a model’s date as the model’s, and says nothing for none', () => {
    expect(supportEndText({ date: '2024-06-30', fromModel: true })).toBe('2024-06-30 (model)');
    expect(supportEndText({ date: '2030-01-01', fromModel: false })).toBe('2030-01-01');
    expect(supportEndText(null)).toBe('');
  });

  it('takes the vendor dates as dates, blank when not given', () => {
    const parsed = itemPresetInputSchema.parse({ ...SWITCH, supportEnds: '2030-01-31' });
    expect(parsed).toMatchObject({ saleEnds: null, supportEnds: '2030-01-31' });
    expect(z.safeParse(itemPresetInputSchema, { ...SWITCH, saleEnds: '2030-13-45' }).success).toBe(
      false,
    );
  });
});
