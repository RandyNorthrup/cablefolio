// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { crc32 } from './zip.ts';

// ZIP archives for the import tests: synthetic exports built the way the tools
// that make them build theirs — deflated entries, UTF-8 names, optionally the
// ZIP64 records an export past 4 GiB carries — and hostile ones, whose headers
// lie about an entry's size, checksum, flags, or compression. Nothing here is
// real data. Deflating is the platform's own CompressionStream, which jsdom's
// Node, Node itself, and the browser all have.

/* eslint-disable @typescript-eslint/no-magic-numbers -- the ZIP record layouts are byte offsets and signatures from the specification. */

export interface FixtureEntry {
  readonly name: string;
  readonly data: Uint8Array | string;
  /** Deflate the entry (the default), or store it. */
  readonly deflate?: boolean;
  /** Headers that lie: the size the directory claims, its CRC, flags, or method. */
  readonly claimSize?: number;
  readonly claimCrc?: number;
  readonly flags?: number;
  readonly method?: number;
}

export interface FixtureOptions {
  /** Write the ZIP64 end records and mark the 32-bit fields, as an export past 4 GiB does. */
  readonly zip64?: boolean;
}

const encoder = new TextEncoder();

async function deflated(data: Uint8Array): Promise<Uint8Array> {
  const deflater = new CompressionStream('deflate-raw');
  const writer = deflater.writable.getWriter();
  void writer.write(new Uint8Array(data)).then(async () => {
    await writer.close();
  });
  const chunks: Uint8Array[] = [];
  const reader = deflater.readable.getReader();
  for (;;) {
    const next = await reader.read();
    if (next.done) {
      break;
    }
    chunks.push(next.value);
  }
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

class Out {
  private readonly parts: number[] = [];

  get length(): number {
    return this.parts.length;
  }

  u16(value: number): void {
    this.parts.push(value & 0xff, (value >>> 8) & 0xff);
  }

  u32(value: number): void {
    this.u16(value & 0xff_ff);
    this.u16((value >>> 16) & 0xff_ff);
  }

  u64(value: number): void {
    this.u32(value >>> 0);
    this.u32(Math.floor(value / 0x1_00_00_00_00));
  }

  bytes(data: Uint8Array): void {
    for (const byte of data) {
      this.parts.push(byte);
    }
  }

  done(): Uint8Array {
    return new Uint8Array(this.parts);
  }
}

/** A ZIP archive of `entries`, as a tool that makes exports would write it. */
export async function zipFixture(
  entries: readonly FixtureEntry[],
  options: FixtureOptions = {},
): Promise<Uint8Array> {
  const out = new Out();
  const central = new Out();
  for (const entry of entries) {
    const raw = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const deflate = entry.deflate ?? true;
    const body = deflate ? await deflated(raw) : raw;
    const method = entry.method ?? (deflate ? 8 : 0);
    const flags = entry.flags ?? 0x08_00;
    const crc = entry.claimCrc ?? crc32(raw);
    const size = entry.claimSize ?? raw.length;
    const name = encoder.encode(entry.name);
    const offset = out.length;
    const zip64 = options.zip64 === true;
    const extra = new Out();
    if (zip64) {
      extra.u16(0x00_01);
      extra.u16(24);
      extra.u64(size);
      extra.u64(body.length);
      extra.u64(offset);
    }
    const extraBytes = extra.done();
    out.u32(0x04_03_4b_50);
    out.u16(zip64 ? 45 : 20);
    out.u16(flags);
    out.u16(method);
    out.u16(0);
    out.u16(0x5a_61);
    out.u32(crc);
    out.u32(body.length);
    out.u32(size);
    out.u16(name.length);
    out.u16(0);
    out.bytes(name);
    out.bytes(body);
    central.u32(0x02_01_4b_50);
    central.u16(zip64 ? 45 : 20);
    central.u16(zip64 ? 45 : 20);
    central.u16(flags);
    central.u16(method);
    central.u16(0);
    central.u16(0x5a_61);
    central.u32(crc);
    central.u32(zip64 ? 0xff_ff_ff_ff : body.length);
    central.u32(zip64 ? 0xff_ff_ff_ff : size);
    central.u16(name.length);
    central.u16(extraBytes.length);
    central.u16(0);
    central.u16(0);
    central.u16(0);
    central.u32(0);
    central.u32(zip64 ? 0xff_ff_ff_ff : offset);
    central.bytes(name);
    central.bytes(extraBytes);
  }
  const directoryAt = out.length;
  const directory = central.done();
  out.bytes(directory);
  if (options.zip64 === true) {
    const recordAt = out.length;
    out.u32(0x06_06_4b_50);
    out.u64(44);
    out.u16(45);
    out.u16(45);
    out.u32(0);
    out.u32(0);
    out.u64(entries.length);
    out.u64(entries.length);
    out.u64(directory.length);
    out.u64(directoryAt);
    out.u32(0x07_06_4b_50);
    out.u32(0);
    out.u64(recordAt);
    out.u32(1);
  }
  const marked = options.zip64 === true;
  out.u32(0x06_05_4b_50);
  out.u16(0);
  out.u16(0);
  out.u16(marked ? 0xff_ff : entries.length);
  out.u16(marked ? 0xff_ff : entries.length);
  out.u32(marked ? 0xff_ff_ff_ff : directory.length);
  out.u32(marked ? 0xff_ff_ff_ff : directoryAt);
  out.u16(0);
  return out.done();
}
