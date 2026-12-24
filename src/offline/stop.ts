// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { resetOfflineState } from './state.ts';
import { dropCopy } from './store.ts';

// On its own, apart from session.ts, because the sign-in page needs only this:
// what keeps the copy up to date comes with the signed-in app.

/** Close and delete the copy, and forget what the app was saying about it. */
export async function stopOfflineCopy(): Promise<void> {
  await dropCopy();
  resetOfflineState();
}
