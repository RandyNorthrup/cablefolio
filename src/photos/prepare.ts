// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  AVATAR_EDGE_PX,
  PHOTO_JPEG_QUALITY,
  PHOTO_MAX_EDGE_PX,
  PHOTO_THUMB_EDGE_PX,
} from '../../shared/constants.ts';

// Photos are resized in the browser before upload. A phone camera produces a
// multi-megabyte 12-megapixel file; the stored image is capped at
// PHOTO_MAX_EDGE_PX on its longest edge and re-encoded as JPEG, and a small
// thumbnail is made for the gallery and the reports. Decoding honors the
// EXIF orientation so portrait shots stay upright, and the re-encoded file
// carries no metadata (no location, no device details).

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface PreparedPhoto {
  readonly file: Blob;
  readonly thumb: Blob;
  readonly width: number;
  readonly height: number;
}

/** The browser could not decode the file (HEIC outside Safari, a corrupt file, …). */
export class UnreadableImageError extends Error {
  override readonly name = 'UnreadableImageError';

  constructor() {
    super('This image could not be read on this device. Use a JPEG, PNG, or WebP file.');
  }
}

/** Scale a size down (never up) so its longest edge is at most `maxEdge`. */
export function fitWithin(size: Size, maxEdge: number): Size {
  const scale = Math.min(1, maxEdge / Math.max(size.width, size.height));
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

async function decode(source: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(source, { imageOrientation: 'from-image' });
  } catch {
    throw new UnreadableImageError();
  }
}

/**
 * Marks drawn onto an image as it is encoded, at whatever size that encode
 * is (see photos/annotate.ts). Both the stored image and its thumbnail run
 * it, so the two never disagree about what the photo shows.
 */
export type Annotate = (context: CanvasRenderingContext2D, size: Size) => void;

async function encodeJpeg(
  bitmap: ImageBitmap,
  maxEdge: number,
  annotate?: Annotate,
): Promise<{ blob: Blob } & Size> {
  const size = fitWithin(bitmap, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('Canvas 2D is not available in this browser');
  }
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  annotate?.(context, size);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', PHOTO_JPEG_QUALITY);
  });
  if (blob === null) {
    throw new Error('The image could not be encoded as JPEG');
  }
  return { blob, ...size };
}

/**
 * Decode, orient, and re-encode a picked file into the upload's two parts,
 * with any marks the person drew burned into both.
 */
export async function preparePhoto(source: Blob, annotate?: Annotate): Promise<PreparedPhoto> {
  const bitmap = await decode(source);
  try {
    const full = await encodeJpeg(bitmap, PHOTO_MAX_EDGE_PX, annotate);
    const thumb = await encodeJpeg(bitmap, PHOTO_THUMB_EDGE_PX, annotate);
    return { file: full.blob, thumb: thumb.blob, width: full.width, height: full.height };
  } finally {
    bitmap.close();
  }
}

/** The largest centered square of a picture, for a profile picture. */
export function centredSquare(size: Size): {
  readonly x: number;
  readonly y: number;
  readonly edge: number;
} {
  const edge = Math.min(size.width, size.height);
  return { x: Math.round((size.width - edge) / 2), y: Math.round((size.height - edge) / 2), edge };
}

/**
 * Decode, orient, crop to the centered square, and scale a picked file down
 * to AVATAR_EDGE_PX for a profile picture (JPEG, no metadata kept).
 */
export async function prepareAvatar(source: Blob): Promise<Blob> {
  const bitmap = await decode(source);
  try {
    const square = centredSquare(bitmap);
    const edge = Math.min(square.edge, AVATAR_EDGE_PX);
    const canvas = document.createElement('canvas');
    canvas.width = edge;
    canvas.height = edge;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('Canvas 2D is not available in this browser');
    }
    context.drawImage(bitmap, square.x, square.y, square.edge, square.edge, 0, 0, edge, edge);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', PHOTO_JPEG_QUALITY);
    });
    if (blob === null) {
      throw new Error('The image could not be encoded as JPEG');
    }
    return blob;
  } finally {
    bitmap.close();
  }
}
