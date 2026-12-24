// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, vi } from 'vitest';
import { resetOfflineState } from '../offline/state.ts';
import { dropCopy, openCopyFor } from '../offline/store.ts';

// What every test of the offline copy needs around it: a copy of its own,
// opened before each test and deleted after, and a fetch that fails the way
// a lost signal does. The files that use it (`src/api/*.offline.test.ts`)
// load `fake-indexeddb/auto` themselves, because that import must run
// before anything reads `indexedDB`.

/** The account whose copy these tests open; the id shape the Worker makes. */
export const OFFLINE_TEST_USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/** A fetch that fails the way a lost signal does. */
export function failingFetch(): ReturnType<typeof vi.fn> {
  return vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
}

/**
 * Give every test in the calling file a fresh, empty offline copy, and take
 * it away afterwards along with anything the test stubbed. Called at the top
 * level of the file, which is where Vitest registers hooks.
 */
export function withOfflineCopy(): void {
  beforeEach(async () => {
    resetOfflineState();
    await openCopyFor(OFFLINE_TEST_USER);
  });

  afterEach(async () => {
    await dropCopy();
    vi.unstubAllGlobals();
  });
}
