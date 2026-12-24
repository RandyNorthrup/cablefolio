// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  CENTRAL_HEADER,
  CRC_INITIAL,
  crc32,
  crcDone,
  crcOver,
  DATA_DESCRIPTOR,
  DOS_EPOCH_YEAR,
  DOS_HOUR_SHIFT,
  DOS_MINUTE_SHIFT,
  DOS_MONTH_SHIFT,
  DOS_SECOND_STEP,
  DOS_YEAR_SHIFT,
  END_RECORD,
  LOCAL_HEADER,
  SIZES_AFTER_DATA,
  STORED,
  UTF8_NAMES,
  type ZipEntry,
} from '../../shared/zip.ts';

// A ZIP writer, stored (never deflated), so nothing here needs a compression
// library. Two writers share every header: `zipStored` builds a small archive
// in memory — the Office files, a .docx or .xlsx of XML parts that Word and
// Excel read stored as they read any other — and `zipStoredStream` streams one
// of any size (a property's photos, files): each entry's bytes pass straight
// through from where they are read, the CRC is computed as they go, and a data
// descriptor after each entry carries the CRC and size the local header could
// not know yet, so the archive is never held in memory (a Worker has 128 MB).
// Written straight from the ZIP specification: a local header and data per
// entry, a central directory naming each, and the end record locating the
// directory. The signatures, the CRC, and the reader that opens these archives
// again (and the ones that come from outside) are shared/zip.ts. Fields are
// written in order, so the layout is the sequence of calls, not a table of
// offsets.

/** Version 2.0: stored entries and data descriptors, the only features these files use. */
const ZIP_VERSION = 20;
/** 1980-01-01 00:00 as MS-DOS date and time: the Office files carry no real timestamp. */
const DOS_DATE = 0x00_21;
const DOS_TIME = 0;
const NO_EXTRA = 0;
const NO_COMMENT = 0;
const FIRST_DISK = 0;
const NO_ATTRIBUTES = 0;
const U16_BYTES = 2;
const U32_BYTES = 4;
/** The largest offset or size a ZIP without the ZIP64 extension can record. */
const ZIP32_MAX_BYTES = 0xff_ff_ff_ff;
/** The most entries a ZIP without the ZIP64 extension can count. */
const ZIP32_MAX_ENTRIES = 0xff_ff;

/** An entry of a streamed archive: its bytes as a stream (or in hand), and when it was made. */
export interface ZipStreamEntry {
  /** The path inside the archive, with forward slashes. */
  readonly name: string;
  /** Written as the entry's MS-DOS date and time, to the even second, in UTC. */
  readonly modified: Date;
  readonly data: ReadableStream<Uint8Array> | Uint8Array;
}

const encoder = new TextEncoder();

/** Little-endian fields appended in order; `bytes()` answers the whole. */
class ByteWriter {
  private readonly parts: Uint8Array[] = [];
  private total = 0;

  get length(): number {
    return this.total;
  }

  u16(value: number): void {
    const out = new Uint8Array(U16_BYTES);
    new DataView(out.buffer).setUint16(0, value, true);
    this.raw(out);
  }

  u32(value: number): void {
    const out = new Uint8Array(U32_BYTES);
    new DataView(out.buffer).setUint32(0, value, true);
    this.raw(out);
  }

  raw(data: Uint8Array): void {
    this.parts.push(data);
    this.total += data.length;
  }

  bytes(): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(this.total);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}

/** What a local header and a central record both say about an entry. */
interface EntryFacts {
  readonly flags: number;
  readonly time: number;
  readonly date: number;
  readonly crc: number;
  readonly size: number;
  readonly name: Uint8Array;
}

/** An entry already written, as its central record will name it. */
interface WrittenEntry extends EntryFacts {
  /** Where its local header starts. */
  readonly offset: number;
}

/** The fields a local header and a central record share, in their order. */
function entryFields(out: ByteWriter, entry: EntryFacts): void {
  out.u16(ZIP_VERSION);
  out.u16(entry.flags);
  out.u16(STORED);
  out.u16(entry.time);
  out.u16(entry.date);
  out.u32(entry.crc);
  out.u32(entry.size);
  out.u32(entry.size);
  out.u16(entry.name.length);
  out.u16(NO_EXTRA);
}

function localHeader(out: ByteWriter, entry: EntryFacts): void {
  out.u32(LOCAL_HEADER);
  entryFields(out, entry);
  out.raw(entry.name);
}

function centralRecord(out: ByteWriter, entry: WrittenEntry): void {
  out.u32(CENTRAL_HEADER);
  out.u16(ZIP_VERSION);
  entryFields(out, entry);
  out.u16(NO_COMMENT);
  out.u16(FIRST_DISK);
  out.u16(NO_ATTRIBUTES);
  out.u32(NO_ATTRIBUTES);
  out.u32(entry.offset);
  out.raw(entry.name);
}

/** The central directory of `written`, then the end record locating it at `offset`. */
function directoryAndEnd(
  written: readonly WrittenEntry[],
  offset: number,
): Uint8Array<ArrayBuffer> {
  const directory = new ByteWriter();
  for (const entry of written) {
    centralRecord(directory, entry);
  }
  const size = directory.length;
  directory.u32(END_RECORD);
  directory.u16(FIRST_DISK);
  directory.u16(FIRST_DISK);
  directory.u16(written.length);
  directory.u16(written.length);
  directory.u32(size);
  directory.u32(offset);
  directory.u16(NO_COMMENT);
  return directory.bytes();
}

/** Write `entries` as a stored ZIP archive, in memory. */
export function zipStored(entries: readonly ZipEntry[]): Uint8Array<ArrayBuffer> {
  const out = new ByteWriter();
  const written: WrittenEntry[] = [];
  for (const entry of entries) {
    const facts: EntryFacts = {
      flags: UTF8_NAMES,
      time: DOS_TIME,
      date: DOS_DATE,
      crc: crc32(entry.data),
      size: entry.data.length,
      name: encoder.encode(entry.name),
    };
    written.push({ ...facts, offset: out.length });
    localHeader(out, facts);
    out.raw(entry.data);
  }
  out.raw(directoryAndEnd(written, out.length));
  return out.bytes();
}

/** A moment as MS-DOS time and date, in UTC; before 1980 it is 1980's first moment. */
function dosDateTime(moment: Date): { time: number; date: number } {
  if (Number.isNaN(moment.getTime()) || moment.getUTCFullYear() < DOS_EPOCH_YEAR) {
    return { time: DOS_TIME, date: DOS_DATE };
  }
  return {
    time:
      (moment.getUTCHours() << DOS_HOUR_SHIFT) |
      (moment.getUTCMinutes() << DOS_MINUTE_SHIFT) |
      Math.floor(moment.getUTCSeconds() / DOS_SECOND_STEP),
    date:
      ((moment.getUTCFullYear() - DOS_EPOCH_YEAR) << DOS_YEAR_SHIFT) |
      ((moment.getUTCMonth() + 1) << DOS_MONTH_SHIFT) |
      moment.getUTCDate(),
  };
}

/**
 * An entry's bytes a chunk at a time; a stream given up part-way is canceled,
 * not left open. The backup reads its finished ZIP through this too
 * (worker/backup/run.ts), so a failed upload stops the archive being written.
 */
export async function* chunksOf(
  data: ReadableStream<Uint8Array> | Uint8Array,
): AsyncGenerator<Uint8Array> {
  if (data instanceof Uint8Array) {
    yield data;
    return;
  }
  const reader = data.getReader();
  let finished = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        finished = true;
        return;
      }
      yield next.value;
    }
  } finally {
    if (!finished) {
      await reader.cancel();
    }
    reader.releaseLock();
  }
}

/** The archive's bytes in order: each entry's header, its data as it arrives, its descriptor; then the directory. */
async function* streamedArchive(
  entries: AsyncIterable<ZipStreamEntry> | Iterable<ZipStreamEntry>,
): AsyncGenerator<Uint8Array, void> {
  const written: WrittenEntry[] = [];
  let offset = 0;
  for await (const entry of entries) {
    if (written.length === ZIP32_MAX_ENTRIES) {
      throw new Error('A ZIP without ZIP64 holds at most 65,535 entries');
    }
    const { time, date } = dosDateTime(entry.modified);
    const name = encoder.encode(entry.name);
    const header = new ByteWriter();
    // The CRC and size are not known until the data has passed: zeros here, the descriptor after.
    localHeader(header, {
      flags: UTF8_NAMES | SIZES_AFTER_DATA,
      time,
      date,
      crc: 0,
      size: 0,
      name,
    });
    yield header.bytes();
    let crc = CRC_INITIAL;
    let size = 0;
    for await (const chunk of chunksOf(entry.data)) {
      crc = crcOver(crc, chunk);
      size += chunk.length;
      yield chunk;
    }
    const facts: EntryFacts = {
      flags: UTF8_NAMES | SIZES_AFTER_DATA,
      time,
      date,
      crc: crcDone(crc),
      size,
      name,
    };
    const descriptor = new ByteWriter();
    descriptor.u32(DATA_DESCRIPTOR);
    descriptor.u32(facts.crc);
    descriptor.u32(size);
    descriptor.u32(size);
    yield descriptor.bytes();
    written.push({ ...facts, offset });
    offset += header.length + size + descriptor.length;
    if (offset > ZIP32_MAX_BYTES) {
      throw new Error('A ZIP without ZIP64 holds at most 4 GiB');
    }
  }
  yield directoryAndEnd(written, offset);
}

/**
 * Stream `entries` as a stored ZIP archive. Entries are pulled one at a time
 * as the reader asks for more, so only the chunk in flight and one central
 * record per entry are ever held. A failure part-way (a read that breaks, an
 * archive past the ZIP32 limits) errors the stream, so the download fails
 * rather than ending as a short file that looks whole.
 */
export function zipStoredStream(
  entries: AsyncIterable<ZipStreamEntry> | Iterable<ZipStreamEntry>,
): ReadableStream<Uint8Array> {
  const chunks = streamedArchive(entries);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done === true) {
        controller.close();
      } else {
        controller.enqueue(next.value);
      }
    },
    async cancel() {
      await chunks.return();
    },
  });
}
