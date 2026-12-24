// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { CABLE_TYPES } from './cable.ts';
import {
  CABLE_TYPE_HEX,
  cableTypeLegend,
  PORT_STATE_HEX,
  PORT_STATE_HEX_DARK,
  PORT_STATE_LABELS,
  PORT_STATES,
} from './wiring-colors.ts';

// The one color key the cabling drawings share. Every cable type and every
// port state must have a color, in both themes, so a server-side SVG can
// draw what the faceplate draws.

describe('wiring colors', () => {
  it('gives every cable type and port state a color in both themes', () => {
    for (const type of CABLE_TYPES) {
      expect(CABLE_TYPE_HEX[type]).toMatch(/^#[0-9a-f]{6}$/u);
    }
    for (const state of PORT_STATES) {
      expect(PORT_STATE_LABELS[state]).not.toBe('');
      expect(PORT_STATE_HEX[state]).toMatch(/^#[0-9a-f]{6}$/u);
      expect(PORT_STATE_HEX_DARK[state]).toMatch(/^#[0-9a-f]{6}$/u);
    }
  });

  it('lists a legend in the fixed order, only for the types present, once each', () => {
    const legend = cableTypeLegend(['cat6', 'fiber_os2', 'cat6', 'cat5e']);
    expect(legend.map((row) => row.type)).toEqual(['cat5e', 'cat6', 'fiber_os2']);
    expect(legend[0]).toEqual({ type: 'cat5e', label: 'Cat5e', color: CABLE_TYPE_HEX.cat5e });
    expect(cableTypeLegend([])).toEqual([]);
  });
});
