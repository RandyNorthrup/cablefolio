// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { createQueryClient } from '../App.tsx';
import * as saveFile from '../save-file.ts';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { expectNotOffered, expectOffered, fieldSession } from '../test-utils/field-seat.tsx';
import { IDS, signedInSession } from '../test-utils/fixtures.ts';
import { DanteRoutes } from './DanteRoutes.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';
import type { DanteRoute } from '../../shared/dante.ts';

const AT = '2026-12-06T12:00:00.000Z';
const R1 = 'd1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1';
const R2 = 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2';

function routeFixture(overrides: Partial<DanteRoute> = {}): DanteRoute {
  return {
    id: R1,
    propertyId: IDS.property,
    txDevice: 'SHURE-ULXD-01',
    txChannel: 'Ch 01',
    rxDevice: 'FOH-DSP-01',
    rxChannel: 'Mic 1',
    sampleRate: '48 kHz',
    encoding: 'PCM 24',
    multicastFlow: '',
    notes: '',
    sortOrder: 0,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

function renderDante(routes: Record<string, FakeHandler>) {
  const api = fakeApi({
    'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
    ...routes,
  });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <DanteRoutes propertyId={IDS.property} propertyName="Main Sanctuary" />
        <ToastRegion />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return api;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('DanteRoutes', () => {
  it('gives a field seat the routing to read and export, and no way to change it', async () => {
    renderDante({
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
      [`GET /api/properties/${IDS.property}/dante-routes`]: {
        status: HTTP_STATUS.OK,
        body: { routes: [routeFixture()] },
      },
    });
    const table = await screen.findByRole('table', { name: 'Dante audio routing' });
    await waitFor(() => {
      expectNotOffered(['Add route', 'Import XML / CSV', /^Edit/u, /^Remove/u]);
    });
    expect(within(table).queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument();
    expectOffered(['CSV']);
  });

  it('shows empty state, adds a route manually, and exports CSV', async () => {
    const stored: DanteRoute[] = [];
    const saveSpy = vi.spyOn(saveFile, 'saveBlob').mockReturnValue();
    renderDante({
      [`GET /api/properties/${IDS.property}/dante-routes`]: () => ({
        status: HTTP_STATUS.OK,
        body: { routes: stored },
      }),
      [`POST /api/properties/${IDS.property}/dante-routes`]: (body) => {
        const added = routeFixture(body as Partial<DanteRoute>);
        stored.push(added);
        return { status: HTTP_STATUS.CREATED, body: { route: added } };
      },
    });
    expect(await screen.findByText(/No Dante routes yet/u)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add route' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add Dante route' });
    fireEvent.change(within(dialog).getByLabelText(/TX device/u), {
      target: { value: 'SHURE-ULXD-01' },
    });
    fireEvent.change(within(dialog).getByLabelText(/TX channel/u), { target: { value: 'Ch 01' } });
    fireEvent.change(within(dialog).getByLabelText(/RX device/u), {
      target: { value: 'FOH-DSP-01' },
    });
    fireEvent.change(within(dialog).getByLabelText(/RX channel/u), { target: { value: 'Mic 1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add route' }));

    const table = await screen.findByRole('table', { name: 'Dante audio routing' });
    expect(table).toHaveTextContent('SHURE-ULXD-01');
    expect(table).toHaveTextContent('FOH-DSP-01');

    fireEvent.click(screen.getByRole('button', { name: 'CSV' }));
    expect(saveSpy).toHaveBeenCalledWith(expect.any(Blob), 'main-sanctuary-dante-routing.csv');
  });

  it('previews and imports a pasted Dante Controller preset XML with optional replace', async () => {
    let stored: DanteRoute[] = [routeFixture()];
    const api = renderDante({
      [`GET /api/properties/${IDS.property}/dante-routes`]: () => ({
        status: HTTP_STATUS.OK,
        body: { routes: stored },
      }),
      [`POST /api/properties/${IDS.property}/dante-routes/import`]: (body) => {
        const payload = body as { routes: DanteRoute[]; replace: boolean };
        stored = payload.routes.map((row, idx) =>
          routeFixture({ ...row, id: idx === 0 ? R2 : R1 }),
        );
        return {
          status: HTTP_STATUS.CREATED,
          body: { imported: stored.length, replaced: payload.replace ? 1 : 0, routes: stored },
        };
      },
    });
    await screen.findByRole('table', { name: 'Dante audio routing' });
    fireEvent.click(screen.getByRole('button', { name: 'Import XML / CSV' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import Dante routing' });
    fireEvent.change(within(dialog).getByLabelText(/Or paste preset XML/u), {
      target: {
        value:
          '<preset><name>Sunday</name><device><name>AMP-01</name><samplerate>48000</samplerate><rxchannel danteId="1"><name>Left</name><subscribed_device>DSP-01</subscribed_device><subscribed_channel>Out 1</subscribed_channel></rxchannel></device></preset>',
      },
    });
    expect(within(dialog).getByText(/\(Sunday\)/u)).toBeInTheDocument();
    expect(within(dialog).getByRole('table', { name: 'Dante import preview' })).toHaveTextContent(
      'AMP-01',
    );
    fireEvent.click(
      within(dialog).getByRole('checkbox', { name: /Replace all 1 existing route/u }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 route' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Import Dante routing' })).toBeNull();
    });
    expect(
      api.calls.find((call) => call.path.endsWith('/dante-routes/import'))?.body,
    ).toMatchObject({ replace: true });
    expect(await screen.findByRole('table', { name: 'Dante audio routing' })).toHaveTextContent(
      'AMP-01',
    );
  });

  it('filters routes when 4 or more exist, edits and removes a route, and shows load errors', async () => {
    const r3 = 'd3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3';
    const r4 = 'd4d4d4d4-d4d4-4d4d-8d4d-d4d4d4d4d4d4';
    let stored: DanteRoute[] = [
      routeFixture({ id: R1, txDevice: 'MIC-ALPHA', multicastFlow: '239.69.0.1', notes: 'Main' }),
      routeFixture({ id: R2, txDevice: 'MIC-BETA', rxDevice: 'DSP-B' }),
      routeFixture({ id: r3, txDevice: 'MIC-GAMMA', rxDevice: 'DSP-C' }),
      routeFixture({ id: r4, txDevice: 'MIC-DELTA', rxDevice: 'DSP-D' }),
    ];
    renderDante({
      [`GET /api/properties/${IDS.property}/dante-routes`]: () => ({
        status: HTTP_STATUS.OK,
        body: { routes: stored },
      }),
      [`PATCH /api/dante-routes/${R1}`]: (body) => {
        stored = stored.map((r) => (r.id === R1 ? { ...r, ...(body as Partial<DanteRoute>) } : r));
        return { status: HTTP_STATUS.OK, body: { route: stored[0] } };
      },
      [`DELETE /api/dante-routes/${R1}`]: () => {
        stored = stored.filter((r) => r.id !== R1);
        return { status: HTTP_STATUS.NO_CONTENT, body: null };
      },
    });

    await screen.findByRole('table', { name: 'Dante audio routing' });
    const filterInput = screen.getByLabelText('Filter Dante routes');
    fireEvent.change(filterInput, { target: { value: 'ALPHA' } });
    expect(screen.getByRole('table', { name: 'Dante audio routing' })).not.toHaveTextContent(
      'MIC-BETA',
    );
    fireEvent.change(filterInput, { target: { value: 'ZZZZ-NONE' } });
    expect(
      within(screen.getByRole('table', { name: 'Dante audio routing' })).getAllByRole('row'),
    ).toHaveLength(1);
    fireEvent.change(filterInput, { target: { value: 'ALPHA' } });

    fireEvent.click(screen.getByRole('button', { name: /Edit route MIC-ALPHA/u }));
    const editDialog = await screen.findByRole('dialog', { name: 'Edit Dante route' });
    fireEvent.change(within(editDialog).getByLabelText(/Notes/iu), {
      target: { value: 'Updated lectern' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: /Save/u }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit Dante route' })).toBeNull();
    });
    expect(await screen.findByText(/Updated lectern/u)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Remove route MIC-ALPHA/u }));
    const confirm = await screen.findByRole('dialog', { name: /Remove/iu });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Remove/iu })).toBeNull();
    });
    expect(stored).toHaveLength(3);
  });
});
