// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Minimal image byte sequences for tests: enough header for the Worker's
// sniffing and dimension parsing, built by hand so a test can state the
// size it expects. Only PNG_1X1 is a complete, decodable picture; the
// browser-facing tests use it because real browsers must decode it.

function ascii(text: string): number[] {
  return [...new TextEncoder().encode(text)];
}

function u16be(value: number): number[] {
  return [(value >>> 8) & 0xff, value & 0xff];
}

function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

function u16le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

function u24le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff];
}

function u32le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

/** PNG signature and an IHDR chunk declaring the size; no image data. */
export function pngHeader(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    0x89,
    ...ascii('PNG'),
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...u32be(13),
    ...ascii('IHDR'),
    ...u32be(width),
    ...u32be(height),
    8, // bit depth
    6, // color type RGBA
    0,
    0,
    0,
    ...u32be(0), // CRC, unchecked by the Worker
  ]);
}

/** SOI, a JFIF APP0 segment, then a baseline SOF0 frame header. */
export function jpegHeader(
  width: number,
  height: number,
  options: { fillBytes?: number; restartMarkers?: number; orientation?: number } = {},
): Uint8Array {
  // The EXIF block a phone writes: one directory with one entry, which way up the picture is.
  const exif =
    options.orientation === undefined
      ? []
      : [
          0xff,
          0xe1,
          ...u16be(34),
          ...ascii('Exif'),
          0,
          0,
          ...ascii('MM'),
          ...u16be(42),
          ...u32be(8),
          ...u16be(1),
          ...u16be(0x01_12),
          ...u16be(3),
          ...u32be(1),
          ...u16be(options.orientation),
          ...u16be(0),
          ...u32be(0),
        ];
  const app0 = [
    0xff,
    0xe0,
    ...u16be(16),
    ...ascii('JFIF'),
    0,
    1,
    1,
    0,
    ...u16be(1),
    ...u16be(1),
    0,
    0,
  ];
  const fill = Array.from({ length: options.fillBytes ?? 0 }, () => 0xff);
  const restarts = Array.from({ length: options.restartMarkers ?? 0 }, (_, index) => [
    0xff,
    0xd0 + index,
  ]).flat();
  const sof0 = [
    0xff,
    0xc0,
    ...u16be(17),
    8, // sample precision
    ...u16be(height),
    ...u16be(width),
    3, // components
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ];
  return Uint8Array.from([0xff, 0xd8, ...app0, ...exif, ...fill, ...restarts, ...sof0, 0xff, 0xda]);
}

/** A JPEG whose scan starts before any frame header, so the size is unknown. */
export function jpegWithoutFrame(): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xda, ...u16be(2), 0]);
}

function riff(chunk: string, payload: number[]): Uint8Array {
  return Uint8Array.from([
    ...ascii('RIFF'),
    ...u32le(4 + 8 + payload.length),
    ...ascii('WEBP'),
    ...ascii(chunk),
    ...u32le(payload.length),
    ...payload,
  ]);
}

/** Lossy WebP: frame tag, start code, then 14-bit width and height. */
export function webpLossyHeader(width: number, height: number): Uint8Array {
  return riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height)]);
}

/** Lossless WebP: signature byte then packed (width-1, height-1). */
export function webpLosslessHeader(width: number, height: number): Uint8Array {
  const bits = (width - 1) | ((height - 1) << 14);
  return riff('VP8L', [0x2f, ...u32le(bits)]);
}

/** Extended WebP: flags, reserved bytes, then 24-bit (width-1, height-1). */
export function webpExtendedHeader(width: number, height: number): Uint8Array {
  return riff('VP8X', [0, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)]);
}

/** A complete 1×1 transparent PNG that any browser decodes. */
export const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

// --- Video and audio memo headers ----------------------------
//
// The same idea as the image headers above: enough leading bytes for the
// Worker's sniffing and no more, built by hand so a test can state the type it
// expects. None of these is a playable file; the Worker never decodes one.

/**
 * An ISO base-media header (MP4, M4A, MOV): a box length, "ftyp", and the
 * four-character brand that says which of them it is.
 */
export function isoMediaHeader(brand: string): Uint8Array {
  return Uint8Array.from([...u32be(16), ...ascii('ftyp'), ...ascii(brand), ...u32be(512)]);
}

/** A WAV header: the RIFF container with "WAVE" where WebP writes "WEBP". */
export function wavHeader(): Uint8Array {
  return Uint8Array.from([...ascii('RIFF'), ...u32le(36), ...ascii('WAVE'), ...ascii('fmt ')]);
}

/** An MP3 with an ID3v2 tag in front of it. */
export function mp3TaggedHeader(): Uint8Array {
  return Uint8Array.from([...ascii('ID3'), 0x03, 0x00, 0x00, 0, 0, 0, 0]);
}

/** An MP3 with no tag: a bare MPEG audio frame header (eleven sync bits). */
export function mp3FrameHeader(): Uint8Array {
  return Uint8Array.from([0xff, 0xfb, 0x90, 0x00]);
}

/** A Matroska/WebM header: the EBML magic and a little of its header block. */
export function webmHeader(): Uint8Array {
  return Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00]);
}
