// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { TracePath } from './TracePath.tsx';
import type { TraceHop } from '../../shared/connections.ts';

function hop(overrides: Partial<TraceHop>): TraceHop {
  return {
    itemId: 'i-1',
    itemName: 'Core',
    port: 1,
    side: null,
    dropLabel: null,
    roomName: null,
    ...overrides,
  };
}

function renderPath(hops: TraceHop[]) {
  render(
    <Router hook={memoryLocation({ path: '/' }).hook}>
      <TracePath hops={hops} />
    </Router>,
  );
}

describe('TracePath', () => {
  it('says when a port leads nowhere', () => {
    renderPath([hop({})]);
    expect(screen.getByText('Nothing is connected here yet.')).toBeInTheDocument();
  });

  it('lists each hop with its side, the run it came over, and an unpatched end', () => {
    renderPath([
      hop({}),
      hop({ itemId: 'i-2', itemName: 'Panel A', port: 12, side: 'front' }),
      hop({ itemId: 'i-3', itemName: 'AP 2', port: null, dropLabel: 'D-01' }),
      hop({
        itemId: '',
        itemName: 'D-02',
        port: null,
        side: 'rear',
        dropLabel: 'D-02',
        roomName: 'Reception',
      }),
    ]);
    const items = within(screen.getByRole('list', { name: 'Cable trace' })).getAllByRole(
      'listitem',
    );
    expect(items.map((item) => item.textContent)).toEqual([
      'Core port 1',
      'Panel A port 12 (A side)',
      'via D-01AP 2',
      'via D-02D-02 to Reception, not patched at the far end',
    ]);
    expect(within(items[1]!).getByRole('link', { name: 'Panel A' })).toHaveAttribute(
      'href',
      '/items/i-2',
    );
  });
});
