// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FloorSwitcher } from './FloorSwitcher.tsx';
import type { Floor } from '../../shared/schemas/plan-floor.ts';

// The strip of floors over a plan. What it does to the property is the plan
// editor's (PlanEditor.test); here is what it asks before a drawing goes.

const AT = '2026-09-07T00:00:00.000Z';

function floor(id: string, name: string, kind: Floor['kind'] = 'floor'): Floor {
  return {
    id,
    propertyId: 'p',
    name,
    kind,
    level: 0,
    sortOrder: 0,
    underlayAttachmentId: null,
    width: 1600,
    height: 1200,
    scale: null,
    alignment: null,
    createdAt: AT,
    updatedAt: AT,
  };
}

const FLOORS = [floor('ground', 'Ground'), floor('campus', 'Campus', 'site')];

/** The strip with `selectedId` chosen, for an account that may change the floors. */
function renderStrip(selectedId: string) {
  const calls = { onSelect: vi.fn(), onAdd: vi.fn(), onMove: vi.fn(), onRemove: vi.fn() };
  render(<FloorSwitcher floors={FLOORS} selectedId={selectedId} busy={false} {...calls} />);
  return calls;
}

describe('FloorSwitcher', () => {
  it('asks before it removes a floor, naming what goes with it, and removes it once', async () => {
    const { onRemove } = renderStrip('ground');
    fireEvent.click(screen.getByRole('button', { name: 'Remove floor' }));
    const ask = await screen.findByRole('dialog', { name: 'Remove Ground?' });
    expect(ask).toHaveTextContent(
      'Ground goes, with every room, wall, and marker drawn on it. The rooms and devices themselves stay. This cannot be undone.',
    );
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove floor' }));
    expect(onRemove.mock.calls).toEqual([['ground']]);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('keeps the floor when the question is canceled', async () => {
    const { onRemove } = renderStrip('ground');
    fireEvent.click(screen.getByRole('button', { name: 'Remove floor' }));
    const ask = await screen.findByRole('dialog', { name: 'Remove Ground?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'Ground' })).toHaveAttribute('aria-selected', 'true');
  });

  it('calls the site’s own picture a site in the button and in the question', async () => {
    const { onRemove } = renderStrip('campus');
    expect(screen.queryByRole('button', { name: 'Remove floor' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Remove site/u }));
    const ask = await screen.findByRole('dialog', { name: 'Remove Campus?' });
    fireEvent.click(within(ask).getByRole('button', { name: /^Remove site/u }));
    expect(onRemove.mock.calls).toEqual([['campus']]);
  });

  it('only switches for an account that may not change the floors', () => {
    const onSelect = vi.fn();
    render(<FloorSwitcher floors={FLOORS} selectedId="ground" busy={false} onSelect={onSelect} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    fireEvent.click(screen.getByRole('tab', { name: /^Campus/u }));
    expect(onSelect.mock.calls).toEqual([['campus']]);
  });
});
