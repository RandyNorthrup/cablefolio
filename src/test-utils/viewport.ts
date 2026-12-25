// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { vi } from 'vitest';

// jsdom has no layout, and src/test-setup.ts takes its matchMedia away, so every
// media query reads false and a test sees the phone layout. One stub here answers "yes" to whatever is asked,
// which is what the editor pages need to draw their desktop board and what the
// rack inspector has always needed.

const noop = () => {
  /* matchMedia listener stub: nothing to subscribe to in jsdom */
};

/**
 * Measure every observed frame (useElementWidth) at `width` CSS pixels. jsdom
 * has no ResizeObserver, so without this a drawing that fits itself to its
 * frame — the topology map, the floor plan — never hears a width at all.
 */
export function stubFrameWidth(width: number): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly report: (entries: { contentRect: { width: number } }[]) => void;
      constructor(report: (entries: { contentRect: { width: number } }[]) => void) {
        this.report = report;
      }
      observe(): void {
        this.report([{ contentRect: { width } }]);
      }
      disconnect(): void {
        /* nothing to stop */
      }
    },
  );
}

/** Turn the viewport wide, so desktop-only layout (the editor panels) is drawn. */
export function stubWideViewport(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: noop,
    removeEventListener: noop,
    addListener: noop,
    removeListener: noop,
    dispatchEvent: () => false,
  }));
}
