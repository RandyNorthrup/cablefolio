// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BYTES_PER_MEBIBYTE,
  IMAGE_MAX_PIXELS,
  PIXELS_PER_MEGAPIXEL,
} from '../../shared/constants.ts';
import { invalid, tooLarge, unsupportedMedia } from '../http/errors.ts';
import { imageDimensions } from './dimensions.ts';
import { sniffImageType } from './sniff.ts';
import type { PhotoContentType } from '../../shared/schemas/photo.ts';

export interface InspectedImage {
  readonly bytes: Uint8Array;
  readonly contentType: PhotoContentType;
  readonly width: number;
  readonly height: number;
}

function mebibytes(bytes: number): string {
  return `${String(Math.round(bytes / BYTES_PER_MEBIBYTE))} MB`;
}

/**
 * Validate an uploaded image by its bytes: size ceiling, real content type,
 * readable header. `what` names the part in error messages ("photo",
 * "thumbnail"). Nothing about the browser's declared type is trusted.
 */
export async function inspectImage(
  part: Blob,
  maxBytes: number,
  what: string,
): Promise<InspectedImage> {
  if (part.size === 0) {
    throw invalid(`The ${what} is empty`);
  }
  if (part.size > maxBytes) {
    throw tooLarge(`The ${what} is larger than ${mebibytes(maxBytes)}`);
  }
  const bytes = new Uint8Array(await part.arrayBuffer());
  const contentType = sniffImageType(bytes);
  if (contentType === null) {
    throw unsupportedMedia(`The ${what} must be a JPEG, PNG, or WebP image`);
  }
  const dimensions = imageDimensions(contentType, bytes);
  if (dimensions === null) {
    throw unsupportedMedia(`The ${what} header could not be read`);
  }
  if (dimensions.width * dimensions.height > IMAGE_MAX_PIXELS) {
    throw tooLarge(
      `The ${what} is ${String(dimensions.width)} × ${String(dimensions.height)} pixels; the most this app takes is ${String(IMAGE_MAX_PIXELS / PIXELS_PER_MEGAPIXEL)} megapixels`,
    );
  }
  return { bytes, contentType, ...dimensions };
}
