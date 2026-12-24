// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { saveViewAs } from '../test-utils/saved-views.ts';
import { SavedViews } from './SavedViews.tsx';

describe('SavedViews', () => {
  it('sends a view once, however often Save is pressed while it is on its way', () => {
    const save = vi.fn();
    const menu = (saving: boolean) => (
      <SavedViews views={[]} onApply={vi.fn()} onSave={save} saving={saving} />
    );
    const { rerender } = render(menu(false));
    fireEvent.click(screen.getByRole('button', { name: 'Saved views' }));
    const panel = screen.getByRole('group', { name: 'Saved views' });
    saveViewAs(panel, 'Core');
    expect(save).toHaveBeenCalledOnce();
    rerender(menu(true));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.submit(screen.getByLabelText('Name this view'));
    expect(save).toHaveBeenCalledOnce();
  });
});
