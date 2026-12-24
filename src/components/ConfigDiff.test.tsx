// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_DIFF_MAX_BYTES } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { IDS } from '../test-utils/fixtures.ts';
import { ConfigDiff } from './ConfigDiff.tsx';
import type { Attachment } from '../../shared/schemas/attachment.ts';

// Config snapshots with a diff: the device's config uploads, and a line-by-line
// comparison of two of them read through the file route.

const ITEM = IDS.switchItem;
const OLD_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NEW_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function config(overrides: Partial<Attachment>): Attachment {
  return {
    id: OLD_ID,
    nodeType: 'item',
    nodeId: ITEM,
    kind: 'config',
    title: '',
    filename: 'running.cfg',
    contentType: 'application/octet-stream',
    sizeBytes: 40,
    durationSeconds: null,
    supersedesAttachmentId: null,
    userId: IDS.owner,
    username: 'sam',
    displayName: '',
    createdAt: '2026-09-01T09:00:00.000Z',
    archivedAt: null,
    archivedBy: null,
    archivedByUsername: '',
    archivedByDisplayName: '',
    archiveReason: '',
    nodeName: '',
    path: [],
    ...overrides,
  };
}

const older = config({
  id: OLD_ID,
  filename: 'running-1.cfg',
  createdAt: '2026-09-01T09:00:00.000Z',
});
const newer = config({
  id: NEW_ID,
  filename: 'running-2.cfg',
  // Named as the header names the account; the older one has no display name.
  displayName: 'Sam Tech',
  createdAt: '2026-09-05T09:00:00.000Z',
});

/** A fetch that answers the attachment list as JSON and each file as raw text. */
function stubFetch(attachments: Attachment[]) {
  stubFetchWith(attachments, {
    [OLD_ID]: { text: 'line1\nline2\nline3' },
    [NEW_ID]: { text: 'line1\nCHANGED\nline3' },
  });
}

/** A fetch that answers the list, and each file with a status or a body. */
function stubFetchWith(
  attachments: Attachment[],
  files: Record<string, { readonly status?: number; readonly text?: string }>,
) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL): Promise<Response> => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      if (url === `/api/items/${ITEM}/attachments`) {
        return Promise.resolve(Response.json({ attachments }));
      }
      const match = /\/api\/attachments\/(.+)\/file/u.exec(url);
      const file = match ? files[match[1] ?? ''] : undefined;
      if (file !== undefined) {
        return Promise.resolve(new Response(file.text ?? '', { status: file.status ?? 200 }));
      }
      return Promise.resolve(Response.json({ error: 'not_found' }, { status: 404 }));
    }),
  );
}

function renderDiff() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ConfigDiff itemId={ITEM} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ConfigDiff', () => {
  it('asks for two config files before it can compare', async () => {
    stubFetch([older]);
    renderDiff();
    expect(await screen.findByText(/Upload two or more config files/u)).toBeInTheDocument();
  });

  it('lists the uploads and diffs the two newest line by line', async () => {
    stubFetch([older, newer]);
    renderDiff();
    // Both uploads appear in the timeline, newest first.
    const timeline = await screen.findByRole('list', { name: 'Config uploads' });
    const uploads = within(timeline).getAllByRole('listitem');
    expect(uploads[0]).toHaveTextContent('running-2.cfg');
    expect(uploads[1]).toHaveTextContent('running-1.cfg');
    // Who uploaded each: the display name, else the username.
    expect(uploads[0]).toHaveTextContent('Sam Tech ·');
    expect(uploads[1]).toHaveTextContent('sam ·');
    // The diff of the two newest: line2 removed, CHANGED added, the rest unchanged.
    const diff = await screen.findByRole('group', { name: 'Line-by-line difference' });
    expect(within(diff).getByText('CHANGED')).toBeInTheDocument();
    expect(within(diff).getByText('line2')).toBeInTheDocument();
    expect(screen.getByText(/lines/u)).toHaveTextContent('+1');
  });

  it('treats a plain-text upload as a config, even without the config kind', async () => {
    const plain = config({
      id: NEW_ID,
      kind: 'other',
      contentType: 'text/plain',
      filename: 'notes.txt',
      username: '',
      createdAt: '2026-09-06T09:00:00.000Z',
    });
    stubFetchWith([older, plain], {
      [OLD_ID]: { text: 'alpha\nbeta' },
      [NEW_ID]: { text: 'alpha\ngamma' },
    });
    renderDiff();
    // Both the config-kind file and the text file appear in the timeline.
    const timeline = await screen.findByRole('list', { name: 'Config uploads' });
    expect(within(timeline).getAllByRole('listitem')).toHaveLength(2);
    // A file uploaded without a username shows no author prefix but still lists.
    expect(within(timeline).getByText('notes.txt')).toBeInTheDocument();
    expect(
      await screen.findByRole('group', { name: 'Line-by-line difference' }),
    ).toBeInTheDocument();
  });

  it('says when a file is too long to compare to its end', async () => {
    const long = 'x'.repeat(CONFIG_DIFF_MAX_BYTES);
    stubFetchWith([older, newer], {
      [OLD_ID]: { text: `${long}\nold end` },
      [NEW_ID]: { text: `${long}\nnew end` },
    });
    renderDiff();
    expect(
      await screen.findByText(
        'Only the first 2.0 MB of each file is compared. Differences after that are not shown.',
      ),
    ).toBeInTheDocument();
  });

  it('says when the two files are identical', async () => {
    stubFetchWith([older, newer], {
      [OLD_ID]: { text: 'same\nsame' },
      [NEW_ID]: { text: 'same\nsame' },
    });
    renderDiff();
    expect(await screen.findByText('The two files are identical.')).toBeInTheDocument();
  });

  it('keeps an unchanged blank line in the diff', async () => {
    stubFetchWith([older, newer], {
      [OLD_ID]: { text: 'a\n\nc' },
      [NEW_ID]: { text: 'a\n\nd' },
    });
    renderDiff();
    const diff = await screen.findByRole('group', { name: 'Line-by-line difference' });
    expect(within(diff).getByText('c')).toBeInTheDocument();
    expect(within(diff).getByText('d')).toBeInTheDocument();
  });

  it('surfaces an error when a config file cannot be read', async () => {
    stubFetchWith([older, newer], {
      [OLD_ID]: { status: 500 },
      [NEW_ID]: { text: 'ok' },
    });
    renderDiff();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load the config files/iu);
  });

  it('asks for two different uploads when the same one is on both sides', async () => {
    stubFetchWith([older, newer], {
      [OLD_ID]: { text: 'one' },
      [NEW_ID]: { text: 'two' },
    });
    renderDiff();
    await screen.findByRole('group', { name: 'Line-by-line difference' });
    // Point the "Older" picker at the same upload as "Newer".
    fireEvent.change(screen.getByLabelText('Older'), { target: { value: NEW_ID } });
    expect(screen.getByText(/Pick two different uploads/u)).toBeInTheDocument();
  });
});
