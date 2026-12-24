// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeMutation } from '../../test-utils/mutation.ts';
import { MoveItemForm } from './MoveItemForm.tsx';
import type { ItemMove } from '../../../shared/schemas/item.ts';

const rackId = crypto.randomUUID();
const roomId = crypto.randomUUID();
const destinations = [
  { type: 'rack' as const, id: rackId, label: 'Rack: R1 (Closet)' },
  { type: 'room' as const, id: roomId, label: 'Room: Closet' },
];

describe('MoveItemForm', () => {
  it('explains when there is nowhere to move', () => {
    render(
      <MoveItemForm
        destinations={[]}
        mutation={fakeMutation<ItemMove>()}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText(/nowhere else/u)).toBeInTheDocument();
  });

  it('offers the destinations without choosing one, then sends rackId or roomId', () => {
    const mutation = fakeMutation<ItemMove>();
    const onSaved = vi.fn();
    render(
      <MoveItemForm
        destinations={destinations}
        mutation={mutation}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Move to')).toHaveValue('');
    fireEvent.submit(screen.getByRole('form', { name: 'Move device' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose where to move it');
    expect(mutation.calls).toHaveLength(0);
    expect(screen.queryByLabelText('Reset the port labels')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: `rack:${rackId}` } });
    fireEvent.submit(screen.getByRole('form', { name: 'Move device' }));
    expect(mutation.calls[0]).toEqual({ rackId });
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: `room:${roomId}` } });
    fireEvent.submit(screen.getByRole('form', { name: 'Move device' }));
    expect(mutation.calls[1]).toEqual({ roomId });
    expect(onSaved).toHaveBeenCalledTimes(2);
  });

  it('asks whether to reset the port labels of a ported device', () => {
    const mutation = fakeMutation<ItemMove>();
    render(
      <MoveItemForm
        destinations={destinations}
        hasPorts
        mutation={mutation}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: `room:${roomId}` } });
    fireEvent.submit(screen.getByRole('form', { name: 'Move device' }));
    expect(mutation.calls[0]).toEqual({ roomId, resetPorts: false });
    fireEvent.click(screen.getByLabelText('Reset the port labels'));
    fireEvent.submit(screen.getByRole('form', { name: 'Move device' }));
    expect(mutation.calls[1]).toEqual({ roomId, resetPorts: true });
  });

  it('sends a shelf destination as its rack plus the holder, and lists what breaks', () => {
    const mutation = fakeMutation<ItemMove>();
    const shelfId = crypto.randomUUID();
    render(
      <MoveItemForm
        destinations={[
          ...destinations,
          { type: 'item', id: shelfId, label: 'Shelf: Shelf 1', rackId },
        ]}
        preview={(destination) =>
          'roomId' in destination ? ['Port 1 → Panel A port 12 · RJ45'] : []
        }
        mutation={mutation}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: `room:${roomId}` } });
    expect(screen.getByRole('status')).toHaveTextContent('This move breaks 1 link');
    fireEvent.change(screen.getByLabelText('Move to'), { target: { value: `item:${shelfId}` } });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Move device' }));
    expect(mutation.calls[0]).toEqual({ rackId, parentItemId: shelfId });
  });
});
