// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { OCR_ASSET_BASE } from '../../shared/constants.ts';
import { OCR_MAC_CHARACTERS } from '../constants.ts';
import { characterSet, OCR_WORKER_OPTIONS } from './ocr.ts';

// The OCR engine is self-hosted: every file Tesseract.js fetches — its worker,
// its WebAssembly core, its English model — comes from this origin's versioned
// directory, and the worker starts from its own URL rather than a blob. Left to
// its defaults it would fetch all three from a CDN.

describe('OCR_WORKER_OPTIONS', () => {
  it('names no third-party URL: every path is this origin’s OCR directory', () => {
    const paths = [
      OCR_WORKER_OPTIONS.workerPath,
      OCR_WORKER_OPTIONS.corePath,
      OCR_WORKER_OPTIONS.langPath,
    ];
    for (const path of paths) {
      // Root-relative: resolved against this origin, never another host.
      expect(path.startsWith(OCR_ASSET_BASE)).toBe(true);
      expect(path.startsWith('//')).toBe(false);
      expect(new URL(path, 'https://map.example').origin).toBe('https://map.example');
    }
    expect(OCR_ASSET_BASE).toMatch(/^\/ocr\/tesseract-\d+\.\d+\.\d+\/$/u);
    // A worker from a blob would need `blob:` in the CSP and could not be cached offline.
    expect(OCR_WORKER_OPTIONS.workerBlobURL).toBe(false);
    // The model is the gzipped file the build copies, not the bare one.
    expect(OCR_WORKER_OPTIONS.gzip).toBe(true);
    expect(JSON.stringify(OCR_WORKER_OPTIONS)).not.toMatch(/https?:|jsdelivr|unpkg/u);
  });

  it('lets OCR choose only the characters the field holds, and anything when finding a record', () => {
    expect(characterSet('mac')).toBe(OCR_MAC_CHARACTERS);
    expect(characterSet('mac')).not.toContain('O');
    expect(characterSet('serial')).toContain('O');
    expect(characterSet('cableId')).toContain('-');
    expect(characterSet(null)).toBe('');
  });
});
