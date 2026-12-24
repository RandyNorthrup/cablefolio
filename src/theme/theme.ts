// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

// Three-state theme: follow the system, or force light/dark. The choice is a
// per-device convenience kept in localStorage; when storage is unavailable
// the app simply follows the system.

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

// The `project-map.` prefix predates the per-deployment name (2026-11-13) and
// stays: renaming it would forget what every device already saved.
export const THEME_STORAGE_KEY = 'project-map.theme';

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

export function readStoredTheme(storage: Pick<Storage, 'getItem'> | null): Theme {
  try {
    const stored = storage?.getItem(THEME_STORAGE_KEY);
    return isTheme(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function storeTheme(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null,
  theme: Theme,
): void {
  try {
    if (theme === 'system') {
      storage?.removeItem(THEME_STORAGE_KEY);
    } else {
      storage?.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Storage can be blocked (private mode, disabled site data); the theme
    // still applies for this page load.
  }
}

/** Stamp the root element so tokens.css can override the system choice. */
export function applyTheme(root: HTMLElement, theme: Theme): void {
  if (theme === 'system') {
    delete root.dataset['theme'];
  } else {
    root.dataset['theme'] = theme;
  }
}

/**
 * Stamp the theme this device chose before anything renders. Called once at
 * boot (src/main.tsx): no component that reads the choice is mounted on every
 * page, so without this a chosen Light or Dark showed only after opening
 * Appearance or the command palette.
 */
export function applyStoredTheme(
  root: HTMLElement,
  storage: Pick<Storage, 'getItem'> | null,
): Theme {
  const theme = readStoredTheme(storage);
  applyTheme(root, theme);
  return theme;
}

/** The browser's local storage, or null where reading it throws (a locked-down browser). */
export function safeStorage(): Storage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/** The system's own light or dark setting, which the page follows unless a theme is chosen. */
const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

/** Hear the theme change: a choice made on this device (`applyTheme`), or the system's setting. */
function subscribeToDarkness(onChange: () => void): () => void {
  const watcher = new MutationObserver(onChange);
  watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const scheme =
    typeof window.matchMedia === 'function' ? window.matchMedia(DARK_SCHEME_QUERY) : null;
  scheme?.addEventListener('change', onChange);
  return () => {
    watcher.disconnect();
    scheme?.removeEventListener('change', onChange);
  };
}

/** Dark when chosen on this device (`data-theme`, stamped by `applyTheme`), else when the system is. */
function pageIsDark(): boolean {
  const chosen = document.documentElement.dataset['theme'];
  if (chosen !== undefined) {
    return chosen === 'dark';
  }
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_SCHEME_QUERY).matches;
}

function serverIsLight(): boolean {
  return false;
}

/**
 * Whether the page is drawn dark, kept in step as the theme changes while the
 * page is open — a choice made on this device, or the system's own setting.
 * For what a stylesheet cannot repaint: the map pictures the Worker
 * fetches from Mapbox in a light or a dark style (the property map, the place
 * card), so neither is a bright panel in a dark page.
 */
export function useDarkPage(): boolean {
  return useSyncExternalStore(subscribeToDarkness, pageIsDark, serverIsLight);
}

export function useTheme(): readonly [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme(safeStorage()));

  useEffect(() => {
    applyTheme(document.documentElement, theme);
  }, [theme]);

  const setTheme = useCallback((next: Theme) => {
    storeTheme(safeStorage(), next);
    setThemeState(next);
  }, []);

  return [theme, setTheme];
}
