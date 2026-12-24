// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { deployConfig, runWrangler } from './deploy-config.ts';

// Wrangler on this checkout's deployment (scripts/deploy-config.ts), for the
// npm scripts and by hand:
//
//   node scripts/wrangler.ts d1 migrations apply DB --remote
//
// `wrangler deploy` does not go through here: the build has already written
// the configuration it deploys (.wrangler/deploy/config.json).

console.info(`Using ${deployConfig()}`);
process.exitCode = runWrangler(process.argv.slice(2));
