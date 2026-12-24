// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  fromPreset,
  initialItemState,
  toItemInput,
} from '../src/components/forms/item-form-state.ts';
import { rackElevationSvg } from '../worker/report/drawings.ts';
import { computeDeviceFace } from './rack-svg.ts';
import { itemPresetSchema } from './schemas/item-preset.ts';
import { itemPurchase } from './schemas/item.ts';
import { templateLayoutSchema } from './schemas/template-layout.ts';
import { itemFixture } from './test-fixtures.ts';

const layout = templateLayoutSchema.parse({
  heightU: 2,
  enforceNames: true,
  front: {
    groups: [{ connector: 'LC', prefix: 'f', direction: 'ltr', rows: 1, cols: 2, startNumber: 3 }],
    texts: [{ text: 'FIBER <core>' }],
    icons: [{ icon: 'wifi' }],
  },
  back: {
    groups: [
      { connector: 'RJ45', prefix: 'rear', direction: 'ttb', rows: 2, cols: 1, startNumber: 1 },
    ],
    texts: [],
    icons: [],
  },
});
describe('preset layout snapshots', () => {
  it('copies the layout and retains it through later device edits without sharing mutable source objects', () => {
    const preset = itemPresetSchema.parse({
      id: 'd852e3e9-ccf1-46e6-9c3a-d995d416f152',
      name: 'Fiber model',
      type: 'switch',
      make: 'Make',
      model: 'Model',
      units: 1,
      details: { portCount: 4 },
      extras: [],
      layout: structuredClone(layout),
      pictureUpdatedAt: null,
      createdBy: null,
      username: '',
      createdAt: '2026-09-08',
      updatedAt: '2026-09-08',
    });
    const state = fromPreset(initialItemState('switch'), preset);
    const input = toItemInput(state);
    expect(input.details['templateLayout'], 'New devices must copy the preset face').toEqual(
      layout,
    );
    const removed = fromPreset(state, {
      ...preset,
      layout: null,
      details: { ...preset.details, templateLayout: layout },
    });
    expect(toItemInput(removed).details).not.toHaveProperty('templateLayout');
    expect(input.units).toBe(2);
    // A create leaves the short ID for the server to generate; a saved device always has one.
    const item = itemFixture('snapshot', 'switch', {
      ...input,
      ...itemPurchase(input),
      extraMacs: input.extraMacs ?? [],
      identifier: input.identifier ?? '',
    });
    expect(toItemInput(initialItemState('switch', item)).details['templateLayout']).toEqual(layout);
    if (preset.layout == null) throw new Error('Fixture layout missing');
    preset.layout.front.groups[0] = {
      prefix: 'changed',
      direction: 'ltr',
      rows: 1,
      cols: 1,
      startNumber: 99,
    };
    expect(input.details['templateLayout']).toEqual(layout);
    expect(toItemInput(initialItemState('switch')).details).not.toHaveProperty('templateLayout');
  });
  it('draws the copied front and back groups, text, and icon instead of a synthetic face', () => {
    const front = computeDeviceFace(48, new Map(), layout);
    const back = computeDeviceFace(48, new Map(), layout, 'back');
    expect(
      front.ports.map((port) => [port.number, port.name, port.shape]),
      'Saved template ports must replace the generated face',
    ).toEqual([
      [3, 'F3', 'fiber'],
      [4, 'F4', 'fiber'],
    ]);
    expect(back.ports.map((port) => [port.number, port.name, port.shape])).toEqual([
      [1, 'REAR1', 'rj45'],
      [2, 'REAR2', 'rj45'],
    ]);
    expect(front.texts?.map((text) => text.text)).toEqual(['FIBER <core>']);
    expect(front.icons?.map((icon) => icon.icon)).toEqual(['wifi']);
    expect(computeDeviceFace(4).ports.map((port) => port.number)).toEqual([1, 2, 3, 4]);
    expect(() => computeDeviceFace(4, new Map(), { malformed: true })).toThrow();
    const svg = rackElevationSvg('Rack', 4, [
      itemFixture('snapshot', 'switch', { units: 2, details: { templateLayout: layout } }),
    ]);
    expect(svg).toContain('FIBER &lt;core&gt;');
    expect(svg).toContain('<title>F3</title>');
    expect(svg).not.toContain('<title>REAR1</title>');
  });
});
