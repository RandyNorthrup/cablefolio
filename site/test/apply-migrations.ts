// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

// The site Worker's D1 (site/migrations), applied before its integration
// tests as test/apply-migrations.ts does for the app's. applyD1Migrations()
// only applies what has not been applied, so running it again is safe.
await applyD1Migrations(env.SITE_DB, env.TEST_MIGRATIONS);
