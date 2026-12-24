// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_FILENAME_MAX_LENGTH,
  ATTACHMENT_TITLE_MAX_LENGTH,
} from '../../shared/constants.ts';
import { isPlanPdf } from '../../shared/schemas/plan.ts';
import { loadPdfDocument } from './pdf-loader.ts';
import {
  type CanvasBlobSource,
  computeRenderScale,
  defaultSheetTitle,
  describePdfError,
  encodeCanvasForUpload,
  hasPdfSignature,
  pdfStem,
  presetMaxEdge,
  sheetBatchRange,
  sheetUploadFilename,
} from './pdf-sheet.ts';

const ENCODER = new TextEncoder();

describe('pdf-sheet helpers', () => {
  it('identifies plan PDFs only and rejects non-plan PDFs or plan images', () => {
    expect(isPlanPdf({ kind: 'plan', contentType: 'application/pdf' })).toBe(true);
    expect(isPlanPdf({ kind: 'invoice', contentType: 'application/pdf' })).toBe(false);
    expect(isPlanPdf({ kind: 'manual', contentType: 'application/pdf' })).toBe(false);
    expect(isPlanPdf({ kind: 'plan', contentType: 'image/png' })).toBe(false);
  });

  it('detects the %PDF signature within the 1024-byte preamble window and rejects non-PDF bytes', async () => {
    expect(hasPdfSignature(ENCODER.encode('%PDF-1.7\n'))).toBe(true);
    const padded = new Uint8Array(64);
    padded.set(ENCODER.encode('%PDF-1.4'), 16);
    expect(hasPdfSignature(padded)).toBe(true);

    const tooLate = new Uint8Array(1100);
    tooLate.set(ENCODER.encode('%PDF-1.7'), 1025);
    expect(hasPdfSignature(tooLate)).toBe(false);
    expect(hasPdfSignature(ENCODER.encode('not a pdf'))).toBe(false);
    expect(hasPdfSignature(new Uint8Array(0))).toBe(false);

    await expect(loadPdfDocument(new Uint8Array(0))).rejects.toThrow(/readable PDF/u);
    await expect(loadPdfDocument(ENCODER.encode('<html>nope</html>'))).rejects.toThrow(
      /readable PDF/u,
    );
  });

  it('scales to the target longest edge, clamps canvas pixel area, and rejects invalid sizes', () => {
    const landscape = computeRenderScale(792, 612, 2400);
    expect(landscape).toEqual({ scale: 2400 / 792, width: 2400, height: 1855 });

    const portrait = computeRenderScale(612, 792, 1600);
    expect(portrait).toEqual({ scale: 1600 / 792, width: 1236, height: 1600 });

    const clamped = computeRenderScale(1000, 1000, 4000, 1_000_000);
    expect(clamped?.width).toBe(1000);
    expect(clamped?.height).toBe(1000);

    expect(computeRenderScale(0, 600, 1600)).toBeNull();
    expect(computeRenderScale(600, -10, 1600)).toBeNull();
    expect(computeRenderScale(Number.NaN, 600, 1600)).toBeNull();
    expect(computeRenderScale(600, 600, Number.POSITIVE_INFINITY)).toBeNull();
    expect(computeRenderScale(600, 600, 1600, 0)).toBeNull();

    expect(presetMaxEdge('standard')).toBe(1600);
    expect(presetMaxEdge('high')).toBe(2400);
    expect(presetMaxEdge('detail')).toBe(3200);
  });

  it('builds bounded stems, default titles, and safe upload filenames', () => {
    expect(pdfStem(String.raw`C:\plans\Level 2 As-Built.PDF`)).toBe('Level 2 As-Built');
    expect(pdfStem('/tmp/.pdf')).toBe('Floor plan');
    expect(defaultSheetTitle('Office.pdf', 1, 1)).toBe('Office');
    expect(defaultSheetTitle('Office.pdf', 3, 5)).toBe('Office — Sheet 3');

    const longName = `${'A'.repeat(200)}.pdf`;
    const multiTitle = defaultSheetTitle(longName, 12, 20);
    expect(multiTitle.length).toBeLessThanOrEqual(ATTACHMENT_TITLE_MAX_LENGTH);
    expect(multiTitle.endsWith(' — Sheet 12')).toBe(true);
    expect(defaultSheetTitle(longName, 1, 1)).toHaveLength(ATTACHMENT_TITLE_MAX_LENGTH);

    expect(sheetUploadFilename('HQ North / Floor 1.pdf', 4, 'png')).toBe('floor-1-sheet-4.png');
    expect(sheetUploadFilename('###.pdf', 2, 'webp')).toBe('floor-plan-sheet-2.webp');
    expect(sheetUploadFilename(longName, 9, 'jpg').length).toBeLessThanOrEqual(
      ATTACHMENT_FILENAME_MAX_LENGTH,
    );
  });

  it('paginates thumbnail batches and clamps out-of-range batch indices', () => {
    expect(sheetBatchRange(0, 0)).toEqual({
      batchIndex: 0,
      batchCount: 0,
      start: 0,
      end: 0,
      pages: [],
    });
    expect(sheetBatchRange(-2, 15, 12)).toEqual({
      batchIndex: 0,
      batchCount: 2,
      start: 1,
      end: 12,
      pages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    });
    expect(sheetBatchRange(99, 15, 12)).toEqual({
      batchIndex: 1,
      batchCount: 2,
      start: 13,
      end: 15,
      pages: [13, 14, 15],
    });
  });

  it('translates PDF.js exception names into clear operator copy', () => {
    const locked = new Error('Need password');
    locked.name = 'PasswordException';
    expect(describePdfError(locked)).toMatch(/password-protected/u);

    const invalid = new Error('bad xref');
    invalid.name = 'InvalidPDFException';
    expect(describePdfError(invalid)).toMatch(/not a readable PDF/u);

    const format = new Error('bad header');
    format.name = 'FormatError';
    expect(describePdfError(format)).toMatch(/not a readable PDF/u);

    const missing = new Error('404');
    missing.name = 'MissingPDFException';
    expect(describePdfError(missing)).toMatch(/could not be found/u);

    expect(describePdfError(new Error('Custom upload failure'))).toBe('Custom upload failure');
    expect(describePdfError(new Error(' '.repeat(3)))).toBe('The PDF could not be opened.');
    expect(describePdfError('non-error')).toBe('The PDF could not be opened.');
  });

  it('encodes as PNG first, falls back to WebP/JPEG over the size cap, aligns extension to browser blob type, and throws honestly when oversized', async () => {
    const pngCanvas: CanvasBlobSource = {
      toBlob(callback, type) {
        callback(new Blob([new Uint8Array(120)], { type: type ?? 'image/png' }));
      },
    };
    const pngFile = await encodeCanvasForUpload(pngCanvas, 'Tower.pdf', 1, 500);
    expect(pngFile.type).toBe('image/png');
    expect(pngFile.name).toBe('tower-sheet-1.png');

    // Oversized PNG triggers fallback to WebP.
    const fallbackCanvas: CanvasBlobSource = {
      toBlob(callback, type) {
        if (type === 'image/png') {
          callback(new Blob([new Uint8Array(1000)], { type: 'image/png' }));
          return;
        }
        callback(new Blob([new Uint8Array(250)], { type: 'image/webp' }));
      },
    };
    const webpFile = await encodeCanvasForUpload(fallbackCanvas, 'Tower.pdf', 2, 500);
    expect(webpFile.type).toBe('image/webp');
    expect(webpFile.name).toBe('tower-sheet-2.webp');

    // Browser ignoring image/webp and returning image/png keeps .png extension.
    const safariCanvas: CanvasBlobSource = {
      toBlob(callback, type) {
        if (type === 'image/png') {
          callback(null);
          return;
        }
        if (type === 'image/webp') {
          callback(new Blob([new Uint8Array(200)], { type: 'image/png' }));
          return;
        }
        callback(new Blob([new Uint8Array(200)], { type: 'image/jpeg' }));
      },
    };
    const safariFile = await encodeCanvasForUpload(safariCanvas, 'Tower.pdf', 3, 500);
    expect(safariFile.type).toBe('image/png');
    expect(safariFile.name).toBe('tower-sheet-3.png');

    // Empty blob skipped, JPEG chosen next.
    const jpegCanvas: CanvasBlobSource = {
      toBlob(callback, type) {
        if (type === 'image/jpeg') {
          callback(new Blob([new Uint8Array(180)], { type: '' }));
          return;
        }
        callback(new Blob([]));
      },
    };
    const jpegFile = await encodeCanvasForUpload(jpegCanvas, 'Tower.pdf', 4, 500);
    expect(jpegFile.type).toBe('image/jpeg');
    expect(jpegFile.name).toBe('tower-sheet-4.jpg');

    const emptyCanvas: CanvasBlobSource = {
      toBlob(callback) {
        callback(null);
      },
    };
    await expect(encodeCanvasForUpload(emptyCanvas, 'Tower.pdf', 1, 500)).rejects.toThrow(
      /Could not turn/u,
    );

    const hugeCanvas: CanvasBlobSource = {
      toBlob(callback, type) {
        callback(new Blob([new Uint8Array(2048)], { type: type ?? 'image/png' }));
      },
    };
    await expect(encodeCanvasForUpload(hugeCanvas, 'Tower.pdf', 1, 500)).rejects.toThrow(
      /lower resolution/u,
    );
  });
});
