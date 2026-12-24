// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  exifJpeg,
  JPEG_WITHOUT_METADATA as NO_METADATA,
  jpegWithApp1 as jpeg,
} from '../test-utils/exif-fixture.ts';
import { exifDateToIso, readTakenAt, readTakenAtFrom } from './exif.ts';

// The fixtures come from test-utils/exif-fixture.ts, which builds the
// segments this reader walks; the cases below are the shapes a real file
// turns up in.

describe('exifDateToIso', () => {
  it('turns the camera’s wall clock into the same instant in UTC', () => {
    expect(exifDateToIso('2026:09:03 14:12:07')).toBe('2026-09-03T14:12:07.000Z');
  });

  it('refuses an unset clock, an impossible date, and text of the wrong shape', () => {
    expect(exifDateToIso('0000:00:00 00:00:00')).toBeNull();
    expect(exifDateToIso('2026:13:45 14:12:07')).toBeNull();
    expect(exifDateToIso('2026-09-03T14:12:07')).toBeNull();
    expect(exifDateToIso('')).toBeNull();
  });
});

describe('readTakenAt', () => {
  it('reads DateTimeOriginal out of a JPEG, in either byte order', () => {
    expect(readTakenAt(exifJpeg({ date: '2026:09:03 14:12:07' }))).toBe('2026-09-03T14:12:07.000Z');
    expect(readTakenAt(exifJpeg({ littleEndian: false, date: '2025:01:31 06:05:04' }))).toBe(
      '2025-01-31T06:05:04.000Z',
    );
  });

  it('skips a segment that is not the Exif block on the way to the one that is', () => {
    const exif = exifJpeg({ date: '2026:09:03 14:12:07' });
    // A JFIF APP0 ahead of APP1, as a phone writes: still found.
    const withApp0 = Uint8Array.from([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0x00,
      0x04,
      0x00,
      0x00,
      ...exif.slice(2),
    ]);
    expect(readTakenAt(withApp0)).toBe('2026-09-03T14:12:07.000Z');
  });

  it('reads nothing from a file that carries no date', () => {
    // No APP1 at all; an APP1 that is not Exif; an Exif block with no
    // sub-IFD; a sub-IFD with no DateTimeOriginal; a clock never set.
    expect(readTakenAt(NO_METADATA)).toBeNull();
    expect(readTakenAt(jpeg([0x68, 0x74, 0x74, 0x70, 0x3a, 0x00]))).toBeNull();
    expect(readTakenAt(exifJpeg({ pointer: false }))).toBeNull();
    expect(readTakenAt(exifJpeg({ date: null }))).toBeNull();
    expect(readTakenAt(exifJpeg({ date: '0000:00:00 00:00:00' }))).toBeNull();
  });

  it('reads nothing from bytes that are not a JPEG, or from a truncated one', () => {
    expect(readTakenAt(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(readTakenAt(new Uint8Array(0))).toBeNull();
    expect(readTakenAt(exifJpeg({ date: '2026:09:03 14:12:07' }).slice(0, 40))).toBeNull();
    // A segment whose declared length cannot hold its own length field.
    expect(readTakenAt(Uint8Array.from([0xff, 0xd8, 0xff, 0xe2, 0x00, 0x01]))).toBeNull();
    // A byte order mark that is neither "II" nor "MM".
    const wrongOrder = exifJpeg({ date: '2026:09:03 14:12:07' });
    wrongOrder[8] = 0x58;
    expect(readTakenAt(wrongOrder)).toBeNull();
    // The right order, the wrong TIFF check value.
    const wrongMagic = exifJpeg({ date: '2026:09:03 14:12:07' });
    wrongMagic[10] = 0x2b;
    expect(readTakenAt(wrongMagic)).toBeNull();
  });

  it('reads nothing when the block points outside the bytes it was given', () => {
    // IFD0 claiming more entries than the block holds, none of them the
    // pointer: the scan stops at the end of the bytes rather than past it.
    const shortIfd = exifJpeg({ date: '2026:09:03 14:12:07' });
    shortIfd[20] = 0xff;
    shortIfd[22] = 0x00;
    shortIfd[23] = 0x00;
    expect(readTakenAt(shortIfd)).toBeNull();
    // A DateTimeOriginal whose value offset runs off the end.
    const farDate = exifJpeg({ date: '2026:09:03 14:12:07' });
    farDate[48] = 0xff;
    expect(readTakenAt(farDate)).toBeNull();
    // An Exif sub-IFD pointer past the end of the file.
    const farIfd = exifJpeg({ date: '2026:09:03 14:12:07' });
    farIfd[30] = 0xff;
    expect(readTakenAt(farIfd)).toBeNull();
  });
});

describe('readTakenAtFrom', () => {
  it('reads the date from a picked file, and reports none when it has none', async () => {
    const withDate = new Blob([exifJpeg({ date: '2026:09:03 14:12:07' })], { type: 'image/jpeg' });
    expect(await readTakenAtFrom(withDate)).toBe('2026-09-03T14:12:07.000Z');
    expect(await readTakenAtFrom(new Blob([NO_METADATA], { type: 'image/jpeg' }))).toBeNull();
  });
});
