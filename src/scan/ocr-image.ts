// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { OCR_CROP_STEP, OCR_MIN_CROP, OCR_UPSCALE } from '../constants.ts';

// Getting a label ready to be read: the part of the camera frame the technician
// framed, enlarged, turned gray, and cut to black and white. Tesseract reads
// clean dark-on-light text at a good size far better than a small, shaded,
// color photo of a sticker on a rack. The math here is pure so it can be tested
// without a camera; the canvas work is one function. Nothing here loads the OCR
// engine: this module is in the camera sheet's chunk, and the engine only in
// the reader's.

/** A rectangle as fractions of the frame, 0 to 1, from its top-left corner. */
export interface Crop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Whether this browser can run the OCR engine at all: WebAssembly in a worker. */
export function textReadingSupported(): boolean {
  return typeof WebAssembly === 'object' && typeof Worker === 'function';
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * The crop between two points the finger touched, as fractions of the frame,
 * or null when the drag was too small to mean a rectangle (a tap).
 */
export function cropBetween(
  start: { readonly x: number; readonly y: number },
  end: { readonly x: number; readonly y: number },
): Crop | null {
  const left = clamp01(Math.min(start.x, end.x));
  const top = clamp01(Math.min(start.y, end.y));
  const width = clamp01(Math.max(start.x, end.x)) - left;
  const height = clamp01(Math.max(start.y, end.y)) - top;
  return width < OCR_MIN_CROP || height < OCR_MIN_CROP ? null : { x: left, y: top, width, height };
}

/** The crop one step along, kept whole inside the frame: the arrow buttons that stand in for a drag. */
export function moveCrop(crop: Crop, dx: number, dy: number): Crop {
  return {
    ...crop,
    x: Math.min(1 - crop.width, Math.max(0, crop.x + dx * OCR_CROP_STEP)),
    y: Math.min(1 - crop.height, Math.max(0, crop.y + dy * OCR_CROP_STEP)),
  };
}

/** The crop with its bottom right corner one step along, never smaller than a drag may draw it. */
export function stretchCrop(crop: Crop, dx: number, dy: number): Crop {
  return {
    ...crop,
    width: Math.min(1 - crop.x, Math.max(OCR_MIN_CROP, crop.width + dx * OCR_CROP_STEP)),
    height: Math.min(1 - crop.y, Math.max(OCR_MIN_CROP, crop.height + dy * OCR_CROP_STEP)),
  };
}

/** A width and a height. */
interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * A crop drawn on the preview, as fractions of the video frame itself. The
 * preview fills its box the way `object-fit: cover` does — scaled to cover it
 * and centered, its overflow cut off — so a fraction of the box is not the same
 * fraction of the frame unless their shapes match.
 */
export function frameCrop(crop: Crop, box: Size, frame: Size): Crop {
  const scale = Math.max(box.width / frame.width, box.height / frame.height);
  const shownWidth = box.width / scale;
  const shownHeight = box.height / scale;
  const left = (frame.width - shownWidth) / 2;
  const top = (frame.height - shownHeight) / 2;
  return {
    x: (left + crop.x * shownWidth) / frame.width,
    y: (top + crop.y * shownHeight) / frame.height,
    width: (crop.width * shownWidth) / frame.width,
    height: (crop.height * shownHeight) / frame.height,
  };
}

/** The crop in the source's own pixels, whole numbers, inside the source. */
export function cropPixels(
  crop: Crop,
  sourceWidth: number,
  sourceHeight: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const sx = Math.round(crop.x * sourceWidth);
  const sy = Math.round(crop.y * sourceHeight);
  return {
    sx,
    sy,
    sw: Math.max(1, Math.min(sourceWidth - sx, Math.round(crop.width * sourceWidth))),
    sh: Math.max(1, Math.min(sourceHeight - sy, Math.round(crop.height * sourceHeight))),
  };
}

/** Gray levels a pixel can take. */
const LEVELS = 256;
/** ITU-R BT.601 luma weights: how bright each channel looks. */
const LUMA = { red: 0.299, green: 0.587, blue: 0.114 } as const;
/** RGBA: four bytes a pixel. */
const CHANNELS = 4;
const WHITE = 255;

/** A pixel's gray level from its red, green, and blue. */
function luma(pixels: Uint8ClampedArray, at: number): number {
  return Math.round(
    LUMA.red * (pixels[at] ?? 0) +
      LUMA.green * (pixels[at + 1] ?? 0) +
      LUMA.blue * (pixels[at + 2] ?? 0),
  );
}

/**
 * Otsu's threshold for a gray-level histogram: the level that best splits
 * the pixels into two groups (ink and label), by the variance between them.
 */
export function otsuThreshold(histogram: readonly number[]): number {
  const total = histogram.reduce((sum, count) => sum + count, 0);
  let weightedTotal = 0;
  for (const [level, count] of histogram.entries()) {
    weightedTotal += level * count;
  }
  let below = 0;
  let weightedBelow = 0;
  let best = 0;
  let bestVariance = -1;
  for (const [level, count] of histogram.entries()) {
    below += count;
    if (below === 0 || below === total) {
      continue;
    }
    weightedBelow += level * count;
    const above = total - below;
    const meanBelow = weightedBelow / below;
    const meanAbove = (weightedTotal - weightedBelow) / above;
    const variance = below * above * (meanBelow - meanAbove) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = level;
    }
  }
  return best;
}

/** Turn RGBA pixels to black and white in place, at Otsu's threshold for them. */
export function binarise(pixels: Uint8ClampedArray): void {
  const histogram = Array.from({ length: LEVELS }, () => 0);
  for (let at = 0; at < pixels.length; at += CHANNELS) {
    const level = luma(pixels, at);
    histogram[level] = (histogram[level] ?? 0) + 1;
  }
  const threshold = otsuThreshold(histogram);
  for (let at = 0; at < pixels.length; at += CHANNELS) {
    const value = luma(pixels, at) > threshold ? WHITE : 0;
    pixels[at] = value;
    pixels[at + 1] = value;
    pixels[at + 2] = value;
    pixels[at + CHANNELS - 1] = WHITE;
  }
}

/**
 * The framed part of the current video frame, enlarged and cut to black and
 * white on a canvas the OCR engine reads; null when the video has no frame yet.
 */
export function prepareLabel(video: HTMLVideoElement, crop: Crop): HTMLCanvasElement | null {
  const { videoWidth, videoHeight } = video;
  if (videoWidth === 0 || videoHeight === 0) {
    return null;
  }
  const { sx, sy, sw, sh } = cropPixels(crop, videoWidth, videoHeight);
  const canvas = document.createElement('canvas');
  canvas.width = sw * OCR_UPSCALE;
  canvas.height = sh * OCR_UPSCALE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) {
    return null;
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  binarise(image.data);
  context.putImageData(image, 0, 0);
  return canvas;
}
