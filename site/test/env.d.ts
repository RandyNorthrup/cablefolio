// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// What vitest.config.ts's `site-worker` project injects beside the bindings
// site/wrangler.jsonc declares: the migration list, and the Worker's secrets.
import type * as SiteWorkerModule from '../worker/index.ts';
import type { D1Migration } from 'cloudflare:test';

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[];
      TURNSTILE_SECRET: string;
      MAIL_FROM: string;
      NOTIFY_TO: string;
    }
    interface GlobalProps {
      mainModule: typeof SiteWorkerModule;
    }
  }
}

export {};
