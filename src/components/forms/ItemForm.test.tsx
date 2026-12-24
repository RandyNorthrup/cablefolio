// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeItemMutation, switchItem, vlans } from '../../test-utils/fixtures.ts';
import { Sheet } from '../Sheet.tsx';
vi.mock('../../api/custom-types.ts', () => ({
  useCustomTypes: () => ({ isPending: false, isError: false, data: { types: [] } }),
}));
import { ItemForm } from './ItemForm.tsx';
import type { ItemPreset } from '../../../shared/schemas/item-preset.ts';
import type { Vlan } from '../../../shared/schemas/vlan.ts';

// A sheet pushes a history entry; let it be popped before the next test.
afterEach(async () => {
  cleanup();
  await waitFor(() => {
    if (history.state !== null) {
      throw new Error('a sheet entry is still on the history stack');
    }
  });
});

describe('ItemForm in a sheet', () => {
  it('tells the sheet about edits, so closing asks first, and not once they are undone', () => {
    const onClose = vi.fn();
    render(
      <Sheet title="Add device" onClose={onClose} initialFocus="first-field">
        <ItemForm inRack mutation={fakeItemMutation()} submitLabel="Add device" onSaved={vi.fn()} />
      </Sheet>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Core' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert')).toHaveTextContent('You have unsaved changes.');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Typing the value back leaves nothing to lose.
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

const AT = '2026-09-06T00:00:00.000Z';

/** A saved access-point model, as the picker offers it. */
const apPreset: ItemPreset = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'UniFi U6-Pro',
  type: 'access_point',
  make: 'Ubiquiti',
  model: 'U6-Pro',
  units: 2,
  // A preset is a model, never a site: migration 0058 left no SSIDs on one,
  // and the WLANs a device broadcasts are chosen from its client's table.
  details: { mountLocation: 'Ceiling' },
  extras: [{ key: 'Warranty', value: '5 years' }],
  pictureUpdatedAt: null,
  saleEnds: null,
  supportEnds: null,
  createdBy: null,
  username: 'randy',
  displayName: '',
  createdAt: AT,
  updatedAt: AT,
};

describe('ItemForm presets', () => {
  it('fills the model in from a preset while adding, leaving what is typed alone', () => {
    const mutation = fakeItemMutation();
    render(
      <ItemForm
        inRack
        presets={[apPreset]}
        mutation={mutation}
        submitLabel="Add device"
        onSaved={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'AP-7' } });
    fireEvent.change(screen.getByLabelText('Serial number'), { target: { value: 'SN-1' } });
    fireEvent.change(screen.getByLabelText('Start from preset'), {
      target: { value: apPreset.id },
    });

    expect(screen.getByLabelText('Type')).toHaveValue('access_point');
    expect(screen.getByLabelText('Make')).toHaveValue('Ubiquiti');
    expect(screen.getByLabelText('Model')).toHaveValue('U6-Pro');
    expect(screen.getByLabelText('Height (U)')).toHaveValue('2');
    expect(screen.getByLabelText('Mount location')).toHaveValue('Ceiling');
    // The device's own identity is untouched, and everything stays editable.
    expect(screen.getByLabelText('Name')).toHaveValue('AP-7');
    expect(screen.getByLabelText('Serial number')).toHaveValue('SN-1');
    fireEvent.change(screen.getByLabelText('Mount location'), { target: { value: 'Wall' } });

    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls[0]).toMatchObject({
      type: 'access_point',
      name: 'AP-7',
      serial: 'SN-1',
      make: 'Ubiquiti',
      model: 'U6-Pro',
      units: 2,
      details: { mountLocation: 'Wall' },
      extras: [{ key: 'Warranty', value: '5 years' }],
    });
  });

  it('offers no preset while editing a device, and none when there are none saved', () => {
    const { unmount } = render(
      <ItemForm
        inRack
        item={switchItem}
        presets={[apPreset]}
        mutation={fakeItemMutation()}
        submitLabel="Save device"
        onSaved={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Start from preset')).not.toBeInTheDocument();
    unmount();

    render(
      <ItemForm inRack mutation={fakeItemMutation()} submitLabel="Add device" onSaved={vi.fn()} />,
    );
    expect(screen.queryByLabelText('Start from preset')).not.toBeInTheDocument();
  });
});

/** A router form with one WAN card open: the card's fields and its mutation. */
function routerWithOneWan(list?: readonly Vlan[]) {
  const mutation = fakeItemMutation();
  render(
    <ItemForm inRack vlans={list} mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />,
  );
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'router' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add WAN' }));
  const card = within(screen.getByRole('group', { name: 'WAN 1 · WAN 1' }));
  return { mutation, tag: card.getByLabelText('VLAN tag'), isp: card.getByLabelText('ISP') };
}

describe('ItemForm editors', () => {
  it('suggests the maker under the MAC field once three octets are in', () => {
    const mutation = fakeItemMutation();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />);
    const mac = screen.getByLabelText('MAC address');
    expect(mac).toHaveAccessibleDescription(
      'Six pairs of hex digits; scanning a label fills it in',
    );

    fireEvent.change(mac, { target: { value: '00:15:6D' } });
    expect(mac).toHaveAccessibleDescription('Looks like Ubiquiti');
    fireEvent.change(mac, { target: { value: '00:15:6d:aa:bb:cc' } });
    expect(mac).toHaveAccessibleDescription('Looks like Ubiquiti');

    // An address no maker owns says nothing, and the hint never fills Make in.
    fireEvent.change(mac, { target: { value: '02:15:6d:aa:bb:cc' } });
    expect(mac).toHaveAccessibleDescription(
      'Six pairs of hex digits; scanning a label fills it in',
    );
    expect(screen.getByLabelText('Make')).toHaveValue('');
  });

  it('adds, edits, and removes extras and submits typed values', () => {
    const mutation = fakeItemMutation();
    const onSaved = vi.fn();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Core' } });
    // Ports are managed on the device's own screen, not in the form.
    expect(screen.queryByLabelText('Port 1 label')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    fireEvent.change(screen.getByLabelText('Extra field 1 name'), {
      target: { value: 'Rack unit' },
    });
    fireEvent.change(screen.getByLabelText('Extra field 1 value'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove extra field 2' }));

    fireEvent.change(screen.getByLabelText('Port count'), { target: { value: '8' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));

    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(mutation.calls[0]).toMatchObject({
      type: 'switch',
      name: 'Core',
      details: {
        portCount: 8,
        poe: false,
        managed: false,
      },
      extras: [{ key: 'Rack unit', value: '12' }],
    });
  });

  it('adds and removes other MACs, tidies each as it is left, and refuses the main one again', () => {
    const mutation = fakeItemMutation();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />);
    expect(screen.getByText(/No other MACs/u)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('MAC address'), {
      target: { value: 'aa:bb:cc:00:00:01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add MAC' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add MAC' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add MAC' }));
    expect(screen.queryByText(/No other MACs/u)).not.toBeInTheDocument();
    const second = screen.getByLabelText('Other MAC 1');
    fireEvent.change(second, { target: { value: 'AA-BB-CC-00-00-02' } });
    fireEvent.blur(second);
    expect(second).toHaveValue('aa:bb:cc:00:00:02');
    fireEvent.change(screen.getByLabelText('Other MAC 1 port'), { target: { value: 'NIC 2' } });
    // The same port as the main MAC is refused on the field, nothing sent.
    fireEvent.change(screen.getByLabelText('Other MAC 2'), {
      target: { value: 'AABBCC000001' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove other MAC 3' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls).toHaveLength(0);
    expect(
      screen
        .getAllByRole('alert')
        .some((alert) => alert.textContent.includes('aa:bb:cc:00:00:01 is already the main MAC')),
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Remove other MAC 2' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls[0]).toMatchObject({
      macAddress: 'aa:bb:cc:00:00:01',
      extraMacs: [{ mac: 'aa:bb:cc:00:00:02', label: 'NIC 2' }],
    });
  });

  it('defaults a switch to the smallest port count and never offers "Not set"', () => {
    render(
      <ItemForm inRack mutation={fakeItemMutation()} submitLabel="Add device" onSaved={vi.fn()} />,
    );
    const portCount = screen.getByLabelText('Port count');
    // A switch always has ports: the lowest count is the default.
    expect(portCount).toHaveValue('4');
    expect(within(portCount).queryByRole('option', { name: 'Not set' })).not.toBeInTheDocument();
  });

  it('offers the usual patch panel sizes in one tap, with a typeable stepper for the rest', () => {
    const mutation = fakeItemMutation();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'patch_panel' } });
    fireEvent.click(screen.getByRole('button', { name: '24' }));
    expect(screen.getByLabelText('Port count')).toHaveValue('24');
    fireEvent.click(screen.getByRole('button', { name: 'Increase Port count' }));
    expect(screen.getByLabelText('Port count')).toHaveValue('25');
    fireEvent.change(screen.getByLabelText('Port count'), { target: { value: '2000' } });
    fireEvent.blur(screen.getByLabelText('Port count'));
    expect(screen.getByLabelText('Port count')).toHaveValue('999');
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Port count' }));
    expect(screen.getByLabelText('Port count')).toHaveValue('998');
    // From empty, + starts at the bottom of the range and − at the top.
    fireEvent.change(screen.getByLabelText('Port count'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Increase Port count' }));
    expect(screen.getByLabelText('Port count')).toHaveValue('1');
    fireEvent.change(screen.getByLabelText('Port count'), { target: { value: 'abc' } });
    fireEvent.blur(screen.getByLabelText('Port count'));
    expect(screen.getByLabelText('Port count')).toHaveValue('abc');
    fireEvent.change(screen.getByLabelText('Port count'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Port count' }));
    expect(screen.getByLabelText('Port count')).toHaveValue('999');
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls[0]).toMatchObject({ type: 'patch_panel', details: { portCount: 999 } });
  });

  it('names the ISP from a list, asking for a name only for another carrier', () => {
    const mutation = fakeItemMutation();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'modem_ont' } });
    expect(screen.queryByLabelText('ISP name')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('ISP'), { target: { value: 'Other' } });
    fireEvent.change(screen.getByLabelText('ISP name'), { target: { value: 'Local co-op' } });
    fireEvent.change(screen.getByLabelText('ISP'), { target: { value: 'Starlink' } });
    expect(screen.queryByLabelText('ISP name')).not.toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls[0]).toMatchObject({ type: 'modem_ont', details: { isp: 'Starlink' } });
  });

  it('lets a server hold several roles at once', () => {
    const mutation = fakeItemMutation();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'server_nas' } });
    fireEvent.click(screen.getByLabelText('DHCP server'));
    fireEvent.click(screen.getByLabelText('DNS server'));
    fireEvent.click(screen.getByLabelText('DHCP server'));
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls[0]).toMatchObject({
      type: 'server_nas',
      details: { roles: ['DNS server'] },
    });
  });

  it('records several WAN links on a router, drops blank ones, and checks the VLAN tag', () => {
    const mutation = fakeItemMutation();
    const onSaved = vi.fn();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'router' } });
    expect(screen.getByText('No WAN links recorded. Add one per ISP connection.')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Add WAN' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add WAN' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add WAN' }));
    const first = screen.getByRole('group', { name: 'WAN 1 \u00B7 WAN 1' });
    fireEvent.change(within(first).getByLabelText('Label'), { target: { value: 'Fiber' } });
    fireEvent.change(within(first).getByLabelText('ISP'), { target: { value: 'Quantum' } });
    // A list editor's select wears the one field box, as every other select does.
    expect(within(first).getByLabelText('Address mode').className).toContain('input');
    fireEvent.change(within(first).getByLabelText('Address mode'), { target: { value: 'PPPoE' } });
    fireEvent.change(within(first).getByLabelText('WAN IP'), {
      target: { value: '203.0.113.10' },
    });
    fireEvent.change(within(first).getByLabelText('Account number'), {
      target: { value: '8841-2207' },
    });
    fireEvent.change(within(first).getByLabelText('Support phone'), {
      target: { value: '800-555-0199' },
    });
    fireEvent.change(within(first).getByLabelText('VLAN tag'), { target: { value: '4095' } });
    // The third card is cleared entirely: a blank link is not sent.
    const third = screen.getByRole('group', { name: 'WAN 3 \u00B7 WAN 3' });
    fireEvent.change(within(third).getByLabelText('Label'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove WAN 2' }));

    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByText('A VLAN tag is 1\u20134094')).toBeVisible();

    fireEvent.change(
      within(screen.getByRole('group', { name: 'WAN 1 \u00B7 Fiber' })).getByLabelText('VLAN tag'),
      { target: { value: '201' } },
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(mutation.calls[0]?.details).toEqual({
      wifi: false,
      wans: [
        {
          label: 'Fiber',
          isp: 'Quantum',
          mode: 'PPPoE',
          ipAddress: '203.0.113.10',
          gateway: '',
          vlan: '201',
          interfaceName: '',
          accountNumber: '8841-2207',
          supportPhone: '800-555-0199',
          circuitId: '',
        },
      ],
    });
  });

  it('offers the property’s VLAN tags on a WAN link without refusing a free one', () => {
    const card = routerWithOneWan(vlans);
    const suggestions = document.querySelector('datalist');
    expect(card.tag).toHaveAttribute('list', suggestions?.id);
    expect(
      [...(suggestions?.querySelectorAll('option') ?? [])].map(
        (option) => `${option.value}=${option.label}`,
      ),
    ).toEqual(['10=10 · Staff', '20=20 · Cameras']);
    // Only the tag field takes the suggestions.
    expect(card.isp).not.toHaveAttribute('list');
    // A tag the table does not list is still saved.
    fireEvent.change(card.tag, { target: { value: '4000' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(card.mutation.calls[0]?.details).toMatchObject({
      wans: [expect.objectContaining({ vlan: '4000' })],
    });
  });

  it('offers no suggestions when the property has no VLAN table', () => {
    const card = routerWithOneWan();
    expect(card.tag).not.toHaveAttribute('list');
    expect(document.querySelector('datalist')).toBeNull();
  });

  it('records the lifecycle: a status, dates, the supplier, and the order', () => {
    const mutation = fakeItemMutation();
    const onSaved = vi.fn();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={onSaved} />);
    const status = screen.getByLabelText('Status');
    expect(status).toHaveValue('installed');
    expect(
      within(status)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Planned', 'Installed', 'Spare', 'Retired']);
    fireEvent.change(status, { target: { value: 'planned' } });
    expect(screen.getByLabelText('Warranty ends')).toHaveAttribute('type', 'date');
    fireEvent.change(screen.getByLabelText('Purchased'), { target: { value: '2026-08-15' } });
    fireEvent.change(screen.getByLabelText('Warranty ends'), { target: { value: '2029-08-15' } });
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'Ingram Micro' } });
    fireEvent.change(screen.getByLabelText('Order reference'), { target: { value: 'PO-4471' } });
    fireEvent.change(screen.getByLabelText('PoE budget (W)'), { target: { value: '370' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(mutation.calls[0]).toMatchObject({
      status: 'planned',
      purchasedOn: '2026-08-15',
      installedOn: null,
      warrantyEnds: '2029-08-15',
      supportEnds: null,
      supplier: 'Ingram Micro',
      orderRef: 'PO-4471',
      details: { poeBudgetWatts: 370 },
    });
  });

  it('refuses a PoE budget past what a switch can supply, on the field', () => {
    const mutation = fakeItemMutation();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('PoE budget (W)'), { target: { value: '20000' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls).toHaveLength(0);
    expect(screen.getByLabelText('PoE budget (W)')).toHaveAttribute('aria-invalid', 'true');
  });

  it('records each radio of an access point as a row, dropping blank ones', () => {
    const mutation = fakeItemMutation();
    const onSaved = vi.fn();
    render(
      <ItemForm inRack={false} mutation={mutation} submitLabel="Add device" onSaved={onSaved} />,
    );
    // The old single channel field is gone; radios are rows.
    expect(screen.queryByLabelText('Channel')).not.toBeInTheDocument();
    expect(
      screen.getByText('No radios recorded. Add one per band the device serves.'),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Add radio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add radio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add radio' }));
    fireEvent.change(screen.getByLabelText('Radio 1 band'), { target: { value: '5 GHz' } });
    fireEvent.change(screen.getByLabelText('Radio 1 channel'), { target: { value: '36' } });
    const width = screen.getByLabelText('Radio 1 width');
    expect(within(width).getByRole('option', { name: '80 MHz' })).toBeInTheDocument();
    expect(width.className).toContain('input');
    fireEvent.change(width, { target: { value: '80' } });
    fireEvent.change(screen.getByLabelText('Radio 1 TX power'), { target: { value: '20 dBm' } });
    fireEvent.change(screen.getByLabelText('Radio 2 band'), { target: { value: '2.4 GHz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Radio 2' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(mutation.calls[0]?.details).toEqual({
      poe: false,
      radios: [{ band: '5 GHz', channel: '36', width: '80', txPower: '20 dBm' }],
    });
  });

  it('shows a field error for a blank extra key without submitting', () => {
    const mutation = fakeItemMutation();
    render(
      <ItemForm inRack={false} mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'AP' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }));
    fireEvent.change(screen.getByLabelText('Extra field 1 value'), { target: { value: 'x' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls).toHaveLength(0);
    expect(
      screen.getAllByRole('alert').some((alert) => alert.textContent.includes('Required')),
    ).toBe(true);
  });

  it('cancels through the secondary button', () => {
    const onCancel = vi.fn();
    render(
      <ItemForm
        inRack
        mutation={fakeItemMutation()}
        submitLabel="Add device"
        onSaved={vi.fn()}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

/** The field a label belongs to: its label, hint, box, and error. */
function fieldOf(label: string): HTMLElement {
  const field = screen.getByLabelText(label).closest<HTMLElement>('div[class*="field"]');
  if (field === null) {
    throw new Error(`No field around ${label}`);
  }
  return field;
}

/** The labels of a row of pairs, in order. */
function labelsIn(pairs: HTMLElement): string[] {
  return [...pairs.children].map((child) => child.querySelector('label')?.textContent ?? '');
}

describe('ItemForm layout', () => {
  it('pairs the short fields where there is room, keeps the long ones whole, and leaves no lone half', () => {
    render(
      <ItemForm
        inRack
        presets={[apPreset]}
        contacts={[]}
        mutation={fakeItemMutation()}
        submitLabel="Add device"
        onSaved={vi.fn()}
      />,
    );
    const pairsOf = (label: string): HTMLElement => {
      const pairs = fieldOf(label).parentElement;
      expect({ label, pairs: pairs?.className }).toMatchObject({
        pairs: expect.stringContaining('pairs'),
      });
      return pairs!;
    };
    expect(labelsIn(pairsOf('Type'))).toEqual(['Type', 'Name']);
    expect(labelsIn(pairsOf('Height (U)'))).toEqual(['Height (U)', 'Rack face']);
    // A make beside its model, a serial beside the firmware, the two addresses together.
    expect(labelsIn(pairsOf('Make'))).toEqual([
      'Make',
      'Model',
      'Serial number',
      'Firmware',
      'IP address',
      'MAC address',
    ]);
    expect(labelsIn(pairsOf('Purchased'))).toEqual([
      'Purchased',
      'Installed on',
      'In service from',
      'Warranty ends',
      'Support ends',
      'Decommissioned',
      'Supplier',
      'Order reference',
      'PO number',
      'Cost',
    ]);
    // A long hint or a long answer keeps the whole row.
    for (const label of [
      'Start from preset',
      'Short ID',
      'Physical location',
      'Status',
      'Vendor contact',
    ]) {
      expect({ label, whole: fieldOf(label).parentElement?.className.includes('pairs') }).toEqual({
        label,
        whole: false,
      });
    }
    // The form's own rows of pairs are whole: an odd one out leaves a hole.
    const form = screen.getByRole('form', { name: 'Add device' });
    const own = [...form.querySelectorAll<HTMLElement>('[class*="pairs"]')].filter(
      (pairs) =>
        pairs.closest('fieldset')?.querySelector('legend')?.textContent !== 'Switch details',
    );
    expect(own.length).toBeGreaterThan(0);
    for (const pairs of own) {
      expect({ labels: labelsIn(pairs), odd: pairs.children.length % 2 }).toMatchObject({ odd: 0 });
    }
  });

  it('draws its groups as a name on a rule, not a box inside the sheet', () => {
    render(
      <ItemForm inRack mutation={fakeItemMutation()} submitLabel="Add device" onSaved={vi.fn()} />,
    );
    for (const name of ['Device', 'Lifecycle', 'Switch details', 'Custom fields']) {
      const group = screen.getByRole('group', { name });
      expect({ name, class: group.className }).not.toMatchObject({
        class: expect.stringContaining('card'),
      });
    }
  });
});

describe('ItemForm live duplicate notices', () => {
  const existing = [
    {
      ...switchItem,
      id: switchItem.id,
      name: 'Core switch',
      ipAddress: '10.0.0.10',
      macAddress: 'aa:bb:cc:dd:ee:01',
      extraMacs: [{ mac: 'aa:bb:cc:dd:ee:02', label: 'Mgmt' }],
      serial: 'SN-CORE-1',
    },
    {
      ...switchItem,
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Lobby AP',
      ipAddress: '10.0.0.20',
      macAddress: '11:22:33:44:55:66',
      extraMacs: [],
      serial: 'SN-AP-2',
    },
  ];

  it('warns without blocking submission when IP, MAC, or serial matches another device', () => {
    const mutation = fakeItemMutation();
    const onSaved = vi.fn();
    render(
      <ItemForm
        inRack
        existingItems={existing}
        mutation={mutation}
        submitLabel="Add device"
        onSaved={onSaved}
      />,
    );

    const ip = screen.getByLabelText('IP address');
    const mac = screen.getByLabelText('MAC address');
    const serial = screen.getByLabelText('Serial number');

    // Partial values emit no warning.
    fireEvent.change(ip, { target: { value: '10.0.0' } });
    fireEvent.change(mac, { target: { value: 'aa:bb:cc' } });
    expect(screen.queryByRole('status')).toBeNull();

    // Exact/canonical matches show non-blocking status messages wired via aria-describedby.
    fireEvent.change(ip, { target: { value: '10.0.0.10' } });
    fireEvent.change(mac, { target: { value: 'AABB-CCDD-EE02' } });
    fireEvent.change(serial, { target: { value: 'sn-ap-2' } });

    expect(ip).toHaveAccessibleDescription('Already on Core switch');
    expect(ip).not.toHaveAttribute('aria-invalid');
    expect(mac).toHaveAccessibleDescription(/Already on Core switch/u);
    expect(serial).toHaveAccessibleDescription('Already on Lobby AP');
    expect(screen.getAllByRole('status')).toHaveLength(3);

    // Changing back to a unique address clears the notice.
    fireEvent.change(ip, { target: { value: '10.0.0.99' } });
    expect(screen.getAllByRole('status')).toHaveLength(2);

    // Submission stays allowed with duplicate warnings present.
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Spare switch' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls).toHaveLength(1);
    expect(mutation.calls[0]).toMatchObject({ name: 'Spare switch', serial: 'sn-ap-2' });
  });

  it('ignores the edited device itself while warning on a sibling clash', () => {
    const [core] = existing;
    render(
      <ItemForm
        inRack
        item={core}
        existingItems={existing}
        mutation={fakeItemMutation()}
        submitLabel="Save device"
        onSaved={vi.fn()}
      />,
    );

    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.change(screen.getByLabelText('IP address'), { target: { value: '10.0.0.20' } });
    expect(screen.getByRole('status')).toHaveTextContent('Already on Lobby AP');
  });
});
