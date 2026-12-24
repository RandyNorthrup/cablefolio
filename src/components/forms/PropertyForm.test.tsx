// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../App.tsx';
import { fakeApi } from '../../test-utils/fake-api.ts';
import { baseRoutes } from '../../test-utils/fixtures.ts';
import { ToastProvider } from '../Toast.tsx';
import { PropertyForm } from './PropertyForm.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

// The kind of place: a business unless the form says a home.

function mutation() {
  return {
    isPending: false,
    mutate: vi.fn((_input: unknown, options?: { onSuccess?: () => void }) => {
      options?.onSuccess?.();
    }),
  };
}

function renderForm(save: ReturnType<typeof mutation>): void {
  fakeApi(baseRoutes());
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <PropertyForm mutation={save} submitLabel="Add property" onSaved={vi.fn()} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('PropertyForm', () => {
  it('sends a business by default', async () => {
    const save = mutation();
    renderForm(save);
    expect(screen.getByLabelText('Type')).toHaveValue('business');
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Clinic' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add property' }));
    await vi.waitFor(() => {
      expect(save.mutate).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'business' }),
        expect.anything(),
      );
    });
  });

  it('sends a home when chosen', async () => {
    const save = mutation();
    renderForm(save);
    fireEvent.change(screen.getByLabelText('Property name'), { target: { value: 'Home' } });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'residential' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Add property' }));
    await vi.waitFor(() => {
      expect(save.mutate).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Home', kind: 'residential' }),
        expect.anything(),
      );
    });
  });
});
