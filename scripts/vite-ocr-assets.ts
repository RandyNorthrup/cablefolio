// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { OCR_ASSET_BASE, TESSERACT_VERSION } from '../shared/constants.ts';
import type { PluginOption } from 'vite';

// The label reader's OCR engine, self-hosted. Tesseract.js fetches three things
// at run time — its worker script, a WebAssembly core, and the English model —
// and by default it fetches all three from a CDN. The app never calls a third
// party, so they are served from this origin instead: copied from node_modules
// into dist/client under OCR_ASSET_BASE at build, and served from node_modules
// at the same paths in dev. They cannot go through Vite's hashed /assets/
// names, because Tesseract asks for its cores by fixed file name in one
// directory; the directory is named for the version instead, so each file is
// immutable (public/_headers) and the service worker can keep it for offline
// use (public/sw.mjs).
//
// About 15 MB in all, never committed: three ~3.9 MB cores (a phone loads
// the one its WASM support suits) and the 2.9 MB English model. Only the
// client build gets them; the Worker bundle must not.

const require = createRequire(import.meta.url);

// Each package is resolved by its literal name, so the dependency graph (knip)
// sees what the build copies from.
const PACKAGE_DIRS = {
  tesseract: () => path.dirname(require.resolve('tesseract.js/package.json')),
  core: () => path.dirname(require.resolve('tesseract.js-core/package.json')),
  english: () => path.dirname(require.resolve('@tesseract.js-data/eng/package.json')),
};

/** Each published file name under OCR_ASSET_BASE, and the installed file it is a copy of. */
export function ocrAssetSources(): Readonly<Record<string, string>> {
  const tesseract = PACKAGE_DIRS.tesseract();
  const core = PACKAGE_DIRS.core();
  const english = PACKAGE_DIRS.english();
  return {
    'worker.min.js': path.join(tesseract, 'dist', 'worker.min.js'),
    // The LSTM-only cores: plain, SIMD, and relaxed SIMD; the worker picks one.
    'tesseract-core-lstm.wasm.js': path.join(core, 'tesseract-core-lstm.wasm.js'),
    'tesseract-core-simd-lstm.wasm.js': path.join(core, 'tesseract-core-simd-lstm.wasm.js'),
    'tesseract-core-relaxedsimd-lstm.wasm.js': path.join(
      core,
      'tesseract-core-relaxedsimd-lstm.wasm.js',
    ),
    // The integer-quantized "best" English model, already gzipped.
    'eng.traineddata.gz': path.join(english, '4.0.0_best_int', 'eng.traineddata.gz'),
  };
}

/**
 * The installed Tesseract.js must be the release the path is named for: a
 * newer one under the old directory would be served as "immutable" over
 * files phones have already kept.
 */
export function assertTesseractVersion(installed: string): void {
  if (installed !== TESSERACT_VERSION) {
    throw new Error(
      `tesseract.js ${installed} is installed but OCR_ASSET_BASE names ${TESSERACT_VERSION}; change TESSERACT_VERSION with the dependency`,
    );
  }
}

function installedVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(PACKAGE_DIRS.tesseract(), 'package.json'), 'utf8'),
  );
  return typeof manifest === 'object' &&
    manifest !== null &&
    'version' in manifest &&
    typeof manifest.version === 'string'
    ? manifest.version
    : '';
}

/** The media type a published OCR file is served with in dev. */
function contentType(name: string): string {
  return name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
}

export function ocrAssets(): PluginOption {
  // The `project-map:` prefix predates the rename; see scripts/vite-app-name.ts.
  return [
    {
      name: 'project-map:ocr-assets-serve',
      apply: 'serve',
      configureServer(server) {
        const sources = ocrAssetSources();
        server.middlewares.use((request, response, next) => {
          const [pathname = ''] = (request.url ?? '').split('?', 1);
          const source = pathname.startsWith(OCR_ASSET_BASE)
            ? sources[pathname.slice(OCR_ASSET_BASE.length)]
            : undefined;
          if (source === undefined) {
            next();
            return;
          }
          response.setHeader('Content-Type', contentType(pathname));
          response.end(readFileSync(source));
        });
      },
    },
    {
      name: 'project-map:ocr-assets-build',
      apply: 'build',
      // Only the SPA's output gets the files; the Worker bundle must not.
      applyToEnvironment: (environment) => environment.name === 'client',
      buildStart() {
        assertTesseractVersion(installedVersion());
      },
      writeBundle(options) {
        const directory = path.join(options.dir ?? '', ...OCR_ASSET_BASE.split('/'));
        mkdirSync(directory, { recursive: true });
        for (const [name, source] of Object.entries(ocrAssetSources())) {
          copyFileSync(source, path.join(directory, name));
        }
      },
    },
  ];
}
