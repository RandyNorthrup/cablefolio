// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fakeItemMutation } from '../../test-utils/fixtures.ts';
vi.mock('../../api/custom-types.ts', () => ({
  useCustomTypes: () => ({ isPending: false, isError: false, data: { types: [] } }),
}));
import { ItemForm } from './ItemForm.tsx';

describe('ItemForm generated names', () => {
  it('previews the next name for the chosen type and follows the numbers already used', () => {
    const mutation = fakeItemMutation();
    render(
      <ItemForm
        inRack={false}
        existingNames={['AP 1', 'ap 2', 'Camera 4']}
        mutation={mutation}
        submitLabel="Add device"
        onSaved={vi.fn()}
      />,
    );
    const name = screen.getByLabelText('Name');
    expect(name).toHaveAttribute('placeholder', 'AP 3');
    expect(screen.getByText('Leave blank to call it "AP 3"')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'camera' } });
    expect(name).toHaveAttribute('placeholder', 'Camera 5');
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'router' } });
    expect(name).toHaveAttribute('placeholder', 'Router 1');
  });

  it('submits without a name so the server assigns the previewed one', () => {
    const mutation = fakeItemMutation();
    render(<ItemForm inRack mutation={mutation} submitLabel="Add device" onSaved={vi.fn()} />);
    fireEvent.submit(screen.getByRole('form', { name: 'Add device' }));
    expect(mutation.calls).toHaveLength(1);
    expect(mutation.calls[0]?.name).toBe('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
