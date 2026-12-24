// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { PhotoContentType } from '../../shared/schemas/photo.ts';

// A phone writes where it stood, when, and which phone it is into the files it
// makes. The app's own uploads lose all of it, because the browser draws the
// picture again (src/photos/prepare.ts); a picture that arrives without the
// app, from a guest's plain form, still has it. A Worker cannot decode a
// picture, but it need not: the three formats keep the picture and what is
// said about it in separate blocks, so this copies the blocks that draw the
// picture and leaves the rest behind. The pixels are the same bytes as before.
//
// It keeps what is named here and drops everything else, so a block nobody
// thought of is dropped. What follows the end of the picture goes too: phones
// put a second picture there, with its own location.
//
// One fact is kept: a JPEG's orientation, written again as the only tag of a
// new EXIF block, because a phone stores a portrait shot lying on its side.

type Bytes = Uint8Array<ArrayBuffer>;

const JPEG_MARKER = 0xff;
const JPEG_END_OF_IMAGE = 0xd9;
const JPEG_START_OF_SCAN = 0xda;
/** The frame, table, scan, and restart markers: the blocks that draw the picture. */
const JPEG_PICTURE_FIRST = 0xc0;
const JPEG_PICTURE_LAST = 0xdf;
const JPEG_RESTART_FIRST = 0xd0;
const JPEG_RESTART_LAST = 0xd7;
const JPEG_APP0 = 0xe0;
const JPEG_APP1 = 0xe1;
const JPEG_APP2 = 0xe2;
const JPEG_APP14 = 0xee;
/** Application blocks a decoder needs: the pixel density, the color profile, and Adobe's color transform. */
const JPEG_KEPT_APPS: ReadonlyMap<number, string> = new Map([
  [JPEG_APP0, 'JFIF\0'],
  [JPEG_APP2, 'ICC_PROFILE\0'],
  [JPEG_APP14, 'Adobe'],
]);
/** "MM" for big-endian, 42, one directory at byte 8 with one entry: tag 0x0112, a short, one of it. */
const ORIENTATION_TIFF =
  'MM\0*\0\0\0\u0008\0\u0001\u0001\u0012\0\u0003\0\0\0\u0001\0\0\0\0\0\0\0\0';
const ORIENTATION_VALUE_OFFSET = 19;
const TIFF_LITTLE_ENDIAN = 0x49_49;
const TAG_ORIENTATION = 0x01_12;
/** Orientations run from 1, upright, to 8. */
const ORIENTATION_MAX = 8;
/** The bits of a WebP's VP8X header that promise an EXIF and an XMP block. */
const WEBP_METADATA_FLAGS = 0x0c;
const JPEG_MARKER_BYTES = 2;
const JPEG_LENGTH_BYTES = 2;
const EXIF_IDENTIFIER = 'Exif\0\0';
const TIFF_IFD0_OFFSET = 4;
const TIFF_HEADER_BYTES = 8;
const IFD_COUNT_BYTES = 2;
const IFD_ENTRY_BYTES = 12;
const IFD_ENTRY_VALUE_OFFSET = 8;

const PNG_SIGNATURE_BYTES = 8;
const PNG_TYPE_OFFSET = 4;
/** A chunk's length and type before its data, and its checksum after. */
const PNG_CHUNK_OVERHEAD_BYTES = 12;
/** The chunks that draw the picture, still or animated, in its right colors and size. */
const PNG_KEPT_CHUNKS: ReadonlySet<string> = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'cICP',
  'sBIT',
  'bKGD',
  'pHYs',
  'acTL',
  'fcTL',
  'fdAT',
]);

const RIFF_SIZE_OFFSET = 4;
/** "RIFF" and the size, which the size itself does not count. */
const RIFF_UNCOUNTED_BYTES = 8;
const WEBP_HEADER_BYTES = 12;
const WEBP_CHUNK_HEADER_BYTES = 8;
const WEBP_KEPT_CHUNKS: ReadonlySet<string> = new Set([
  'VP8 ',
  'VP8L',
  'VP8X',
  'ALPH',
  'ANIM',
  'ANMF',
  'ICCP',
]);

const TAG_BYTES = 4;
const LATIN1 = new TextDecoder('latin1');

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function textAt(bytes: Uint8Array, offset: number, length: number): string {
  return LATIN1.decode(bytes.subarray(offset, offset + length));
}

function joined(parts: readonly Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** The orientation an APP1 block states, or null when it is upright, absent, or unreadable. */
export function orientationIn(payload: Uint8Array): number | null {
  if (textAt(payload, 0, EXIF_IDENTIFIER.length) !== EXIF_IDENTIFIER) {
    return null;
  }
  const tiff = payload.subarray(EXIF_IDENTIFIER.length);
  if (tiff.length < TIFF_HEADER_BYTES) {
    return null;
  }
  const view = viewOf(tiff);
  const little = view.getUint16(0) === TIFF_LITTLE_ENDIAN;
  const directory = view.getUint32(TIFF_IFD0_OFFSET, little);
  if (directory + IFD_COUNT_BYTES > tiff.length) {
    return null;
  }
  const entries = view.getUint16(directory, little);
  for (let index = 0; index < entries; index += 1) {
    const entry = directory + IFD_COUNT_BYTES + index * IFD_ENTRY_BYTES;
    if (entry + IFD_ENTRY_BYTES > tiff.length) {
      return null;
    }
    if (view.getUint16(entry, little) === TAG_ORIENTATION) {
      const value = view.getUint16(entry + IFD_ENTRY_VALUE_OFFSET, little);
      return value > 1 && value <= ORIENTATION_MAX ? value : null;
    }
  }
  return null;
}

/** An APP1 block that says which way up the picture is, and nothing else. */
function orientationBlock(orientation: number): Bytes {
  const tiff = new TextEncoder().encode(ORIENTATION_TIFF);
  tiff[ORIENTATION_VALUE_OFFSET] = orientation;
  const length = JPEG_LENGTH_BYTES + EXIF_IDENTIFIER.length + tiff.length;
  return joined([
    Uint8Array.from([JPEG_MARKER, JPEG_APP1, 0, length]),
    new TextEncoder().encode(EXIF_IDENTIFIER),
    tiff,
  ]);
}

function isRestart(marker: number): boolean {
  return marker >= JPEG_RESTART_FIRST && marker <= JPEG_RESTART_LAST;
}

/** Where a scan's compressed data ends: at the next marker that is not a restart. */
function scanEnd(bytes: Uint8Array, from: number): number {
  let at = bytes.indexOf(JPEG_MARKER, from);
  while (at !== -1 && at + 1 < bytes.length) {
    const next = bytes[at + 1] ?? 0;
    // 0xFF 0x00 is a data byte of 0xFF, and 0xFF 0xFF is padding before a marker.
    if (next !== 0 && next !== JPEG_MARKER && !isRestart(next)) {
      return at;
    }
    at = bytes.indexOf(JPEG_MARKER, at + 1);
  }
  return bytes.length;
}

function strippedJpeg(bytes: Uint8Array): Bytes {
  const parts = [bytes.subarray(0, JPEG_MARKER_BYTES)];
  let offset = JPEG_MARKER_BYTES;
  while (offset + JPEG_MARKER_BYTES <= bytes.length && bytes[offset] === JPEG_MARKER) {
    const marker = bytes[offset + 1] ?? 0;
    if (marker === JPEG_MARKER) {
      offset += 1;
      continue;
    }
    if (marker === JPEG_END_OF_IMAGE) {
      parts.push(bytes.subarray(offset, offset + JPEG_MARKER_BYTES));
      break;
    }
    if (isRestart(marker)) {
      offset += JPEG_MARKER_BYTES;
      continue;
    }
    const start = offset + JPEG_MARKER_BYTES + JPEG_LENGTH_BYTES;
    if (start > bytes.length) {
      break;
    }
    const length = viewOf(bytes).getUint16(offset + JPEG_MARKER_BYTES);
    const end = offset + JPEG_MARKER_BYTES + length;
    if (length < JPEG_LENGTH_BYTES || end > bytes.length) {
      break;
    }
    const keptApp = JPEG_KEPT_APPS.get(marker);
    if (marker === JPEG_START_OF_SCAN) {
      const next = scanEnd(bytes, end);
      parts.push(bytes.subarray(offset, next));
      offset = next;
      continue;
    }
    if (marker === JPEG_APP1) {
      const orientation = orientationIn(bytes.subarray(start, end));
      if (orientation !== null) {
        parts.push(orientationBlock(orientation));
      }
    } else if (
      (marker >= JPEG_PICTURE_FIRST && marker <= JPEG_PICTURE_LAST) ||
      (keptApp !== undefined && textAt(bytes, start, keptApp.length) === keptApp)
    ) {
      parts.push(bytes.subarray(offset, end));
    }
    offset = end;
  }
  return joined(parts);
}

function strippedPng(bytes: Uint8Array): Bytes {
  const parts = [bytes.subarray(0, PNG_SIGNATURE_BYTES)];
  const view = viewOf(bytes);
  let offset = PNG_SIGNATURE_BYTES;
  while (offset + PNG_CHUNK_OVERHEAD_BYTES <= bytes.length) {
    const type = textAt(bytes, offset + PNG_TYPE_OFFSET, TAG_BYTES);
    const end = offset + PNG_CHUNK_OVERHEAD_BYTES + view.getUint32(offset);
    if (end > bytes.length) {
      break;
    }
    if (PNG_KEPT_CHUNKS.has(type)) {
      parts.push(bytes.subarray(offset, end));
    }
    if (type === 'IEND') {
      break;
    }
    offset = end;
  }
  return joined(parts);
}

function strippedWebp(bytes: Uint8Array): Bytes {
  const parts = [bytes.subarray(0, WEBP_HEADER_BYTES)];
  const view = viewOf(bytes);
  let offset = WEBP_HEADER_BYTES;
  while (offset + WEBP_CHUNK_HEADER_BYTES <= bytes.length) {
    const type = textAt(bytes, offset, TAG_BYTES);
    const size = view.getUint32(offset + TAG_BYTES, true);
    const end = offset + WEBP_CHUNK_HEADER_BYTES + size;
    if (end > bytes.length) {
      break;
    }
    // A chunk of an odd size is followed by one byte of padding.
    const next = end + (size % 2);
    if (WEBP_KEPT_CHUNKS.has(type)) {
      const chunk = bytes.slice(offset, next);
      if (type === 'VP8X') {
        chunk[WEBP_CHUNK_HEADER_BYTES] =
          (chunk[WEBP_CHUNK_HEADER_BYTES] ?? 0) & ~WEBP_METADATA_FLAGS;
      }
      parts.push(chunk);
    }
    offset = next;
  }
  const out = joined(parts);
  viewOf(out).setUint32(RIFF_SIZE_OFFSET, out.length - RIFF_UNCOUNTED_BYTES, true);
  return out;
}

/** The same picture without the location, the time, the device, or anything else said about it. */
export function withoutMetadata(type: PhotoContentType, bytes: Uint8Array): Bytes {
  switch (type) {
    case 'image/jpeg': {
      return strippedJpeg(bytes);
    }
    case 'image/png': {
      return strippedPng(bytes);
    }
    case 'image/webp': {
      return strippedWebp(bytes);
    }
  }
}
