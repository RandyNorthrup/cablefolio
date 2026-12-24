// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { vi } from 'vitest';
import type { PreparedPhoto } from '../photos/prepare.ts';

// Resizing a picked photo needs a real canvas decoder, which jsdom has none
// of, so every test that picks one puts this module in front of
// `src/photos/prepare.ts`:
//
//   vi.mock('../photos/prepare.ts', async () => await import('../test-utils/prepare-stub.ts'));
//
// One stub, so the gallery and the floor plan agree about what a prepared
// photo is. The upload path itself is proved in PhotoGallery.test.tsx and
// the resize itself in src/photos/prepare.test.ts, which use the real one.

/** Stands in for the browser resize: a full-size blob, a thumbnail, and the size. */
export const preparePhoto = vi.fn(
  async (): Promise<PreparedPhoto> =>
    await Promise.resolve({
      file: new Blob(['full'], { type: 'image/jpeg' }),
      thumb: new Blob(['thumb'], { type: 'image/jpeg' }),
      width: 2048,
      height: 1536,
    }),
);

/** The real module's error class, which the pickers catch to say a file is unreadable. */
export class UnreadableImageError extends Error {}
