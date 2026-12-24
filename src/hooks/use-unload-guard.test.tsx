// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { QueryClientProvider, useMutation } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../App.tsx';
import { useUnloadGuardWhileSaving } from './use-unload-guard.ts';

function Saver({ finish }: { readonly finish: Promise<void> }) {
  useUnloadGuardWhileSaving();
  const save = useMutation({
    mutationFn: async () => {
      await finish;
    },
  });
  return (
    <button
      type="button"
      onClick={() => {
        save.mutate();
      }}
    >
      {save.isPending ? 'Saving' : 'Save'}
    </button>
  );
}

function leaveAttempt(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  fireEvent(window, event);
  return event.defaultPrevented;
}

describe('useUnloadGuardWhileSaving', () => {
  it('asks the browser to confirm leaving only while a write is in flight', async () => {
    let finish: (() => void) | undefined;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Saver finish={done} />
      </QueryClientProvider>,
    );
    expect(leaveAttempt()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Saving' });
    expect(leaveAttempt()).toBe(true);
    await act(async () => {
      finish?.();
      await done;
    });
    await screen.findByRole('button', { name: 'Save' });
    expect(leaveAttempt()).toBe(false);
  });
});
