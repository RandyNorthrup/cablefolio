// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod/mini';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { type DigestSettings, digestInputSchema } from '../../shared/schemas/digest.ts';
import { APP_NAME } from '../app-name.ts';
import { App } from '../App.tsx';
import * as prepare from '../photos/prepare.ts';
import { fakeApi } from '../test-utils/fake-api.ts';
import { ownerUser as me, signedInEmptyRoutes } from '../test-utils/fixtures.ts';
import type { User } from '../../shared/schemas/user.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openProfile(user: User, password = true) {
  let current = user;
  const api = fakeApi({
    ...signedInEmptyRoutes(),
    'GET /api/users/me': () => ({ status: HTTP_STATUS.OK, body: { user: current } }),
    'GET /api/users/me/identities': {
      status: HTTP_STATUS.OK,
      body: { identities: [], password },
    },
    'PATCH /api/users/me': (body) => {
      current = { ...current, ...(body as Partial<User>), updatedAt: '2026-09-04T10:00:00.000Z' };
      return { status: HTTP_STATUS.OK, body: { user: current } };
    },
    'PUT /api/users/me/avatar': () => {
      current = { ...current, avatarUpdatedAt: '2026-09-04T10:30:00.000Z' };
      return { status: HTTP_STATUS.OK, body: { user: current } };
    },
    'DELETE /api/users/me/avatar': () => {
      current = { ...current, avatarUpdatedAt: null };
      return { status: HTTP_STATUS.OK, body: { user: current } };
    },
    'POST /api/users/me/password': { status: HTTP_STATUS.NO_CONTENT },
  });
  render(<App initialPath="/profile" />);
  return api;
}

describe('ProfilePage', () => {
  it('shows the profile and saves the fields as one patch', async () => {
    const api = openProfile(me);
    expect(await screen.findByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe(`Profile · ${APP_NAME}`);
    });
    await screen.findByRole('form', { name: 'Profile' });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Randy N' } });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Owner' } });
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '555 0100' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Profile' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PATCH')).toBe(true);
    });
    const patch = api.calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({
      displayName: 'Randy N',
      title: 'Owner',
      phone: '555 0100',
      email: '',
    });
    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
  });

  it('changes the password from the profile page, needing the current one', async () => {
    const api = openProfile(me);
    const form = await screen.findByRole('form', { name: 'Change password' });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'my-next-phrase-1' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'my-next-phrase-1' },
    });
    fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your current password');
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-one' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        currentPassword: 'old-one',
        newPassword: 'my-next-phrase-1',
      });
    });
    expect(await screen.findByText('Password changed')).toBeInTheDocument();
    // The form is fresh for the next time.
    await waitFor(() => {
      expect(screen.getByLabelText('Current password')).toHaveValue('');
    });
  });

  it('refuses a new password that contains the username before sending it', async () => {
    const api = openProfile(me);
    const form = await screen.findByRole('form', { name: 'Change password' });
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-one' } });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'randy-is-the-best-1' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'randy-is-the-best-1' },
    });
    fireEvent.submit(form);
    expect(screen.getByRole('alert')).toHaveTextContent('Must not contain the username');
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('asks for the current password before it sends a new email address', async () => {
    const api = openProfile(me);
    const form = await screen.findByRole('form', { name: 'Profile' });
    expect(within(form).queryByLabelText('Current password')).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Email'), {
      target: { value: 'randy@example.com' },
    });
    const current = within(form).getByLabelText('Current password');
    fireEvent.submit(form);
    expect(within(form).getByRole('alert')).toHaveTextContent('Enter your current password');
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false);
    fireEvent.change(current, { target: { value: 'old-one' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        email: 'randy@example.com',
        currentPassword: 'old-one',
      });
    });
    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
  });

  it('asks for no password from an account that has none', async () => {
    const api = openProfile(me, false);
    const form = await screen.findByRole('form', { name: 'Profile' });
    fireEvent.change(within(form).getByLabelText('Email'), {
      target: { value: 'randy@example.com' },
    });
    await waitFor(() => {
      expect(within(form).queryByLabelText('Current password')).not.toBeInTheDocument();
    });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toMatchObject({
        email: 'randy@example.com',
      });
    });
    expect(api.calls.find((call) => call.method === 'PATCH')?.body).not.toHaveProperty(
      'currentPassword',
    );
  });

  it('refuses a bad email before sending', async () => {
    const api = openProfile(me);
    await screen.findByRole('form', { name: 'Profile' });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'not-an-address' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Profile' }));
    expect(await screen.findByText('Not an email address')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it('prepares a picked picture on the device, uploads it, and can remove it', async () => {
    const prepared = new Blob(['jpeg'], { type: 'image/jpeg' });
    const prepareSpy = vi.spyOn(prepare, 'prepareAvatar').mockResolvedValue(prepared);
    const api = openProfile(me);
    await screen.findByRole('form', { name: 'Profile' });
    expect(screen.getAllByText('R').length).toBeGreaterThan(0);
    const file = new File(['raw'], 'me.heic', { type: 'image/heic' });
    fireEvent.change(screen.getByLabelText('Choose a picture'), { target: { files: [file] } });
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'PUT')).toBe(true);
    });
    expect(prepareSpy).toHaveBeenCalledWith(file);
    expect(await screen.findByText('Picture saved')).toBeInTheDocument();
    const pictures = await screen.findAllByRole('presentation');
    expect(pictures[0]).toHaveAttribute('data-avatar', 'picture');
    fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
    expect(await screen.findByText('Picture removed')).toBeInTheDocument();
  });

  it('explains a picture the device cannot read', async () => {
    vi.spyOn(prepare, 'prepareAvatar').mockRejectedValue(new prepare.UnreadableImageError());
    const api = openProfile(me);
    await screen.findByRole('form', { name: 'Profile' });
    fireEvent.change(screen.getByLabelText('Choose a picture'), {
      target: { files: [new File(['raw'], 'me.bin')] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be read');
    expect(api.calls.some((call) => call.method === 'PUT')).toBe(false);
  });

  it('turns the expiry digest on and says it reads recorded dates and polls nothing', async () => {
    let digest: DigestSettings = {
      frequency: 'off',
      mail: true,
      email: 'me@example.com',
      lastSentAt: null,
      lastCount: 0,
    };
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users/me': { status: HTTP_STATUS.OK, body: { user: me } },
      'GET /api/users/me/digest': () => ({ status: HTTP_STATUS.OK, body: digest }),
      'PUT /api/users/me/digest': (body) => {
        digest = {
          ...digest,
          ...z.parse(digestInputSchema, body),
          lastSentAt: '2026-11-09T07:00:00.000Z',
          lastCount: 4,
        };
        return { status: HTTP_STATUS.OK, body: digest };
      },
    });
    render(<App initialPath="/profile" />);
    const setting = await screen.findByRole('group', { name: 'Send me the digest' });
    expect(screen.getByText(/polls nothing/u)).toBeInTheDocument();
    expect(screen.getByText('Runs never tested')).toBeInTheDocument();
    fireEvent.click(within(setting).getByRole('button', { name: 'Weekly' }));
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PUT')?.body).toEqual({
        frequency: 'weekly',
      });
    });
    expect(
      await screen.findByText(/Sent on Mondays at 07:00 UTC to me@example.com/u),
    ).toBeInTheDocument();
    expect(screen.getByText(/listed 4/u)).toBeInTheDocument();
  });

  it('keeps the digest off, and says why, without mail or without an address', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users/me': { status: HTTP_STATUS.OK, body: { user: me } },
      'GET /api/users/me/digest': {
        status: HTTP_STATUS.OK,
        body: { frequency: 'off', mail: false, email: '', lastSentAt: null, lastCount: 0 },
      },
    });
    const { unmount } = render(<App initialPath="/profile" />);
    expect(await screen.findByText(/Mail is not set up on this deployment/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Weekly' })).toBeDisabled();
    unmount();
    vi.unstubAllGlobals();
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/users/me': { status: HTTP_STATUS.OK, body: { user: me } },
    });
    render(<App initialPath="/profile" />);
    expect(
      await screen.findByText(/Add an email address under About you first/u),
    ).toBeInTheDocument();
  });
});
