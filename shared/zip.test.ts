// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { BYTES_PER_MEBIBYTE } from './constants.ts';
import { zipFixture } from './zip-fixture.ts';
import { bytesSource, openZip, ZIP_LIMITS, ZipError } from './zip.ts';

// The reader for archives from outside: it opens a deflated export a slice at a
// time, finds an entry whatever folder the tool wrapped it in, and refuses by
// name every entry a hostile archive could use — a name that climbs out or is
// absolute, an encrypted entry, an unknown compression, one past the size
// limit, a zip bomb's ratio — while still reading the rest. An entry whose
// header lies about its size is stopped as it inflates, a damaged one fails its
// checksum, and a file that is not an archive, or lists too many entries, is
// refused outright.

const decoder = new TextDecoder();

async function open(bytes: Uint8Array, limits = ZIP_LIMITS) {
  return await openZip(bytesSource(bytes), limits);
}

async function text(bytes: Uint8Array, name: string): Promise<string> {
  const archive = await open(bytes);
  const entry = archive.named(name);
  if (entry === null) {
    throw new Error(`no ${name}`);
  }
  return decoder.decode(await archive.read(entry));
}

describe('openZip', () => {
  it('reads deflated and stored entries a slice at a time, by name in any case or top folder', async () => {
    const csv = 'id,name\n1,Acme\n'.repeat(500);
    const bytes = await zipFixture([
      { name: 'export-2026/organizations.csv', data: csv },
      { name: 'export-2026/Documents/', data: '' },
      { name: 'export-2026/notes.txt', data: 'stored as it is', deflate: false },
      { name: 'export-2026/Ünïcödé name.txt', data: 'names are UTF-8' },
    ]);
    const archive = await open(bytes);
    expect(archive.entries.map((entry) => entry.name)).toEqual([
      'export-2026/organizations.csv',
      'export-2026/notes.txt',
      'export-2026/Ünïcödé name.txt',
    ]);
    expect(archive.refused).toEqual([]);
    expect(await text(bytes, 'ORGANIZATIONS.csv')).toBe(csv);
    expect(await text(bytes, 'export-2026/notes.txt')).toBe('stored as it is');
    expect(await text(bytes, 'ünïcödé name.txt')).toBe('names are UTF-8');
    expect(archive.named('missing.csv')).toBeNull();
  });

  it('reads the ZIP64 records an export past 4 GiB carries', async () => {
    const bytes = await zipFixture([{ name: 'passwords.csv', data: 'name,password\nA,b\n' }], {
      zip64: true,
    });
    expect(await text(bytes, 'passwords.csv')).toBe('name,password\nA,b\n');
  });

  it('refuses by name what a hostile archive would use, and still reads the rest', async () => {
    const big = ZIP_LIMITS.entryMaxBytes + 1;
    const bytes = await zipFixture([
      { name: '../../etc/passwd', data: 'root' },
      { name: 'docs/../../escape.html', data: '<p>' },
      { name: '/absolute.csv', data: 'x' },
      { name: String.raw`C:\Windows\win.ini`, data: 'x' },
      { name: 'bell\u0007.txt', data: 'x' },
      { name: 'locked.csv', data: 'secret', flags: 0x08_01 },
      { name: 'bzip2.csv', data: 'x', method: 12, deflate: false },
      { name: 'huge.bin', data: 'x', claimSize: big },
      { name: 'bomb.csv', data: new Uint8Array(4 * BYTES_PER_MEBIBYTE) },
      { name: 'fine.csv', data: 'a,b\n1,2\n' },
      { name: 'fine.csv', data: 'a second fine.csv' },
    ]);
    const archive = await open(bytes, { ...ZIP_LIMITS, maxRatio: 100 });
    expect(archive.entries.map((entry) => entry.name)).toEqual(['fine.csv']);
    expect(archive.refused).toEqual([
      { name: '../../etc/passwd', reason: 'its name climbs out of the archive' },
      { name: 'docs/../../escape.html', reason: 'its name climbs out of the archive' },
      { name: '/absolute.csv', reason: 'its name is an absolute path' },
      { name: 'C:/Windows/win.ini', reason: 'its name is an absolute path' },
      { name: 'bell\u0007.txt', reason: 'its name holds control characters' },
      { name: 'locked.csv', reason: 'it is encrypted; export again without a password' },
      {
        name: 'bzip2.csv',
        reason: 'it is compressed with method 12, which this reader does not open',
      },
      { name: 'huge.bin', reason: 'it is 256.0 MB, past the 256.0 MB one entry may hold' },
      {
        name: 'bomb.csv',
        reason: expect.stringMatching(
          /^it claims to inflate \d+ times its size, which is a zip bomb's shape$/u,
        ) as string,
      },
      { name: 'fine.csv', reason: 'a second entry has the same name' },
    ]);
    expect(await text(bytes, 'fine.csv')).toBe('a,b\n1,2\n');
  });

  it('stops an entry that inflates past the size its header gives, and one that fails its checksum', async () => {
    const lying = await zipFixture([
      { name: 'small.csv', data: 'x'.repeat(100_000), claimSize: 10 },
    ]);
    const archive = await open(lying);
    const entry = archive.named('small.csv');
    expect(entry).not.toBeNull();
    await expect(archive.read(entry ?? archive.entries[0]!)).rejects.toThrow(
      /inflates past the size its header gives/u,
    );
    const damaged = await zipFixture([{ name: 'a.csv', data: 'hello', claimCrc: 1234 }]);
    const opened = await open(damaged);
    await expect(opened.read(opened.entries[0]!)).rejects.toThrow(/does not match its checksum/u);
  });

  it('counts every entry read against one total, so many honest-looking entries cannot add up', async () => {
    const bytes = await zipFixture([
      { name: 'a.csv', data: 'x'.repeat(600) },
      { name: 'b.csv', data: 'y'.repeat(600) },
    ]);
    const archive = await open(bytes, { ...ZIP_LIMITS, totalMaxBytes: 1000 });
    await archive.read(archive.entries[0]!);
    await expect(archive.read(archive.entries[1]!)).rejects.toThrow(
      /would pass the .* one archive may unpack to/u,
    );
  });

  it('refuses a file that is not an archive, a damaged one, and one that lists too many entries', async () => {
    await expect(open(new TextEncoder().encode('name,password\n'))).rejects.toThrow(ZipError);
    await expect(open(new TextEncoder().encode('PK'))).rejects.toThrow(/Not a ZIP archive/u);
    const bytes = await zipFixture([
      { name: 'a.csv', data: 'a' },
      { name: 'b.csv', data: 'b' },
    ]);
    await expect(open(bytes, { ...ZIP_LIMITS, maxEntries: 1 })).rejects.toThrow(
      /lists 2 entries; at most 1 are read/u,
    );
    // The directory says it starts past the end of the file.
    const cut = bytes.slice(0, -22);
    const end = bytes.slice(-22);
    new DataView(end.buffer).setUint32(16, bytes.length * 2, true);
    const broken = new Uint8Array([...cut, ...end]);
    await expect(open(broken)).rejects.toThrow(/lies past the end of the file/u);
  });
});
