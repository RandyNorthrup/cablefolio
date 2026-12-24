// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OCR_ASSET_BASE, TESSERACT_VERSION } from '../shared/constants.ts';
import { assertTesseractVersion, ocrAssetSources } from './vite-ocr-assets.ts';

// The label reader's OCR files are copied out of node_modules at build. Every
// file Tesseract.js asks for under OCR_ASSET_BASE must exist there, under the
// exact name it asks for, or a phone gets a 404 the first time it reads a
// label; and the directory's version must be the installed one, or "immutable"
// files would change under the same path.

/** Cloudflare refuses a static asset over 25 MiB. */
const ASSET_LIMIT_BYTES = 25 * 1024 * 1024;

describe('OCR assets', () => {
  it('copies the worker, the three LSTM cores, and the English model, each one present and small enough', () => {
    const sources = ocrAssetSources();
    expect(Object.keys(sources).toSorted()).toEqual([
      'eng.traineddata.gz',
      'tesseract-core-lstm.wasm.js',
      'tesseract-core-relaxedsimd-lstm.wasm.js',
      'tesseract-core-simd-lstm.wasm.js',
      'worker.min.js',
    ]);
    const missing = Object.values(sources).filter((source) => !existsSync(source));
    expect(missing).toEqual([]);
    const oversized = Object.values(sources).filter(
      (source) => statSync(source).size > ASSET_LIMIT_BYTES,
    );
    expect(oversized).toEqual([]);
    // The model is gzipped, as Tesseract.js fetches it with `gzip: true`.
    const model = readFileSync(sources['eng.traineddata.gz'] ?? '');
    expect([model[0], model[1]]).toEqual([0x1f, 0x8b]);
  });

  it('asks the worker for exactly the core names it loads from a directory', () => {
    // Tesseract.js builds the core's name from the directory it is given.
    const loader = readFileSync(
      path.join(
        path.dirname(ocrAssetSources()['worker.min.js'] ?? ''),
        '..',
        'src',
        'worker-script',
        'browser',
        'getCore.js',
      ),
      'utf8',
    );
    for (const name of Object.keys(ocrAssetSources()).filter((key) => key.includes('lstm'))) {
      expect(loader).toContain(name);
    }
  });

  it('refuses a build whose installed Tesseract.js is not the one the path is named for', () => {
    expect(OCR_ASSET_BASE).toBe(`/ocr/tesseract-${TESSERACT_VERSION}/`);
    expect(() => {
      assertTesseractVersion(TESSERACT_VERSION);
    }).not.toThrow();
    expect(() => {
      assertTesseractVersion('8.0.0');
    }).toThrow(/tesseract\.js 8\.0\.0 is installed/u);
    const installed: unknown = JSON.parse(
      readFileSync(
        path.join(path.dirname(ocrAssetSources()['worker.min.js'] ?? ''), '..', 'package.json'),
        'utf8',
      ),
    );
    expect(installed).toMatchObject({ version: TESSERACT_VERSION });
  });
});
