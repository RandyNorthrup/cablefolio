// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMediaQuery } from './use-media-query.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useMediaQuery', () => {
  it('reads false when the environment has no matchMedia', () => {
    // src/test-setup.ts takes jsdom's away; the hook must not throw.
    const { result } = renderHook(() => useMediaQuery('(width >= 64rem)'));
    expect(result.current).toBe(false);
  });

  it('reflects the query and updates when it changes', () => {
    let listener: (() => void) | null = null;
    let matches = false;
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return matches;
      },
      media: query,
      addEventListener: (_event: string, callback: () => void) => {
        listener = callback;
      },
      removeEventListener: () => {
        listener = null;
      },
    }));
    const { result } = renderHook(() => useMediaQuery('(width >= 64rem)'));
    expect(result.current).toBe(false);
    act(() => {
      matches = true;
      listener?.();
    });
    expect(result.current).toBe(true);
  });
});
