// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { formatDay } from '../../shared/date-format.ts';
import { KeepOffline } from './KeepOffline.tsx';
import { ToastProvider } from './Toast.tsx';

// The Keep offline control says when the copy on this device was taken, in the
// words every other page uses for a day, and offers to keep a property this
// device does not hold yet.

const { KEPT, KEPT_AT } = vi.hoisted(() => ({
  KEPT: 'aaaaaaaa-1111-4111-8111-111111111111',
  KEPT_AT: '2026-09-07T09:00:00.000Z',
}));

vi.mock('../offline/store.ts', () => ({
  readMeta: () => Promise.resolve({ kept: [{ propertyId: KEPT, keptAt: KEPT_AT }] }),
}));

function renderControl(propertyIds: readonly string[]) {
  render(
    <ToastProvider>
      <KeepOffline propertyIds={propertyIds} />
    </ToastProvider>,
  );
}

describe('KeepOffline', () => {
  it('says the day a kept property was taken as the locale writes a day', async () => {
    renderControl([KEPT]);
    expect(await screen.findByText(`Kept offline ${formatDay(KEPT_AT)}`)).toBeInTheDocument();
    expect(screen.queryByText(/2026-09-07/u)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
  });

  it('offers to keep a property this device does not hold', async () => {
    renderControl(['bbbbbbbb-2222-4222-8222-222222222222']);
    expect(await screen.findByRole('button', { name: 'Keep offline' })).toBeInTheDocument();
    expect(screen.queryByText(/^Kept offline/u)).not.toBeInTheDocument();
  });
});
