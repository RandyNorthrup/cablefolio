// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../../shared/constants.ts';
import { createQueryClient } from '../../App.tsx';
import { fakeApi } from '../../test-utils/fake-api.ts';
import { IDS } from '../../test-utils/fixtures.ts';
import { fakeMutation } from '../../test-utils/mutation.ts';
import { RoomForm } from './RoomForm.tsx';
import type { Floor } from '../../../shared/schemas/plan-floor.ts';
import type { RoomInput } from '../../../shared/schemas/room.ts';
import type { ReactElement } from 'react';

const AT = '2026-09-15T00:00:00.000Z';

function floor(id: string, name: string, sortOrder: number): Floor {
  return {
    id,
    propertyId: IDS.property,
    name,
    kind: 'floor',
    level: sortOrder,
    sortOrder,
    underlayAttachmentId: null,
    width: 1600,
    height: 1200,
    scale: null,
    alignment: null,
    createdAt: AT,
    updatedAt: AT,
  };
}

const FLOORS = [floor(IDS.room, 'Ground', 0), floor(IDS.subRoom, 'First', 1)];

function renderForm(element: ReactElement) {
  render(<QueryClientProvider client={createQueryClient()}>{element}</QueryClientProvider>);
}

/**
 * The add-room form for a property whose floors are known, named `name` and
 * waiting on nothing: its floor picker has the property's floors in it.
 */
async function renderNamedRoom(name: string): Promise<ReturnType<typeof fakeMutation<RoomInput>>> {
  fakeApi({
    [`GET /api/properties/${IDS.property}/floors`]: {
      status: HTTP_STATUS.OK,
      body: { floors: FLOORS },
    },
  });
  const mutation = fakeMutation<RoomInput>();
  renderForm(
    <RoomForm
      propertyId={IDS.property}
      mutation={mutation}
      submitLabel="Add room"
      onSaved={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText('Room name'), { target: { value: name } });
  await screen.findByRole('option', { name: 'First' });
  return mutation;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RoomForm', () => {
  it('defaults to an interior room and can mark a space external', () => {
    const mutation = fakeMutation<RoomInput>();
    renderForm(<RoomForm mutation={mutation} submitLabel="Add room" onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Utility pole' } });
    const type = screen.getByLabelText('Type');
    expect(type).toHaveValue('interior');
    fireEvent.change(type, { target: { value: 'external' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add room' }));
    expect(mutation.calls[0]).toMatchObject({ name: 'Utility pole', spaceType: 'external' });
  });

  it('seeds the type from an existing space', () => {
    const mutation = fakeMutation<RoomInput>();
    renderForm(
      <RoomForm
        initial={{
          name: 'Pole',
          identifier: 'RM01',
          spaceType: 'external',
          floorId: null,
          floor: '',
        }}
        mutation={mutation}
        submitLabel="Save room"
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Type')).toHaveValue('external');
  });

  it('offers no floor picker at all when the caller does not know the property', () => {
    const mutation = fakeMutation<RoomInput>();
    renderForm(<RoomForm mutation={mutation} submitLabel="Add room" onSaved={vi.fn()} />);
    expect(screen.queryByLabelText('Floor')).toBeNull();
  });

  // A room sits on a floor of its property, chosen here.
  it('sits a new room on a floor of its property', async () => {
    const mutation = await renderNamedRoom('Lobby');
    const picker = screen.getByLabelText('Floor');
    expect(within(picker).getByRole('option', { name: 'Ground' })).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: IDS.room } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add room' }));
    expect(mutation.calls[0]).toMatchObject({ name: 'Lobby', floorId: IDS.room });
  });

  it('files a room on no floor when none is chosen, rather than guessing one', async () => {
    const mutation = await renderNamedRoom('Yard');
    fireEvent.submit(screen.getByRole('form', { name: 'Add room' }));
    expect(mutation.calls[0]).toMatchObject({ name: 'Yard', floorId: null });
  });

  // The free-text story stays readable until a floor is chosen for the room.
  it('shows the old story label only while the room carries one', () => {
    const mutation = fakeMutation<RoomInput>();
    renderForm(
      <RoomForm
        initial={{
          name: 'Pole',
          identifier: 'RM01',
          spaceType: 'interior',
          floorId: null,
          floor: 'Mezzanine',
        }}
        mutation={mutation}
        submitLabel="Save room"
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Floor label')).toHaveValue('Mezzanine');
  });

  it('hides the story label on a room that never had one', () => {
    const mutation = fakeMutation<RoomInput>();
    renderForm(
      <RoomForm
        initial={{
          name: 'Pole',
          identifier: 'RM01',
          spaceType: 'interior',
          floorId: null,
          floor: '',
        }}
        mutation={mutation}
        submitLabel="Save room"
        onSaved={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Floor label')).toBeNull();
  });
});
