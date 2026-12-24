// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { baseRoutes, IDS, property, propertyPath, vlans } from '../test-utils/fixtures.ts';
import { emptyNotesRoutes } from '../test-utils/notes.ts';
import { expectCardPerRowOnPhone } from '../test-utils/stacked-table.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';

// The "VLANs and subnets" section of a property page: the table by tag, the
// scope each row has (the client's own, or this property's), add through the
// section's sheet, edit and remove per row.

afterEach(() => {
  vi.unstubAllGlobals();
});

const [staff] = vlans;

const PAGE = `/api/properties/${IDS.property}`;

function propertyRoutes(table: readonly Vlan[]): Record<string, FakeHandler> {
  const page = { status: HTTP_STATUS.OK, body: { property, rooms: [], path: propertyPath } };
  return {
    ...baseRoutes(),
    ...emptyNotesRoutes(),
    [`GET ${PAGE}`]: page,
    [`GET ${PAGE}/vlans`]: { status: HTTP_STATUS.OK, body: { vlans: table } },
  };
}

/** The section's table, once the page has drawn it. */
async function vlanTable(): Promise<HTMLElement> {
  return await screen.findByRole('table', { name: 'VLANs' });
}

describe('the VLAN table on a property page', () => {
  it('lists every row by tag, with its subnet, gateway, and purpose', async () => {
    fakeApi(propertyRoutes(vlans));
    render(<App initialPath={`/properties/${IDS.property}/network`} />);
    const rows = within(await vlanTable()).getAllByRole('row');
    // The header, then the two rows, lowest tag first.
    expect(rows.map((row) => row.textContent)).toEqual([
      'TagNameScopeSubnetGatewayDHCP rangePurposeActions',
      '10StaffThis property10.0.10.0/2410.0.10.1Desks and printers',
      '20CamerasThis property',
    ]);
    // The row's actions are glyphs, named for the reader.
    const table = await vlanTable();
    for (const name of ['Edit VLAN 10', 'Remove VLAN 10']) {
      expect(within(table).getByRole('button', { name })).toHaveTextContent('');
    }
    expectCardPerRowOnPhone(table);
  });

  it('says so when the property has none, in one line, offering the action once', async () => {
    fakeApi(propertyRoutes([]));
    render(<App initialPath={`/properties/${IDS.property}/network`} />);
    const empty = await screen.findByText(/No VLANs yet/u);
    expect(empty).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'VLANs' })).toBeNull();
    // One line that says what to do — not a paragraph about why it matters.
    expect(empty.textContent).toBe('No VLANs yet — add one per VLAN this client carries.');
    // And the action is the section's own button, offered once, not repeated
    // inside the empty block.
    const section = empty.closest('section');
    if (section === null) {
      throw new Error('the empty state is not inside a section');
    }
    expect(within(section).getAllByRole('button', { name: 'Add VLAN' })).toHaveLength(1);
  });

  it('adds a VLAN through the section, refusing a tag and a subnet it cannot store', async () => {
    const api = fakeApi({
      ...propertyRoutes([]),
      [`POST ${PAGE}/vlans`]: { status: HTTP_STATUS.CREATED, body: { vlan: staff } },
    });
    render(<App initialPath={`/properties/${IDS.property}/network`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add VLAN' }));
    const form = screen.getByRole('form', { name: 'Add VLAN' });
    // A blank tag and a blank name are refused before anything is sent.
    fireEvent.submit(form);
    expect(await within(form).findByText(/A VLAN tag is 1–4094/u)).toBeInTheDocument();
    expect(within(form).getByText('Required')).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);

    fireEvent.change(within(form).getByLabelText('Tag'), { target: { value: '10' } });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Staff' } });
    fireEvent.change(within(form).getByLabelText('Subnet'), { target: { value: '10.0.10.0' } });
    fireEvent.submit(form);
    expect(
      await within(form).findByText(/A subnet is an address and a prefix/u),
    ).toBeInTheDocument();

    fireEvent.change(within(form).getByLabelText('Subnet'), {
      target: { value: '10.0.10.0/24' },
    });
    fireEvent.change(within(form).getByLabelText('Gateway'), { target: { value: '10.0.10.1' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'POST')?.body).toEqual({
        id: expect.any(String),
        tag: 10,
        name: 'Staff',
        subnet: '10.0.10.0/24',
        gateway: '10.0.10.1',
        subnet6: '',
        gateway6: '',
        dhcpStart: '',
        dhcpEnd: '',
        purpose: '',
        notes: '',
      });
    });
  });

  it('edits a row from the table, sending only what the form holds', async () => {
    const api = fakeApi({
      ...propertyRoutes(vlans),
      [`PATCH /api/vlans/${IDS.vlanStaff}`]: {
        status: HTTP_STATUS.OK,
        body: { vlan: { ...staff, purpose: 'Desks' } },
      },
    });
    render(<App initialPath={`/properties/${IDS.property}/network`} />);
    fireEvent.click(within(await vlanTable()).getByRole('button', { name: 'Edit VLAN 10' }));
    const form = screen.getByRole('form', { name: 'Save VLAN' });
    expect(within(form).getByLabelText('Tag')).toHaveValue('10');
    expect(within(form).getByLabelText('Subnet')).toHaveValue('10.0.10.0/24');
    fireEvent.change(within(form).getByLabelText('Purpose'), { target: { value: 'Desks' } });
    fireEvent.submit(form);
    await waitFor(() => {
      expect(api.calls.find((call) => call.method === 'PATCH')?.body).toEqual({
        tag: 10,
        name: 'Staff',
        subnet: '10.0.10.0/24',
        gateway: '10.0.10.1',
        subnet6: '',
        gateway6: '',
        dhcpStart: '',
        dhcpEnd: '',
        purpose: 'Desks',
        notes: '',
      });
    });
  });

  it('shows a client-wide row as such, and says so before removing it', async () => {
    if (staff === undefined) {
      throw new Error('the fixture VLAN table is empty');
    }
    const shared: Vlan = {
      ...staff,
      id: IDS.vlanCameras,
      propertyId: null,
      tag: 40,
      name: 'Voice',
    };
    fakeApi(propertyRoutes([shared]));
    render(<App initialPath={`/properties/${IDS.property}/network`} />);
    const rows = within(await vlanTable()).getAllByRole('row');
    expect(rows[1]?.textContent).toContain('Client-wide');
    fireEvent.click(within(await vlanTable()).getByRole('button', { name: 'Remove VLAN 40' }));
    expect(screen.getByRole('dialog', { name: 'Remove VLAN 40?' })).toHaveTextContent(
      'on any of its properties',
    );
  });

  it('opens the page of what is on a VLAN from its tag', async () => {
    fakeApi(propertyRoutes(vlans));
    render(<App initialPath={`/properties/${IDS.property}/network`} />);
    const link = within(await vlanTable()).getByRole('link', { name: '10' });
    expect(link).toHaveAttribute('href', `/vlans/${IDS.vlanStaff}`);
  });

  it('removes a row after a confirm that names it', async () => {
    const api = fakeApi({
      ...propertyRoutes(vlans),
      [`DELETE /api/vlans/${IDS.vlanCameras}`]: { status: HTTP_STATUS.NO_CONTENT },
    });
    render(<App initialPath={`/properties/${IDS.property}/network`} />);
    fireEvent.click(within(await vlanTable()).getByRole('button', { name: 'Remove VLAN 20' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove VLAN 20?' });
    expect(dialog).toHaveTextContent('20 · Cameras');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    });
  });
});
