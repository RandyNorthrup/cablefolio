// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { MediaContentType } from '../../shared/schemas/attachment.ts';
import type { PhotoContentType } from '../../shared/schemas/photo.ts';

// The stored content type comes from the first bytes of the upload, never from
// the browser's declared type or the file name, so a renamed script or HTML
// file cannot be stored as an image and served back under image/*. The same
// rule is what decides a video or audio memo, so a memo is as trustworthy as a
// photo: nothing is stored under a type it is not.

// File signatures are defined by their byte values.
/* eslint-disable @typescript-eslint/no-magic-numbers -- the bytes are the specification */
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
/** "RIFF" then a little-endian size, then "WEBP" at byte 8. */
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50] as const;
/* eslint-enable @typescript-eslint/no-magic-numbers */
const WEBP_SIGNATURE_OFFSET = 8;

function hasBytes(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/** The image type the bytes actually are, or null when they are not an accepted image. */
export function sniffImageType(bytes: Uint8Array): PhotoContentType | null {
  if (hasBytes(bytes, JPEG_SIGNATURE)) {
    return 'image/jpeg';
  }
  if (hasBytes(bytes, PNG_SIGNATURE)) {
    return 'image/png';
  }
  if (hasBytes(bytes, RIFF_SIGNATURE) && hasBytes(bytes, WEBP_SIGNATURE, WEBP_SIGNATURE_OFFSET)) {
    return 'image/webp';
  }
  return null;
}

// --- Video and audio memos ----------------------------------
//
// Every accepted memo type is decided from its bytes alone, never from the
// file name, so nothing is stored under a type it is not:
//
//   RIFF….WAVE          audio/wav       (the same RIFF container as WebP)
//   "ID3", or a frame   audio/mpeg      (an MP3 with or without a tag)
//   "ftyp" at byte 4    audio/mp4, video/quicktime, or video/mp4, by brand
//   EBML magic          video/webm
//
// An ISO base-media file (MP4, M4A, MOV) says what it is in the brand at
// bytes 8-11: `M4A `/`M4B ` is an audio track, `qt  ` is QuickTime — what an
// iPhone's camera records — and anything else is treated as MP4 video. A
// Matroska/WebM container is accepted as video only: the container alone does
// not say whether it holds a video track, and calling an audio-only file
// "video/webm" would be a claim the bytes do not support, so an audio memo is
// recorded as MP3, M4A, or WAV instead.

/* eslint-disable @typescript-eslint/no-magic-numbers -- the bytes are the specification */
const WAVE_SIGNATURE = [0x57, 0x41, 0x56, 0x45] as const;
const ID3_SIGNATURE = [0x49, 0x44, 0x33] as const;
/** "ftyp", the ISO base-media box type, at byte 4 of every MP4/M4A/MOV. */
const FTYP_SIGNATURE = [0x66, 0x74, 0x79, 0x70] as const;
/** EBML, the Matroska/WebM container header. */
const EBML_SIGNATURE = [0x1a, 0x45, 0xdf, 0xa3] as const;
/** An MPEG audio frame header: eleven set bits, so 0xFF then 0xE0 masked. */
const MPEG_FRAME_FIRST = 0xff;
const MPEG_FRAME_MASK = 0xe0;
/* eslint-enable @typescript-eslint/no-magic-numbers */

const WAVE_SIGNATURE_OFFSET = 8;
const FTYP_SIGNATURE_OFFSET = 4;
/** The four-character brand that follows "ftyp". */
const BRAND_OFFSET = 8;
const BRAND_LENGTH = 4;

/** Brands whose ISO base-media file holds an audio track rather than video. */
const AUDIO_BRANDS: ReadonlySet<string> = new Set(['M4A ', 'M4B ']);
/** QuickTime's own brand, which an iPhone camera writes. */
const QUICKTIME_BRAND = 'qt  ';

function isMpegAudioFrame(bytes: Uint8Array): boolean {
  const [first, second] = bytes;
  return (
    first === MPEG_FRAME_FIRST &&
    second !== undefined &&
    (second & MPEG_FRAME_MASK) === MPEG_FRAME_MASK
  );
}

/** The four-character brand of an ISO base-media file. */
function brandOf(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(
    bytes.subarray(BRAND_OFFSET, BRAND_OFFSET + BRAND_LENGTH),
  );
}

/** The memo type the bytes actually are, or null when they are not an accepted memo. */
export function sniffMediaType(bytes: Uint8Array): MediaContentType | null {
  if (hasBytes(bytes, RIFF_SIGNATURE) && hasBytes(bytes, WAVE_SIGNATURE, WAVE_SIGNATURE_OFFSET)) {
    return 'audio/wav';
  }
  if (hasBytes(bytes, ID3_SIGNATURE) || isMpegAudioFrame(bytes)) {
    return 'audio/mpeg';
  }
  if (hasBytes(bytes, FTYP_SIGNATURE, FTYP_SIGNATURE_OFFSET)) {
    const brand = brandOf(bytes);
    if (AUDIO_BRANDS.has(brand)) {
      return 'audio/mp4';
    }
    return brand === QUICKTIME_BRAND ? 'video/quicktime' : 'video/mp4';
  }
  return hasBytes(bytes, EBML_SIGNATURE) ? 'video/webm' : null;
}
