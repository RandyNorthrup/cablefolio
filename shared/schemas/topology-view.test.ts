// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { positionsForScope, type TopologyView } from './topology-view.ts';

// Which saved view decides the manual layout a report at a given scope prints
// with. Only a view of exactly that scope counts, and only one that actually
// arranges something.

const AT = '2026-09-15T00:00:00.000Z';

function view(overrides: Partial<TopologyView>): TopologyView {
  return {
    id: 'v',
    clientId: 'c',
    name: 'A view',
    propertyId: null,
    roomIds: [],
    media: [],
    passthrough: false,
    runStates: [],
    positions: {},
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

describe('positionsForScope', () => {
  it('takes the layout of the view of that very scope, and of no other', () => {
    const client = view({ id: 'whole', positions: { 'i-core': { x: 10, y: 20 } } });
    const property = view({
      id: 'annex',
      propertyId: 'p-annex',
      positions: { 'i-ap': { x: 30, y: 40 } },
    });
    expect(positionsForScope([client, property], null)).toEqual({ 'i-core': { x: 10, y: 20 } });
    expect(positionsForScope([client, property], 'p-annex')).toEqual({ 'i-ap': { x: 30, y: 40 } });
    // A property nobody arranged prints with the automatic layout, not the
    // client's arrangement of a different set of devices.
    expect(positionsForScope([client, property], 'p-other')).toEqual({});
  });

  it('passes over a view that arranges nothing, and answers with none when no view does', () => {
    const bookmark = view({ id: 'filters', name: 'A filters' });
    const arranged = view({ id: 'arranged', name: 'B arranged', positions: { x: { x: 1, y: 2 } } });
    expect(positionsForScope([bookmark, arranged], null)).toEqual({ x: { x: 1, y: 2 } });
    expect(positionsForScope([bookmark], null)).toEqual({});
    expect(positionsForScope([], null)).toEqual({});
  });
});
