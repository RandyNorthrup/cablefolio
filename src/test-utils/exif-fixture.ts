// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

/* eslint-disable @typescript-eslint/no-magic-numbers -- the tag numbers and
   offsets below are the JPEG and TIFF layouts themselves, as in test/images.ts;
   naming each one would hide the structure the reader walks. */

// A JPEG built byte by byte, so the layout src/photos/exif.ts walks is
// visible beside the tests that use it: SOI, an APP1 segment holding "Exif"
// and a TIFF block, then SOS. The TIFF block is the smallest legal one that
// can carry a date — IFD0 with only the Exif sub-IFD pointer, the sub-IFD
// with only DateTimeOriginal, and the text after it.

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];
const TIFF_BYTES = 64;
const EXIF_IFD_OFFSET = 26;
const DATE_OFFSET = 44;
const DATE_FIELD_BYTES = 20;

export interface ExifOptions {
  readonly littleEndian?: boolean;
  /** The DateTimeOriginal text; null gives a sub-IFD with no date tag in it. */
  readonly date?: string | null;
  /** False leaves IFD0 empty, so the file has no Exif sub-IFD at all. */
  readonly pointer?: boolean;
}

function tiffBlock({ littleEndian = true, date = null, pointer = true }: ExifOptions): Uint8Array {
  const bytes = new Uint8Array(TIFF_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, littleEndian ? 0x49_49 : 0x4d_4d);
  view.setUint16(2, 0x00_2a, littleEndian);
  view.setUint32(4, 8, littleEndian);
  view.setUint16(8, pointer ? 1 : 0, littleEndian);
  if (pointer) {
    view.setUint16(10, 0x87_69, littleEndian);
    view.setUint16(12, 4, littleEndian);
    view.setUint32(14, 1, littleEndian);
    view.setUint32(18, EXIF_IFD_OFFSET, littleEndian);
  }
  view.setUint16(EXIF_IFD_OFFSET, date === null ? 0 : 1, littleEndian);
  if (date !== null) {
    view.setUint16(28, 0x90_03, littleEndian);
    view.setUint16(30, 2, littleEndian);
    view.setUint32(32, DATE_FIELD_BYTES, littleEndian);
    view.setUint32(36, DATE_OFFSET, littleEndian);
    bytes.set(new TextEncoder().encode(date), DATE_OFFSET);
  }
  return bytes;
}

/** A JPEG whose APP1 segment carries `payload` verbatim. */
export function jpegWithApp1(payload: readonly number[]): Uint8Array<ArrayBuffer> {
  const length = 2 + payload.length;
  return Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xe1,
    (length >> 8) & 0xff,
    length & 0xff,
    ...payload,
    0xff,
    0xda,
    0x00,
    0x02,
  ]);
}

/** A JPEG carrying an Exif block built to these options. */
export function exifJpeg(options: ExifOptions): Uint8Array<ArrayBuffer> {
  return jpegWithApp1([...EXIF_HEADER, ...tiffBlock(options)]);
}

/** SOI, an empty quantization table, then the scan: a JPEG with no metadata. */
export const JPEG_WITHOUT_METADATA: Uint8Array<ArrayBuffer> = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xdb, 0x00, 0x02, 0xff, 0xda, 0x00, 0x02,
]);
