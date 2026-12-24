// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { REPORT_SECTION_LABELS } from '../../shared/report-settings.ts';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import {
  emptyReportSettings,
  nonManagerSessions,
  signedInEmptyRoutes,
} from '../test-utils/fixtures.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const LOGO_AT = '2026-09-15T10:00:00.000Z';

describe('ReportSettingsPage', () => {
  it('saves the words and the section defaults, and says so', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/report-settings': { status: HTTP_STATUS.OK, body: emptyReportSettings },
      'PUT /api/report-settings': (body) => ({
        status: HTTP_STATUS.OK,
        body: { ...emptyReportSettings, ...(body as object) },
      }),
    });
    render(<App initialPath="/report-settings" />);
    fireEvent.change(await screen.findByLabelText('Company name'), {
      target: { value: 'Acme Networks' },
    });
    fireEvent.change(screen.getByLabelText('Footer line'), { target: { value: 'Confidential' } });
    fireEvent.click(screen.getByLabelText(REPORT_SECTION_LABELS.notes));
    fireEvent.submit(screen.getByRole('form', { name: 'Save report settings' }));
    await waitFor(() => {
      const put = api.calls.find((entry) => entry.method === 'PUT');
      expect(put?.body).toMatchObject({
        company: 'Acme Networks',
        cover: '',
        footer: 'Confidential',
        sections: { notes: false, photos: true },
      });
    });
    expect(await screen.findByText(/Report settings saved/u)).toBeInTheDocument();
  });

  it('refuses a company name that is too long before sending it', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/report-settings': { status: HTTP_STATUS.OK, body: emptyReportSettings },
    });
    render(<App initialPath="/report-settings" />);
    fireEvent.change(await screen.findByLabelText('Company name'), {
      target: { value: 'x'.repeat(121) },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Save report settings' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/120/u);
    expect(api.calls.filter((entry) => entry.method === 'PUT')).toHaveLength(0);
  });

  it('uploads and removes the logo', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/report-settings': {
        status: HTTP_STATUS.OK,
        body: { ...emptyReportSettings, logoUpdatedAt: LOGO_AT },
      },
      'PUT /api/report-settings/logo': {
        status: HTTP_STATUS.OK,
        body: { ...emptyReportSettings, logoUpdatedAt: LOGO_AT },
      },
      'DELETE /api/report-settings/logo': { status: HTTP_STATUS.OK, body: emptyReportSettings },
    });
    render(<App initialPath="/report-settings" />);
    const logo = await screen.findByRole('img', { name: 'The report logo' });
    expect(logo).toHaveAttribute(
      'src',
      `/api/report-settings/logo?v=${encodeURIComponent(LOGO_AT)}`,
    );
    const input = screen.getByLabelText('Replace the logo');
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array([1, 2, 3])], 'logo.png', { type: 'image/png' })] },
    });
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'PUT',
        path: '/api/report-settings/logo',
        body: undefined,
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove the logo' }));
    await waitFor(() => {
      expect(api.calls).toContainEqual({
        method: 'DELETE',
        path: '/api/report-settings/logo',
        body: undefined,
      });
    });
  });

  it.each(nonManagerSessions)('keeps a $account read-only', async ({ session }) => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: session },
      'GET /api/report-settings': {
        status: HTTP_STATUS.OK,
        body: { ...emptyReportSettings, company: 'Acme Networks' },
      },
    });
    render(<App initialPath="/report-settings" />);
    expect(await screen.findByText('Acme Networks')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save report settings' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Choose a logo')).not.toBeInTheDocument();
    expect(
      screen.getByText(/Only the owner, or an admin not limited to one client, can change these/u),
    ).toBeInTheDocument();
  });

  it('keeps the shared settings online-only', async () => {
    const api = fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/report-settings': { status: HTTP_STATUS.OK, body: emptyReportSettings },
    });
    render(<App initialPath="/report-settings" />);
    const company = await screen.findByLabelText('Company name');
    fireEvent.change(company, { target: { value: 'Acme' } });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fireEvent(window, new Event('offline'));
    expect(screen.getByText(/This shared setting cannot be queued/u)).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Save report settings' }));
    expect(api.calls.filter((entry) => entry.method === 'PUT')).toHaveLength(0);
    expect(company).toHaveValue('Acme');
    vi.restoreAllMocks();
  });

  it('shows a failed settings request instead of an invented default', async () => {
    fakeApi({
      ...signedInEmptyRoutes(),
      'GET /api/report-settings': {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'internal', message: 'Failed' },
      },
    });
    render(<App initialPath="/report-settings" />);
    expect(await screen.findByText(/Could not load the report settings/u)).toBeInTheDocument();
    expect(screen.queryByLabelText('Company name')).not.toBeInTheDocument();
  });
});
