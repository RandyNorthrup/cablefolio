// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SealedRemoveConfirm } from './SealedRemoveConfirm.tsx';

// The shared confirm for removing a sealed record: it shows the caller's
// warning, forwards the confirm to the bound mutation, and reflects the
// mutation's pending and error states.

describe('SealedRemoveConfirm', () => {
  it('confirms a removal and reports success', () => {
    const mutate = vi.fn((_variables: undefined, options: { onSuccess: () => void }) => {
      options.onSuccess();
    });
    const onRemoved = vi.fn();
    render(
      <SealedRemoveConfirm
        title="Remove entry"
        remove={{ isPending: false, error: null, mutate }}
        onRemoved={onRemoved}
        onCancel={vi.fn()}
      >
        <p>This login will be deleted.</p>
      </SealedRemoveConfirm>,
    );
    expect(screen.getByText('This login will be deleted.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(mutate).toHaveBeenCalled();
    expect(onRemoved).toHaveBeenCalled();
  });

  it('shows the pending label and a mutation error', () => {
    render(
      <SealedRemoveConfirm
        title="Remove entry"
        remove={{ isPending: true, error: new Error('Still in use'), mutate: vi.fn() }}
        onRemoved={vi.fn()}
        onCancel={vi.fn()}
      >
        <p>This login will be deleted.</p>
      </SealedRemoveConfirm>,
    );
    // While the mutation is pending the button says so, and the error surfaces.
    expect(screen.getByText('Removing…')).toBeInTheDocument();
    expect(screen.getByText('Still in use')).toBeInTheDocument();
  });
});
