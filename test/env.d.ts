// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Test-only binding injected by vitest.config.ts (see the `worker` project),
// plus the main-module declaration that types `exports.default` from
// "cloudflare:workers" as the Worker under test.
import type * as WorkerModule from '../worker/index.ts';
import type { D1Migration } from 'cloudflare:test';

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      // Secrets injected by vitest.config.ts for the worker project.
      AUTH_USERNAME: string;
      AUTH_PASSWORD_HASH: string;
      SESSION_SECRET: string;
      CREDENTIAL_KEY: string;
      CREDENTIAL_KEY_PREVIOUS: string;
    }
    interface GlobalProps {
      mainModule: typeof WorkerModule;
    }
  }
}

export {};
