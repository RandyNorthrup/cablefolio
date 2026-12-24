// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { SESSION_QUERY_KEY } from '../auth/session.ts';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { ARCHIVED_AT, IDS, roomPath, signedInSession } from '../test-utils/fixtures.ts';
import { Attachments } from './Attachments.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { Attachment } from '../../shared/schemas/attachment.ts';

// The files on a node page: the list with kind, name, size, who and when,
// each a link to the bytes; the upload panel with a kind and a title; the
// file sheet where the title and kind are edited and the file archived
// with a reason; the archived list behind its toggle, with restore and,
// for a manager, delete for good.

const FILE_IDS = [
  'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1',
  'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2',
  'f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3',
] as const;
const LIST = `GET /api/rooms/${IDS.room}/attachments`;
const ARCHIVED_LIST = `GET /api/rooms/${IDS.room}/attachments?archived=1`;

function attachment(overrides: Partial<Attachment>): Attachment {
  return {
    id: FILE_IDS[0],
    nodeType: 'room',
    nodeId: IDS.room,
    kind: 'manual',
    title: 'Switch manual',
    filename: 'usw-24.pdf',
    contentType: 'application/pdf',
    sizeBytes: 24 * 1024 + 500,
    durationSeconds: null,
    supersedesAttachmentId: null,
    userId: IDS.owner,
    username: 'randy',
    displayName: 'Randy N',
    createdAt: '2026-09-03T14:05:00.000Z',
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

const manual = attachment({});
const config = attachment({
  id: FILE_IDS[1],
  kind: 'config',
  title: '',
  filename: 'running.cfg',
  contentType: 'application/octet-stream',
  sizeBytes: 812,
  username: 'sam',
  displayName: '',
});
const archived = attachment({
  id: FILE_IDS[2],
  kind: 'plan',
  title: 'Old plan',
  filename: 'plan-v1.pdf',
  archivedAt: ARCHIVED_AT,
  archivedBy: IDS.owner,
  archivedByUsername: 'randy',
  // The header names this account "Randy N"; so does the archive badge.
  archivedByDisplayName: 'Randy N',
  archiveReason: 'Superseded',
  nodeName: 'Server closet',
  path: roomPath,
});

function noFiles(): Record<string, FakeHandler> {
  return {
    [LIST]: { status: HTTP_STATUS.OK, body: { attachments: [] } },
    [ARCHIVED_LIST]: { status: HTTP_STATUS.OK, body: { attachments: [] } },
  };
}

function renderFiles(routes: Record<string, FakeHandler>, role: 'owner' | 'user' = 'owner') {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: { ...signedInSession, role } },
    ...noFiles(),
    ...routes,
  });
  const queryClient = createQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Attachments nodeType="room" nodeId={IDS.room} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { api, queryClient };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Unfold the archived list and open its one file (Old plan) in the file sheet. */
async function openArchivedFile() {
  fireEvent.click(await screen.findByRole('button', { name: 'Show archived files (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open archived file: Old plan' }));
  return await screen.findByRole('dialog', { name: 'File' });
}

describe('Attachments', () => {
  it('lists each file with its kind, name, size, who added it and when, linked to its bytes', async () => {
    renderFiles({ [LIST]: { status: HTTP_STATUS.OK, body: { attachments: [manual, config] } } });
    const list = await screen.findByRole('list', { name: 'Files' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Manual');
    expect(rows[0]).toHaveTextContent('usw-24.pdf · 24 KB · Randy N');
    const link = within(rows[0] ?? list).getByRole('link', { name: 'Switch manual' });
    expect(link).toHaveAttribute('href', `/api/attachments/${FILE_IDS[0]}/file`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(rows[0]?.querySelector('time')).toHaveAttribute('dateTime', '2026-09-03T14:05:00.000Z');
    // A file without a title goes by its name; a username stands in for a missing display name.
    expect(within(rows[1] ?? list).getByRole('link', { name: 'running.cfg' })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Config');
    expect(rows[1]).toHaveTextContent('812 B · sam');
    expect(screen.queryByRole('button', { name: /archived files/u })).not.toBeInTheDocument();
  });

  it('says when there are none, and reports a list that could not be loaded', async () => {
    renderFiles({});
    expect(await screen.findByText('No files yet.')).toBeInTheDocument();
    vi.unstubAllGlobals();
    renderFiles({ [LIST]: { status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} } });
    expect(await screen.findByRole('alert')).toHaveTextContent('files could not be loaded');
  });

  it('asks for a kind and a title before a picked file goes up as multipart', async () => {
    const stored: Attachment[] = [];
    const { api } = renderFiles({
      [LIST]: () => ({ status: HTTP_STATUS.OK, body: { attachments: stored } }),
      [`POST /api/rooms/${IDS.room}/attachments`]: () => {
        stored.push(config);
        return { status: HTTP_STATUS.CREATED, body: { attachment: config } };
      },
    });
    await screen.findByText('No files yet.');
    const input = screen.getByLabelText('Choose file');
    expect(input).toHaveAttribute('accept', expect.stringContaining('.flw'));
    fireEvent.change(input, {
      target: { files: [new File(['cfg'], 'running.cfg', { type: '' })] },
    });
    const sheet = await screen.findByRole('form', { name: 'Add file' });
    expect(sheet).toHaveTextContent('running.cfg · 3 B');
    // The footer every form sheet has, Upload then Cancel, ends the form.
    const upload = within(sheet).getByRole('button', { name: 'Upload file' });
    const footer = upload.closest<HTMLElement>('[class*="actions"]');
    expect(footer).toBe(sheet.lastElementChild);
    expect(
      within(footer!)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Upload file', 'Cancel']);
    fireEvent.change(within(sheet).getByLabelText('Kind'), { target: { value: 'config' } });
    fireEvent.change(within(sheet).getByLabelText('Title'), {
      target: { value: '  Running config ' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Upload file' }));
    expect(await screen.findByRole('link', { name: 'running.cfg' })).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    const fetchMock = vi.mocked(fetch);
    const postInit = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1];
    expect(postInit?.body).toBeInstanceOf(FormData);
    const form = postInit?.body as FormData;
    expect(form.get('file')).toBeInstanceOf(File);
    expect(form.get('kind')).toBe('config');
    expect(form.get('title')).toBe('Running config');
    expect(new Headers(postInit?.headers).has('Content-Type')).toBe(false);
    expect(screen.getByText('File added')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Add file' })).not.toBeInTheDocument();
  });

  it('plays a memo where it is listed, with its run time beside its size', async () => {
    const memo = attachment({
      id: FILE_IDS[1],
      kind: 'video',
      title: 'Riser walk-through',
      filename: 'riser.mp4',
      contentType: 'video/mp4',
      sizeBytes: 2 * 1024 * 1024,
      durationSeconds: 42,
    });
    const note = attachment({
      id: FILE_IDS[2],
      kind: 'audio',
      title: '',
      filename: 'note.m4a',
      contentType: 'audio/mp4',
      sizeBytes: 90_000,
      // The browser could not read this one's length, and the row says so
      // rather than claiming a figure.
      durationSeconds: null,
    });
    renderFiles({ [LIST]: { status: HTTP_STATUS.OK, body: { attachments: [memo, note] } } });
    const files = await screen.findByRole('list', { name: 'Files' });

    const video = within(files).getByLabelText('Video memo: Riser walk-through');
    expect(video.tagName).toBe('VIDEO');
    expect(video.querySelector('source')).toHaveAttribute(
      'src',
      `/api/attachments/${memo.id}/file`,
    );
    expect(video).toHaveAttribute('controls');
    // Nothing is fetched until someone presses play.
    expect(video).toHaveAttribute('preload', 'none');
    expect(files).toHaveTextContent('2.0 MB · 0:42');

    const audio = within(files).getByLabelText('Audio memo: note.m4a');
    expect(audio.tagName).toBe('AUDIO');
    expect(files).toHaveTextContent('88 KB · length unknown');
  });

  it('plays nothing and claims no length for a file that is not a memo', async () => {
    renderFiles({ [LIST]: { status: HTTP_STATUS.OK, body: { attachments: [manual] } } });
    const files = await screen.findByRole('list', { name: 'Files' });
    expect(files.querySelector('video, audio')).toBeNull();
    expect(files).not.toHaveTextContent('length unknown');
  });

  it('sends a memo’s kind and its run time when one is picked', async () => {
    const { api } = renderFiles({
      [`POST /api/rooms/${IDS.room}/attachments`]: () => ({
        status: HTTP_STATUS.CREATED,
        body: { attachment: attachment({ kind: 'audio', durationSeconds: null }) },
      }),
    });
    await screen.findByText('No files yet.');
    // The picker offers the memo extensions beside the file ones.
    expect(screen.getByLabelText('Choose file')).toHaveAttribute(
      'accept',
      expect.stringContaining('.mp4'),
    );
    fireEvent.change(screen.getByLabelText('Choose file'), {
      target: { files: [new File(['note'], 'note.m4a', { type: 'audio/mp4' })] },
    });
    const sheet = await screen.findByRole('form', { name: 'Add file' });
    fireEvent.change(within(sheet).getByLabelText('Kind'), { target: { value: 'audio' } });
    // jsdom decodes nothing, so the length reads as unknown — which is the
    // honest answer and must not stop the upload.
    expect(await within(sheet).findByText(/length unknown/u)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Upload file' }));

    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
    });
    const postInit = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'POST')?.[1];
    const form = postInit?.body as FormData;
    expect(form.get('kind')).toBe('audio');
    expect(form.get('duration')).toBe('');
    // The id the Worker will file it under travels with it, so replaying a
    // queued upload files one file rather than two.
    expect(form.get('id')).toEqual(expect.any(String));
  });

  it('forgets a picked file on cancel and reports the server’s refusal', async () => {
    const { api } = renderFiles({
      [`POST /api/rooms/${IDS.room}/attachments`]: {
        status: HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
        body: {
          error: 'unsupported_media_type',
          message:
            'The file must be a PDF, a JPEG, PNG, or WebP image, a text, CSV, JSON, or log file, or a tester or config export (.flw, .cfg, .conf)',
        },
      },
    });
    await screen.findByText('No files yet.');
    fireEvent.change(screen.getByLabelText('Choose file'), {
      target: { files: [new File(['<html>'], 'page.html', { type: 'text/html' })] },
    });
    fireEvent.click(
      within(await screen.findByRole('form', { name: 'Add file' })).getByRole('button', {
        name: 'Cancel',
      }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('form', { name: 'Add file' })).not.toBeInTheDocument();
    });
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText('Choose file'), {
      target: { files: [new File(['<html>'], 'page.html', { type: 'text/html' })] },
    });
    fireEvent.click(
      within(await screen.findByRole('form', { name: 'Add file' })).getByRole('button', {
        name: 'Upload file',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('must be a PDF');
    expect(screen.getByRole('button', { name: 'Add file' })).toBeEnabled();
  });

  it('opens file relationships only when requested and excludes archived file actions', async () => {
    const relationPath = `/api/annotations/attachment/${manual.id}/relationships`;
    const { api } = renderFiles({
      [LIST]: { status: HTTP_STATUS.OK, body: { attachments: [manual] } },
      [ARCHIVED_LIST]: { status: HTTP_STATUS.OK, body: { attachments: [archived] } },
      [`GET ${relationPath}`]: {
        status: HTTP_STATUS.OK,
        body: {
          relationships: [
            {
              id: FILE_IDS[1],
              kind: 'documents',
              direction: 'in',
              other: {
                type: 'item',
                id: IDS.switchItem,
                name: 'Core switch',
                href: `/items/${IDS.switchItem}`,
                path: roomPath,
              },
              note: 'Installation guide',
              createdAt: manual.createdAt,
            },
          ],
        },
      },
    });
    const button = await screen.findByRole('button', { name: 'Relationships for Switch manual' });
    expect(api.calls.some((call) => call.path === relationPath)).toBe(false);
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: 'Relationships for Switch manual' });
    const relationships = await within(dialog).findByRole('list', { name: 'Relationships' });
    expect(relationships).toHaveTextContent('documented by Core switch');
    expect(within(relationships).getByRole('link', { name: 'Core switch' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show archived files (1)' }));
    expect(
      screen.queryByRole('button', { name: 'Relationships for Old plan' }),
    ).not.toBeInTheDocument();
  });

  it('keeps a file’s Relationships and Edit together, apart from its words', async () => {
    // Squeezed beside the pair, a name broke mid-word on a phone ("Runnin" over
    // "g config"); as one strip they move under it.
    renderFiles({
      [LIST]: { status: HTTP_STATUS.OK, body: { attachments: [manual] } },
      [ARCHIVED_LIST]: { status: HTTP_STATUS.OK, body: { attachments: [] } },
    });
    const edit = await screen.findByRole('button', { name: 'Edit file: Switch manual' });
    const relationships = screen.getByRole('button', { name: 'Relationships for Switch manual' });
    const strip = edit.parentElement;
    expect(relationships.parentElement).toBe(strip);
    expect(strip?.className).toContain('row-actions');
    expect(strip).not.toContainElement(screen.getByRole('link', { name: 'Switch manual' }));
  });

  it('edits the title and kind in the file sheet, then archives with a reason', async () => {
    let current: Attachment | null = manual;
    let gone: Attachment | null = null;
    const { api } = renderFiles({
      [LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { attachments: current === null ? [] : [current] },
      }),
      [ARCHIVED_LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { attachments: gone === null ? [] : [gone] },
      }),
      [`PATCH /api/attachments/${FILE_IDS[0]}`]: (body) => {
        const patch = body as { title: string; kind: Attachment['kind'] };
        current = attachment({ title: patch.title, kind: patch.kind });
        return { status: HTTP_STATUS.OK, body: { attachment: current } };
      },
      [`POST /api/attachments/${FILE_IDS[0]}/archive`]: (body) => {
        gone = {
          ...archived,
          id: FILE_IDS[0],
          archiveReason: (body as { reason: string }).reason,
        };
        current = null;
        return { status: HTTP_STATUS.OK, body: { attachment: gone } };
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit file: Switch manual' }));
    const dialog = screen.getByRole('dialog', { name: 'File' });
    expect(dialog).toHaveTextContent('usw-24.pdf · 24 KB · added by Randy N');
    expect(within(dialog).getByRole('link', { name: 'usw-24.pdf' })).toHaveAttribute(
      'href',
      `/api/attachments/${FILE_IDS[0]}/file`,
    );
    fireEvent.change(within(dialog).getByLabelText('Kind'), { target: { value: 'plan' } });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Elevation' } });
    fireEvent.submit(within(dialog).getByRole('form', { name: 'Edit file' }));
    expect(await within(dialog).findByRole('status')).toHaveTextContent('File saved.');
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      title: 'Elevation',
      kind: 'plan',
    });

    // Archiving needs a reason; the file leaves the list for the archive.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive…' }));
    const form = within(dialog).getByRole('form', { name: 'Archive file' });
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toHaveTextContent('Required');
    fireEvent.change(within(form).getByLabelText('Reason'), {
      target: { value: '  Superseded ' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Archive file' }));
    expect(await screen.findByText('No files yet.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.calls.find((call) => call.path.endsWith('/archive'))?.body).toEqual({
      reason: 'Superseded',
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Show archived files (1)' }));
    const list = screen.getByRole('list', { name: 'Archived files' });
    expect(list).toHaveTextContent(/Archived .*2026.* by Randy N: Superseded/u);
    fireEvent.click(screen.getByRole('button', { name: 'Hide archived files (1)' }));
    expect(screen.queryByRole('list', { name: 'Archived files' })).not.toBeInTheDocument();
  });

  it('opens an archived file with its record; a manager may restore or delete it for good', async () => {
    let deleted = false;
    let restored = false;
    const { api } = renderFiles({
      [LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { attachments: restored ? [attachment({ ...archived, archivedAt: null })] : [] },
      }),
      [ARCHIVED_LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { attachments: deleted || restored ? [] : [archived] },
      }),
      [`POST /api/attachments/${FILE_IDS[2]}/restore`]: () => {
        restored = true;
        return { status: HTTP_STATUS.OK, body: { attachment: { ...archived, archivedAt: null } } };
      },
      [`DELETE /api/attachments/${FILE_IDS[2]}`]: () => {
        deleted = true;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    const dialog = await openArchivedFile();
    expect(dialog).toHaveTextContent(/Archived .* by Randy N: Superseded/u);
    expect(within(dialog).queryByRole('button', { name: 'Archive…' })).not.toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Delete permanently' }));
    // The confirm takes the sheet's place; Cancel brings the sheet back.
    const confirm = await screen.findByRole('dialog', { name: 'Delete file for good?' });
    expect(confirm).toHaveTextContent('This removes Old plan and its archive record');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('dialog', { name: 'File' })).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(api.calls.some((call) => call.path.endsWith('/restore'))).toBe(true);
    expect(await screen.findByRole('link', { name: 'Old plan' })).toBeInTheDocument();
    expect(screen.getByText('File restored')).toBeInTheDocument();
  });

  it('deletes an archived file for good from the confirm', async () => {
    let deleted = false;
    const { api } = renderFiles({
      [ARCHIVED_LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { attachments: deleted ? [] : [archived] },
      }),
      [`DELETE /api/attachments/${FILE_IDS[2]}`]: () => {
        deleted = true;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    const dialog = await openArchivedFile();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Delete permanently' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete file for good?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete for good' }));
    // The toast lands, then the confirm and the archived toggle go with the file.
    expect(await screen.findByText('File deleted for good')).toBeInTheDocument();
    expect(api.calls.filter((call) => call.method === 'DELETE')).toHaveLength(1);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /archived files/u })).not.toBeInTheDocument();
    });
  });

  it('offers a user restore but no permanent delete', async () => {
    const { queryClient } = renderFiles(
      { [ARCHIVED_LIST]: { status: HTTP_STATUS.OK, body: { attachments: [archived] } } },
      'user',
    );
    const dialog = await openArchivedFile();
    // Once the session is known the role is too; a user still sees Restore alone.
    await waitFor(() => {
      expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeDefined();
    });
    const buttons = within(dialog)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(buttons).toContain('Restore');
    expect(buttons).not.toContain('Delete permanently');
  });
});
