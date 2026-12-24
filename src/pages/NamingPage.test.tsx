// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { DEFAULT_NAMING_SCHEME } from '../../shared/naming.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { nonManagerSessions, signedInEmptyRoutes } from '../test-utils/fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NamingPage', () => {
  it('edits one prefix with a live preview and saves the complete validated scheme', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/naming': { status: HTTP_STATUS.OK, body: DEFAULT_NAMING_SCHEME },
      'PUT /api/naming': (body) => ({ status: HTTP_STATUS.OK, body }),
    });
    render(<App initialPath="/naming" />);
    const prefix = await screen.findByLabelText('ID prefix');
    expect(screen.getByText('SW01')).toBeInTheDocument();
    fireEvent.change(prefix, { target: { value: 'CORE' } });
    fireEvent.change(screen.getByLabelText('Separator'), { target: { value: '-' } });
    fireEvent.change(screen.getByLabelText('Minimum digits'), { target: { value: '3' } });
    expect(screen.getByText('CORE-001')).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Save naming scheme' }));
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'PUT',
        path: '/api/naming',
        body: { separator: '-', pad: 3, enforced: true, prefixes: { switch: 'CORE' } },
      });
    });
    expect(
      await screen.findByText('Naming scheme saved. Existing IDs stay unchanged.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/with no spaces or slashes/u)).toBeInTheDocument();
  });

  it('blocks invalid prefixes and switches types without losing previous edits', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/naming': { status: HTTP_STATUS.OK, body: DEFAULT_NAMING_SCHEME },
    });
    render(<App initialPath="/naming" />);
    fireEvent.change(await screen.findByLabelText('ID prefix'), { target: { value: 'lower' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Save naming scheme' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/uppercase/u);
    expect(api.calls.filter((entry) => entry.method === 'PUT')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('What to name'), { target: { value: 'room' } });
    expect(screen.getByLabelText('ID prefix')).toHaveValue('RM');
    fireEvent.change(screen.getByLabelText('What to name'), { target: { value: 'switch' } });
    expect(screen.getByLabelText('ID prefix')).toHaveValue('lower');
  });

  it('validates an out-of-range digit count before building a live example', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/naming': { status: HTTP_STATUS.OK, body: DEFAULT_NAMING_SCHEME },
    });
    render(<App initialPath="/naming" />);
    const digits = await screen.findByLabelText('Minimum digits');
    fireEvent.change(digits, { target: { value: '1000000000' } });
    expect(
      screen.getByText('Enter valid naming settings to preview the generated ID.'),
    ).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Save naming scheme' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/6/u);
    expect(api.calls.filter((entry) => entry.method === 'PUT')).toHaveLength(0);
    fireEvent.change(digits, { target: { value: '2' } });
    expect(screen.getByText('SW01')).toBeInTheDocument();
  });

  it.each(nonManagerSessions)('keeps a $account read-only', async ({ session }) => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
      'GET /api/naming': { status: HTTP_STATUS.OK, body: DEFAULT_NAMING_SCHEME },
    });
    render(<App initialPath="/naming" />);
    await screen.findByRole('heading', { name: 'Prefixes and numbering' });
    expect(screen.queryByRole('button', { name: 'Save naming scheme' })).not.toBeInTheDocument();
    expect(
      screen.getByText(/^Only the owner, or an admin not limited to one client,/u),
    ).toBeInTheDocument();
  });

  it('keeps shared settings online-only while retaining the draft', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/naming': { status: HTTP_STATUS.OK, body: DEFAULT_NAMING_SCHEME },
    });
    render(<App initialPath="/naming" />);
    const prefix = await screen.findByLabelText('ID prefix');
    fireEvent.change(prefix, { target: { value: 'CORE' } });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fireEvent(window, new Event('offline'));
    expect(screen.getByText(/This shared setting cannot be queued/u)).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Save naming scheme' }));
    expect(api.calls.filter((entry) => entry.method === 'PUT')).toHaveLength(0);
    expect(prefix).toHaveValue('CORE');
    expect(screen.getByRole('button', { name: 'Save naming scheme' })).toBeDisabled();
    vi.restoreAllMocks();
    fireEvent(window, new Event('online'));
    expect(screen.getByRole('button', { name: 'Save naming scheme' })).toBeEnabled();
  });

  it('shows a failed settings request instead of an invented default', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/naming': {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'internal', message: 'Failed' },
      },
    });
    render(<App initialPath="/naming" />);
    expect(await screen.findByText(/Could not load the naming scheme/u)).toBeInTheDocument();
    expect(screen.queryByLabelText('ID prefix')).not.toBeInTheDocument();
  });

  it('loads a TIA-606 naming preset into the draft before saving', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/naming': { status: HTTP_STATUS.OK, body: DEFAULT_NAMING_SCHEME },
      'PUT /api/naming': (body) => ({ status: HTTP_STATUS.OK, body }),
    });
    render(<App initialPath="/naming" />);
    await screen.findByLabelText('Start from preset');
    fireEvent.change(screen.getByLabelText('Start from preset'), {
      target: { value: 'tia-606-class-2' },
    });
    expect(screen.getByLabelText('Separator')).toHaveValue('-');
    expect(screen.getByLabelText('Minimum digits')).toHaveValue('3');
    expect(screen.getByText('SW-001')).toBeInTheDocument();
    // Choosing a preset updates the draft without saving until submitted.
    expect(api.calls.filter((entry) => entry.method === 'PUT')).toHaveLength(0);
    fireEvent.submit(screen.getByRole('form', { name: 'Save naming scheme' }));
    await waitFor(() => {
      expect(api.calls).toContainEqual(
        expect.objectContaining({
          method: 'PUT',
          path: '/api/naming',
          body: expect.objectContaining({
            separator: '-',
            pad: 3,
            enforced: true,
            prefixes: expect.objectContaining({ property: 'BLDG', room: 'TS', drop: 'HL' }),
          }),
        }),
      );
    });
  });
});
