// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../App.tsx';
import { drainQueue } from './queue.ts';
import { keepSending, useOfflineCopy } from './session.ts';
import { countQueued, resetOfflineState, setOfflineState } from './state.ts';
import type * as Queue from './queue.ts';
import type { ReactNode } from 'react';

// When the changes waiting on this device are sent. What a send does with each
// of them is the queue's own business (queue.test.ts), so here it is stood in
// for: a round lands what the test says it lands.

vi.mock('./queue.ts', async (original) => ({
  ...(await original<typeof Queue>()),
  drainQueue: vi.fn(),
}));

const drain = vi.mocked(drainQueue);

/** A round in which everything waiting lands. */
function allLand(): void {
  drain.mockImplementation(async () => {
    setOfflineState({ queued: 0 });
    return await Promise.resolve(1);
  });
}

/** Whether the browser says it has a connection. */
function connection(onLine: boolean): void {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(onLine);
}

beforeEach(() => {
  resetOfflineState();
  drain.mockReset().mockResolvedValue(0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('keepSending', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('tries a waiting change again by itself, less and less often, until it lands', async () => {
    const onRound = vi.fn();
    const stop = keepSending(onRound);
    await vi.advanceTimersByTimeAsync(60_000);
    // Nothing waits, so nothing is tried.
    expect(drain).not.toHaveBeenCalled();
    countQueued();
    await vi.advanceTimersByTimeAsync(2000);
    expect(drain).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3999);
    expect(drain).toHaveBeenCalledTimes(1);
    allLand();
    await vi.advanceTimersByTimeAsync(1);
    expect(drain).toHaveBeenCalledTimes(2);
    expect(onRound.mock.calls).toEqual([[0], [1]]);
    // It landed, so the trying stops.
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(drain).toHaveBeenCalledTimes(2);
    stop();
  });

  it('starts over when another change joins, or when the connection comes back', async () => {
    const stop = keepSending(vi.fn());
    countQueued();
    await vi.advanceTimersByTimeAsync(2000 + 4000 + 8000);
    expect(drain).toHaveBeenCalledTimes(3);
    countQueued();
    await vi.advanceTimersByTimeAsync(2000);
    expect(drain).toHaveBeenCalledTimes(4);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(drain).toHaveBeenCalledTimes(5);
    stop();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(drain).toHaveBeenCalledTimes(5);
  });

  it('sends nothing while the browser says there is no connection', async () => {
    connection(false);
    const stop = keepSending(vi.fn());
    countQueued();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(drain).not.toHaveBeenCalled();
    connection(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(drain).toHaveBeenCalledTimes(1);
    stop();
  });

  it('goes on after a round that failed on this device', async () => {
    const warned = vi.spyOn(console, 'warn').mockReturnValue();
    drain.mockRejectedValueOnce(new Error('The database is closed'));
    const stop = keepSending(vi.fn());
    countQueued();
    await vi.advanceTimersByTimeAsync(2000 + 4000);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(drain).toHaveBeenCalledTimes(2);
    stop();
  });
});

describe('useOfflineCopy', () => {
  it('reads the page again once a waiting change lands', async () => {
    const client = createQueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    allLand();
    const { unmount } = renderHook(
      () => {
        useOfflineCopy('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
      },
      {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledTimes(1);
    });
    drain.mockResolvedValue(0);
    drain.mockClear();
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(drain).toHaveBeenCalled();
    });
    // A round that sent nothing leaves the page as it is.
    expect(invalidate).toHaveBeenCalledTimes(1);
    unmount();
  });
});
