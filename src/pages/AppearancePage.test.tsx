// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App.tsx';
import { fakeApi } from '../test-utils/fake-api.ts';
import { signedInEmptyRoutes } from '../test-utils/fixtures.ts';
import { THEME_STORAGE_KEY } from '../theme/theme.ts';

describe('AppearancePage', () => {
  it('switches the theme from Settings › Appearance and keeps it on this device', async () => {
    fakeApi(signedInEmptyRoutes());
    render(<App initialPath="/settings/appearance" />);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Appearance' }),
    ).toBeInTheDocument();
    const theme = screen.getByRole('group', { name: 'Theme' });
    expect(within(theme).getByRole('button', { name: 'System' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(within(theme).getByRole('button', { name: 'Dark' }));
    expect(within(theme).getByRole('button', { name: 'Dark' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    // The rail marks the section it is on.
    expect(screen.getByRole('link', { name: 'Appearance' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
