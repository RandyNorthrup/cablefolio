// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

// Setup files run outside the per-test-file storage isolation and may run
// more than once. applyD1Migrations() only applies migrations that have not
// been applied yet, so calling it unconditionally is safe. The migration list
// is read from ./migrations by vitest.config.ts and injected as a binding.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
