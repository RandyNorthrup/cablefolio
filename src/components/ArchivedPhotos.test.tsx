// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { archivedPhoto, IDS, rackPath, signedInSession } from '../test-utils/fixtures.ts';
import { ArchivedPhotos } from './ArchivedPhotos.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { ArchivedPhoto } from '../../shared/schemas/photo.ts';

const LIST = `GET /api/clients/${IDS.client}/photos/archived`;
const GONE_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

/** The closet's archived photo, whose room still exists. */
const inPlace: ArchivedPhoto = { ...archivedPhoto, nodeExists: true };

/** A photo of a rack that has since been deleted, archived by the delete itself. */
const orphaned: ArchivedPhoto = {
  ...archivedPhoto,
  id: GONE_ID,
  nodeType: 'rack',
  nodeId: IDS.rack,
  caption: '',
  archivedByUsername: 'alice',
  archiveReason: 'Rack "Rack 1" deleted',
  nodeName: 'Rack 1',
  path: rackPath,
  nodeExists: false,
};

function renderSection() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <ArchivedPhotos clientId={IDS.client} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The line that opens the list. */
const SUMMARY = 'Archived photos from every property';

describe('ArchivedPhotos', () => {
  it('stays collapsed and unfetched until opened, then lists the archive with where each photo hung', async () => {
    const api = fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      [LIST]: { status: HTTP_STATUS.OK, body: { photos: [orphaned, inPlace] } },
    });
    renderSection();
    expect(screen.getByText(SUMMARY)).toBeInTheDocument();
    expect(api.calls).toEqual([]);

    fireEvent.click(screen.getByText(SUMMARY));
    const list = await screen.findByRole('list', { name: 'Archived photos' });
    const [first, second] = within(list).getAllByRole('listitem');
    if (first === undefined || second === undefined) {
      throw new Error('expected two archived photos');
    }
    // The deleted rack: named and placed, marked gone, not linked, no Restore.
    expect(first).toHaveTextContent('Rack 1');
    expect(first).toHaveTextContent('(deleted)');
    expect(first).toHaveTextContent('Acme Dental › Clinic › Server closet');
    expect(first).toHaveTextContent(/Archived .*2026.* by alice: Rack "Rack 1" deleted/u);
    expect(within(first).queryByRole('link')).not.toBeInTheDocument();
    expect(within(first).queryByRole('button', { name: /Restore/u })).not.toBeInTheDocument();
    // The closet still exists: linked, and its photo can be restored.
    expect(within(second).getByRole('link', { name: 'Server closet' })).toHaveAttribute(
      'href',
      `/rooms/${IDS.room}/files`,
    );
    expect(second).toHaveTextContent('Old panel');
    expect(second).toHaveTextContent('by randy: Panel replaced');
    expect(within(second).getByRole('button', { name: 'Restore photo: Old panel' })).toBeEnabled();
    expect(within(first).getByRole('button', { name: 'Open archived photo' })).toBeInTheDocument();
  });

  it('says so when nothing is archived', async () => {
    fakeApi({ [LIST]: { status: HTTP_STATUS.OK, body: { photos: [] } } });
    renderSection();
    fireEvent.click(screen.getByText(SUMMARY));
    expect(await screen.findByText('No archived photos.')).toBeInTheDocument();
  });

  it('restores from the row, and the viewer of an orphaned photo explains why it cannot', async () => {
    let restored = false;
    const api = fakeApi({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      [LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { photos: restored ? [orphaned] : [orphaned, inPlace] },
      }),
      [`POST /api/photos/${IDS.archivedPhoto}/restore`]: () => {
        restored = true;
        return { status: HTTP_STATUS.OK, body: { photo: { ...archivedPhoto, archivedAt: null } } };
      },
    });
    renderSection();
    fireEvent.click(screen.getByText(SUMMARY));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore photo: Old panel' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Restore photo: Old panel' }),
      ).not.toBeInTheDocument();
    });
    expect(api.calls.some((call) => call.path.endsWith('/restore'))).toBe(true);
    expect(
      await screen.findByRole('button', { name: 'Dismiss: Photo restored' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open archived photo' }));
    const dialog = await screen.findByRole('dialog', { name: 'Photo' });
    expect(dialog).toHaveTextContent(
      'The rack this photo belonged to is gone, so it cannot be restored.',
    );
    expect(within(dialog).queryByRole('button', { name: 'Restore' })).not.toBeInTheDocument();
    expect(
      await within(dialog).findByRole('button', { name: 'Delete permanently' }),
    ).toBeInTheDocument();
  });

  it('reports a failed restore in a toast and keeps the row', async () => {
    fakeApi({
      [LIST]: { status: HTTP_STATUS.OK, body: { photos: [inPlace] } },
      [`POST /api/photos/${IDS.archivedPhoto}/restore`]: {
        status: HTTP_STATUS.CONFLICT,
        body: { error: 'conflict', message: 'The room this photo belonged to no longer exists' },
      },
    });
    renderSection();
    fireEvent.click(screen.getByText(SUMMARY));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore photo: Old panel' }));
    expect(
      await screen.findByRole('button', { name: /^Dismiss: .*no longer exists/u }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore photo: Old panel' })).toBeEnabled();
  });
});
