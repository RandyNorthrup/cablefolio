// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { indexClient } from '../../../shared/connections.ts';
import { type PowerFeedInput, type PowerFeed } from '../../../shared/schemas/power.ts';
import { client, IDS, panel, property, room, switchItem, ups } from '../../test-utils/fixtures.ts';
import { type FormMutation } from '../form/use-submit.ts';
import { PowerForm } from './PowerForm.tsx';
import type { Item } from '../../../shared/schemas/item.ts';

// The power-feed form in isolation: it offers only the valid choices, runs the
// same shared rules on submit, and builds the feed either way round. ItemPower
// drives it through the app; this pins the empty-pick, refusal, and outlet
// branches directly.

const upsItem: Item = { ...ups, roomId: IDS.room, rackId: null };
const devA: Item = { ...switchItem, roomId: IDS.room, rackId: null };
const devB: Item = { ...panel, roomId: IDS.room, rackId: null };

/** A client index over one room holding the given devices. */
function indexWith(items: readonly Item[]) {
  return indexClient({
    client,
    properties: [
      { property, rooms: [{ room, rooms: [], racks: [], items: [...items], drops: [] }] },
    ],
  });
}

function fakeMutation(): FormMutation<PowerFeedInput> & { readonly calls: PowerFeedInput[] } {
  const calls: PowerFeedInput[] = [];
  return {
    calls,
    isPending: false,
    mutate(variables, options) {
      calls.push(variables);
      options?.onSuccess?.();
    },
  };
}

describe('PowerForm', () => {
  it('from a UPS outlet, refuses an empty pick then connects a chosen device', () => {
    const mutation = fakeMutation();
    const onSaved = vi.fn();
    render(
      <PowerForm
        index={indexWith([upsItem, devA, devB])}
        feeds={[]}
        item={upsItem}
        outlet={1}
        mutation={mutation}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />,
    );
    const picker = screen.getByLabelText('Device on outlet 1');
    // Nothing chosen yet: submit is refused with a prompt, nothing sent.
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(screen.getByText('Choose the device to power')).toBeInTheDocument();
    expect(mutation.calls).toHaveLength(0);
    // Pick a device and connect it to this outlet.
    fireEvent.change(picker, { target: { value: devA.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(mutation.calls[0]).toEqual({
      sourceItemId: upsItem.id,
      outlet: 1,
      fedItemId: devA.id,
    });
    expect(onSaved).toHaveBeenCalled();
  });

  it('from a device, picks a source and a specific outlet', () => {
    const mutation = fakeMutation();
    render(
      <PowerForm
        index={indexWith([upsItem, devA])}
        feeds={[]}
        item={devA}
        outlet={null}
        mutation={mutation}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // Nothing chosen: the source prompt shows.
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(screen.getByText('Choose the power source')).toBeInTheDocument();
    // Choose the UPS; its free outlets appear, and a specific one can be picked.
    fireEvent.change(screen.getByLabelText('Power source'), { target: { value: upsItem.id } });
    const outlet = screen.getByLabelText('Outlet');
    expect(within(outlet).getAllByRole('option').length).toBeGreaterThan(1);
    fireEvent.change(outlet, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(mutation.calls[0]).toEqual({
      sourceItemId: upsItem.id,
      outlet: 2,
      fedItemId: devA.id,
    });
  });

  it('refuses a pick the shared rules reject', () => {
    const mutation = fakeMutation();
    const taken: PowerFeed = {
      id: IDS.powerFeed,
      clientId: IDS.client,
      sourceItemId: upsItem.id,
      outlet: 1,
      fedItemId: devB.id,
      createdAt: '2026-09-02T00:00:00.000Z',
    };
    render(
      <PowerForm
        index={indexWith([upsItem, devA, devB])}
        feeds={[taken]}
        item={upsItem}
        outlet={1}
        mutation={mutation}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // Outlet 1 already feeds Panel A, so plugging another device into it is refused.
    fireEvent.change(screen.getByLabelText('Device on outlet 1'), { target: { value: devA.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(screen.getByText(/already feeds/u)).toBeInTheDocument();
    expect(mutation.calls).toHaveLength(0);
  });

  it('labels an empty picker on both sides', () => {
    const { unmount } = render(
      <PowerForm
        index={indexWith([upsItem])}
        feeds={[]}
        item={upsItem}
        outlet={1}
        mutation={fakeMutation()}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // A source with no devices left to feed.
    expect(screen.getByText('Every device here is already fed')).toBeInTheDocument();
    unmount();
    // A device with no source that has a free outlet.
    render(
      <PowerForm
        index={indexWith([devA])}
        feeds={[]}
        item={devA}
        outlet={null}
        mutation={fakeMutation()}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText('No source with a free outlet here')).toBeInTheDocument();
  });
});
