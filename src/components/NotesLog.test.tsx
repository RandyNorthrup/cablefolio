// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, NOTE_MAX_LENGTH } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import { NOTE_COUNTER_FROM_REMAINING } from '../constants.ts';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { NotesLog } from './NotesLog.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { Note } from '../../shared/schemas/note.ts';

// The notes log on a node page: the list newest first with who and when,
// the add form (Ctrl/Cmd+Enter, empty refused, a counter near the limit),
// and removal by the author or a manager behind a confirm.

const OTHER_USER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NOTE_IDS = [
  'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1',
  'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2',
  'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3',
] as const;

function note(overrides: Partial<Note>): Note {
  return {
    id: NOTE_IDS[0],
    nodeType: 'room',
    nodeId: IDS.room,
    userId: IDS.owner,
    username: 'randy',
    displayName: 'Randy N',
    body: 'Key is in the lockbox',
    level: 'info',
    pinned: false,
    ticketRef: '',
    ticketUrl: '',
    createdAt: '2026-09-03T14:05:00.000Z',
    ...overrides,
  };
}

const mine = note({});
const theirs = note({
  id: NOTE_IDS[1],
  userId: OTHER_USER,
  username: 'sam',
  displayName: '',
  body: 'Swapped the PDU\nport 3 now feeds the switch',
  createdAt: '2026-09-02T09:00:00.000Z',
});
const imported = note({
  id: NOTE_IDS[2],
  userId: null,
  username: '',
  displayName: '',
  body: 'From the old notes field',
  createdAt: '2026-09-01T00:00:00.000Z',
});

function renderLog(routes: Record<string, FakeHandler>, role: 'owner' | 'user' = 'owner') {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: { ...signedInSession, role } },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <NotesLog nodeType="room" nodeId={IDS.room} />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

const LIST = `GET /api/rooms/${IDS.room}/notes`;

/** The compose box opens from the section's heading row, like every other add. */
function writeNote() {
  fireEvent.click(screen.getByRole('button', { name: 'Write a note' }));
  return screen.getByRole('form', { name: 'Add note' });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NotesLog', () => {
  it('lists notes newest first with the author, the time, and line breaks kept', async () => {
    renderLog({ [LIST]: { status: HTTP_STATUS.OK, body: { notes: [mine, theirs, imported] } } });
    const list = await screen.findByRole('list', { name: 'Notes' });
    const entries = within(list).getAllByRole('listitem');
    expect(entries).toHaveLength(3);
    expect(entries[0]).toHaveTextContent('Randy N');
    expect(entries[0]).toHaveTextContent('Key is in the lockbox');
    expect(entries[0]?.querySelector('time')).toHaveAttribute(
      'dateTime',
      '2026-09-03T14:05:00.000Z',
    );
    expect(entries[0]?.querySelector('time')?.textContent).toMatch(/2026/u);
    // A username stands in for a missing display name; an imported note has neither.
    expect(entries[1]).toHaveTextContent('sam');
    expect(entries[1]?.querySelector('p')?.textContent).toBe(
      'Swapped the PDU\nport 3 now feeds the switch',
    );
    expect(entries[2]).toHaveTextContent('earlier note');
  });

  it('says when there are none, and reports a list that could not be loaded', async () => {
    renderLog({ [LIST]: { status: HTTP_STATUS.OK, body: { notes: [] } } });
    expect(await screen.findByText('No notes yet.')).toBeInTheDocument();
    vi.unstubAllGlobals();
    renderLog({ [LIST]: { status: HTTP_STATUS.INTERNAL_SERVER_ERROR, body: {} } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/notes/u);
  });

  it('adds a note from the form, clears it, and refuses an empty one first', async () => {
    const stored: Note[] = [];
    const api = renderLog({
      [LIST]: () => ({ status: HTTP_STATUS.OK, body: { notes: stored } }),
      [`POST /api/rooms/${IDS.room}/notes`]: (body) => {
        const added = note({ body: (body as { body: string }).body });
        stored.unshift(added);
        return { status: HTTP_STATUS.CREATED, body: { note: added } };
      },
    });
    await screen.findByText('No notes yet.');
    const form = writeNote();
    fireEvent.click(within(form).getByRole('button', { name: 'Add note' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Write something first');
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);

    const field = within(form).getByLabelText('New note');
    fireEvent.change(field, { target: { value: '  Replaced the UPS battery  ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add note' }));
    const list = await screen.findByRole('list', { name: 'Notes' });
    expect(within(list).getByText('Replaced the UPS battery')).toBeInTheDocument();
    expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
      id: expect.any(String),
      body: 'Replaced the UPS battery',
      level: 'info',
      pinned: false,
      ticketRef: '',
      ticketUrl: '',
    });
    expect(field).toHaveValue('');
    expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Note added')).toBeInTheDocument();
  });

  it('sends on Ctrl+Enter or Cmd+Enter, not on Enter alone', async () => {
    const api = renderLog({
      [LIST]: { status: HTTP_STATUS.OK, body: { notes: [] } },
      [`POST /api/rooms/${IDS.room}/notes`]: (body) => ({
        status: HTTP_STATUS.CREATED,
        body: { note: note({ body: (body as { body: string }).body }) },
      }),
    });
    await screen.findByText('No notes yet.');
    const field = within(writeNote()).getByLabelText('New note');
    fireEvent.change(field, { target: { value: 'Line one' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    });
    fireEvent.change(field, { target: { value: 'Line two' } });
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
    await waitFor(() => {
      expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(2);
    });
  });

  it('counts down only near the limit and caps the field at the maximum', async () => {
    renderLog({ [LIST]: { status: HTTP_STATUS.OK, body: { notes: [] } } });
    await screen.findByText('No notes yet.');
    const field = within(writeNote()).getByLabelText('New note');
    expect(field).toHaveAttribute('maxLength', String(NOTE_MAX_LENGTH));
    expect(screen.queryByText(/left$/u)).not.toBeInTheDocument();
    fireEvent.change(field, {
      target: { value: 'a'.repeat(NOTE_MAX_LENGTH - NOTE_COUNTER_FROM_REMAINING - 1) },
    });
    expect(screen.queryByText(/left$/u)).not.toBeInTheDocument();
    fireEvent.change(field, {
      target: { value: 'a'.repeat(NOTE_MAX_LENGTH - NOTE_COUNTER_FROM_REMAINING) },
    });
    expect(screen.getByText(`${String(NOTE_COUNTER_FROM_REMAINING)} left`)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'a'.repeat(NOTE_MAX_LENGTH) } });
    expect(screen.getByText('0 left')).toBeInTheDocument();
  });

  it('offers Remove to the author and to a manager, behind a confirm that shows the note', async () => {
    let stored = [mine, theirs, imported];
    const api = renderLog({
      [LIST]: () => ({ status: HTTP_STATUS.OK, body: { notes: stored } }),
      [`DELETE /api/notes/${NOTE_IDS[1]}`]: () => {
        stored = stored.filter((entry) => entry.id !== NOTE_IDS[1]);
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    const list = await screen.findByRole('list', { name: 'Notes' });
    // The owner is a manager: every note, imported ones included, can go.
    expect(within(list).getAllByRole('button', { name: /^Remove note from/u })).toHaveLength(3);
    fireEvent.click(within(list).getByRole('button', { name: 'Remove note from sam' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Remove note?' });
    expect(confirm).toHaveTextContent('Swapped the PDU');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(within(list).getByRole('button', { name: 'Remove note from sam' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Confirm: Remove note?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole('group', { name: 'Confirm: Remove note?' }),
      ).not.toBeInTheDocument();
    });
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    await waitFor(() => {
      expect(within(list).queryByText(/Swapped the PDU/u)).not.toBeInTheDocument();
    });
    expect(screen.getByText('Note removed')).toBeInTheDocument();
  });

  it('lets a user remove only their own notes', async () => {
    renderLog(
      { [LIST]: { status: HTTP_STATUS.OK, body: { notes: [mine, theirs, imported] } } },
      'user',
    );
    const list = await screen.findByRole('list', { name: 'Notes' });
    expect(within(list).getAllByRole('button', { name: /^Remove note from/u })).toHaveLength(1);
    expect(within(list).getByRole('button', { name: 'Remove note from Randy N' })).toBeVisible();
  });

  it('keeps a note’s Flag and Remove together as one pair of glyphs, as every row’s are', async () => {
    // Apart, a phone put Flag on the right and Remove alone on the next line.
    renderLog({ [LIST]: { status: HTTP_STATUS.OK, body: { notes: [mine] } } }, 'user');
    const list = await screen.findByRole('list', { name: 'Notes' });
    const flag = within(list).getByRole('button', { name: 'Flag the note from Randy N' });
    const remove = within(list).getByRole('button', { name: 'Remove note from Randy N' });
    expect(flag.parentElement).toBe(remove.parentElement);
    expect(flag.parentElement?.className).toContain('actions');
    expect(flag.className).toBe(remove.className);
  });

  it('shows the failure inside the confirm when a removal is refused', async () => {
    renderLog({
      [LIST]: { status: HTTP_STATUS.OK, body: { notes: [mine] } },
      [`DELETE /api/notes/${NOTE_IDS[0]}`]: {
        status: HTTP_STATUS.FORBIDDEN,
        body: { error: 'forbidden', message: 'Only the note’s author or an admin can remove it' },
      },
    });
    const list = await screen.findByRole('list', { name: 'Notes' });
    fireEvent.click(within(list).getByRole('button', { name: 'Remove note from Randy N' }));
    const confirm = screen.getByRole('group', { name: 'Confirm: Remove note?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent('author or an admin');
    expect(within(list).getByText('Key is in the lockbox')).toBeInTheDocument();
  });
  it('writes a note as a pinned flag at the level chosen, and the form starts plain again', async () => {
    const stored: Note[] = [];
    const api = renderLog({
      [LIST]: () => ({ status: HTTP_STATUS.OK, body: { notes: stored } }),
      [`POST /api/rooms/${IDS.room}/notes`]: (body) => {
        const sent = body as Pick<Note, 'body' | 'level' | 'pinned'>;
        const added = note({ body: sent.body, level: sent.level, pinned: sent.pinned });
        stored.unshift(added);
        return { status: HTTP_STATUS.CREATED, body: { note: added } };
      },
    });
    await screen.findByText('No notes yet.');
    const form = writeNote();
    fireEvent.change(within(form).getByLabelText('New note'), {
      target: { value: 'Gate code changed' },
    });
    const level = within(form).getByRole('group', { name: 'Level' });
    fireEvent.click(within(level).getByRole('button', { name: 'Danger' }));
    fireEvent.click(within(form).getByRole('checkbox', { name: /Pin as a flag/u }));
    fireEvent.click(within(form).getByRole('button', { name: 'Add note' }));
    const list = await screen.findByRole('list', { name: 'Notes' });
    const entry = within(list).getByRole('listitem');
    expect(entry).toHaveTextContent('Danger');
    expect(entry).toHaveTextContent('Pinned');
    expect(api.calls.find((call) => call.method === 'POST')?.body).toMatchObject({
      body: 'Gate code changed',
      level: 'danger',
      pinned: true,
    });
    expect(within(level).getByRole('button', { name: 'Info' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(form).getByRole('checkbox', { name: /Pin as a flag/u })).not.toBeChecked();
  });

  it('flags a written note from its own button, sending only the level and the pin', async () => {
    let stored = note({});
    const api = renderLog({
      [LIST]: () => ({ status: HTTP_STATUS.OK, body: { notes: [stored] } }),
      [`PATCH /api/notes/${NOTE_IDS[0]}`]: (body) => {
        stored = { ...stored, ...(body as Partial<Note>) };
        return { status: HTTP_STATUS.OK, body: { note: stored } };
      },
    });
    const list = await screen.findByRole('list', { name: 'Notes' });
    // A plain info note wears no level chip.
    expect(within(list).queryByText('Info')).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: 'Flag the note from Randy N' }));
    const sheet = await screen.findByRole('form', { name: 'Flag this note' });
    fireEvent.click(
      within(within(sheet).getByRole('group', { name: 'Level' })).getByRole('button', {
        name: 'Warning',
      }),
    );
    fireEvent.click(within(sheet).getByRole('checkbox', { name: /Pin as a flag/u }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save flag' }));
    await waitFor(() => {
      expect(screen.queryByRole('form', { name: 'Flag this note' })).toBeNull();
    });
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      level: 'warning',
      pinned: true,
    });
    const entry = within(await screen.findByRole('list', { name: 'Notes' })).getByRole('listitem');
    await waitFor(() => {
      expect(entry).toHaveTextContent('Warning');
    });
  });

  it('saves and links an optional PSA ticket reference on a note, and refuses unsafe URLs', async () => {
    const stored: Note[] = [];
    const api = renderLog({
      [LIST]: () => ({ status: HTTP_STATUS.OK, body: { notes: stored } }),
      [`POST /api/rooms/${IDS.room}/notes`]: (body) => {
        const added = note(body as Partial<Note>);
        stored.unshift(added);
        return { status: HTTP_STATUS.CREATED, body: { note: added } };
      },
    });
    const form = writeNote();
    fireEvent.change(within(form).getByLabelText('New note'), {
      target: { value: 'Re-terminated jack 14' },
    });
    fireEvent.change(within(form).getByLabelText('Ticket reference'), {
      target: { value: 'HALO-4821' },
    });
    fireEvent.change(within(form).getByLabelText('Ticket URL'), {
      target: { value: 'javascript:alert(1)' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Add note' }));
    expect(await within(form).findByText('Enter an http:// or https:// URL')).toBeInTheDocument();
    expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(0);

    fireEvent.change(within(form).getByLabelText('Ticket URL'), {
      target: { value: 'https://psa.example/tickets/4821' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Add note' }));
    const link = await screen.findByRole('link', { name: 'Ticket HALO-4821' });
    expect(link).toHaveAttribute('href', 'https://psa.example/tickets/4821');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});
