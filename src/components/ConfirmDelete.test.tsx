// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { emptyCounts, IDS } from '../test-utils/fixtures.ts';
import { DeleteConfirm } from './ConfirmDelete.tsx';
import { ToastProvider } from './Toast.tsx';

function renderConfirm() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <DeleteConfirm
          type="rooms"
          id={IDS.room}
          name="Server closet"
          onDeleted={vi.fn()}
          onClose={vi.fn()}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DeleteConfirm', () => {
  it('lists what goes with the node and says its photos are archived, not deleted', async () => {
    fakeApi({
      [`GET /api/rooms/${IDS.room}/counts`]: {
        status: HTTP_STATUS.OK,
        body: { ...emptyCounts, racks: 1, items: 2, photos: 3 },
      },
    });
    renderConfirm();
    expect(await screen.findByText('3 photos will be archived, not deleted.')).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Confirm deleting Server closet' });
    expect(group).toHaveTextContent(
      'and everything in it (1 rack, 2 devices). It stays in the recycle bin for 30 days, where it can be restored.',
    );
    expect(group).not.toHaveTextContent('3 photos)');
  });

  it('counts one photo in the singular and leaves the rest of the sentence plain', async () => {
    fakeApi({
      [`GET /api/rooms/${IDS.room}/counts`]: {
        status: HTTP_STATUS.OK,
        body: { ...emptyCounts, photos: 1 },
      },
    });
    renderConfirm();
    expect(await screen.findByText('1 photo will be archived, not deleted.')).toBeInTheDocument();
    expect(screen.getByRole('group')).toHaveTextContent(
      'This removes Server closet. It stays in the recycle bin for 30 days, where it can be restored.',
    );
  });

  it('leaves the photo line out when nothing is attached', async () => {
    fakeApi({
      [`GET /api/rooms/${IDS.room}/counts`]: { status: HTTP_STATUS.OK, body: emptyCounts },
    });
    renderConfirm();
    const group = await screen.findByRole('group', { name: 'Confirm deleting Server closet' });
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeEnabled();
    expect(group).not.toHaveTextContent('archived');
  });
});
