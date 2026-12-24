// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { loadConfig } from '../worker/env.ts';
import { handleError } from '../worker/http/errors.ts';
import type { AppEnv } from '../worker/app-env.ts';

// A Worker app whose config has no CREDENTIAL_KEY, for asserting that the
// sealing routes (device credentials, property access codes, the client
// vault) answer 503 credentials_unavailable rather than reaching the
// database. Mount the routes under test and drive it with app.request.

export function keylessApp(mount: (app: Hono<AppEnv>) => void): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.onError(handleError);
  app.use(async (c, next) => {
    c.set('requestId', 'test');
    c.set('config', loadConfig({ ...env, CREDENTIAL_KEY: '', CREDENTIAL_KEY_PREVIOUS: '' }));
    await next();
  });
  mount(app);
  return app;
}
