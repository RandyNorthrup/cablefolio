// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { PNG_1X1_BASE64 } from '../../test/images.ts';
import { withoutMetadata } from './metadata.ts';
import type { PhotoContentType } from '../../shared/schemas/photo.ts';

// Pictures built byte by byte, as in test/images.ts, so the blocks each format
// is made of are visible beside what must become of them.

const SECRET = 'GPS 51.5007N 0.1246W Pixel of Nora';

function ascii(text: string): number[] {
  return [...new TextEncoder().encode(text)];
}

function shown(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

/** One JPEG block: its marker, its length, and its payload. */
function block(marker: number, payload: readonly number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

/** An EXIF payload whose first directory holds the orientation, then text where a phone puts more. */
function exif(orientation: number, little: boolean): number[] {
  const short = (value: number) =>
    little ? [value & 0xff, value >> 8] : [value >> 8, value & 0xff];
  const long = (value: number) => (little ? [value, 0, 0, 0] : [0, 0, 0, value]);
  return [
    ...ascii('Exif\0\0'),
    ...ascii(little ? 'II' : 'MM'),
    ...short(42),
    ...long(8),
    ...short(1),
    ...short(0x01_12),
    ...short(3),
    ...long(1),
    ...short(orientation),
    0,
    0,
    ...long(0),
    ...ascii(SECRET),
  ];
}

const START = [0xff, 0xd8];
const JFIF = block(0xe0, [...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const PROFILE = block(0xe2, [...ascii('ICC_PROFILE\0'), 1, 1, 9, 9]);
const ADOBE = block(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, 1]);
const TABLE = block(0xdb, [0, 1, 2, 3]);
const FRAME = block(0xc2, [8, 0, 16, 0, 32, 1, 1, 0x11, 0]);
// Two scans, as a progressive picture has, each with a stuffed 0xFF and a restart.
const SCAN = [...block(0xda, [1, 1, 0, 0, 63, 0]), 7, 0xff, 0x00, 8, 0xff, 0xd0, 9];
const END = [0xff, 0xd9];

const PICTURE = [...TABLE, ...FRAME, ...SCAN, ...TABLE, ...SCAN, ...END];

/** One PNG chunk: its length, type, and data, then a checksum nothing here reads. */
function pngChunk(type: string, text: string): number[] {
  return [0, 0, 0, text.length, ...ascii(type), ...ascii(text), 1, 2, 3, 4];
}

/** One WebP chunk, padded to an even length. */
function webpChunk(type: string, payload: readonly number[]): number[] {
  const padding = payload.length % 2 === 0 ? [] : [0];
  return [...ascii(type), payload.length, 0, 0, 0, ...payload, ...padding];
}

function webp(...chunks: readonly number[][]): Uint8Array {
  const body = chunks.flat();
  return Uint8Array.from([...ascii('RIFF'), body.length + 4, 0, 0, 0, ...ascii('WEBP'), ...body]);
}

describe('withoutMetadata: JPEG', () => {
  it('leaves the picture’s own bytes as they were and drops what is said about it', () => {
    const cleaned = withoutMetadata(
      'image/jpeg',
      Uint8Array.from([
        ...START,
        ...JFIF,
        ...block(0xe1, exif(1, true)),
        ...block(0xe1, ascii(`XMP packet\0<x>${SECRET}</x>`)),
        ...block(0xe2, ascii(`MPF\0${SECRET}`)),
        ...PROFILE,
        ...block(0xed, ascii(`Photoshop 3.0\0${SECRET}`)),
        ...ADOBE,
        ...block(0xfe, ascii(SECRET)),
        ...PICTURE,
        // A phone's second picture, with an EXIF block of its own.
        ...START,
        ...block(0xe1, exif(6, true)),
        ...PICTURE,
      ]),
    );
    expect([...cleaned]).toEqual([...START, ...JFIF, ...PROFILE, ...ADOBE, ...PICTURE]);
  });

  it.each([true, false])(
    'keeps which way up it is, and only that (little-endian: %s)',
    (little) => {
      const cleaned = withoutMetadata(
        'image/jpeg',
        Uint8Array.from([...START, ...block(0xe1, exif(6, little)), ...PICTURE]),
      );
      expect(shown(cleaned)).not.toContain('GPS');
      const tiff = [...ascii('MM'), 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0];
      const upright = block(0xe1, [...ascii('Exif\0\0'), ...tiff, 0, 0, 0, 0]);
      expect([...cleaned]).toEqual([...START, ...upright, ...PICTURE]);
    },
  );

  it('drops a block it cannot read to its end, instead of keeping it as it is', () => {
    const cut = [...block(0xe1, exif(6, true))].slice(0, -4);
    const cleaned = withoutMetadata('image/jpeg', Uint8Array.from([...START, ...TABLE, ...cut]));
    expect([...cleaned]).toEqual([...START, ...TABLE]);
  });
});

describe('withoutMetadata: PNG', () => {
  const picture = Uint8Array.from(atob(PNG_1X1_BASE64), (letter) => letter.codePointAt(0) ?? 0);
  const SIGNATURE_AND_HEADER = 8 + 25;

  it('leaves a real picture byte for byte the same', () => {
    expect(withoutMetadata('image/png', picture)).toEqual(picture);
  });

  it('drops its text, time, and EXIF chunks, and what follows its end', () => {
    const cleaned = withoutMetadata(
      'image/png',
      Uint8Array.from([
        ...picture.subarray(0, SIGNATURE_AND_HEADER),
        ...pngChunk('eXIf', SECRET),
        ...pngChunk('tEXt', SECRET),
        ...pngChunk('iTXt', SECRET),
        ...pngChunk('tIME', 'yymdhms'),
        ...picture.subarray(SIGNATURE_AND_HEADER),
        ...ascii(SECRET),
      ]),
    );
    expect(cleaned).toEqual(picture);
  });
});

describe('withoutMetadata: WebP', () => {
  it('drops its EXIF and XMP chunks, and the promise of them in its header', () => {
    const size = [0, 0, 0, 31, 0, 0, 15, 0, 0];
    const frame = webpChunk('VP8 ', [1, 2, 3, 4, 5]);
    const profile = webpChunk('ICCP', [9, 9]);
    const cleaned = withoutMetadata(
      'image/webp',
      webp(
        webpChunk('VP8X', [0x3c, ...size]),
        profile,
        frame,
        webpChunk('EXIF', ascii(SECRET)),
        webpChunk('XMP ', ascii(SECRET)),
      ),
    );
    // 0x20 is the color profile and 0x10 the transparency: both still true.
    expect(cleaned).toEqual(webp(webpChunk('VP8X', [0x30, ...size]), profile, frame));
  });
});

describe('withoutMetadata: anything at all', () => {
  it('ends, and never answers with more than it was given but for the way up', () => {
    const types: PhotoContentType[] = ['image/jpeg', 'image/png', 'image/webp'];
    for (let length = 0; length < 64; length += 1) {
      const noise = Uint8Array.from({ length }, (_, index) => (index * 73 + length * 31) & 0xff);
      const allMarkers = new Uint8Array(length).fill(0xff);
      for (const type of types) {
        for (const bytes of [noise, allMarkers].filter((entry) => entry.length >= 12)) {
          expect(withoutMetadata(type, bytes).length).toBeLessThanOrEqual(bytes.length);
        }
      }
    }
  });
});
