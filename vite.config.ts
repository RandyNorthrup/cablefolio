// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import compression from 'compression';
import { defineConfig, type PluginOption } from 'vite';
import { configPath, deployConfig } from './scripts/deploy-config.ts';
import { appName, readAppName, readPlanValues } from './scripts/vite-app-name.ts';
import { markdownDocuments } from './scripts/vite-markdown.ts';
import { ocrAssets } from './scripts/vite-ocr-assets.ts';

/**
 * `vite preview` serves the built assets verbatim, but production sits behind
 * Cloudflare, which compresses text responses at the edge. Lighthouse runs
 * against the preview server, so without this the main bundle is measured at
 * its raw size (about three times what a phone actually downloads).
 */
function previewCompression(): PluginOption {
  return {
    // The `project-map:` prefix predates the rename; see scripts/vite-app-name.ts.
    name: 'project-map:preview-compression',
    configurePreviewServer(server) {
      server.middlewares.use(compression());
    },
  };
}

// The docs and QC screenshot runs (e2e/docs/run.ts) keep their own local D1/R2
// and their own port, so a run never touches a developer's data or server.
// Unset, the plugin persists to .wrangler/state and Vite serves on 5173.
const stateDir = process.env['PM_STATE_DIR'];
const devPort = process.env['PM_DEV_PORT'];

/** The deployment this build is for, and its name (`vars.APP_NAME`, the one place it is set). */
const configFile = deployConfig();
const name = readAppName(configFile);

// The Cloudflare plugin reads that configuration, runs the Worker in workerd
// during `vite dev`/`vite preview` with local D1 and R2, and on `vite build`
// emits dist/client, the Worker beside it, and the configuration that
// `wrangler deploy` then uses.
export default defineConfig({
  plugins: [
    previewCompression(),
    react(),
    // The deployment's name from its configuration into the SPA, index.html, and
    // the manifest; ahead of the Cloudflare plugin so it answers the manifest
    // in dev before anything else does.
    appName(name),
    cloudflare({
      configPath: configPath(configFile),
      ...(stateDir === undefined ? {} : { persistState: { path: stateDir } }),
    }),
    // The label reader's self-hosted OCR engine.
    ocrAssets(),
    // The guide, trust pages, and changelog, converted at build.
    markdownDocuments(name, readPlanValues(name, configFile)),
  ],
  ...(devPort === undefined ? {} : { server: { port: Number(devPort), strictPort: true } }),
  // A docs or QC run keeps its own dependency cache beside its state, too.
  // Worktrees share one node_modules (a junction), so they shared
  // node_modules/.vite, and two servers re-optimizing it at once handed one
  // page two copies of React ("Invalid hook call", 2026-11-16).
  ...(stateDir === undefined ? {} : { cacheDir: `${stateDir}-vite` }),
  build: {
    // Maps are written for decoding a production stack trace locally, but
    // 'hidden' leaves no sourceMappingURL in the bundles, and
    // public/.assetsignore keeps every *.map out of the deploy: a published
    // map would hand anyone the client's original TypeScript, comments and all.
    // scripts/public-assets.test.ts pins both.
    sourcemap: 'hidden',
  },
});
