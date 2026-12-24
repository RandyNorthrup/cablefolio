// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CopyButton } from './CopyButton.tsx';
import { ToastProvider, ToastRegion } from './Toast.tsx';

const PRIVATE_VALUE = 'synthetic-revealed-value';
const FAILURE = 'Could not copy. Select the value and copy it manually.';

function showCopy(clipboard?: { writeText: (value: string) => Promise<void> }) {
  vi.stubGlobal('navigator', { clipboard });
  return render(
    <ToastProvider>
      <CopyButton label="Password" value={PRIVATE_VALUE} />
      <ToastRegion />
    </ToastProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CopyButton', () => {
  it('copies the value and announces success without including the value', async () => {
    const writeText = vi.fn<(value: string) => Promise<void>>().mockResolvedValue();
    const { container } = showCopy({ writeText });
    fireEvent.click(screen.getByRole('button', { name: 'Copy Password' }));
    expect(await screen.findByText('Copied')).toBeVisible();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(PRIVATE_VALUE);
    const region = container.querySelector('[aria-live="polite"]');
    // The value must never be spoken, whatever else the announcement says.
    expect(region).not.toHaveTextContent(PRIVATE_VALUE);
    expect(region).toHaveTextContent('Password copied.');
    expect(screen.queryByText(FAILURE)).not.toBeInTheDocument();
  });

  it('reports denied access without claiming success or exposing the rejected value, and permits retry', async () => {
    const writeText = vi
      .fn<(value: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error(`Denied: ${PRIVATE_VALUE}`))
      .mockResolvedValue();
    const { container } = showCopy({ writeText });
    fireEvent.click(screen.getByRole('button', { name: 'Copy Password' }));
    expect(await screen.findByText(FAILURE)).toBeVisible();
    expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent(FAILURE);
    expect(container).not.toHaveTextContent(PRIVATE_VALUE);
    expect(screen.queryByText('Copied')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy Password' }));
    expect(await screen.findByText('Copied')).toBeVisible();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it('reports unavailable clipboard access as an accessible error', async () => {
    showCopy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy Password' }));
    expect(await screen.findByText(FAILURE)).toBeVisible();
    expect(screen.queryByText('Copied')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Password' })).toBeEnabled();
  });
});
