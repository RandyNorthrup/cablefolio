// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import * as z from 'zod/mini';
import { TEMPLATE_MAX_U } from '../constants.ts';
import { templateLayoutSchema } from './template-layout.ts';

const emptyFace = { groups: [], texts: [], icons: [] };
const layout = { heightU: 1, enforceNames: false, front: emptyFace, back: emptyFace };

describe('template layout schema', () => {
  it('accepts a layout with a port group, a text field, and an icon', () => {
    const result = z.safeParse(templateLayoutSchema, {
      ...layout,
      front: {
        groups: [
          { connector: 'RJ45', prefix: 'SW', direction: 'ltr', rows: 2, cols: 24, startNumber: 1 },
        ],
        texts: [{ text: 'Console' }],
        icons: [{ icon: 'device' }],
      },
    });
    expect(result.success).toBe(true);
  });

  it('refuses a bad height, direction, grid side, or connector', () => {
    expect(
      z.safeParse(templateLayoutSchema, { ...layout, heightU: TEMPLATE_MAX_U + 1 }).success,
    ).toBe(false);
    expect(z.safeParse(templateLayoutSchema, { ...layout, heightU: 0 }).success).toBe(false);
    const withGroup = (over: Record<string, unknown>) => ({
      ...layout,
      front: {
        groups: [{ prefix: '', direction: 'ltr', rows: 1, cols: 1, startNumber: 1, ...over }],
        texts: [],
        icons: [],
      },
    });
    expect(z.safeParse(templateLayoutSchema, withGroup({ direction: 'diagonal' })).success).toBe(
      false,
    );
    expect(z.safeParse(templateLayoutSchema, withGroup({ rows: 0 })).success).toBe(false);
    expect(z.safeParse(templateLayoutSchema, withGroup({ connector: 'RJ11' })).success).toBe(false);
  });
});
