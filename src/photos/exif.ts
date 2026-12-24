// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { EXIF_SCAN_MAX_BYTES } from '../../shared/constants.ts';

// The one piece of metadata a site record wants back.
//
// preparePhoto re-encodes every picked image, which is what strips the
// location, the device details, and everything else a phone writes into a
// JPEG (see the Photos paragraph in README.md). That also throws away the
// moment the shutter fired, so this reader takes that one field out of the
// file first: the JPEG's APP1 segment, its TIFF header, the Exif sub-IFD,
// and tag 0x9003 DateTimeOriginal. Nothing else is read and nothing else
// is kept.
//
// EXIF records a camera's own wall clock with no time zone. The reading is
// kept verbatim by treating it as UTC, and shown back the same way
// (formatTakenAt in shared/schemas/photo.ts), so what a technician sees is
// what the camera showed. A file with no DateTimeOriginal, an unset clock,
// or bytes that are not a JPEG at all reads as null: "Date unknown" is an
// honest answer where a guess would not be.

/** Start of Image: the two bytes every JPEG opens with. */
const JPEG_SOI = 0xff_d8;
/** Every JPEG marker is 0xFF followed by its code; runs of 0xFF are padding. */
const MARKER_PREFIX = 0xff;
const APP1_MARKER = 0xe1;
/** Start of Scan: the compressed image follows, so no more metadata segments. */
const SOS_MARKER = 0xda;
/** A marker's 16-bit length field counts itself. */
const SEGMENT_LENGTH_BYTES = 2;
const MARKER_BYTES = 2;
/** "Exif" and two zero bytes introduce the TIFF block inside APP1; an XMP payload does not. */
const EXIF_IDENTIFIER = 'Exif\u0000\u0000';
/** The APP1 payload is bytes, so the identifier and the date are read as latin1 text. */
const LATIN1 = new TextDecoder('latin1');
/** "II" and "MM": the TIFF header's byte-order mark. */
const TIFF_LITTLE_ENDIAN = 0x49_49;
const TIFF_BIG_ENDIAN = 0x4d_4d;
/** 42, the TIFF header's check value, in the byte order just read. */
const TIFF_MAGIC = 0x00_2a;
const TIFF_MAGIC_OFFSET = 2;
const TIFF_IFD0_OFFSET = 4;
const TIFF_HEADER_BYTES = 8;
/** An IFD: a 16-bit entry count, then fixed-width entries. */
const IFD_COUNT_BYTES = 2;
const IFD_ENTRY_BYTES = 12;
const IFD_ENTRY_VALUE_OFFSET = 8;
/** Tag 0x8769: where the Exif sub-IFD starts, relative to the TIFF header. */
const TAG_EXIF_IFD_POINTER = 0x87_69;
/** Tag 0x9003: "YYYY:MM:DD HH:MM:SS", ASCII, in the Exif sub-IFD. */
const TAG_DATE_TIME_ORIGINAL = 0x90_03;
const DATE_TIME_BYTES = 19;
const EXIF_DATE_TIME =
  /^(?<year>\d{4}):(?<month>\d{2}):(?<day>\d{2}) (?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})$/u;

/** Where the APP1 segment's payload starts, or null when the bytes hold none. */
function findExifPayload(view: DataView): number | null {
  if (view.byteLength < MARKER_BYTES || view.getUint16(0) !== JPEG_SOI) {
    return null;
  }
  let offset = MARKER_BYTES;
  while (offset + MARKER_BYTES + SEGMENT_LENGTH_BYTES <= view.byteLength) {
    if (view.getUint8(offset) !== MARKER_PREFIX) {
      return null;
    }
    const marker = view.getUint8(offset + 1);
    if (marker === MARKER_PREFIX) {
      // Padding before the real marker code.
      offset += 1;
      continue;
    }
    if (marker === SOS_MARKER) {
      return null;
    }
    const length = view.getUint16(offset + MARKER_BYTES);
    if (length < SEGMENT_LENGTH_BYTES) {
      return null;
    }
    if (marker === APP1_MARKER) {
      return offset + MARKER_BYTES + SEGMENT_LENGTH_BYTES;
    }
    offset += MARKER_BYTES + length;
  }
  return null;
}

/** Whether the APP1 payload at `offset` is the Exif block rather than XMP or another profile. */
function isExifPayload(bytes: Uint8Array, offset: number): boolean {
  return LATIN1.decode(bytes.subarray(offset, offset + EXIF_IDENTIFIER.length)) === EXIF_IDENTIFIER;
}

/** The value field of one tag in the IFD at `ifd`, or null when the tag is absent. */
function tagValue(
  view: DataView,
  tiff: number,
  ifd: number,
  littleEndian: boolean,
  tag: number,
): number | null {
  if (tiff + ifd + IFD_COUNT_BYTES > view.byteLength) {
    return null;
  }
  const entries = view.getUint16(tiff + ifd, littleEndian);
  for (let index = 0; index < entries; index += 1) {
    const entry = tiff + ifd + IFD_COUNT_BYTES + index * IFD_ENTRY_BYTES;
    if (entry + IFD_ENTRY_BYTES > view.byteLength) {
      return null;
    }
    if (view.getUint16(entry, littleEndian) === tag) {
      return view.getUint32(entry + IFD_ENTRY_VALUE_OFFSET, littleEndian);
    }
  }
  return null;
}

/** "2026:09:03 14:12:07" → "2026-09-03T14:12:07.000Z"; null for an unset or impossible clock. */
export function exifDateToIso(text: string): string | null {
  const parts = EXIF_DATE_TIME.exec(text)?.groups;
  if (parts === undefined) {
    return null;
  }
  const iso = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}T${parts['hour'] ?? ''}:${parts['minute'] ?? ''}:${parts['second'] ?? ''}.000Z`;
  const date = new Date(iso);
  // A camera with no clock writes 0000:00:00, and 2026:13:45 is not a date;
  // neither round-trips, and neither is worth storing as a timestamp.
  return Number.isNaN(date.getTime()) || date.toISOString() !== iso ? null : iso;
}

/**
 * EXIF DateTimeOriginal from the head of a JPEG, as an ISO instant, or null
 * when the bytes carry none. Never throws: an unreadable file is a photo
 * with an unknown date, not a failed upload.
 */
export function readTakenAt(bytes: Uint8Array): string | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const payload = findExifPayload(view);
  if (payload === null || !isExifPayload(bytes, payload)) {
    return null;
  }
  const tiff = payload + EXIF_IDENTIFIER.length;
  if (tiff + TIFF_HEADER_BYTES > view.byteLength) {
    return null;
  }
  const order = view.getUint16(tiff);
  if (order !== TIFF_LITTLE_ENDIAN && order !== TIFF_BIG_ENDIAN) {
    return null;
  }
  const littleEndian = order === TIFF_LITTLE_ENDIAN;
  if (view.getUint16(tiff + TIFF_MAGIC_OFFSET, littleEndian) !== TIFF_MAGIC) {
    return null;
  }
  const ifd0 = view.getUint32(tiff + TIFF_IFD0_OFFSET, littleEndian);
  const exifIfd = tagValue(view, tiff, ifd0, littleEndian, TAG_EXIF_IFD_POINTER);
  if (exifIfd === null) {
    return null;
  }
  const at = tagValue(view, tiff, exifIfd, littleEndian, TAG_DATE_TIME_ORIGINAL);
  if (at === null || tiff + at + DATE_TIME_BYTES > view.byteLength) {
    return null;
  }
  return exifDateToIso(LATIN1.decode(bytes.subarray(tiff + at, tiff + at + DATE_TIME_BYTES)));
}

/** The same, from a picked file: only the head of it is read. */
export async function readTakenAtFrom(source: Blob): Promise<string | null> {
  const head = await source.slice(0, EXIF_SCAN_MAX_BYTES).arrayBuffer();
  return readTakenAt(new Uint8Array(head));
}
