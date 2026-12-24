// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, client, clientPath, IDS, vlans } from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import { expectCardPerRowOnPhone, expectGlyphActions } from '../test-utils/stacked-table.ts';
import type { Wlan } from '../../shared/schemas/wlan.ts';

// The "WLANs" section of a client page: the table by SSID with the VLAN it
// lands on named, add through the section's sheet, edit and remove per row.

const AT = '2026-09-15T00:00:00.000Z';

const guest: Wlan = {
  id: '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c',
  clientId: IDS.client,
  ssid: 'Acme-Guest',
  band: '5 GHz',
  security: 'WPA3 Personal',
  vlanId: IDS.vlanStaff,
  hidden: false,
  notes: '',
  sortOrder: 0,
  createdAt: AT,
  updatedAt: AT,
};

const PAGE = `/api/clients/${IDS.client}`;

function clientRoutes(table: readonly Wlan[]): Record<string, FakeHandler> {
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET ${PAGE}`]: {
      status: HTTP_STATUS.OK,
      body: { client, properties: [], path: clientPath },
    },
    [`GET ${PAGE}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans } },
    [`GET ${PAGE}/wlans`]: { status: HTTP_STATUS.OK, body: { wlans: table } },
    [`GET ${PAGE}/articles`]: { status: HTTP_STATUS.OK, body: { articles: [] } },
    [`GET ${PAGE}/records`]: { status: HTTP_STATUS.OK, body: { records: [] } },
    [`GET ${PAGE}/contacts`]: { status: HTTP_STATUS.OK, body: { contacts: [] } },
  };
}

async function wlanTable(): Promise<HTMLElement> {
  return await screen.findByRole('table', { name: 'WLANs' });
}

describe('the WLAN table on a client page', () => {
  it('lists each network with the VLAN it lands on, named', async () => {
    fakeApi(clientRoutes([guest, { ...guest, id: IDS.vlanCameras, ssid: 'Acme', hidden: true }]));
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    const rows = within(await wlanTable()).getAllByRole('row');
    expect(rows.map((row) => row.textContent)).toEqual([
      'SSIDBandSecurityVLANHiddenActions',
      'Acme-Guest5 GHzWPA3 Personal10 · Staff',
      'Acme5 GHzWPA3 Personal10 · StaffHidden',
    ]);
    // An SSID is kept whole rather than broken at its hyphen; the table
    // scrolls.
    const table = await wlanTable();
    expect(within(table).getByRole('cell', { name: 'Acme-Guest' }).className).toContain('ssid');
    expectGlyphActions(table, ['Edit Acme-Guest', 'Remove Acme-Guest']);
    expectCardPerRowOnPhone(table);
  });

  it('says so when the client has none', async () => {
    fakeApi(clientRoutes([]));
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    expect(await screen.findByText(/No WLANs yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'WLANs' })).toBeNull();
  });

  it('adds a WLAN through the section, offering the client’s VLANs', async () => {
    const api = fakeApi({
      ...clientRoutes([]),
      [`POST ${PAGE}/wlans`]: { status: HTTP_STATUS.CREATED, body: { wlan: guest } },
    });
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add WLAN' }));
    const form = screen.getByRole('form', { name: 'Add WLAN' });
    // A blank SSID is refused before anything is sent.
    fireEvent.submit(form);
    expect(await within(form).findByText('Required')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);

    fireEvent.change(within(form).getByLabelText('SSID'), { target: { value: 'Acme-Guest' } });
    fireEvent.change(within(form).getByLabelText('Band'), { target: { value: '5 GHz' } });
    fireEvent.change(within(form).getByLabelText('VLAN'), { target: { value: IDS.vlanStaff } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        ssid: 'Acme-Guest',
        band: '5 GHz',
        security: '',
        vlanId: IDS.vlanStaff,
        hidden: false,
        notes: '',
      });
    });
  });

  it('removes a row after a confirm that says what loses it', async () => {
    const api = fakeApi({
      ...clientRoutes([guest]),
      [`DELETE /api/wlans/${guest.id}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/clients/${IDS.client}/network`} />);
    fireEvent.click(within(await wlanTable()).getByRole('button', { name: 'Remove Acme-Guest' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove Acme-Guest?' });
    expect(dialog).toHaveTextContent('every access point that broadcasts it');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });
});
