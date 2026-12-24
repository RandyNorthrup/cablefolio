// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { emptyContactsRoutes } from '../test-utils/contacts.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  ap,
  baseRoutes,
  IDS,
  property,
  propertyPath,
  signedInSession,
  subRoomPath,
} from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';

// The credentials section on a device page: off without a key, add when
// none are stored, reveal on request with secrets masked, edit from the
// revealed values, and remove after a confirm. The same section, as the
// property page's access codes, is checked at the end.

const stored = {
  username: 'admin',
  password: 'hunter2-long',
  sshUsername: 'root',
  sshPort: '',
  sshPassword: '',
  sshKey: '',
  notes: '',
};

// The user-facing contract is one minute. Advance a controlled clock rather
// than shrinking the production delay to a race against a busy test host.
const AUTO_HIDE_MS = 60_000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function itemRoutes(status: { stored: boolean; updatedAt: string | null }, enabled = true) {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, credentials: enabled },
    },
    [`GET /api/items/${IDS.ap}`]: {
      status: HTTP_STATUS.OK,
      body: {
        item: ap,
        path: [...subRoomPath, { type: 'item', id: IDS.ap, name: ap.name }],
        credentials: status,
      },
    },
  };
}

describe('Credentials', () => {
  it('says the feature is off when the Worker has no key', async () => {
    fakeApi(itemRoutes({ stored: false, updatedAt: null }, false));
    render(<App initialPath={`/items/${IDS.ap}`} />);
    expect(await screen.findByText(/Device credentials are off/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add credentials' })).not.toBeInTheDocument();
  });

  it('adds credentials through the form, secrets typed hidden', async () => {
    const api = fakeApi({
      ...itemRoutes({ stored: false, updatedAt: null }),
      [`PUT /api/items/${IDS.ap}/credentials`]: {
        status: HTTP_STATUS.OK,
        body: { stored: true, updatedAt: '2026-09-04T12:00:00.000Z' },
      },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add credentials' }));
    const form = screen.getByRole('form', { name: 'Credentials' });
    const password = within(form).getByLabelText('Password');
    expect(password).toHaveAttribute('type', 'password');
    // Not the person's own saved sign-in: browsers only honor new-password here.
    expect(password).toHaveAttribute('autocomplete', 'new-password');
    expect(within(form).getByLabelText('SSH password')).toHaveAttribute(
      'autocomplete',
      'new-password',
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Show secrets' }));
    expect(password).toHaveAttribute('type', 'text');
    fireEvent.change(within(form).getByLabelText('Username'), { target: { value: 'admin' } });
    fireEvent.change(password, { target: { value: 'hunter2-long' } });
    fireEvent.change(within(form).getByLabelText('SSH port'), { target: { value: '99999' } });
    fireEvent.submit(form);
    expect(await within(form).findByText('A port is 1–65535')).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('SSH port'), { target: { value: '22' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PUT')?.body).toEqual({
        ...stored,
        sshUsername: '',
        sshPort: '22',
      });
    });
  });

  it('copies a revealed value, and hides everything again after the timeout', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    fakeApi({
      ...itemRoutes({ stored: true, updatedAt: null }),
      [`GET /api/items/${IDS.ap}/credentials`]: {
        status: HTTP_STATUS.OK,
        body: { credentials: stored },
      },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    const reveal = await screen.findByRole('button', { name: 'Reveal' });
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(reveal);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const revealed = screen.getByLabelText('Revealed credentials');
    await act(async () => {
      fireEvent.click(within(revealed).getByRole('button', { name: 'Copy Password' }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('hunter2-long');
    expect(within(revealed).getByText('Copied')).toBeInTheDocument();
    expect(screen.getByText('Hidden again in a minute, and when you leave.')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTO_HIDE_MS - 1);
    });
    expect(screen.getByLabelText('Revealed credentials')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.queryByLabelText('Revealed credentials')).not.toBeInTheDocument();
  });

  it('shows a plain user that a secret exists but not the reveal button', async () => {
    fakeApi({
      ...itemRoutes({ stored: true, updatedAt: '2026-09-04T12:00:00.000Z' }),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user', credentials: true },
      },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    expect(await screen.findByText(/Stored encrypted/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reveal' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit credentials' })).not.toBeInTheDocument();
  });

  it('offers the record’s relationships beside the login, before the glyphs that change it', async () => {
    fakeApi(itemRoutes({ stored: true, updatedAt: '2026-09-04T12:00:00.000Z' }));
    render(<App initialPath={`/items/${IDS.ap}`} />);
    const stored = await screen.findByText(/Stored encrypted/u);
    const status = within(stored.parentElement ?? document.body);
    expect(
      status.getAllByRole('button').map((button) => button.ariaLabel ?? button.textContent),
    ).toEqual([
      'Reveal',
      'Send once: AP Lobby admin login',
      'Relationships for Credentials',
      'Edit credentials',
      'Remove credentials',
    ]);
  });

  it('explains a network failure without showing a secret', async () => {
    fakeApi({
      ...itemRoutes({ stored: true, updatedAt: null }),
      [`GET /api/items/${IDS.ap}/credentials`]: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reveal' }));
    const section = screen.getByRole('region', { name: 'Credentials' });
    expect(await within(section).findByRole('alert')).toHaveTextContent(
      'Could not reach the server. Check your connection and try again.',
    );
    expect(screen.queryByLabelText('Revealed credentials')).not.toBeInTheDocument();
  });

  it('shows the Worker’s reason when a reveal fails', async () => {
    fakeApi({
      ...itemRoutes({ stored: true, updatedAt: null }),
      [`GET /api/items/${IDS.ap}/credentials`]: {
        status: HTTP_STATUS.SERVICE_UNAVAILABLE,
        body: {
          error: 'credentials_unavailable',
          message: 'Stored credentials do not open with the configured key',
        },
      },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reveal' }));
    expect(
      await screen.findByText('Stored credentials do not open with the configured key'),
    ).toBeInTheDocument();
  });

  it('reveals stored credentials with secrets masked, edits from them, and removes them', async () => {
    const api = fakeApi({
      ...itemRoutes({ stored: true, updatedAt: '2026-09-04T12:00:00.000Z' }),
      [`GET /api/items/${IDS.ap}/credentials`]: {
        status: HTTP_STATUS.OK,
        body: { credentials: stored },
      },
      [`PUT /api/items/${IDS.ap}/credentials`]: {
        status: HTTP_STATUS.OK,
        body: { stored: true, updatedAt: '2026-09-04T12:05:00.000Z' },
      },
      [`DELETE /api/items/${IDS.ap}/credentials`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/items/${IDS.ap}`} />);
    expect(await screen.findByText(/Stored encrypted/u)).toBeInTheDocument();
    expect(screen.queryByText('admin')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }));
    const revealed = await screen.findByLabelText('Revealed credentials');
    expect(within(revealed).getByText('admin')).toBeInTheDocument();
    expect(within(revealed).queryByText('hunter2-long')).not.toBeInTheDocument();
    fireEvent.click(within(revealed).getByRole('button', { name: 'Show Password' }));
    expect(within(revealed).getByText('hunter2-long')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByLabelText('Revealed credentials')).not.toBeInTheDocument();

    // Edit reveals first so the form starts from what is stored.
    fireEvent.click(screen.getByRole('button', { name: 'Edit credentials' }));
    const form = await screen.findByRole('form', { name: 'Credentials' });
    expect(within(form).getByLabelText('Username')).toHaveValue('admin');
    fireEvent.change(within(form).getByLabelText('SSH username'), { target: { value: 'ops' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PUT')?.body).toEqual({
        ...stored,
        sshUsername: 'ops',
      });
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Remove credentials' }));
    const confirm = screen.getByRole('dialog', { name: 'Remove credentials' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });
});

const access = {
  alarmCode: '4411',
  gateCode: '#2208',
  lockboxCode: '',
  notes: 'Keypad by the gate',
};

function propertyRoutes(status: { stored: boolean; updatedAt: string | null }, enabled = true) {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    ...emptyContactsRoutes(),
    'GET /api/auth/session': {
      status: HTTP_STATUS.OK,
      body: { ...signedInSession, credentials: enabled },
    },
    [`GET /api/properties/${IDS.property}`]: {
      status: HTTP_STATUS.OK,
      body: { property, rooms: [], path: propertyPath, access: status },
    },
  };
}

describe('Credentials as a property’s access codes', () => {
  it('says the feature is off when the Worker has no key', async () => {
    fakeApi(propertyRoutes({ stored: false, updatedAt: null }, false));
    render(<App initialPath={`/properties/${IDS.property}`} />);
    expect(await screen.findByText(/Access codes are off/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add access codes' })).not.toBeInTheDocument();
  });

  it('adds the codes through its own form, typed hidden, to the property’s access route', async () => {
    const api = fakeApi({
      ...propertyRoutes({ stored: false, updatedAt: null }),
      [`PUT /api/properties/${IDS.property}/access`]: {
        status: HTTP_STATUS.OK,
        body: { stored: true, updatedAt: '2026-09-06T12:00:00.000Z' },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add access codes' }));
    const form = screen.getByRole('form', { name: 'Access codes' });
    for (const label of ['Alarm code', 'Gate code', 'Lockbox code']) {
      const field = within(form).getByLabelText(label);
      expect(field).toHaveAttribute('type', 'password');
      expect(field).toHaveAttribute('autocomplete', 'new-password');
    }
    fireEvent.click(within(form).getByRole('button', { name: 'Show codes' }));
    expect(within(form).getByLabelText('Gate code')).toHaveAttribute('type', 'text');
    fireEvent.change(within(form).getByLabelText('Alarm code'), { target: { value: '4411' } });
    fireEvent.change(within(form).getByLabelText('Gate code'), { target: { value: '#2208' } });
    fireEvent.change(within(form).getByLabelText('Access notes'), {
      target: { value: 'Keypad by the gate' },
    });
    fireEvent.submit(form);
    await waitFor(() => {
      const put = api.calls.find((call) => call.method === 'PUT');
      expect([put?.path, put?.body]).toEqual([`/api/properties/${IDS.property}/access`, access]);
    });
  });

  it('reveals the codes masked, copies one, and removes them after a confirm', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const api = fakeApi({
      ...propertyRoutes({ stored: true, updatedAt: '2026-09-06T12:00:00.000Z' }),
      [`GET /api/properties/${IDS.property}/access`]: {
        status: HTTP_STATUS.OK,
        body: { access },
      },
      [`DELETE /api/properties/${IDS.property}/access`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/properties/${IDS.property}`} />);
    const section = await screen.findByRole('region', { name: 'Access codes' });
    expect(within(section).getByText(/Stored encrypted/u)).toBeInTheDocument();
    fireEvent.click(within(section).getByRole('button', { name: 'Reveal' }));
    const revealed = await screen.findByLabelText('Revealed access codes');
    expect(within(revealed).queryByText('#2208')).not.toBeInTheDocument();
    expect(within(revealed).getByText('Keypad by the gate')).toBeInTheDocument();
    expect(within(revealed).queryByText('Lockbox code')).not.toBeInTheDocument();
    fireEvent.click(within(revealed).getByRole('button', { name: 'Show Gate code' }));
    expect(within(revealed).getByText('#2208')).toBeInTheDocument();
    fireEvent.click(within(revealed).getByRole('button', { name: 'Copy Alarm code' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('4411');
    });
    fireEvent.click(within(section).getByRole('button', { name: 'Remove access codes' }));
    const confirm = screen.getByRole('dialog', { name: 'Remove access codes' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'DELETE')?.path).toBe(
        `/api/properties/${IDS.property}/access`,
      );
    });
  });
});
