// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import * as saveFile from '../../save-file.ts';
import { switchItem } from '../../test-utils/fixtures.ts';
vi.mock('../../api/custom-types.ts', () => ({
  useCustomTypes: () => ({ isPending: false, isError: false, data: { types: [] } }),
}));
import { SwapDeviceSheet } from './SwapDeviceSheet.tsx';
import type { Item, ItemPatch } from '../../../shared/schemas/item.ts';

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await waitFor(() => {
    if (history.state !== null) {
      throw new Error('a sheet entry is still on the history stack');
    }
  });
});

function renderSheet(
  item: Item,
  mutate: (
    patch: ItemPatch,
    options?: {
      onSuccess?: (result: { item: Item; brokenLinks: number; brokenFeeds?: number }) => void;
    },
  ) => void,
  onClose = vi.fn(),
  offersExport?: boolean,
) {
  const memory = memoryLocation({ path: `/items/${item.id}` });
  render(
    <Router hook={memory.hook} searchHook={memory.searchHook}>
      <SwapDeviceSheet
        item={item}
        placeLabel="Rack 1 · U1"
        labelPath="Main office › Server closet › Rack 1 › U1"
        linkCount={2}
        feedCount={1}
        existingNames={[]}
        existingItems={[item]}
        mutation={{ isPending: false, mutate }}
        offersExport={offersExport}
        onClose={onClose}
      />
    </Router>,
  );
  return { onClose };
}

describe('SwapDeviceSheet', () => {
  it('parses a pasted box label, applies confirmed fields while keeping IP, and shows replacement label actions after saving', async () => {
    const saved: { blob: Blob; name: string }[] = [];
    vi.spyOn(saveFile, 'saveBlob').mockImplementation((blob, name) => {
      saved.push({ blob, name });
    });
    const onClose = vi.fn();
    let capturedPatch: ItemPatch | null = null;

    const current: Item = {
      ...switchItem,
      ipAddress: '10.10.0.2',
      serial: 'OLD-SN-01',
      macAddress: '00:11:22:33:44:55',
    };

    renderSheet(
      current,
      (patch, options) => {
        capturedPatch = patch;
        options?.onSuccess?.({
          item: {
            ...current,
            make: patch.make ?? '',
            model: patch.model ?? '',
            serial: patch.serial ?? '',
            macAddress: patch.macAddress ?? '',
            installedOn: patch.installedOn ?? null,
          },
          brokenLinks: 1,
          brokenFeeds: 1,
        });
      },
      onClose,
    );

    const kept = screen.getByLabelText('Kept on this record');
    expect(kept).toHaveTextContent('10.10.0.2');
    expect(kept).toHaveTextContent('24 ports (1 labeled)');
    expect(kept).toHaveTextContent('2 links kept if ports fit');
    expect(screen.getByText(/Outgoing hardware:/u)).toHaveTextContent('OLD-SN-01');

    // Paste unrecognized text first → honest notice, no Apply button.
    fireEvent.click(screen.getByRole('button', { name: 'Paste label text' }));
    const boxInput = screen.getByLabelText('Box label text or barcode output');
    fireEvent.change(boxInput, { target: { value: 'Plain box caption' } });
    expect(screen.getByText(/No make, model, serial, or MAC found/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply to form' })).not.toBeInTheDocument();

    // Paste a real multi-line box sticker with two MACs (and no explicit Make → Cisco OUI suggestion).
    fireEvent.change(boxInput, {
      target: {
        value: 'Model: USW-Pro-24\nS/N: NEW-SN-99\nMAC: 00:00:0c:aa:bb:cc\nMAC2: 00:00:0c:aa:bb:cd',
      },
    });
    const preview = screen.getByRole('status');
    expect(preview).toHaveTextContent('USW-Pro-24');
    expect(preview).toHaveTextContent('NEW-SN-99');
    expect(preview).toHaveTextContent('00:00:0c:aa:bb:cd');
    expect(screen.getByLabelText('Fill Make as Cisco (from MAC prefix)')).toBeChecked();

    // Nothing written to the form before explicit confirmation.
    const form = screen.getByRole('form', { name: 'Swap device' });
    expect(within(form).getByLabelText('Serial number')).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: 'Apply to form' }));
    const refreshedForm = screen.getByRole('form', { name: 'Swap device' });
    expect(within(refreshedForm).getByLabelText('Make')).toHaveValue('Cisco');
    expect(within(refreshedForm).getByLabelText('Model')).toHaveValue('USW-Pro-24');
    expect(within(refreshedForm).getByLabelText('Serial number')).toHaveValue('NEW-SN-99');
    expect(within(refreshedForm).getByLabelText('MAC address')).toHaveValue('00:00:0c:aa:bb:cc');
    expect(within(refreshedForm).getByLabelText('IP address')).toHaveValue('10.10.0.2');

    fireEvent.submit(refreshedForm);
    await waitFor(() => {
      expect(capturedPatch).not.toBeNull();
    });
    expect(capturedPatch).toMatchObject({
      make: 'Cisco',
      model: 'USW-Pro-24',
      serial: 'NEW-SN-99',
      macAddress: '00:00:0c:aa:bb:cc',
      ipAddress: '10.10.0.2',
      status: 'installed',
    });

    // Receipt view replaces the form, warns about removed links/feeds, shows QR & label export.
    expect(screen.queryByRole('form', { name: 'Swap device' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Replacement saved' })).toBeInTheDocument();
    expect(screen.getByText(/1 link removed .* 1 power feed removed/u)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'QR code opening Core switch' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Print label' })).toHaveAttribute(
      'href',
      `/items/${switchItem.id}/labels`,
    );

    fireEvent.change(screen.getByLabelText('Labeler CSV'), { target: { value: 'brady' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toBe('core-switch-brady-labels.csv');
    expect(await saved[0]?.blob.text()).toContain('NEW-SN-99');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('prints the label and exports nothing for a field seat', async () => {
    renderSheet(
      switchItem,
      (_patch, options) => {
        options?.onSuccess?.({ item: switchItem, brokenLinks: 0 });
      },
      vi.fn(),
      false,
    );
    fireEvent.submit(screen.getByRole('form', { name: 'Swap device' }));
    expect(await screen.findByRole('dialog', { name: 'Replacement saved' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Print label' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Labeler CSV')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download CSV' })).not.toBeInTheDocument();
  });

  it('omits the replacement label card for rack-only parts like shelves', async () => {
    const shelf: Item = { ...switchItem, type: 'shelf', name: 'Modem shelf', details: {} };
    renderSheet(shelf, (patch, options) => {
      options?.onSuccess?.({
        item: { ...shelf, make: patch.make ?? '' },
        brokenLinks: 0,
      });
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Swap device' }));
    expect(await screen.findByRole('dialog', { name: 'Replacement saved' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Replacement label' })).not.toBeInTheDocument();
  });
});
