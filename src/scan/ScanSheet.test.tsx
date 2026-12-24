// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent } from '@testing-library/dom';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubNfc } from '../test-utils/nfc-stub.ts';

// The text reader is its own lazy chunk with its own tests; here it is only
// asked whether the sheet offers it and passes it the purpose.
vi.mock('./ReadTextPanel.tsx', () => ({
  ReadTextPanel: ({ purpose }: { readonly purpose: { readonly kind: string } }) => (
    <p>Text reader for {purpose.kind}</p>
  ),
}));

const { ScanSheet } = await import('./ScanSheet.tsx');

// The sheet is driven with a stubbed camera and a stubbed decoder, so the
// three states a phone can be in — no decoder, camera refused, and a code
// read — are all exercised without a device.

const STOP = vi.fn();

function stubBrowser(options: {
  readonly detector?: boolean;
  readonly camera?: 'ok' | 'denied' | 'missing';
  readonly value?: string;
}) {
  const { detector = true, camera = 'ok', value = 'SN-4471' } = options;
  const detect = vi.fn(
    async () =>
      await Promise.resolve(value === '' ? [] : [{ rawValue: value, format: 'code_128' }]),
  );
  if (detector) {
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        detect = detect;
      },
    );
  }
  const getUserMedia = vi.fn(async () => {
    if (camera === 'denied') {
      throw new DOMException('Permission denied', 'NotAllowedError');
    }
    return await Promise.resolve({ getTracks: () => [{ stop: STOP }] });
  });
  vi.stubGlobal('navigator', {
    mediaDevices: camera === 'missing' ? undefined : { getUserMedia },
  });
  return { detect, getUserMedia };
}

function renderSheet(onUse = vi.fn(), onClose = vi.fn()) {
  render(
    <ScanSheet title="Scan serial number" label="Serial number" onUse={onUse} onClose={onClose} />,
  );
  return { onUse, onClose };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  STOP.mockClear();
});

describe('ScanSheet', () => {
  it('says scanning is not supported without a decoder, as news rather than an error, and takes the value typed', async () => {
    stubBrowser({ detector: false });
    const { onUse } = renderSheet();
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Scanning is not supported on this browser; type the value.',
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Camera preview')).not.toBeInTheDocument();
    // Somewhere to type it: nothing is used until there is something to use.
    const use = screen.getByRole('button', { name: 'Use' });
    expect(use).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Serial number'), { target: { value: '  SN-4471 ' } });
    fireEvent.click(use);
    expect(onUse).toHaveBeenCalledWith('SN-4471');
  });

  it('says the camera was refused when permission is denied, and offers the field', async () => {
    stubBrowser({ camera: 'denied' });
    renderSheet();
    expect(await screen.findByRole('status')).toHaveTextContent('not allowed to use the camera');
    expect(screen.getByRole('form', { name: 'Type the serial number' })).toBeInTheDocument();
  });

  it('says the camera could not start when there is no camera API at all, and offers the field', async () => {
    stubBrowser({ camera: 'missing' });
    renderSheet();
    expect(await screen.findByRole('status')).toHaveTextContent('could not be started');
    expect(screen.getByRole('button', { name: 'Use' })).toBeDisabled();
  });

  it('does not submit the form that opened it when the typed value is used', async () => {
    stubBrowser({ detector: false });
    const outer = vi.fn((event: { preventDefault: () => void }) => {
      event.preventDefault();
    });
    const onUse = vi.fn();
    render(
      <form aria-label="Add device" onSubmit={outer}>
        <ScanSheet
          title="Scan serial number"
          label="Serial number"
          onUse={onUse}
          onClose={vi.fn()}
        />
      </form>,
    );
    fireEvent.change(await screen.findByLabelText('Serial number'), {
      target: { value: 'SN-1' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Type the serial number' }));
    expect(onUse).toHaveBeenCalledWith('SN-1');
    expect(outer).not.toHaveBeenCalled();
  });

  it('shows what it read and writes it in only when Use is chosen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubBrowser({ value: '00-1A-2B-3C-4D-5E' });
    const { onUse } = renderSheet();
    await waitFor(() => {
      expect(screen.getByLabelText('Camera preview')).toBeInTheDocument();
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await screen.findByText('00-1A-2B-3C-4D-5E')).toBeInTheDocument();
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(onUse).toHaveBeenCalledWith('00-1A-2B-3C-4D-5E');
  });

  it('reads again on Scan again, and stops the camera when the sheet closes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stubBrowser({});
    const { onClose } = renderSheet();
    await vi.advanceTimersByTimeAsync(1000);
    const found = await screen.findByText('SN-4471');
    expect(found).toBeInTheDocument();
    // The camera is released as soon as there is something to confirm.
    await waitFor(() => {
      expect(STOP).toHaveBeenCalled();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Scan again' }));
    expect(screen.queryByText('SN-4471')).not.toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await screen.findByText('SN-4471')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps looking while every frame comes back empty', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { detect } = stubBrowser({ value: '' });
    renderSheet();
    await vi.advanceTimersByTimeAsync(1000);
    expect(detect.mock.calls.length).toBeGreaterThan(1);
    expect(screen.queryByRole('button', { name: 'Use' })).not.toBeInTheDocument();
  });
});

describe('ScanSheet modes', () => {
  it('reads barcodes alone without a purpose', () => {
    stubBrowser({});
    renderSheet();
    expect(screen.queryByRole('group', { name: 'Read with' })).not.toBeInTheDocument();
  });

  it('offers the label’s text beside barcodes when filling a field, and no tag', async () => {
    stubBrowser({});
    stubNfc();
    render(
      <ScanSheet
        title="Scan serial number"
        label="Serial number"
        onUse={vi.fn()}
        onClose={vi.fn()}
        purpose={{ kind: 'fill', field: 'serial' }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Code' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Tag' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
    expect(await screen.findByText('Text reader for fill')).toBeInTheDocument();
    // The barcode camera stops while another mode has the sheet.
    expect(screen.queryByLabelText('Camera preview')).not.toBeInTheDocument();
  });

  it('offers a tag when finding a record on a phone with Web NFC, and not without', () => {
    stubBrowser({});
    const purpose = { kind: 'find', at: null } as const;
    const { unmount } = render(
      <ScanSheet
        title="Scan a code"
        label="Code"
        onUse={vi.fn()}
        onClose={vi.fn()}
        purpose={purpose}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Tag' })).not.toBeInTheDocument();
    unmount();
    stubNfc();
    render(
      <ScanSheet
        title="Scan a code"
        label="Code"
        onUse={vi.fn()}
        onClose={vi.fn()}
        purpose={purpose}
      />,
    );
    expect(screen.getByRole('button', { name: 'Tag' })).toBeInTheDocument();
  });
});
