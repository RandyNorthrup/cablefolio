// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { vi } from 'vitest';

// jsdom has neither a camera nor a barcode decoder, so every test that
// drives the scan panel stubs the same two globals. One stub, so the tests
// agree about what a browser that can scan looks like.

/** One decoded code per frame, whatever the frame holds. */
async function oneCode(value: string, format: string) {
  return await Promise.resolve([{ rawValue: value, format }]);
}

/** A stream with no tracks: enough for the panel to start reading frames. */
async function openStream() {
  return await Promise.resolve({ getTracks: () => [] });
}

/** A browser whose camera works and whose decoder reads `value` every time. */
export function stubScanner(value: string, format = 'code_128'): void {
  const detect = vi.fn(async () => await oneCode(value, format));
  vi.stubGlobal(
    'BarcodeDetector',
    class {
      detect = detect;
    },
  );
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(openStream) } });
}
