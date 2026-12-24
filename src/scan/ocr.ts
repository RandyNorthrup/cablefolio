// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as Tesseract from 'tesseract.js';
import { OCR_ASSET_BASE } from '../../shared/constants.ts';
import { OCR_MAC_CHARACTERS, OCR_SERIAL_CHARACTERS } from '../constants.ts';
import type { FillField } from '../../shared/label-match.ts';

// The OCR engine behind "Read text": Tesseract.js, on the device, in a Web
// Worker. Only the reader panel imports this module, and the panel is its own
// lazy chunk, so the app's main and authenticated bundles carry none of it.
//
// Left to its defaults Tesseract.js fetches its worker, its WebAssembly core,
// and its English model from a CDN. Every one of the three paths is set here
// to this origin's copy (scripts/vite-ocr-assets.ts), and the worker is
// started from its own URL rather than from a blob, so nothing is fetched
// from anywhere else and the page's CSP needs no `blob:` worker source.

/** Where the engine's files are: this origin, the versioned directory, nothing else. */
export const OCR_WORKER_OPTIONS = {
  workerPath: `${OCR_ASSET_BASE}worker.min.js`,
  corePath: OCR_ASSET_BASE,
  langPath: OCR_ASSET_BASE,
  workerBlobURL: false,
  gzip: true,
} as const satisfies Partial<Tesseract.WorkerOptions>;

/** How the framed text is laid out: one line (a serial, a MAC) or a block (a whole sticker). */
export type TextShape = 'line' | 'block';

const PAGE_SEGMENTATION: Readonly<Record<TextShape, Tesseract.PSM>> = {
  line: Tesseract.PSM.SINGLE_LINE,
  block: Tesseract.PSM.SINGLE_BLOCK,
};

/**
 * The characters OCR may choose among when filling one field: a MAC is hex
 * and separators, a serial or a cable ID letters, digits, and separators.
 * Reading to find a record allows everything, since a sticker says more.
 */
export function characterSet(field: FillField | null): string {
  if (field === null) {
    return '';
  }
  return field === 'mac' ? OCR_MAC_CHARACTERS : OCR_SERIAL_CHARACTERS;
}

/** What was read: the text, and how sure the engine was of it (0–100). */
export interface TextReading {
  readonly text: string;
  readonly confidence: number;
}

export interface OcrReader {
  readonly read: (
    image: HTMLCanvasElement,
    shape: TextShape,
    field: FillField | null,
  ) => Promise<TextReading>;
  readonly stop: () => Promise<void>;
}

/**
 * Start the engine: the worker, the core this device's WebAssembly suits,
 * and the English model (from the IndexedDB cache after the first time).
 * Started when the panel opens, so the first read does not wait for it.
 */
export async function startOcr(): Promise<OcrReader> {
  const worker = await Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, OCR_WORKER_OPTIONS);
  return {
    read: async (image, shape, field) => {
      await worker.setParameters({
        tessedit_pageseg_mode: PAGE_SEGMENTATION[shape],
        tessedit_char_whitelist: characterSet(field),
      });
      const { data } = await worker.recognize(image);
      return { text: data.text, confidence: data.confidence };
    },
    stop: async () => {
      await worker.terminate();
    },
  };
}
