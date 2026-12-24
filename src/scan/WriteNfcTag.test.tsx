// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { APP_NAME } from '../app-name.ts';
import { createQueryClient } from '../App.tsx';
import { ToastProvider } from '../components/Toast.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { FakeNdefReader, record, stubNfc, tap } from '../test-utils/nfc-stub.ts';
import { WriteNfcTag } from './WriteNfcTag.tsx';

// "Write NFC tag": the tag is read before anything is written, a tag holding
// another record is replaced only once the technician says so, the tag's serial
// goes into the history, and locking is its own confirmed step.

const TAGS = `POST /api/items/${IDS.switchItem}/nfc-tags`;

function renderWriter() {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    [TAGS]: (body) => ({
      status: HTTP_STATUS.CREATED,
      body: { tag: { nodeType: 'item', nodeId: IDS.switchItem, ...(body as object) } },
    }),
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <WriteNfcTag nodeType="item" nodeId={IDS.switchItem} name="Core switch" identifier="SW01" />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

/** The fake reader the component made when the button was tapped. */
function reader(): FakeNdefReader {
  const last = FakeNdefReader.last;
  if (last === null) {
    throw new Error('no reader was made');
  }
  return last;
}

const OWN_URL = `${window.location.origin}/share/tag/items/${IDS.switchItem}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WriteNfcTag', () => {
  it('writes a blank tag with the node’s URL first, then records its serial, then locks it on a second ask', async () => {
    stubNfc();
    const api = renderWriter();
    fireEvent.click(screen.getByRole('button', { name: 'Write NFC tag' }));
    expect(await screen.findByText(/Hold the tag flat/u)).toBeInTheDocument();
    act(() => {
      tap(reader(), '04:a2:5c:1a', []);
    });
    expect(await screen.findByText('The tag is blank.')).toBeInTheDocument();
    expect(reader().write).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Write the tag' }));
    await waitFor(() => {
      expect(reader().write).toHaveBeenCalled();
    });
    const [message, options] = reader().write.mock.calls[0] ?? [];
    expect(message).toEqual({
      records: [
        { recordType: 'url', data: OWN_URL },
        { recordType: 'text', data: 'SW01' },
      ],
    });
    // A blank tag is written without overwrite, so a swapped tag is not replaced unseen.
    expect(options).toMatchObject({ overwrite: false });
    expect(await screen.findByText(/Written: the tag opens Core switch/u)).toHaveTextContent(
      'Its serial number, 04:a2:5c:1a, is in the history.',
    );
    await waitFor(() => {
      expect(api.calls.filter((call) => `${call.method} ${call.path}` === TAGS)).toHaveLength(1);
    });
    expect(api.calls.find((call) => `${call.method} ${call.path}` === TAGS)?.body).toEqual({
      serialNumber: '04:a2:5c:1a',
      event: 'written',
    });

    // Locking is permanent, so it is asked for twice.
    fireEvent.click(screen.getByRole('button', { name: 'Lock the tag…' }));
    expect(screen.getByText(/Locking cannot be undone/u)).toBeInTheDocument();
    expect(reader().makeReadOnly).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Lock it for good' }));
    expect(await screen.findByText('Locked: the tag will always open Core switch.')).toBeVisible();
    expect(reader().makeReadOnly).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(
        api.calls.filter((call) => `${call.method} ${call.path}` === TAGS).map((call) => call.body),
      ).toContainEqual({ serialNumber: '04:a2:5c:1a', event: 'locked' });
    });
  });

  it('names what a used tag holds and replaces it only when asked', async () => {
    stubNfc();
    renderWriter();
    fireEvent.click(screen.getByRole('button', { name: 'Write NFC tag' }));
    await screen.findByText(/Hold the tag flat/u);
    const other = `${window.location.origin}/racks/${IDS.rack}`;
    act(() => {
      tap(reader(), '04:b1', [record('url', other)]);
    });
    expect(
      await screen.findByText(
        `This tag holds another record in ${APP_NAME} (${other}). Writing replaces it with Core switch.`,
      ),
    ).toBeInTheDocument();
    expect(reader().write).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Replace it' }));
    await waitFor(() => {
      expect(reader().write).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ overwrite: true }),
      );
    });
  });

  it('says when the tag already opens this record, and when a write fails', async () => {
    stubNfc();
    renderWriter();
    fireEvent.click(screen.getByRole('button', { name: 'Write NFC tag' }));
    await screen.findByText(/Hold the tag flat/u);
    act(() => {
      tap(reader(), '04:c1', [record('url', OWN_URL)]);
    });
    expect(await screen.findByText(/already opens Core switch/u)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Write NFC tag' }));
    await screen.findByText(/Hold the tag flat/u);
    act(() => {
      tap(reader(), '04:c2', []);
    });
    reader().write.mockRejectedValueOnce(new DOMException('moved', 'NetworkError'));
    fireEvent.click(await screen.findByRole('button', { name: 'Write the tag' }));
    expect(await screen.findByText(/moved away before the write finished/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('offers nothing on a desk without Web NFC, and one line of why on a phone', () => {
    const { unmount } = render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <WriteNfcTag nodeType="item" nodeId={IDS.switchItem} name="Core switch" identifier="" />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Write NFC tag' })).not.toBeInTheDocument();
    expect(screen.queryByText(/needs Chrome on Android/u)).not.toBeInTheDocument();
    unmount();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <WriteNfcTag nodeType="item" nodeId={IDS.switchItem} name="Core switch" identifier="" />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(
      screen.getByText('Writing NFC tags needs Chrome on Android; iPhones can still read them.'),
    ).toBeInTheDocument();
  });
});
