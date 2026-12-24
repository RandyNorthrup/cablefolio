// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { App } from '../App.tsx';
import { fakeApi, type FakeHandler } from '../test-utils/fake-api.ts';
import { expectNotOffered, fieldSession } from '../test-utils/field-seat.tsx';
import { IDS, vlans } from '../test-utils/fixtures.ts';
import { underPropertyRoutes } from '../test-utils/page-routes.ts';
import type { Vlan } from '../../shared/schemas/vlan.ts';

// The page of one VLAN: its own cells under its name, edited from there, and its
// addresses beside every port across the client that carries the tag. The
// fixture switch's port 1 is on VLAN 10, so the page finds it from the client's
// tree rather than from a second record.

/** The fixture table's first row, which the switch's port 1 carries. */
function first(): Vlan {
  const [staff] = vlans;
  if (staff === undefined) {
    throw new Error('the fixture VLAN table is empty');
  }
  return staff;
}

function routes(vlan: Vlan, session?: Record<string, unknown>): Record<string, FakeHandler> {
  return {
    ...underPropertyRoutes(session),
    [`GET /api/vlans/${vlan.id}`]: { status: HTTP_STATUS.OK, body: { vlan } },
  };
}

/** The page's header, once the VLAN is in: its name, what it is, and its cells. */
async function header(name: string): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 1, name });
  const found = heading.closest('header');
  if (found === null) {
    throw new Error(`no header around "${name}"`);
  }
  return found;
}

describe('the page of one VLAN', () => {
  it('names the VLAN, its scope and cells, and every port carrying the tag', async () => {
    const vlan: Vlan = { ...first(), notes: 'Trunked to the closet' };
    fakeApi(routes(vlan));
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    // Titled by its name, with its tag as the kind of thing it is (and again
    // in the words of the Edit button).
    const details = await header('Staff');
    expect(within(details).getByText('VLAN 10', { ignore: 'button *' })).toBeInTheDocument();
    // The property's name comes with the client's tree, a moment later.
    expect(await within(details).findByText('Clinic')).toBe(
      within(details).getByText('Scope').nextElementSibling,
    );
    expect(within(details).getByText('Subnet').nextElementSibling).toHaveTextContent(
      '10.0.10.0/24',
    );
    expect(within(details).getByText('Purpose').nextElementSibling).toHaveTextContent(
      'Desks and printers',
    );
    expect(within(details).getByText('Notes').nextElementSibling).toHaveTextContent(
      'Trunked to the closet',
    );
    // A cell nobody has filled in is not drawn.
    expect(within(details).queryByText('DHCP range')).not.toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Ports on this VLAN' });
    const rows = within(table).getAllByRole('row');
    expect(rows[0]?.textContent).toBe('DeviceWhereHowRoomProperty');
    expect(rows[1]?.textContent).toContain('port 1');
    expect(rows[1]?.textContent).toContain('Native');
    expect(within(table).getByRole('link', { name: 'Core switch' })).toHaveAttribute(
      'href',
      `/items/${IDS.switchItem}`,
    );
  });

  it('sets its addresses beside the ports that carry it', async () => {
    const vlan = first();
    fakeApi(routes(vlan));
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    const addresses = await screen.findByRole('region', { name: 'Addresses' });
    const ports = await screen.findByRole('region', { name: /^Ports on this VLAN/u });
    // One row holds the two and nothing else, the addresses first.
    const row = addresses.parentElement;
    expect(row?.className).toContain('abreast-row');
    expect([...(row?.children ?? [])]).toEqual([addresses, ports]);
  });

  it('is edited from its header, and wears the new name once saved', async () => {
    let vlan = first();
    const api = fakeApi({
      ...routes(vlan),
      [`GET /api/vlans/${vlan.id}`]: () => ({ status: HTTP_STATUS.OK, body: { vlan } }),
      [`PATCH /api/vlans/${vlan.id}`]: (body: unknown) => {
        vlan = { ...vlan, ...(body as Partial<Vlan>) };
        return { status: HTTP_STATUS.OK, body: { vlan } };
      },
    });
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    fireEvent.click(within(await header('Staff')).getByRole('button', { name: 'Edit VLAN 10' }));
    const sheet = screen.getByRole('dialog', { name: 'Edit VLAN 10' });
    const name = within(sheet).getByLabelText('Name');
    expect(name).toHaveValue('Staff');
    fireEvent.change(name, { target: { value: 'Front desk' } });
    fireEvent.submit(within(sheet).getByRole('form', { name: 'Save VLAN' }));
    expect(await header('Front desk')).toBeInTheDocument();
    expect(api.calls.find((call) => call.method === 'PATCH')).toMatchObject({
      path: `/api/vlans/${vlan.id}`,
      body: { tag: 10, name: 'Front desk', subnet: '10.0.10.0/24' },
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit VLAN 10' })).not.toBeInTheDocument();
    });
  });

  it('offers a field seat no edit of it', async () => {
    const vlan = first();
    fakeApi(routes(vlan, fieldSession));
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    expect(await header('Staff')).toBeInTheDocument();
    expectNotOffered(['Edit VLAN 10', 'Reserve an address']);
  });

  it('lists only its own property’s ports when the VLAN belongs to one property', async () => {
    // The client's tree has the tag on the Clinic's switch; this VLAN 10 is another property's.
    const vlan: Vlan = { ...first(), propertyId: 'dddd1111-1111-4111-8111-111111111111' };
    fakeApi(routes(vlan));
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    await header('Staff');
    expect(await screen.findByText(/No port carries this tag yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Ports on this VLAN' })).not.toBeInTheDocument();
  });

  it('goes back to the network of the property it is on', async () => {
    const vlan = first();
    fakeApi(routes(vlan));
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    await header('Staff');
    const back = await screen.findByRole('link', { name: 'Back to Clinic' });
    expect(back).toHaveAttribute('href', `/properties/${IDS.property}/network`);
    fireEvent.click(back);
    expect(await screen.findByRole('heading', { level: 1, name: 'Clinic' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Network' })).toHaveAttribute('aria-current', 'page');
  });

  it('goes back to the client’s network when it is the client’s own, on every property', async () => {
    const vlan: Vlan = { ...first(), propertyId: null };
    fakeApi(routes(vlan));
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    const details = await header('Staff');
    expect(within(details).getByText('Scope').nextElementSibling).toHaveTextContent('Client-wide');
    expect(await screen.findByRole('link', { name: 'Back to Acme Dental' })).toHaveAttribute(
      'href',
      `/clients/${IDS.client}/network`,
    );
  });

  it('says so when no port carries the tag yet', async () => {
    const vlan: Vlan = { ...first(), id: IDS.vlanCameras, tag: 99, name: 'Spare' };
    fakeApi(routes(vlan));
    render(<App initialPath={`/vlans/${vlan.id}`} />);
    expect(await screen.findByText(/No port carries this tag yet/u)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Ports on this VLAN' })).toBeNull();
  });
});
