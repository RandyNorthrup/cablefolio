// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { vi } from 'vitest';

// The Worker writes one JSON log line per request (worker/log.ts). Under
// the integration suite that is thousands of lines of noise, so the info
// level is muted here; a test that asserts on log lines installs its own
// spy, which replaces this one for that test.
function silence(): void {
  // Nothing to write.
}

vi.spyOn(console, 'info').mockImplementation(silence);
