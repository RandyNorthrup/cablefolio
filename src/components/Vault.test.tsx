// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// jscpd:ignore-start -- test import header, identical to other page tests by necessity
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { openClientPage as openClient } from '../test-utils/client-page.tsx';
import { type FakeHandler, heldAnswer } from '../test-utils/fake-api.ts';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import type * as Constants from '../../shared/constants.ts';
// jscpd:ignore-end

// The vault section on a client page: off without a key, the entries by label,
// a manager's reveal with the password masked and a live one-time code, hidden
// again after the timeout, and no reveal at all for a plain user.

const VAULT_ID = '99999999-9999-4999-8999-999999999999';

const entry = {
  id: VAULT_ID,
  clientId: IDS.client,
  label: 'Spectrum portal',
  category: 'isp' as const,
  username: 'ops@acme.example',
  updatedAt: '2026-09-07T12:00:00.000Z',
};

const reveal = {
  entry,
  secret: { password: 'hunter2-vault', totpSeed: 'JBSWY3DPEHPK3PXP', notes: '' },
  totp: {
    periodSeconds: 30,
    codes: [
      { code: '123456', expiresAt: new Date(Date.now() + 25_000).toISOString() },
      { code: '654321', expiresAt: new Date(Date.now() + 55_000).toISOString() },
    ],
  },
};

/** The vault list for this client plus a reveal answer, shared by several tests. */
function listAndReveal(revealBody: unknown): Record<string, FakeHandler> {
  return {
    [`GET /api/clients/${IDS.client}/vault`]: {
      status: HTTP_STATUS.OK,
      body: { entries: [entry] },
    },
    [`GET /api/vault/${VAULT_ID}/reveal`]: { status: HTTP_STATUS.OK, body: revealBody },
  };
}

/** The list, a reveal, and an update route: what the edit tests all need. */
function editRoutes(): Record<string, FakeHandler> {
  return {
    ...listAndReveal(reveal),
    [`PUT /api/vault/${VAULT_ID}`]: { status: HTTP_STATUS.OK, body: { entry } },
  };
}

// The auto-hide is a minute in the app; here it is short enough to wait for.
vi.mock('../../shared/constants.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Constants>()),
  CREDENTIALS_HIDE_AFTER_MS: 300,
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * The vault section once the page has drawn it. The name is matched loosely
 * because the section's heading carries a count badge once the list lands
 * ("Vault 1"), and which render the section is first seen in depends on what
 * else the page is fetching.
 */
async function vaultSection(): Promise<HTMLElement> {
  return await screen.findByRole('region', { name: /^Vault/u });
}

describe('the vault section on a client page', () => {
  it('says the feature is off when the Worker has no key', async () => {
    await openClient({
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, credentials: false },
      },
    });
    const section = await vaultSection();
    expect(within(section).getByText(/The client vault is off/u)).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: 'Add entry' })).not.toBeInTheDocument();
  });

  it('says it is loading, not that it is empty, until the entries are there', async () => {
    const list = heldAnswer({ entries: [entry] });
    await openClient({ [`GET /api/clients/${IDS.client}/vault`]: list.handler });
    const section = await vaultSection();
    expect(within(section).getByText('Loading vault entries…')).toBeInTheDocument();
    expect(within(section).queryByText(/No vault entries yet/u)).not.toBeInTheDocument();
    list.release();
    expect(await within(section).findByText('Spectrum portal')).toBeInTheDocument();
  });

  it('lists entries, reveals one with a live code masked, and hides it again', async () => {
    await openClient(listAndReveal(reveal));
    const section = await vaultSection();
    expect(within(section).getByText('Spectrum portal')).toBeInTheDocument();
    expect(within(section).getByText(/ISP portal/u)).toBeInTheDocument();

    fireEvent.click(within(section).getByRole('button', { name: 'Reveal Spectrum portal' }));
    const revealed = await screen.findByLabelText('Revealed vault entry');
    // The password is masked until its eye is pressed; the live code shows.
    expect(within(revealed).queryByText('hunter2-vault')).not.toBeInTheDocument();
    expect(within(revealed).getByText('123 456')).toBeInTheDocument();
    fireEvent.click(within(revealed).getByRole('button', { name: 'Show Password' }));
    expect(within(revealed).getByText('hunter2-vault')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.queryByLabelText('Revealed vault entry')).not.toBeInTheDocument();
    });
  });

  it('adds an entry through the section form', async () => {
    const api = await openClient({
      [`GET /api/clients/${IDS.client}/vault`]: { status: HTTP_STATUS.OK, body: { entries: [] } },
      [`POST /api/clients/${IDS.client}/vault`]: {
        status: HTTP_STATUS.CREATED,
        body: { entry },
      },
    });
    const section = await vaultSection();
    fireEvent.click(within(section).getByRole('button', { name: 'Add entry' }));
    const form = await screen.findByRole('form', { name: 'Vault entry' });
    fireEvent.change(within(form).getByLabelText('Label'), { target: { value: 'Registrar' } });
    fireEvent.change(within(form).getByLabelText('Password'), { target: { value: 'a-secret' } });
    fireEvent.submit(form);
    await waitFor(() => {
      const post = api.calls.find((call) => call.method === 'POST');
      expect(post?.path).toBe(`/api/clients/${IDS.client}/vault`);
      expect(post?.body).toMatchObject({ label: 'Registrar', password: 'a-secret' });
    });
  });

  it('edits an entry, revealing it first to prefill the form', async () => {
    const api = await openClient(editRoutes());
    const section = await vaultSection();
    fireEvent.click(within(section).getByRole('button', { name: 'Edit Spectrum portal' }));
    const form = await screen.findByRole('form', { name: 'Vault entry' });
    expect(within(form).getByLabelText('Username')).toHaveValue('ops@acme.example');
    fireEvent.change(within(form).getByLabelText('Label'), { target: { value: 'Spectrum admin' } });
    fireEvent.submit(form);
    await waitFor(() => {
      const put = api.calls.find((call) => call.method === 'PUT');
      expect(put?.path).toBe(`/api/vault/${VAULT_ID}`);
      expect(put?.body).toMatchObject({ label: 'Spectrum admin', password: 'hunter2-vault' });
    });
  });

  it('removes an entry after a confirm', async () => {
    const api = await openClient({
      [`GET /api/clients/${IDS.client}/vault`]: {
        status: HTTP_STATUS.OK,
        body: { entries: [entry] },
      },
      [`DELETE /api/vault/${VAULT_ID}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    const section = await vaultSection();
    fireEvent.click(within(section).getByRole('button', { name: 'Remove Spectrum portal' }));
    const confirm = screen.getByRole('dialog', { name: 'Remove vault entry' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });

  it('reveals an entry that carries only notes, with no password or code', async () => {
    await openClient(
      listAndReveal({
        entry,
        secret: { password: '', totpSeed: '', notes: 'Ticket #4471' },
        totp: null,
      }),
    );
    const section = await vaultSection();
    fireEvent.click(within(section).getByRole('button', { name: 'Reveal Spectrum portal' }));
    const revealed = await screen.findByLabelText('Revealed vault entry');
    expect(within(revealed).getByText('Ticket #4471')).toBeInTheDocument();
    // Nothing sealed to show for password or one-time code on this entry.
    expect(within(revealed).queryByText('Password')).not.toBeInTheDocument();
    expect(within(revealed).queryByText('One-time code')).not.toBeInTheDocument();
  });

  it('shows the most recent code once every window has expired', async () => {
    await openClient(
      listAndReveal({
        entry,
        secret: { password: '', totpSeed: 'JBSWY3DPEHPK3PXP', notes: '' },
        totp: {
          periodSeconds: 30,
          codes: [{ code: '246810', expiresAt: new Date(Date.now() - 5000).toISOString() }],
        },
      }),
    );
    const section = await vaultSection();
    fireEvent.click(within(section).getByRole('button', { name: 'Reveal Spectrum portal' }));
    const revealed = await screen.findByLabelText('Revealed vault entry');
    // The window has passed, so the last code is the one shown.
    expect(within(revealed).getByText('246 810')).toBeInTheDocument();
  });

  it('lists an entry that has no username', async () => {
    await openClient({
      [`GET /api/clients/${IDS.client}/vault`]: {
        status: HTTP_STATUS.OK,
        body: { entries: [{ ...entry, username: '' }] },
      },
    });
    const section = await vaultSection();
    expect(within(section).getByText('Spectrum portal')).toBeInTheDocument();
    expect(within(section).queryByText(/ops@acme\.example/u)).not.toBeInTheDocument();
  });

  it('surfaces an error when a reveal is refused', async () => {
    await openClient({
      [`GET /api/clients/${IDS.client}/vault`]: {
        status: HTTP_STATUS.OK,
        body: { entries: [entry] },
      },
      [`GET /api/vault/${VAULT_ID}/reveal`]: {
        status: HTTP_STATUS.FORBIDDEN,
        body: { error: 'forbidden', message: 'Only a manager may reveal a vault entry.' },
      },
    });
    const section = await vaultSection();
    fireEvent.click(within(section).getByRole('button', { name: 'Reveal Spectrum portal' }));
    expect(await within(section).findByRole('alert')).toBeInTheDocument();
  });

  it('edits an already-revealed entry without revealing it again', async () => {
    const api = await openClient(editRoutes());
    const section = await vaultSection();
    // Reveal first, then edit: the form is prefilled from the revealed value.
    fireEvent.click(within(section).getByRole('button', { name: 'Reveal Spectrum portal' }));
    await screen.findByLabelText('Revealed vault entry');
    const revealCalls = api.calls.filter((call) => call.path === `/api/vault/${VAULT_ID}/reveal`);
    fireEvent.click(within(section).getByRole('button', { name: 'Edit Spectrum portal' }));
    const form = await screen.findByRole('form', { name: 'Vault entry' });
    expect(within(form).getByLabelText('Password')).toHaveValue('hunter2-vault');
    // The Edit did not trigger a second reveal request.
    expect(api.calls.filter((call) => call.path === `/api/vault/${VAULT_ID}/reveal`)).toHaveLength(
      revealCalls.length,
    );
  });

  it('shows a plain user the entries but no reveal', async () => {
    await openClient(
      {
        [`GET /api/clients/${IDS.client}/vault`]: {
          status: HTTP_STATUS.OK,
          body: { entries: [entry] },
        },
      },
      'user',
    );
    const section = await vaultSection();
    expect(within(section).getByText('Spectrum portal')).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: /^Reveal/u })).not.toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: /^Edit/u })).not.toBeInTheDocument();
  });
});
