// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PortBulkEdit } from './PortBulkEdit.tsx';

describe('PortBulkEdit', () => {
  it('has nothing to apply and no fields before a range is picked', () => {
    render(
      <PortBulkEdit
        capacity={24}
        range={null}
        onRangeChange={vi.fn()}
        vlans={[]}
        onApply={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Apply to range' })).toBeDisabled();
    expect(screen.getByText(/Shift-click two ports/u)).toBeInTheDocument();
    // A field's control is hidden until its box is checked.
    expect(screen.queryByLabelText('PoE mode')).not.toBeInTheDocument();
  });

  it('stays inert with a range until a field is checked, then applies only checked fields', () => {
    const onApply = vi.fn();
    render(
      <PortBulkEdit
        capacity={24}
        range={{ from: 13, to: 15 }}
        onRangeChange={vi.fn()}
        vlans={[]}
        onApply={onApply}
      />,
    );
    const apply = screen.getByRole('button', { name: 'Apply to ports 13–15' });
    expect(apply).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Set PoE mode'));
    fireEvent.change(screen.getByLabelText('PoE mode'), { target: { value: 'at' } });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledWith({ poeMode: 'at' });
  });

  it('turns the first/last steppers into a clamped, ordered range', () => {
    const onRangeChange = vi.fn();
    render(
      <PortBulkEdit
        capacity={24}
        range={null}
        onRangeChange={onRangeChange}
        vlans={[]}
        onApply={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('First port'), { target: { value: '5' } });
    expect(onRangeChange).toHaveBeenCalledWith({ from: 5, to: 5 });
  });

  it('grows the range from the last-port stepper, ordered and clamped', () => {
    const onRangeChange = vi.fn();
    render(
      <PortBulkEdit
        capacity={24}
        range={{ from: 10, to: 10 }}
        onRangeChange={onRangeChange}
        vlans={[]}
        onApply={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Last port'), { target: { value: '18' } });
    expect(onRangeChange).toHaveBeenCalledWith({ from: 10, to: 18 });
  });

  it('applies a VLAN and a speed across the range, offering the property’s tags', () => {
    const onApply = vi.fn();
    render(
      <PortBulkEdit
        capacity={24}
        range={{ from: 1, to: 4 }}
        onRangeChange={vi.fn()}
        vlans={[
          {
            id: '11111111-1111-4111-8111-111111111111',
            clientId: '33333333-3333-4333-8333-333333333333',
            propertyId: '22222222-2222-4222-8222-222222222222',
            tag: 30,
            name: 'Cameras',
            subnet: '',
            gateway: '',
            purpose: '',
            notes: '',
            subnet6: '',
            gateway6: '',
            dhcpStart: '',
            dhcpEnd: '',
            sortOrder: 0,
            createdAt: '2026-09-08T00:00:00.000Z',
            updatedAt: '2026-09-08T00:00:00.000Z',
          },
        ]}
        onApply={onApply}
      />,
    );
    fireEvent.click(screen.getByLabelText('Set VLAN'));
    fireEvent.change(screen.getByLabelText('VLAN'), { target: { value: '30' } });
    fireEvent.click(screen.getByLabelText('Set speed'));
    fireEvent.change(screen.getByLabelText('Speed'), { target: { value: '10G' } });
    fireEvent.click(screen.getByLabelText('Set duplex'));
    fireEvent.change(screen.getByLabelText('Duplex'), { target: { value: 'full' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply to ports 1–4' }));
    expect(onApply).toHaveBeenCalledWith({ vlan: '30', speed: '10G', duplex: 'full' });
  });
});
