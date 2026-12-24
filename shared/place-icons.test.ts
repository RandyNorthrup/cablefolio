// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { clientIcon, propertyIcon } from './place-icons.ts';

describe('place icons', () => {
  it('draws a property as what it is', () => {
    expect(propertyIcon('business')).toBe('building');
    expect(propertyIcon('residential')).toBe('home');
  });

  it('draws a client as a home only when every property is one', () => {
    expect(clientIcon([])).toBe('building');
    expect(clientIcon(['business'])).toBe('building');
    expect(clientIcon(['residential'])).toBe('home');
    expect(clientIcon(['residential', 'residential'])).toBe('home');
    expect(clientIcon(['residential', 'business'])).toBe('building');
  });
});
