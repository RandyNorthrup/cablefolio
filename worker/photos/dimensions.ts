// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { orientationIn } from './metadata.ts';
import type { PhotoContentType } from '../../shared/schemas/photo.ts';

// Pixel size read from the container headers of the three accepted formats.
// Workers cannot decode images, but every format states its size up front,
// and a file whose header cannot be read is not something the app should
// store as a photo.

export interface Dimensions {
  readonly width: number;
  readonly height: number;
}

const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;
const PNG_HEADER_LENGTH = 24;

const JPEG_FIRST_MARKER_OFFSET = 2;
const JPEG_MARKER_PREFIX = 0xff;
const JPEG_MARKER_LENGTH_OFFSET = 2;
const JPEG_SOF_HEIGHT_OFFSET = 5;
const JPEG_SOF_WIDTH_OFFSET = 7;
const JPEG_SOF_SEGMENT_LENGTH = 9;
/** Start-of-frame markers 0xC0–0xCF, except the DHT/JPG/DAC markers that share the range. */
const JPEG_SOF_RANGE_START = 0xc0;
const JPEG_SOF_RANGE_END = 0xcf;
const JPEG_DHT = 0xc4;
const JPEG_JPG = 0xc8;
const JPEG_DAC = 0xcc;
const JPEG_NOT_SOF = new Set([JPEG_DHT, JPEG_JPG, JPEG_DAC]);
/** Markers without a length field: RST0–RST7 and TEM. */
const JPEG_STANDALONE_START = 0xd0;
const JPEG_STANDALONE_END = 0xd7;
const JPEG_TEM = 0x01;
const JPEG_START_OF_SCAN = 0xda;
const JPEG_APP1 = 0xe1;
/** A segment's marker and length, before its data. */
const JPEG_SEGMENT_DATA_OFFSET = 4;
/** Orientations from here on show the picture lying on its side. */
const ORIENTATION_FIRST_TURNED = 5;

const WEBP_CHUNK_TAG_OFFSET = 12;
const WEBP_CHUNK_TAG_END = 16;
const WEBP_VP8_WIDTH_OFFSET = 26;
const WEBP_VP8_HEIGHT_OFFSET = 28;
const WEBP_VP8_MIN_LENGTH = 30;
const WEBP_VP8L_BITS_OFFSET = 21;
const WEBP_VP8L_MIN_LENGTH = 25;
const WEBP_VP8X_WIDTH_OFFSET = 24;
const WEBP_VP8X_HEIGHT_OFFSET = 27;
const WEBP_VP8X_MIN_LENGTH = 30;
const FOURTEEN_BITS = 0x3f_ff;
const VP8L_HEIGHT_SHIFT = 14;
const BYTE_BITS = 8;
const BYTES_PER_U24 = 3;

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function positive(dimensions: Dimensions): Dimensions | null {
  return dimensions.width > 0 && dimensions.height > 0 ? dimensions : null;
}

function pngDimensions(bytes: Uint8Array): Dimensions | null {
  if (bytes.length < PNG_HEADER_LENGTH) {
    return null;
  }
  const view = viewOf(bytes);
  return positive({
    width: view.getUint32(PNG_WIDTH_OFFSET),
    height: view.getUint32(PNG_HEIGHT_OFFSET),
  });
}

interface JpegHeader {
  readonly stored: Dimensions | null;
  /** The EXIF orientation written before the frame; null for an upright picture. */
  readonly orientation: number | null;
}

function jpegHeader(bytes: Uint8Array): JpegHeader {
  let orientation: number | null = null;
  const unreadable = { stored: null, orientation: null };
  const view = viewOf(bytes);
  let offset = JPEG_FIRST_MARKER_OFFSET;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== JPEG_MARKER_PREFIX) {
      return unreadable;
    }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === JPEG_MARKER_PREFIX) {
      // Fill bytes before a marker are allowed; skip one at a time.
      offset += 1;
      continue;
    }
    if (marker === JPEG_TEM || (marker >= JPEG_STANDALONE_START && marker <= JPEG_STANDALONE_END)) {
      offset += 2;
      continue;
    }
    if (marker === JPEG_START_OF_SCAN) {
      // Image data starts here; a well-formed file declared its frame earlier.
      return unreadable;
    }
    if (offset + JPEG_SOF_SEGMENT_LENGTH > bytes.length) {
      return unreadable;
    }
    if (
      marker >= JPEG_SOF_RANGE_START &&
      marker <= JPEG_SOF_RANGE_END &&
      !JPEG_NOT_SOF.has(marker)
    ) {
      return {
        stored: positive({
          height: view.getUint16(offset + JPEG_SOF_HEIGHT_OFFSET),
          width: view.getUint16(offset + JPEG_SOF_WIDTH_OFFSET),
        }),
        orientation,
      };
    }
    const end =
      offset + JPEG_MARKER_LENGTH_OFFSET + view.getUint16(offset + JPEG_MARKER_LENGTH_OFFSET);
    if (marker === JPEG_APP1) {
      orientation ??= orientationIn(bytes.subarray(offset + JPEG_SEGMENT_DATA_OFFSET, end));
    }
    offset = end;
  }
  return unreadable;
}

function littleEndianU24(bytes: Uint8Array, offset: number): number {
  let value = 0;
  for (let index = BYTES_PER_U24 - 1; index >= 0; index -= 1) {
    value = value * (1 << BYTE_BITS) + (bytes[offset + index] ?? 0);
  }
  return value;
}

function webpDimensions(bytes: Uint8Array): Dimensions | null {
  const tag = new TextDecoder().decode(bytes.subarray(WEBP_CHUNK_TAG_OFFSET, WEBP_CHUNK_TAG_END));
  const view = viewOf(bytes);
  switch (tag) {
    case 'VP8 ': {
      if (bytes.length < WEBP_VP8_MIN_LENGTH) {
        return null;
      }
      return positive({
        width: view.getUint16(WEBP_VP8_WIDTH_OFFSET, true) & FOURTEEN_BITS,
        height: view.getUint16(WEBP_VP8_HEIGHT_OFFSET, true) & FOURTEEN_BITS,
      });
    }
    case 'VP8L': {
      if (bytes.length < WEBP_VP8L_MIN_LENGTH) {
        return null;
      }
      const bits = view.getUint32(WEBP_VP8L_BITS_OFFSET, true);
      return positive({
        width: (bits & FOURTEEN_BITS) + 1,
        height: ((bits >>> VP8L_HEIGHT_SHIFT) & FOURTEEN_BITS) + 1,
      });
    }
    case 'VP8X': {
      if (bytes.length < WEBP_VP8X_MIN_LENGTH) {
        return null;
      }
      return positive({
        width: littleEndianU24(bytes, WEBP_VP8X_WIDTH_OFFSET) + 1,
        height: littleEndianU24(bytes, WEBP_VP8X_HEIGHT_OFFSET) + 1,
      });
    }
    default: {
      return null;
    }
  }
}

/** Width and height declared by the image header, or null if it cannot be read. */
export function imageDimensions(type: PhotoContentType, bytes: Uint8Array): Dimensions | null {
  switch (type) {
    case 'image/png': {
      return pngDimensions(bytes);
    }
    case 'image/jpeg': {
      return jpegHeader(bytes).stored;
    }
    case 'image/webp': {
      return webpDimensions(bytes);
    }
  }
}

/** Width and height as a browser shows the image: a phone stores a portrait shot lying on its side. */
export function shownDimensions(type: PhotoContentType, bytes: Uint8Array): Dimensions | null {
  const stored = imageDimensions(type, bytes);
  const orientation = type === 'image/jpeg' ? jpegHeader(bytes).orientation : null;
  return stored === null || orientation === null || orientation < ORIENTATION_FIRST_TURNED
    ? stored
    : { width: stored.height, height: stored.width };
}
