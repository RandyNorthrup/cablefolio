// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';

// The SPA's name is the deployment's (wrangler.jsonc `vars.APP_NAME`), written
// in at build by scripts/vite-app-name.ts as `import.meta.env.APP_NAME`; the
// test project is given it the same way (vitest.config.ts). A bundle built
// without the plugin must say so rather than show a blank name.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('APP_NAME', () => {
  it('is the name the build wrote in', async () => {
    const { APP_NAME } = await import('./app-name.ts');
    expect(APP_NAME).toBe(import.meta.env.APP_NAME);
    expect(APP_NAME.trim()).not.toBe('');
  });

  it('refuses a bundle built without a name', async () => {
    vi.stubEnv('APP_NAME', '');
    vi.resetModules();
    await expect(import('./app-name.ts')).rejects.toThrow(/APP_NAME was not written in at build/u);
  });
});
