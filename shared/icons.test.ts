// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { ICON_PATHS, ITEM_ICONS, itemIcon, PLAN_MARKER_ICONS } from './icons.ts';
import { ITEM_TYPES } from './item-types.ts';

// The icon registry's own rules. Both drawings that carry icons — the rack face
// and the topology map — label their shapes, but a technician reads the picture
// first, so two kinds of device that look the same at 24 units are a defect,
// not a style choice.

describe('the device icon set', () => {
  it('gives every item type a glyph, and no two types the same one', () => {
    const used = ITEM_TYPES.map((type) => itemIcon(type));
    expect(used).toHaveLength(ITEM_TYPES.length);
    const shared = used.filter((glyph, at) => used.indexOf(glyph) !== at);
    expect(shared).toEqual([]);
  });

  it('draws every glyph it names, item types and plan markers alike', () => {
    for (const glyph of [...Object.values(ITEM_ICONS), ...Object.values(PLAN_MARKER_ICONS)]) {
      expect(ICON_PATHS[glyph]).toMatch(/^[\dA-Za-z\s,.-]+$/u);
    }
  });

  it('draws a wall outlet the same way wherever one is shown', () => {
    // The plan marker and the item type are the same thing on a wall, so they
    // are the same glyph; the PDU keeps the plug, which it no longer shares.
    expect(PLAN_MARKER_ICONS.outlet).toBe(itemIcon('outlet'));
    expect(itemIcon('pdu')).toBe('plug');
    expect(itemIcon('pdu')).not.toBe(itemIcon('outlet'));
  });

  it('keeps apart the pairs that used to share a glyph', () => {
    expect(itemIcon('firewall')).not.toBe(itemIcon('intrusion_panel'));
    expect(itemIcon('computer')).not.toBe(itemIcon('screen'));
    expect(itemIcon('amplifier')).not.toBe(itemIcon('receiver'));
    expect(itemIcon('patch_panel')).not.toBe(itemIcon('wall_patch_panel'));
  });
});
