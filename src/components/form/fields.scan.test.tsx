// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMac } from '../../../shared/network.ts';
import { stubScanner } from '../../test-utils/scan-stub.ts';
import { TextField } from './fields.tsx';

// TextField's `scan` prop: the same field, with a camera beside it. The
// camera panel is a separate chunk, so the assertions wait for it; what
// matters here is that a scan only ever reaches the field through "Use",
// and reaches it in the shape the field stores.

/** A MAC as the device form writes it, or the reading as it came. */
function scannedMac(scanned: string): string {
  return formatMac(scanned) ?? scanned.trim();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('TextField with scan', () => {
  it('is a plain typed field, and offers no camera without the prop', () => {
    const onChange = vi.fn();
    render(<TextField label="Model" value="" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'GS324' } });
    expect(onChange).toHaveBeenCalledWith('GS324');
    expect(screen.queryByRole('button', { name: /^Scan/u })).not.toBeInTheDocument();
  });

  it('shows a camera button with the prop, and stays typed until it is used', () => {
    const onChange = vi.fn();
    render(<TextField label="Serial number" value="" onChange={onChange} scan={(s) => s.trim()} />);
    fireEvent.change(screen.getByLabelText('Serial number'), { target: { value: 'SN-1' } });
    expect(onChange).toHaveBeenCalledWith('SN-1');
    expect(screen.getByRole('button', { name: 'Scan serial number' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('writes a scanned serial in trimmed, and only once Use is chosen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubScanner('  SN-4471  ');
    const onChange = vi.fn();
    render(<TextField label="Serial number" value="" onChange={onChange} scan={(s) => s.trim()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan serial number' }));
    await screen.findByRole('dialog', { name: 'Scan serial number' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await screen.findByText('SN-4471')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(onChange).toHaveBeenCalledWith('SN-4471');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('puts a scanned MAC into the shape the device form writes them in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubScanner('001a2b3c4d5e');
    const onChange = vi.fn();
    render(<TextField label="MAC address" value="" onChange={onChange} scan={scannedMac} />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan MAC address' }));
    await vi.advanceTimersByTimeAsync(1000);
    fireEvent.click(await screen.findByRole('button', { name: 'Use' }));
    expect(onChange).toHaveBeenCalledWith('00:1a:2b:3c:4d:5e');
  });

  it('keeps a reading that is not a MAC as it came, rather than dropping it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubScanner('  ASSET-99  ');
    const onChange = vi.fn();
    render(<TextField label="MAC address" value="" onChange={onChange} scan={scannedMac} />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan MAC address' }));
    await vi.advanceTimersByTimeAsync(1000);
    fireEvent.click(await screen.findByRole('button', { name: 'Use' }));
    expect(onChange).toHaveBeenCalledWith('ASSET-99');
  });

  it('leaves the field alone when the panel is closed without using a code', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubScanner('SN-4471');
    const onChange = vi.fn();
    render(
      <TextField label="Serial number" value="SN-old" onChange={onChange} scan={(s) => s.trim()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Scan serial number' }));
    await vi.advanceTimersByTimeAsync(1000);
    await screen.findByText('SN-4471');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(onChange).not.toHaveBeenCalled();
  });
});
