// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BYTES_PER_MEBIBYTE,
  ZIP_ENTRY_MAX_BYTES,
  ZIP_MAX_ENTRIES,
  ZIP_MAX_RATIO,
  ZIP_NAME_MAX_LENGTH,
  ZIP_STREAM_CHUNK_BYTES,
  ZIP_TOTAL_MAX_BYTES,
} from './constants.ts';

// The ZIP format, read: the signatures and flags the writer
// (worker/office/zip.ts) shares, the CRC both compute, and the reader.
//
// The reader opens two kinds of archive. Ours — an Office file, a property's
// photos and files — are stored, never deflated, and `readZipStored` reads one
// back in memory for the tests and anyone checking what a file holds. Theirs —
// an IT Glue export, a 1Password 1PUX, a Hudu export — are deflated, possibly
// large, and come from outside, so `openZip` reads one the way a careful unzip
// does: the central directory from the end of the file, then each entry only
// when asked, a slice at a time, never the whole archive in memory. Every entry
// a hostile archive could use against the reader is refused by name with the
// reason, and the archive is still read: a name that climbs out of the archive
// or is absolute, an encrypted entry, a compression this reader does not do,
// one past the size limit, one that claims to inflate a zip bomb's ratio. An
// entry that inflates past the size its header gave is stopped as it inflates,
// its checksum is checked once it has, and every entry read from one archive
// counts against one total, so a lying header gains nothing. Inflating is the
// platform's own DecompressionStream ('deflate-raw'), which browsers, workerd,
// and Node all have, so no library is added. Written from the ZIP specification
// (APPNOTE 6.3.10), ZIP64 included for an export past 4 GiB.

export const LOCAL_HEADER = 0x04_03_4b_50;
export const CENTRAL_HEADER = 0x02_01_4b_50;
export const END_RECORD = 0x06_05_4b_50;
export const DATA_DESCRIPTOR = 0x08_07_4b_50;
const ZIP64_END_RECORD = 0x06_06_4b_50;
const ZIP64_LOCATOR = 0x07_06_4b_50;
/** General purpose bit 0: the entry is encrypted. */
const ENCRYPTED = 0x00_01;
/** General purpose bit 3: the CRC and sizes follow the data, in a data descriptor. */
export const SIZES_AFTER_DATA = 0x00_08;
/** General purpose bit 11: names and comments are UTF-8. */
export const UTF8_NAMES = 0x08_00;
export const STORED = 0;
const DEFLATED = 8;
/** The extra field holding the 64-bit sizes and offset of an entry past 4 GiB. */
const ZIP64_EXTRA = 0x00_01;
/** A 32-bit size or offset field holding this says the real value is in the ZIP64 extra field. */
const ZIP64_MARK_32 = 0xff_ff_ff_ff;
/** A 16-bit count holding this says the real count is in the ZIP64 end record. */
const ZIP64_MARK_16 = 0xff_ff;

/** The end record's fixed size, and the longest comment that may follow it. */
export const END_RECORD_BYTES = 22;
export const MAX_COMMENT_BYTES = 0xff_ff;
const ZIP64_LOCATOR_BYTES = 20;
const ZIP64_END_RECORD_BYTES = 56;
/** A local header's fixed part, from its signature to the name. */
const LOCAL_HEADER_BYTES = 30;
const LOCAL_NAME_LENGTH_AT = 26;
/** Where the end record counts its entries: after the signature, two disk numbers, and a count. */
export const END_RECORD_COUNT_AT = 10;
/** A local header's fixed fields between its signature and the name's length. */
const LOCAL_FIELDS_BEFORE_NAME_BYTES = 22;

export const DOS_EPOCH_YEAR = 1980;
export const DOS_YEAR_SHIFT = 9;
export const DOS_MONTH_SHIFT = 5;
export const DOS_HOUR_SHIFT = 11;
export const DOS_MINUTE_SHIFT = 5;
/** MS-DOS time counts seconds in twos. */
export const DOS_SECOND_STEP = 2;
export const DOS_MONTH_MASK = 0x0f;
export const DOS_DAY_MASK = 0x1f;
export const DOS_MINUTE_MASK = 0x3f;
export const DOS_HALF_SECONDS_MASK = 0x1f;

const U16_BYTES = 2;
const U32_BYTES = 4;
const U64_BYTES = 8;
const HIGH_WORD = 0x1_00_00_00_00;

// --- The CRC -----------------------------------------------------------------

const CRC_POLYNOMIAL = 0xed_b8_83_20;
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
export const CRC_INITIAL = 0xff_ff_ff_ff;
const CRC_TABLE_SIZE = 256;

const CRC_TABLE = new Uint32Array(CRC_TABLE_SIZE);
for (let index = 0; index < CRC_TABLE_SIZE; index += 1) {
  let value = index;
  for (let bit = 0; bit < BYTE_BITS; bit += 1) {
    value = (value & 1) === 1 ? CRC_POLYNOMIAL ^ (value >>> 1) : value >>> 1;
  }
  CRC_TABLE[index] = value >>> 0;
}

/**
 * The CRC four bytes at a time ("slicing by four"): table n answers a byte
 * that still has n bytes to pass through, so one step folds a 32-bit word.
 * The same CRC as the bytewise loop, about twice as fast, which is what lets
 * a streamed archive checksum FILES_ZIP_MAX_BYTES inside the Worker's CPU time.
 */
const SLICES = 4;
/** The fourth byte of a word, after the first three. */
const LAST_OF_WORD = SLICES - 1;
const BITS_16 = 16;
const BITS_24 = 24;
const CRC_SLICES = [CRC_TABLE];
for (let slice = 1; slice < SLICES; slice += 1) {
  const previous = CRC_SLICES[slice - 1] ?? CRC_TABLE;
  const table = new Uint32Array(CRC_TABLE_SIZE);
  for (let index = 0; index < CRC_TABLE_SIZE; index += 1) {
    const carried = previous[index] ?? 0;
    table[index] = ((carried >>> BYTE_BITS) ^ (CRC_TABLE[carried & BYTE_MASK] ?? 0)) >>> 0;
  }
  CRC_SLICES.push(table);
}
const [SLICE_0 = CRC_TABLE, SLICE_1 = CRC_TABLE, SLICE_2 = CRC_TABLE, SLICE_3 = CRC_TABLE] =
  CRC_SLICES;

/** A running CRC-32 carried on over more bytes; start from CRC_INITIAL, finish with `crcDone`. */
export function crcOver(running: number, bytes: Uint8Array): number {
  let crc = running;
  let index = 0;
  for (; index + SLICES <= bytes.length; index += SLICES) {
    crc ^=
      (bytes[index] ?? 0) |
      ((bytes[index + 1] ?? 0) << BYTE_BITS) |
      ((bytes[index + 2] ?? 0) << BITS_16) |
      ((bytes[index + LAST_OF_WORD] ?? 0) << BITS_24);
    crc =
      (SLICE_3[crc & BYTE_MASK] ?? 0) ^
      (SLICE_2[(crc >>> BYTE_BITS) & BYTE_MASK] ?? 0) ^
      (SLICE_1[(crc >>> BITS_16) & BYTE_MASK] ?? 0) ^
      (SLICE_0[crc >>> BITS_24] ?? 0);
  }
  for (; index < bytes.length; index += 1) {
    crc = (SLICE_0[(crc ^ (bytes[index] ?? 0)) & BYTE_MASK] ?? 0) ^ (crc >>> BYTE_BITS);
  }
  return crc;
}

export function crcDone(running: number): number {
  return (running ^ CRC_INITIAL) >>> 0;
}

/** The CRC-32 of `bytes`, as the ZIP format records it. */
export function crc32(bytes: Uint8Array): number {
  return crcDone(crcOver(CRC_INITIAL, bytes));
}

// --- Reading -----------------------------------------------------------------

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
const lenient = new TextDecoder('utf-8');

/** Little-endian fields read in order from a position that advances. */
class ByteReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  offset = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  private need(count: number): void {
    if (this.remaining < count) {
      throw new ZipError('The archive ends in the middle of a record');
    }
  }

  u16(): number {
    this.need(U16_BYTES);
    const value = this.view.getUint16(this.offset, true);
    this.offset += U16_BYTES;
    return value;
  }

  u32(): number {
    this.need(U32_BYTES);
    const value = this.view.getUint32(this.offset, true);
    this.offset += U32_BYTES;
    return value;
  }

  /** A 64-bit field as a number: exact up to 2^53, far past any archive a browser opens. */
  u64(): number {
    const low = this.u32();
    const high = this.u32();
    return high * HIGH_WORD + low;
  }

  raw(length: number): Uint8Array {
    this.need(length);
    const out = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }
}

/** An archive the reader will not open at all: not a ZIP, damaged, or past a limit. */
export class ZipError extends Error {}

/** The bounds the reader holds an archive to (shared/constants.ts names each). */
export interface ZipLimits {
  readonly maxEntries: number;
  readonly entryMaxBytes: number;
  readonly totalMaxBytes: number;
  readonly maxRatio: number;
  readonly ratioFloorBytes: number;
  readonly nameMaxLength: number;
}

export const ZIP_LIMITS: ZipLimits = {
  maxEntries: ZIP_MAX_ENTRIES,
  entryMaxBytes: ZIP_ENTRY_MAX_BYTES,
  totalMaxBytes: ZIP_TOTAL_MAX_BYTES,
  maxRatio: ZIP_MAX_RATIO,
  // Below a mebibyte inflated, an entry is never refused by its ratio (a tiny file of blanks).
  ratioFloorBytes: BYTES_PER_MEBIBYTE,
  nameMaxLength: ZIP_NAME_MAX_LENGTH,
};

/** One entry as the central directory names it. */
export interface ZipEntryInfo {
  /** The path inside the archive, forward slashes. */
  readonly name: string;
  /** What it inflates to, as the directory says. */
  readonly size: number;
  readonly compressedSize: number;
  readonly method: number;
  readonly crc: number;
  readonly flags: number;
  /** Where its local header starts. */
  readonly offset: number;
  readonly modified: Date;
}

/** An entry the reader left out, and why. */
export interface ZipRefusal {
  readonly name: string;
  readonly reason: string;
}

/** Where the bytes come from: a file the person picked, or bytes already in memory. */
export interface ByteSource {
  readonly size: number;
  read: (offset: number, length: number) => Promise<Uint8Array>;
  stream: (offset: number, length: number) => ReadableStream<Uint8Array<ArrayBuffer>>;
}

/**
 * A file picked in the browser, read a slice at a time. Its stream is made
 * of slices too, read as each is asked for, rather than Blob.stream, which
 * not every engine the app is tested in has.
 */
export function blobSource(blob: Blob): ByteSource {
  const read = async (offset: number, length: number) =>
    new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
  return {
    size: blob.size,
    read,
    stream: (offset, length) => {
      let at = 0;
      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        async pull(controller) {
          if (at >= length) {
            controller.close();
            return;
          }
          const size = Math.min(ZIP_STREAM_CHUNK_BYTES, length - at);
          const chunk = await read(offset + at, size);
          at += size;
          controller.enqueue(chunk);
        },
      });
    },
  };
}

/** Bytes already in memory (a test's archive, an entry read out of another). */
export function bytesSource(bytes: Uint8Array): ByteSource {
  const copy = (offset: number, length: number) =>
    new Uint8Array(bytes.subarray(offset, offset + length));
  return {
    size: bytes.length,
    read: async (offset, length) => await Promise.resolve(copy(offset, length)),
    stream: (offset, length) =>
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        start(controller) {
          controller.enqueue(copy(offset, length));
          controller.close();
        },
      }),
  };
}

/** "12.4 MB": a size as a person reads it. */
function megabytes(bytes: number): string {
  return `${(bytes / BYTES_PER_MEBIBYTE).toFixed(1)} MB`;
}

/** The moment an MS-DOS date and time name, in UTC. */
function fromDos(time: number, date: number): Date {
  return new Date(
    Date.UTC(
      (date >> DOS_YEAR_SHIFT) + DOS_EPOCH_YEAR,
      ((date >> DOS_MONTH_SHIFT) & DOS_MONTH_MASK) - 1,
      date & DOS_DAY_MASK,
      time >> DOS_HOUR_SHIFT,
      (time >> DOS_MINUTE_SHIFT) & DOS_MINUTE_MASK,
      (time & DOS_HALF_SECONDS_MASK) * DOS_SECOND_STEP,
    ),
  );
}

/** Where the end record starts in `tail`: searched back, past a comment if there is one. */
function endRecordAt(tail: Uint8Array): number {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let at = tail.length - END_RECORD_BYTES; at >= 0; at -= 1) {
    if (view.getUint32(at, true) === END_RECORD) {
      return at;
    }
  }
  throw new ZipError('Not a ZIP archive');
}

/** A name as the archive's people meant it: UTF-8, or the old code page when it is not. */
function decodeName(bytes: Uint8Array, flags: number): string {
  if ((flags & UTF8_NAMES) !== 0) {
    return lenient.decode(bytes);
  }
  try {
    return utf8.decode(bytes);
  } catch {
    // A tool that wrote the old IBM code page: Latin-1 keeps every byte readable.
    return new TextDecoder('latin1').decode(bytes);
  }
}

/** Below this code point a character is a control character; a name never holds one. */
const FIRST_PRINTABLE = 0x20;

function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if ((text.codePointAt(index) ?? 0) < FIRST_PRINTABLE) {
      return true;
    }
  }
  return false;
}

/** Why an entry's name is one the reader will not read, or null when it is fine. */
function unsafeName(name: string, byteLength: number, limits: ZipLimits): string | null {
  if (byteLength > limits.nameMaxLength) {
    return `its name is past ${String(limits.nameMaxLength)} characters`;
  }
  if (hasControlCharacter(name)) {
    return 'its name holds control characters';
  }
  if (name.startsWith('/') || /^[a-z]:/iu.test(name)) {
    return 'its name is an absolute path';
  }
  if (name.split('/').includes('..')) {
    return 'its name climbs out of the archive';
  }
  return null;
}

/** Why an entry is one the reader will not inflate, or null when it may. */
function unsafeEntry(entry: ZipEntryInfo, limits: ZipLimits): string | null {
  if ((entry.flags & ENCRYPTED) !== 0) {
    return 'it is encrypted; export again without a password';
  }
  if (entry.method !== STORED && entry.method !== DEFLATED) {
    return `it is compressed with method ${String(entry.method)}, which this reader does not open`;
  }
  if (entry.size > limits.entryMaxBytes) {
    return `it is ${megabytes(entry.size)}, past the ${megabytes(limits.entryMaxBytes)} one entry may hold`;
  }
  if (
    entry.method === DEFLATED &&
    entry.size > limits.ratioFloorBytes &&
    entry.size > entry.compressedSize * limits.maxRatio
  ) {
    return `it claims to inflate ${String(Math.round(entry.size / Math.max(entry.compressedSize, 1)))} times its size, which is a zip bomb's shape`;
  }
  return null;
}

/** One central record, with its ZIP64 sizes and offset when the 32-bit fields point there. */
function readCentralRecord(reader: ByteReader): { info: ZipEntryInfo; nameBytes: number } {
  if (reader.u32() !== CENTRAL_HEADER) {
    throw new ZipError('The central directory is damaged');
  }
  reader.u16(); // version made by
  reader.u16(); // version needed
  const flags = reader.u16();
  const method = reader.u16();
  const time = reader.u16();
  const date = reader.u16();
  const crc = reader.u32();
  let compressedSize = reader.u32();
  let size = reader.u32();
  const nameLength = reader.u16();
  const extraLength = reader.u16();
  const commentLength = reader.u16();
  reader.u16(); // disk
  reader.u16(); // internal attributes
  reader.u32(); // external attributes
  let offset = reader.u32();
  const nameBytes = reader.raw(nameLength);
  const extra = new ByteReader(reader.raw(extraLength));
  reader.raw(commentLength);
  while (extra.remaining >= U16_BYTES * 2) {
    const id = extra.u16();
    const length = extra.u16();
    const field = new ByteReader(extra.raw(Math.min(length, extra.remaining)));
    if (id === ZIP64_EXTRA) {
      // The 64-bit values appear only for the fields marked, in this order.
      if (size === ZIP64_MARK_32 && field.remaining >= U64_BYTES) {
        size = field.u64();
      }
      if (compressedSize === ZIP64_MARK_32 && field.remaining >= U64_BYTES) {
        compressedSize = field.u64();
      }
      if (offset === ZIP64_MARK_32 && field.remaining >= U64_BYTES) {
        offset = field.u64();
      }
    }
  }
  const name = decodeName(nameBytes, flags).replaceAll('\\', '/');
  return {
    info: { name, size, compressedSize, method, crc, flags, offset, modified: fromDos(time, date) },
    nameBytes: nameBytes.length,
  };
}

/** Every entry the directory lists, and the ones left out with the reason. */
function readDirectory(
  directory: Uint8Array,
  count: number,
  limits: ZipLimits,
): { entries: ZipEntryInfo[]; refused: ZipRefusal[] } {
  const reader = new ByteReader(directory);
  const entries: ZipEntryInfo[] = [];
  const refused: ZipRefusal[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    const { info, nameBytes } = readCentralRecord(reader);
    if (info.name.endsWith('/')) {
      continue;
    }
    const reason =
      unsafeName(info.name, nameBytes, limits) ??
      (seen.has(info.name) ? 'a second entry has the same name' : unsafeEntry(info, limits));
    if (reason === null) {
      seen.add(info.name);
      entries.push(info);
    } else {
      refused.push({ name: info.name, reason });
    }
  }
  return { entries, refused };
}

/** An archive opened for reading: what it holds, what was left out, and where it is read from. */
export interface ZipArchive {
  readonly entries: readonly ZipEntryInfo[];
  readonly refused: readonly ZipRefusal[];
  /** The entry of a name, ignoring case and a single top folder the tool wrapped it in; or null. */
  readonly named: (path: string) => ZipEntryInfo | null;
  /** Inflate one entry, checked against its size, its checksum, and the archive's total. */
  readonly read: (entry: ZipEntryInfo) => Promise<Uint8Array>;
}

/** Where the directory is and how many entries it holds, from the end record (ZIP64 when marked). */
async function directoryPlace(
  source: ByteSource,
): Promise<{ count: number; size: number; offset: number }> {
  const tailLength = Math.min(
    source.size,
    END_RECORD_BYTES + MAX_COMMENT_BYTES + ZIP64_LOCATOR_BYTES,
  );
  if (tailLength < END_RECORD_BYTES) {
    throw new ZipError('Not a ZIP archive');
  }
  const tailStart = source.size - tailLength;
  const tail = await source.read(tailStart, tailLength);
  const endAt = endRecordAt(tail);
  const end = new ByteReader(tail);
  end.offset = endAt + END_RECORD_COUNT_AT;
  let count = end.u16();
  let size = end.u32();
  let offset = end.u32();
  const marked = count === ZIP64_MARK_16 || size === ZIP64_MARK_32 || offset === ZIP64_MARK_32;
  if (marked && endAt >= ZIP64_LOCATOR_BYTES) {
    const locator = new ByteReader(tail);
    locator.offset = endAt - ZIP64_LOCATOR_BYTES;
    if (locator.u32() === ZIP64_LOCATOR) {
      locator.u32(); // disk holding the ZIP64 end record
      const recordAt = locator.u64();
      const record = new ByteReader(await source.read(recordAt, ZIP64_END_RECORD_BYTES));
      if (record.u32() !== ZIP64_END_RECORD) {
        throw new ZipError('The ZIP64 end record is damaged');
      }
      record.u64(); // record size
      record.u16(); // version made by
      record.u16(); // version needed
      record.u32(); // this disk
      record.u32(); // directory's disk
      record.u64(); // entries on this disk
      count = record.u64();
      size = record.u64();
      offset = record.u64();
    }
  }
  if (offset + size > source.size) {
    throw new ZipError('The central directory lies past the end of the file');
  }
  return { count, size, offset };
}

/**
 * Write a stream's chunks into the inflater. It never rejects: a read that
 * breaks aborts the inflater, which the reading side reports as data that
 * does not inflate, and a reader that stops early (a lying size) leaves the
 * write to fail quietly.
 */
async function feed(
  stream: ReadableStream<Uint8Array<ArrayBuffer>>,
  writable: DecompressionStream['writable'],
): Promise<void> {
  const writer = writable.getWriter();
  const source = stream.getReader();
  try {
    for (;;) {
      const next = await source.read();
      if (next.done) {
        break;
      }
      await writer.write(next.value);
    }
    await writer.close();
  } catch (error) {
    await source.cancel(error).catch(ignore);
    await writer.abort(error).catch(ignore);
  }
}

/** For a promise whose failure is already reported elsewhere. */
function ignore(): void {
  // Nothing to do: the reading side carries the error.
}

/** Bytes a stream gives, stopped as soon as they pass `max`. */
async function inflate(
  stream: ReadableStream<Uint8Array<ArrayBuffer>>,
  max: number,
  name: string,
): Promise<Uint8Array> {
  const inflater = new DecompressionStream('deflate-raw');
  void feed(stream, inflater.writable);
  const reader = inflater.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let next: Awaited<ReturnType<typeof reader.read>>;
    try {
      next = await reader.read();
    } catch {
      throw new ZipError(`${name} is damaged: its compressed data does not inflate`);
    }
    if (next.done) {
      break;
    }
    total += next.value.length;
    if (total > max) {
      // Data broken past this point fails the cancel; the size is reason enough.
      await reader.cancel().catch(ignore);
      throw new ZipError(
        `${name} inflates past the size its header gives, which is a zip bomb's shape`,
      );
    }
    chunks.push(next.value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/**
 * Open an archive from outside: read its directory, leave out every entry the
 * reader will not open (each with the reason), and answer a way to read the
 * rest one at a time. Throws a ZipError when the file is not an archive at all,
 * its directory is damaged, or it lists more entries than the reader takes.
 */
export async function openZip(source: ByteSource, limits = ZIP_LIMITS): Promise<ZipArchive> {
  const place = await directoryPlace(source);
  if (place.count > limits.maxEntries) {
    throw new ZipError(
      `The archive lists ${String(place.count)} entries; at most ${String(limits.maxEntries)} are read`,
    );
  }
  const { entries, refused } = readDirectory(
    await source.read(place.offset, place.size),
    place.count,
    limits,
  );
  const byPath = new Map<string, ZipEntryInfo>();
  for (const entry of entries) {
    const lower = entry.name.toLowerCase();
    byPath.set(lower, byPath.get(lower) ?? entry);
    // An export zipped from a folder puts everything under one top folder.
    const slash = lower.indexOf('/');
    const inner = slash === -1 ? '' : lower.slice(slash + 1);
    if (inner !== '' && !byPath.has(inner)) {
      byPath.set(inner, entry);
    }
  }
  let read = 0;
  return {
    entries,
    refused,
    named: (path) => byPath.get(path.toLowerCase()) ?? null,
    read: async (entry) => {
      const header = new ByteReader(await source.read(entry.offset, LOCAL_HEADER_BYTES));
      if (header.u32() !== LOCAL_HEADER) {
        throw new ZipError(`${entry.name} has no local header`);
      }
      header.offset = LOCAL_NAME_LENGTH_AT;
      const start = entry.offset + LOCAL_HEADER_BYTES + header.u16() + header.u16();
      if (start + entry.compressedSize > source.size) {
        throw new ZipError(`${entry.name} runs past the end of the file`);
      }
      if (read + entry.size > limits.totalMaxBytes) {
        throw new ZipError(
          `Reading ${entry.name} would pass the ${megabytes(limits.totalMaxBytes)} one archive may unpack to`,
        );
      }
      const data =
        entry.method === STORED
          ? await source.read(start, entry.compressedSize)
          : await inflate(source.stream(start, entry.compressedSize), entry.size, entry.name);
      if (data.length !== entry.size) {
        throw new ZipError(`${entry.name} is not the size its header gives`);
      }
      if (crc32(data) !== entry.crc) {
        throw new ZipError(`${entry.name} does not match its checksum`);
      }
      read += data.length;
      return data;
    },
  };
}

// --- Our own stored archives, in memory ---------------------------------------

export interface ZipEntry {
  /** The path inside the archive, with forward slashes. */
  readonly name: string;
  readonly data: Uint8Array;
}

/** An entry as read back: its name, its bytes, and the date and time it carries. */
export interface ReadZipEntry extends ZipEntry {
  readonly modified: Date;
}

/** A stored entry's data from its local header on; a descriptor after it must agree with the directory. */
function storedData(bytes: Uint8Array, entry: ZipEntryInfo): Uint8Array {
  const reader = new ByteReader(bytes);
  reader.offset = entry.offset;
  if (reader.u32() !== LOCAL_HEADER) {
    throw new ZipError(`The entry ${entry.name} has no local header`);
  }
  reader.raw(LOCAL_FIELDS_BEFORE_NAME_BYTES);
  const nameLength = reader.u16();
  const extraLength = reader.u16();
  reader.raw(nameLength + extraLength);
  const data = reader.raw(entry.size);
  if ((entry.flags & SIZES_AFTER_DATA) !== 0) {
    // The descriptor's signature is optional in the specification; without it the CRC comes first.
    const first = reader.u32();
    const crc = first === DATA_DESCRIPTOR ? reader.u32() : first;
    const compressed = reader.u32();
    const size = reader.u32();
    if (crc !== entry.crc || compressed !== entry.size || size !== entry.size) {
      throw new ZipError(`The entry ${entry.name} disagrees with its descriptor`);
    }
  }
  return data;
}

/**
 * Read a stored archive's entries back through its central directory, as
 * unzip tools do, so an entry whose sizes follow its data reads like any
 * other. Throws on bytes that are not an archive, a compressed entry, a
 * descriptor that disagrees with the directory, or a CRC that does not match
 * its data: a file this app did not write, or one damaged since.
 */
export function readZipStored(bytes: Uint8Array): ReadZipEntry[] {
  if (bytes.length < END_RECORD_BYTES) {
    throw new ZipError('Not a ZIP archive');
  }
  const end = new ByteReader(bytes);
  end.offset = endRecordAt(bytes) + END_RECORD_COUNT_AT;
  const count = end.u16();
  const size = end.u32();
  const offset = end.u32();
  const directory = new ByteReader(bytes);
  directory.offset = offset;
  const { entries, refused } = readDirectory(directory.raw(size), count, ZIP_LIMITS);
  const compressed = [...entries.filter((entry) => entry.method !== STORED), ...refused];
  if (compressed.length > 0) {
    throw new ZipError('The archive holds a compressed entry, which this reader does not open');
  }
  const read = entries.map((entry) => {
    const data = storedData(bytes, entry);
    if (crc32(data) !== entry.crc) {
      throw new ZipError(`The entry ${entry.name} does not match its checksum`);
    }
    return { name: entry.name, data, modified: entry.modified };
  });
  if (read.length === 0) {
    throw new ZipError('Not a ZIP archive');
  }
  return read;
}

/** The text of one entry, or null when the archive has no entry by that name. */
export function zipEntryText(entries: readonly ZipEntry[], name: string): string | null {
  const entry = entries.find((candidate) => candidate.name === name);
  return entry === undefined ? null : lenient.decode(entry.data);
}
