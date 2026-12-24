// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from '../i18n/index.ts';
import { hasPdfSignature, type PdfSheetDocument, type PdfSheetPage } from './pdf-sheet.ts';

// Lazy, self-hosted PDF.js loader for the floor-plan sheet picker. Both
// `pdfjs-dist` and its worker bundle are loaded only when a technician opens a
// PDF, and the worker URL resolves to this origin's hashed Vite asset (no CDN
// calls, no `blob:` worker URL, compatible with strict `script-src 'self'`).

const PAPER_BACKGROUND = '#ffffff';

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function isCancellation(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'RenderingCancelledException' || error.name === 'AbortException')
  );
}

/** Open a PDF byte buffer in the self-hosted PDF.js worker. */
export async function loadPdfDocument(bytes: Uint8Array): Promise<PdfSheetDocument> {
  if (bytes.byteLength === 0 || !hasPdfSignature(bytes)) {
    throw new Error(t('pdf_sheet.not_readable'));
  }
  const [pdfjs, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

  // Hand PDF.js a copy because transfer detaches the underlying ArrayBuffer.
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableWorkerRendering: true,
    useWorkerFetch: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });
  const doc = await loadingTask.promise;
  if (doc.numPages < 1) {
    await loadingTask.destroy();
    throw new Error(t('pdf_sheet.no_pages'));
  }

  return {
    pageCount: doc.numPages,
    async getPage(sheetNumber: number): Promise<PdfSheetPage> {
      const page = await doc.getPage(sheetNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      return {
        sheetNumber,
        width: baseViewport.width,
        height: baseViewport.height,
        async renderToCanvas(canvas, scale, signal) {
          if (isAborted(signal)) {
            return;
          }
          const viewport = page.getViewport({ scale });
          const width = Math.max(1, Math.round(viewport.width));
          const height = Math.max(1, Math.round(viewport.height));
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d');
          if (context === null) {
            throw new Error(t('pdf_sheet.canvas_blocked'));
          }
          context.fillStyle = PAPER_BACKGROUND;
          context.fillRect(0, 0, width, height);

          const task = page.render({
            canvas,
            canvasContext: context,
            viewport,
            background: PAPER_BACKGROUND,
          });
          const onAbort = () => {
            task.cancel();
          };
          signal?.addEventListener('abort', onAbort, { once: true });
          try {
            await task.promise;
          } catch (error: unknown) {
            if (isAborted(signal) && isCancellation(error)) {
              return;
            }
            throw error;
          } finally {
            signal?.removeEventListener('abort', onAbort);
            page.cleanup();
          }
        },
      };
    },
    async destroy() {
      await loadingTask.destroy();
    },
  };
}
