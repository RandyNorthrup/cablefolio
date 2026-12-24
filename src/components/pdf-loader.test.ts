// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, describe, expect, it, vi } from 'vitest';

const workerOptions = { workerSrc: '' };
const getDocumentMock = vi.fn();

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: workerOptions,
  VerbosityLevel: { ERRORS: 0 },
  getDocument: getDocumentMock,
}));

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: '/assets/pdf.worker.min-test.mjs',
}));

const VALID_PDF = new TextEncoder().encode('%PDF-1.7\n');

describe('loadPdfDocument', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    workerOptions.workerSrc = '';
  });

  it('wires the self-hosted worker, renders white-backed pages, cancels on abort, and destroys cleanly', async () => {
    const cleanup = vi.fn();
    const cancel = vi.fn();
    const destroy = vi.fn(async () => {
      await Promise.resolve();
    });
    const renderMock = vi
      .fn()
      .mockReturnValueOnce({ promise: Promise.resolve(), cancel })
      .mockImplementationOnce(() => ({
        promise: new Promise<void>((_resolve, reject) => {
          cancel.mockImplementation(() => {
            const err = new Error('cancelled');
            err.name = 'RenderingCancelledException';
            reject(err);
          });
        }),
        cancel,
      }))
      .mockImplementationOnce(() => ({
        promise: Promise.reject(new Error('decode crash')),
        cancel,
      }));

    getDocumentMock.mockReturnValue({
      promise: Promise.resolve({
        numPages: 2,
        getPage: vi.fn(async () => {
          await Promise.resolve();
          return {
            getViewport: ({ scale }: { scale: number }) => ({
              width: 800 * scale,
              height: 600 * scale,
            }),
            render: renderMock,
            cleanup,
          };
        }),
      }),
      destroy,
    });

    const fillRect = vi.fn();
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue({
      fillStyle: '',
      fillRect,
    } as unknown as CanvasRenderingContext2D);

    const { loadPdfDocument } = await import('./pdf-loader.ts');
    const doc = await loadPdfDocument(VALID_PDF);
    expect(workerOptions.workerSrc).toBe('/assets/pdf.worker.min-test.mjs');
    expect(doc.pageCount).toBe(2);

    const page = await doc.getPage(1);
    expect(page.width).toBe(800);
    expect(page.height).toBe(600);

    // Pre-aborted signal skips rendering immediately.
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    await page.renderToCanvas(canvas, 2, alreadyAborted.signal);
    expect(renderMock).not.toHaveBeenCalled();

    // Normal render fills opaque white paper and calls page.cleanup().
    await page.renderToCanvas(canvas, 2);
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(fillRect).toHaveBeenCalledWith(0, 0, 1600, 1200);
    expect(cleanup).toHaveBeenCalledTimes(1);

    // Mid-render abort swallows RenderingCancelledException.
    const abortMid = new AbortController();
    const pending = page.renderToCanvas(canvas, 1, abortMid.signal);
    abortMid.abort();
    await expect(pending).resolves.toBeUndefined();

    // Real render error propagates honestly.
    await expect(page.renderToCanvas(canvas, 1)).rejects.toThrow('decode crash');

    await doc.destroy();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('rejects zero-page PDFs and missing 2D canvas contexts honestly', async () => {
    const destroy = vi.fn(async () => {
      await Promise.resolve();
    });
    getDocumentMock.mockReturnValueOnce({
      promise: Promise.resolve({ numPages: 0 }),
      destroy,
    });
    const { loadPdfDocument } = await import('./pdf-loader.ts');
    await expect(loadPdfDocument(VALID_PDF)).rejects.toThrow(/no pages/u);
    expect(destroy).toHaveBeenCalledTimes(1);

    getDocumentMock.mockReturnValueOnce({
      promise: Promise.resolve({
        numPages: 1,
        getPage: vi.fn(async () => {
          await Promise.resolve();
          return {
            getViewport: () => ({ width: 100, height: 100 }),
            render: vi.fn(),
            cleanup: vi.fn(),
          };
        }),
      }),
      destroy,
    });
    const doc = await loadPdfDocument(VALID_PDF);
    const page = await doc.getPage(1);
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue(null);
    await expect(page.renderToCanvas(canvas, 1)).rejects.toThrow(/drawing canvas/u);
  });
});
