// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY } from '../theme/theme.ts';
import { ThemeSelect } from './ThemeSelect.tsx';

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset['theme'];
});

describe('ThemeSelect', () => {
  it('offers the three themes and applies a choice to the document', () => {
    render(<ThemeSelect />);
    const select = screen.getByRole('combobox', { name: 'Theme' });
    expect(select).toHaveValue('system');
    expect(screen.getAllByRole('option')).toHaveLength(3);

    fireEvent.change(select, { target: { value: 'dark' } });
    expect(select).toHaveValue('dark');
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    fireEvent.change(select, { target: { value: 'system' } });
    expect(document.documentElement.dataset['theme']).toBeUndefined();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('starts from the stored theme', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    render(<ThemeSelect />);
    expect(screen.getByRole('combobox', { name: 'Theme' })).toHaveValue('light');
    expect(document.documentElement.dataset['theme']).toBe('light');
  });
});
