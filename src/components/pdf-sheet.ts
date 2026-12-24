// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ATTACHMENT_FILENAME_MAX_LENGTH,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TITLE_MAX_LENGTH,
  BYTES_PER_MEBIBYTE,
  PDF_SIGNATURE,
} from '../../shared/constants.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import { t } from '../i18n/index.ts';

// Pure sizing, naming, pagination, signature, and image-encoding helpers for
// the PDF floor-plan sheet picker. Kept separate from pdfjs-dist so unit tests
// verify every bound and fallback without loading the PDF engine.

/** Local blueprint sets can hold dozens of vector sheets even though one saved underlay is capped at ATTACHMENT_MAX_BYTES. */
export const PDF_INPUT_MAX_BYTES = 100 * BYTES_PER_MEBIBYTE;
/** Longest edge of each sheet thumbnail inside the picker grid. */
export const PDF_THUMBNAIL_MAX_EDGE = 240;
/** Longest edge of the interactive preview for the chosen sheet. */
export const PDF_PREVIEW_MAX_EDGE = 960;
/** Thumbnails rendered per page of the picker, keeping large blueprint sets fast on phones. */
export const PDF_SHEETS_PER_BATCH = 12;
/** 16 MP (4096 x 4096): mobile WebKit refuses larger backing stores on <canvas>. */
const PDF_MAX_CANVAS_EDGE = 4096;
export const PDF_MAX_CANVAS_PIXELS = PDF_MAX_CANVAS_EDGE * PDF_MAX_CANVAS_EDGE;
/** Per PDF 1.7 §7.5.2, `%PDF` may sit anywhere inside the first 1024 bytes. */
const PDF_HEADER_SCAN_BYTES = 1024;

export const PDF_EXPORT_PRESETS = [
  { id: 'standard', labelId: 'pdf_sheet.preset_standard', maxEdge: 1600 },
  { id: 'high', labelId: 'pdf_sheet.preset_high', maxEdge: 2400 },
  { id: 'detail', labelId: 'pdf_sheet.preset_detail', maxEdge: 3200 },
] as const;

export type PdfExportPresetId = (typeof PDF_EXPORT_PRESETS)[number]['id'];

export const DEFAULT_PDF_PRESET: PdfExportPresetId = 'high';

interface EncodeAttempt {
  readonly mime: 'image/png' | 'image/webp' | 'image/jpeg';
  readonly extension: 'png' | 'webp' | 'jpg';
  readonly quality: number | undefined;
}

/**
 * Lossless PNG first for sharp CAD linework; stepped WebP then JPEG when a
 * dense raster blueprint exceeds ATTACHMENT_MAX_BYTES as PNG.
 */
const PDF_ENCODE_ATTEMPTS: readonly EncodeAttempt[] = [
  { mime: 'image/png', extension: 'png', quality: undefined },
  { mime: 'image/webp', extension: 'webp', quality: 0.9 },
  { mime: 'image/webp', extension: 'webp', quality: 0.78 },
  { mime: 'image/jpeg', extension: 'jpg', quality: 0.88 },
  { mime: 'image/jpeg', extension: 'jpg', quality: 0.75 },
];

export interface RenderDimensions {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
}

export interface SheetBatch {
  readonly batchIndex: number;
  readonly batchCount: number;
  readonly start: number;
  readonly end: number;
  readonly pages: readonly number[];
}

export interface CanvasBlobSource {
  readonly toBlob: (callback: (blob: Blob | null) => void, type?: string, quality?: number) => void;
}

export interface PdfSheetPage {
  readonly sheetNumber: number;
  /** Unscaled page width in PDF points (72 pt = 1 in). */
  readonly width: number;
  /** Unscaled page height in PDF points. */
  readonly height: number;
  readonly renderToCanvas: (
    canvas: HTMLCanvasElement,
    scale: number,
    signal?: AbortSignal,
  ) => Promise<void>;
}

export interface PdfSheetDocument {
  readonly pageCount: number;
  readonly getPage: (sheetNumber: number) => Promise<PdfSheetPage>;
  readonly destroy: () => Promise<void>;
}

export type PdfLoader = (bytes: Uint8Array) => Promise<PdfSheetDocument>;

const PDF_SIGNATURE_BYTES = new TextEncoder().encode(PDF_SIGNATURE);

/** Whether the bytes carry the `%PDF` magic header within the spec's 1024-byte preamble window. */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength, PDF_HEADER_SCAN_BYTES) - PDF_SIGNATURE_BYTES.byteLength;
  for (let offset = 0; offset <= limit; offset += 1) {
    let matched = true;
    for (const [index, expected] of PDF_SIGNATURE_BYTES.entries()) {
      if (bytes[offset + index] !== expected) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return true;
    }
  }
  return false;
}

/** Longest-edge pixel target for one export preset id. */
export function presetMaxEdge(id: PdfExportPresetId): number {
  const found = PDF_EXPORT_PRESETS.find((preset) => preset.id === id);
  return found === undefined ? PDF_EXPORT_PRESETS[1].maxEdge : found.maxEdge;
}

/**
 * Compute the PDF.js viewport scale and pixel size for `targetLongestEdge`,
 * shrinking only when the total pixel area would exceed `maxCanvasPixels`.
 * Returns null for zero, negative, or non-finite inputs.
 */
export function computeRenderScale(
  pageWidth: number,
  pageHeight: number,
  targetLongestEdge: number,
  maxCanvasPixels = PDF_MAX_CANVAS_PIXELS,
): RenderDimensions | null {
  if (
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight) ||
    !Number.isFinite(targetLongestEdge) ||
    !Number.isFinite(maxCanvasPixels) ||
    pageWidth <= 0 ||
    pageHeight <= 0 ||
    targetLongestEdge <= 0 ||
    maxCanvasPixels <= 0
  ) {
    return null;
  }
  const longest = Math.max(pageWidth, pageHeight);
  let scale = targetLongestEdge / longest;
  const area = pageWidth * scale * (pageHeight * scale);
  if (area > maxCanvasPixels) {
    scale *= Math.sqrt(maxCanvasPixels / area);
  }
  return {
    scale,
    width: Math.max(1, Math.round(pageWidth * scale)),
    height: Math.max(1, Math.round(pageHeight * scale)),
  };
}

/** Base title stem derived from a PDF filename or attachment label; "Floor plan" when it names nothing. */
export function pdfStem(sourceName: string): string {
  const basename = sourceName.split(/[/\\]/u).at(-1) ?? '';
  const withoutExtension = basename.replace(/\.pdf$/iu, '').trim();
  return withoutExtension === '' ? t('property_page.floor_plan') : withoutExtension;
}

/** Default attachment title shown in the sheet picker, truncated to ATTACHMENT_TITLE_MAX_LENGTH. */
export function defaultSheetTitle(
  sourceName: string,
  sheetNumber: number,
  pageCount: number,
): string {
  const stem = pdfStem(sourceName);
  if (pageCount <= 1) {
    return stem.slice(0, ATTACHMENT_TITLE_MAX_LENGTH);
  }
  const around = t('pdf_sheet.default_title', { name: '', number: sheetNumber }).length;
  const maxStem = Math.max(1, ATTACHMENT_TITLE_MAX_LENGTH - around);
  return t('pdf_sheet.default_title', {
    name: stem.slice(0, maxStem).trimEnd(),
    number: sheetNumber,
  }).slice(0, ATTACHMENT_TITLE_MAX_LENGTH);
}

/** Safe upload filename for a rendered sheet (`<stem>-sheet-<n>.<ext>`). */
export function sheetUploadFilename(
  sourceName: string,
  sheetNumber: number,
  extension: string,
): string {
  const rawStem = pdfStem(sourceName)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '');
  const stem = rawStem === '' ? 'floor-plan' : rawStem;
  const suffix = `-sheet-${String(sheetNumber)}.${extension}`;
  const maxStem = Math.max(1, ATTACHMENT_FILENAME_MAX_LENGTH - suffix.length);
  return `${stem.slice(0, maxStem)}${suffix}`;
}

/** 1-based page numbers for one thumbnail batch. */
export function sheetBatchRange(
  requestedBatch: number,
  pageCount: number,
  batchSize = PDF_SHEETS_PER_BATCH,
): SheetBatch {
  const safeCount = Math.max(0, Math.floor(pageCount));
  const safeSize = Math.max(1, Math.floor(batchSize));
  if (safeCount === 0) {
    return { batchIndex: 0, batchCount: 0, start: 0, end: 0, pages: [] };
  }
  const batchCount = Math.ceil(safeCount / safeSize);
  const batchIndex = Math.min(batchCount - 1, Math.max(0, Math.floor(requestedBatch)));
  const start = batchIndex * safeSize + 1;
  const end = Math.min(safeCount, start + safeSize - 1);
  const pages: number[] = [];
  for (let page = start; page <= end; page += 1) {
    pages.push(page);
  }
  return { batchIndex, batchCount, start, end, pages };
}

/** Honest user-facing copy for PDF loading or rendering errors. */
export function describePdfError(error: unknown): string {
  if (error instanceof Error) {
    switch (error.name) {
      case 'PasswordException': {
        return t('pdf_sheet.password_protected');
      }
      case 'InvalidPDFException':
      case 'FormatError': {
        return t('pdf_sheet.not_readable');
      }
      case 'MissingPDFException': {
        return t('pdf_sheet.could_not_be_found');
      }
      default: {
        return error.message.trim() === '' ? t('pdf_sheet.could_not_be_opened') : error.message;
      }
    }
  }
  return t('pdf_sheet.could_not_be_opened');
}

function canvasToBlob(
  canvas: CanvasBlobSource,
  mime: string,
  quality: number | undefined,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        resolve(blob);
      },
      mime,
      quality,
    );
  });
}

/**
 * Encode a rendered canvas into an underlay File under `maxBytes`.
 * Tries crisp lossless PNG first, then stepped WebP and JPEG encodings if the
 * PNG exceeds the upload ceiling. Throws honestly if every format is too large.
 */
export async function encodeCanvasForUpload(
  canvas: CanvasBlobSource,
  sourceName: string,
  sheetNumber: number,
  maxBytes = ATTACHMENT_MAX_BYTES,
): Promise<File> {
  let smallestBytes: number | null = null;
  for (const attempt of PDF_ENCODE_ATTEMPTS) {
    const blob = await canvasToBlob(canvas, attempt.mime, attempt.quality);
    if (blob === null || blob.size === 0) {
      continue;
    }
    // Browsers that do not implement WebP encoding silently fall back to PNG.
    // Match the actual extension to the bytes encoded so the Worker's magic-byte
    // check agrees with the file name.
    const actualMime = blob.type === '' ? attempt.mime : blob.type;
    const extension = extensionForMime(actualMime, attempt.extension);
    if (smallestBytes === null || blob.size < smallestBytes) {
      smallestBytes = blob.size;
    }
    if (blob.size <= maxBytes) {
      return new File([blob], sheetUploadFilename(sourceName, sheetNumber, extension), {
        type: actualMime,
      });
    }
  }
  if (smallestBytes === null) {
    throw new Error(t('pdf_sheet.could_not_encode'));
  }
  throw new Error(
    t('pdf_sheet.image_too_large', {
      size: formatFileSize(smallestBytes),
      limit: formatFileSize(maxBytes),
    }),
  );
}

function extensionForMime(mime: string, fallback: 'png' | 'webp' | 'jpg'): string {
  switch (mime) {
    case 'image/png': {
      return 'png';
    }
    case 'image/webp': {
      return 'webp';
    }
    case 'image/jpeg': {
      return 'jpg';
    }
    default: {
      return fallback;
    }
  }
}
