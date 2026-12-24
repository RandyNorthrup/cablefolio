// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { crc32, readZipStored, zipEntryText } from '../../shared/zip.ts';
import { zipStored, type ZipStreamEntry, zipStoredStream } from './zip.ts';

// The stored ZIP writer: the CRC matches the published check value, an
// archive reads back entry for entry with the right names and bytes, the
// central directory and end record sit where the specification puts them,
// and the reader refuses what it cannot vouch for.

const encoder = new TextEncoder();

/** The CRC-32 bit by bit, as the specification defines it: the reference the fast one must equal. */
function bitwiseCrc(bytes: Uint8Array): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) === 1 ? 0xed_b8_83_20 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

describe('crc32', () => {
  it('matches the check value of "123456789" and of nothing', () => {
    expect(crc32(encoder.encode('123456789')).toString(16)).toBe('cbf43926');
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('agrees with the bit-by-bit definition at every length, whole words or not', () => {
    const bytes = Uint8Array.from({ length: 64 }, (_, index) => (index * 151 + 7) % 256);
    for (let length = 0; length <= bytes.length; length += 1) {
      const part = bytes.subarray(0, length);
      expect({ length, crc: crc32(part) }).toEqual({ length, crc: bitwiseCrc(part) });
    }
  });
});

describe('zipStored', () => {
  it('writes entries that read back byte for byte, with UTF-8 names', () => {
    const entries = [
      { name: 'word/document.xml', data: encoder.encode('<w:document/>') },
      { name: 'räume/ü.txt', data: new Uint8Array([0, 255, 1, 254]) },
      { name: 'empty.txt', data: new Uint8Array(0) },
    ];
    const bytes = zipStored(entries);
    const back = readZipStored(bytes);
    expect(back.map((entry) => entry.name)).toEqual(entries.map((entry) => entry.name));
    expect([...(back[1]?.data ?? [])]).toEqual([0, 255, 1, 254]);
    expect(zipEntryText(back, 'word/document.xml')).toBe('<w:document/>');
    expect(zipEntryText(back, 'missing')).toBeNull();
    // The end record closes the file and points at a directory of three.
    const view = new DataView(bytes.buffer);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06_05_4b_50);
    expect(view.getUint16(end + 10, true)).toBe(3);
    const directoryOffset = view.getUint32(end + 16, true);
    expect(view.getUint32(directoryOffset, true)).toBe(0x02_01_4b_50);
  });

  it('refuses bytes that are not an archive, and an entry whose checksum does not match', () => {
    expect(() => readZipStored(encoder.encode('not a zip at all, not even close'))).toThrow(
      /Not a ZIP/u,
    );
    const bytes = zipStored([{ name: 'a.txt', data: encoder.encode('hello') }]);
    const damaged = new Uint8Array(bytes);
    damaged[30 + 'a.txt'.length] = 0x4a; // 'h' → 'J'
    expect(() => readZipStored(damaged)).toThrow(/checksum/u);
  });
});

/** A stream that hands out `parts` one read at a time, and says whether it was canceled. */
function partsStream(parts: readonly Uint8Array[]): {
  stream: ReadableStream<Uint8Array>;
  cancelled: () => boolean;
} {
  let next = 0;
  let wasCancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const part = parts[next];
      next += 1;
      if (part === undefined) {
        controller.close();
      } else {
        controller.enqueue(part);
      }
    },
    cancel() {
      wasCancelled = true;
    },
  });
  return { stream, cancelled: () => wasCancelled };
}

/** Every byte a stream gives, joined. */
async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const TAKEN = new Date('2026-10-01T14:03:15.400Z');

describe('zipStoredStream', () => {
  it('streams entries that read back byte for byte, each with its date and a data descriptor', async () => {
    const photo = partsStream([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])]);
    const bytes = await collect(
      zipStoredStream([
        { name: 'Closet/Rack A/Rack front 2026-10-01.jpg', modified: TAKEN, data: photo.stream },
        { name: 'Contents.csv', modified: TAKEN, data: encoder.encode('Path\r\n') },
        { name: 'empty.txt', modified: TAKEN, data: partsStream([]).stream },
      ]),
    );
    const back = readZipStored(bytes);
    expect(back.map((entry) => entry.name)).toEqual([
      'Closet/Rack A/Rack front 2026-10-01.jpg',
      'Contents.csv',
      'empty.txt',
    ]);
    expect([...(back[0]?.data ?? [])]).toEqual([1, 2, 3, 4, 5]);
    expect(zipEntryText(back, 'Contents.csv')).toBe('Path\r\n');
    expect(back[2]?.data.length).toBe(0);
    // MS-DOS time keeps even seconds.
    expect(back[0]?.modified.toISOString()).toBe('2026-10-01T14:03:14.000Z');

    // The first local header says its sizes come after the data, and holds zeros for them.
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x04_03_4b_50);
    expect(view.getUint16(6, true)).toBe(0x08_08);
    expect([view.getUint32(14, true), view.getUint32(18, true), view.getUint32(22, true)]).toEqual([
      0, 0, 0,
    ]);
    // The data descriptor follows the five bytes of data, with the CRC and the size.
    const nameLength = view.getUint16(26, true);
    const descriptor = 30 + nameLength + 5;
    expect(view.getUint32(descriptor, true)).toBe(0x08_07_4b_50);
    expect(view.getUint32(descriptor + 4, true)).toBe(crc32(new Uint8Array([1, 2, 3, 4, 5])));
    expect(view.getUint32(descriptor + 8, true)).toBe(5);
    // The end record counts three entries and points at a directory whose first record is the photo.
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06_05_4b_50);
    expect(view.getUint16(end + 10, true)).toBe(3);
    const directory = view.getUint32(end + 16, true);
    expect(view.getUint32(directory, true)).toBe(0x02_01_4b_50);
    expect(view.getUint32(directory + 42, true)).toBe(0);
  });

  it('pulls an entry only when the reader has taken what came before', async () => {
    const asked: string[] = [];
    function* entries(): Generator<ZipStreamEntry> {
      for (const name of ['a.bin', 'b.bin']) {
        asked.push(name);
        yield { name, modified: TAKEN, data: new Uint8Array([7]) };
      }
    }
    const reader = zipStoredStream(entries()).getReader();
    await reader.read(); // a.bin's header
    expect(asked).toEqual(['a.bin']);
    await reader.read(); // its data
    await reader.read(); // its descriptor
    expect(asked).toEqual(['a.bin']);
    await reader.read(); // b.bin's header
    expect(asked).toEqual(['a.bin', 'b.bin']);
    await reader.cancel();
  });

  it('cancels the entry being read when the download is abandoned, and fails on a broken read', async () => {
    const photo = partsStream([new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])]);
    const reader = zipStoredStream([
      { name: 'a.jpg', modified: TAKEN, data: photo.stream },
    ]).getReader();
    await reader.read();
    await reader.read();
    expect(photo.cancelled()).toBe(false);
    await reader.cancel();
    expect(photo.cancelled()).toBe(true);

    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('storage went away'));
      },
    });
    await expect(
      collect(zipStoredStream([{ name: 'b.jpg', modified: TAKEN, data: broken }])),
    ).rejects.toThrow('storage went away');
  });

  it('dates a moment before 1980 at 1980’s first, and refuses a descriptor that disagrees', async () => {
    const bytes = await collect(
      zipStoredStream([
        {
          name: 'old.txt',
          modified: new Date('1970-01-01T00:00:00Z'),
          data: encoder.encode('x'),
        },
      ]),
    );
    expect(readZipStored(bytes)[0]?.modified.toISOString()).toBe('1980-01-01T00:00:00.000Z');
    const damaged = new Uint8Array(bytes);
    // The descriptor's size, after the signature and the CRC: 'x' is one byte, say two.
    const descriptor = 30 + 'old.txt'.length + 1;
    new DataView(damaged.buffer).setUint32(descriptor + 8, 2, true);
    expect(() => readZipStored(damaged)).toThrow(/disagrees with its descriptor/u);
  });
});
