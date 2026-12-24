// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { indexClient } from '../../../shared/connections.ts';
import { SWITCH_TABLE_MAX_CHARS } from '../../../shared/constants.ts';
import { ap, switchItem, tree } from '../../test-utils/fixtures.ts';
import { SwitchTableSheet } from './SwitchTableSheet.tsx';
import type { SwitchPortSnapshot } from '../../../shared/switch-table.ts';

afterEach(async () => {
  cleanup();
  await waitFor(() => {
    if (history.state !== null) {
      throw new Error('a sheet entry is still on the history stack');
    }
  });
});

function row(number: number, label = ''): SwitchPortSnapshot {
  return {
    number: String(number),
    label,
    vlan: '',
    mode: 'access',
    speed: '',
    duplex: '',
    enabled: true,
  };
}

describe('SwitchTableSheet', () => {
  const index = indexClient(tree);
  const propertyItems = [switchItem, ap];

  it('reviews pasted interface status rows, protects existing labels by default, and applies only confirmed selections', async () => {
    const onApply = vi.fn().mockResolvedValue({ portsUpdated: 1, linksCreated: 0, errors: [] });
    const onClose = vi.fn();

    render(
      <SwitchTableSheet
        switchItem={switchItem}
        capacity={24}
        currentRows={[row(1, 'Existing hand label'), row(2)]}
        index={index}
        connections={[]}
        propertyItems={propertyItems}
        onApply={onApply}
        onClose={onClose}
      />,
    );

    const applyButton = screen.getByRole('button', { name: 'Apply selected' });
    expect(applyButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText('CLI output'), {
      target: {
        value: [
          'Port      Name               Status       Vlan       Duplex  Speed Type',
          'Gi1/0/1   Replaced label     connected    20         a-full  a-1000 BaseTX',
          'Gi1/0/2   Reception AP       connected    30         a-full  a-1000 BaseTX',
        ].join('\n'),
      },
    });

    expect(screen.getByRole('status')).toHaveTextContent('Interface status');
    expect(screen.getByText('Replaces existing label')).toBeInTheDocument();

    const port1Box = screen.getByLabelText('Apply updates to port 1');
    const port2Box = screen.getByLabelText('Apply updates to port 2');
    expect(port1Box).not.toBeChecked();
    expect(port2Box).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Apply selected (1)' }));
    await waitFor(() => {
      expect(onApply).toHaveBeenCalledOnce();
    });
    expect(onApply).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          port: 2,
          patch: expect.objectContaining({ label: 'Reception AP', vlan: '30', speed: '1G' }),
        }),
      ],
      [],
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps the sheet open and reports per-row failures honestly instead of showing done', async () => {
    const onApply = vi.fn().mockResolvedValue({
      portsUpdated: 1,
      linksCreated: 0,
      errors: ['Port 2 → Reception AP: port already held'],
    });
    const onClose = vi.fn();

    render(
      <SwitchTableSheet
        switchItem={switchItem}
        capacity={24}
        currentRows={[row(2)]}
        index={index}
        connections={[]}
        propertyItems={propertyItems}
        onApply={onApply}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByLabelText('CLI output'), {
      target: {
        value: [
          'Device ID           Local Intf     Hold-time  Capability  Port ID',
          'UNKNOWN-EDGE        Gi1/0/2        120        R           eth0',
        ].join('\n'),
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Apply selected (1)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Port 2 → Reception AP: port already held',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('proposes links only to an account that may make them', () => {
    const sheet = (offersLinks: boolean) => (
      <SwitchTableSheet
        switchItem={switchItem}
        capacity={24}
        currentRows={[row(3)]}
        index={index}
        connections={[]}
        propertyItems={propertyItems}
        offersLinks={offersLinks}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const { rerender } = render(sheet(true));
    fireEvent.change(screen.getByLabelText('CLI output'), {
      target: {
        value: [
          'Device ID           Local Intf     Hold-time  Capability  Port ID',
          'AP-Lobby            Gi1/0/3        120        T           eth0',
        ].join('\n'),
      },
    });
    expect(screen.getByRole('checkbox', { name: /^Link port 3 to AP Lobby/u })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 proposed link');

    rerender(sheet(false));
    expect(screen.queryByRole('checkbox', { name: /^Link port/u })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).not.toHaveTextContent('proposed link');
  });

  it('supports format switching, Select all / Clear controls, unrecognized text, and oversized input alert', () => {
    render(
      <SwitchTableSheet
        switchItem={switchItem}
        capacity={24}
        currentRows={[row(1, 'Old'), row(2)]}
        index={index}
        connections={[]}
        propertyItems={propertyItems}
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const textarea = screen.getByLabelText('CLI output');
    fireEvent.change(textarea, { target: { value: 'not a table at all' } });
    expect(screen.getByRole('status')).toHaveTextContent(/Could not recognize a switch table/u);

    fireEvent.change(screen.getByLabelText('Table format'), { target: { value: 'interface' } });
    fireEvent.change(textarea, {
      target: { value: 'Gi1/0/1  New label\nGi1/0/2  Second label' },
    });
    expect(screen.getByRole('button', { name: 'Apply selected (1)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: 'Apply selected (2)' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('button', { name: 'Apply selected' })).toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'a'.repeat(SWITCH_TABLE_MAX_CHARS + 1) } });
    expect(screen.getByRole('alert')).toHaveTextContent(/character limit/u);
  });
});
