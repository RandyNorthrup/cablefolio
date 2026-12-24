// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useSyncExternalStore } from 'react';

/**
 * Whether a CSS media query matches right now, kept in step as the viewport
 * changes. Built on `useSyncExternalStore` so a server or a test without
 * `matchMedia` reads a stable `false` rather than throwing. The rack editor
 * uses it to show its desktop inspector only where there is room for it,
 * while the phone keeps the slide-out sheet.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {
          /* no matchMedia to unsubscribe from */
        };
      }
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => {
        list.removeEventListener('change', onChange);
      };
    },
    () =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(query).matches
        : false,
    () => false,
  );
}
