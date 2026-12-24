// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_STORAGE_KEY,
  applyStoredTheme,
  applyTheme,
  isTheme,
  readStoredTheme,
  storeTheme,
  useDarkPage,
} from './theme.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset['theme'];
});

class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

class BrokenStorage {
  getItem(): string | null {
    throw new Error('blocked');
  }
  setItem(): void {
    throw new Error('blocked');
  }
  removeItem(): void {
    throw new Error('blocked');
  }
}

describe('theme persistence', () => {
  it('recognizes only the three themes', () => {
    expect(isTheme('dark')).toBe(true);
    expect(isTheme('sepia')).toBe(false);
    expect(isTheme(null)).toBe(false);
  });

  it('defaults to system when nothing or garbage is stored', () => {
    const storage = new MemoryStorage();
    expect(readStoredTheme(storage)).toBe('system');
    storage.setItem(THEME_STORAGE_KEY, 'sepia');
    expect(readStoredTheme(storage)).toBe('system');
    expect(readStoredTheme(null)).toBe('system');
  });

  it('stores an explicit choice and removes the key for system', () => {
    const storage = new MemoryStorage();
    storeTheme(storage, 'dark');
    expect(readStoredTheme(storage)).toBe('dark');
    storeTheme(storage, 'system');
    expect(storage.items.has(THEME_STORAGE_KEY)).toBe(false);
    storeTheme(null, 'light');
  });

  it('survives storage that throws', () => {
    const broken = new BrokenStorage();
    expect(readStoredTheme(broken)).toBe('system');
    expect(() => {
      storeTheme(broken, 'dark');
    }).not.toThrow();
    expect(() => {
      storeTheme(broken, 'system');
    }).not.toThrow();
  });

  it('stamps and clears the root data attribute', () => {
    const root = document.createElement('html');
    applyTheme(root, 'dark');
    expect(root.dataset['theme']).toBe('dark');
    applyTheme(root, 'light');
    expect(root.dataset['theme']).toBe('light');
    applyTheme(root, 'system');
    expect(root.dataset['theme']).toBeUndefined();
  });

  it('stamps the stored choice at boot, and nothing when the system decides', () => {
    const storage = new MemoryStorage();
    const root = document.createElement('html');
    storage.setItem(THEME_STORAGE_KEY, 'light');
    expect(applyStoredTheme(root, storage)).toBe('light');
    expect(root.dataset['theme']).toBe('light');
    storage.removeItem(THEME_STORAGE_KEY);
    expect(applyStoredTheme(root, storage)).toBe('system');
    expect(root.dataset['theme']).toBeUndefined();
    expect(applyStoredTheme(root, new BrokenStorage())).toBe('system');
  });
});

describe('useDarkPage', () => {
  it('reads the page as dark when chosen, or when the system is, and follows a change', async () => {
    // The system's own setting, which the test flips and announces.
    let systemDark = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return query === '(prefers-color-scheme: dark)' && systemDark;
      },
      addEventListener: (_type: string, listener: () => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: () => void) => {
        listeners.delete(listener);
      },
    }));
    const root = document.documentElement;
    const { result, unmount } = renderHook(() => useDarkPage());
    expect(result.current).toBe(false);
    // The system turns dark while the page is open.
    act(() => {
      systemDark = true;
      for (const listener of listeners) {
        listener();
      }
    });
    expect(result.current).toBe(true);
    // Chosen light on this device: the choice beats the system's setting.
    act(() => {
      applyTheme(root, 'light');
    });
    await waitFor(() => {
      expect(result.current).toBe(false);
    });
    // Chosen dark while the system is light again.
    systemDark = false;
    act(() => {
      applyTheme(root, 'dark');
    });
    await waitFor(() => {
      expect(result.current).toBe(true);
    });
    // Back to following the system, which is light.
    act(() => {
      applyTheme(root, 'system');
    });
    await waitFor(() => {
      expect(result.current).toBe(false);
    });
    unmount();
    expect(listeners.size).toBe(0);
  });
});
