// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  BACKUP_FORMAT,
  BACKUP_NONCE_PREFIX_BYTES,
  BACKUP_PBKDF2_ITERATIONS,
  BACKUP_SALT_BYTES,
  BACKUP_SEGMENT_BYTES,
  BACKUP_TAG_BYTES,
} from '../../shared/constants.ts';
import { base64UrlDecode, base64UrlEncode } from '../crypto/base64url.ts';
import { sha256BytesHex } from '../crypto/hex.ts';
import type { BackupManifest } from '../../shared/schemas/backup.ts';

// The backup archive's encryption (the format is docs/backup-format.md). The
// plain archive is a stored ZIP of the full export and every photo and file
// (worker/backup/run.ts builds it); this module cuts it into segments of
// BACKUP_SEGMENT_BYTES and seals each with AES-256-GCM under a key derived from
// the destination's passphrase:
//
//   key    PBKDF2-SHA-256(passphrase, a fresh 16-byte salt, 100,000 rounds) → 256 bits
//   nonce  for segment n (from 1): the archive's random 8-byte prefix, then n as 4 bytes big-endian
//   AAD    "backup-archive/2|<archive id>|<n>|<1 for the last segment, else 0>"
//
// Each sealed segment is its ciphertext followed by the 16-byte tag, and is
// one part of the multipart upload, so the manifest's per-part SHA-256 is the
// digest of exactly the bytes S3 kept. The AAD binds every segment to its
// archive, its place, and whether it is the last, so segments cannot be
// reordered, swapped between archives, or cut off at the end without a
// decryption failing. The salt, the nonce prefix, and the archive id are in
// the manifest, which holds no secret.

const AES = 'AES-GCM';
const NONCE_COUNTER_BYTES = 4;
const BITS_PER_BYTE = 8;
const TAG_BITS = BACKUP_TAG_BYTES * BITS_PER_BYTE;
const encoder = new TextEncoder();

/** Thrown when an archive does not open: a wrong passphrase, a damaged part, a missing one. */
export class ArchiveError extends Error {
  override readonly name = 'ArchiveError';
}

/**
 * A WebCrypto key as both runtimes type it: the Worker and Node (where the
 * restore script runs) name the class differently, and this is either.
 */
type ArchiveKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** The parameters every segment of one archive shares. */
export interface ArchiveCipher {
  readonly archiveId: string;
  readonly key: ArchiveKey;
  readonly noncePrefix: Uint8Array;
}

/** Fresh random parameters for a new archive: the salt for its key and the prefix of its nonces. */
export function freshArchiveParameters(): { salt: Uint8Array; noncePrefix: Uint8Array } {
  return {
    salt: crypto.getRandomValues(new Uint8Array(BACKUP_SALT_BYTES)),
    noncePrefix: crypto.getRandomValues(new Uint8Array(BACKUP_NONCE_PREFIX_BYTES)),
  };
}

/** The archive's AES-256-GCM key from the passphrase and the archive's salt. */
export async function deriveArchiveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = BACKUP_PBKDF2_ITERATIONS,
): Promise<ArchiveKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: AES, length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Segment `number`'s nonce: the archive's prefix, then the number as four big-endian bytes. */
export function segmentNonce(noncePrefix: Uint8Array, number: number): Uint8Array {
  const nonce = new Uint8Array(BACKUP_NONCE_PREFIX_BYTES + NONCE_COUNTER_BYTES);
  nonce.set(noncePrefix);
  new DataView(nonce.buffer).setUint32(BACKUP_NONCE_PREFIX_BYTES, number);
  return nonce;
}

/** Segment `number`'s associated data: the format, the archive, the place, and whether it is the last. */
export function segmentAad(archiveId: string, number: number, last: boolean): Uint8Array {
  return encoder.encode(`${BACKUP_FORMAT}|${archiveId}|${String(number)}|${last ? '1' : '0'}`);
}

/** Seal one segment of plain bytes. */
export async function sealSegment(
  cipher: ArchiveCipher,
  number: number,
  last: boolean,
  plain: Uint8Array,
): Promise<Uint8Array> {
  const sealed = await crypto.subtle.encrypt(
    {
      name: AES,
      iv: segmentNonce(cipher.noncePrefix, number),
      additionalData: segmentAad(cipher.archiveId, number, last),
      tagLength: TAG_BITS,
    },
    cipher.key,
    plain,
  );
  return new Uint8Array(sealed);
}

/** Open one sealed segment; an ArchiveError when it does not open. */
export async function openSegment(
  cipher: ArchiveCipher,
  number: number,
  last: boolean,
  sealed: Uint8Array,
): Promise<Uint8Array> {
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: AES,
        iv: segmentNonce(cipher.noncePrefix, number),
        additionalData: segmentAad(cipher.archiveId, number, last),
        tagLength: TAG_BITS,
      },
      cipher.key,
      sealed,
    );
    return new Uint8Array(plain);
  } catch {
    throw new ArchiveError(
      `Part ${String(number)} does not open: the passphrase is wrong, or the part was changed or put out of order`,
    );
  }
}

/** One sealed segment, ready to be sent as a part. */
export interface SealedSegment {
  readonly number: number;
  readonly last: boolean;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  /** The plain bytes it carries. */
  readonly plainBytes: number;
}

/**
 * Cut `source` into segments of `segmentBytes` and seal each as it fills.
 * A full segment is held back until the next byte arrives, so the one marked
 * last is always the one that ends the archive, whatever its length. Only one
 * segment's plain bytes are held at a time, plus the one held back.
 */
export async function* sealStream(
  source: AsyncIterable<Uint8Array>,
  cipher: ArchiveCipher,
  segmentBytes: number = BACKUP_SEGMENT_BYTES,
): AsyncGenerator<SealedSegment> {
  let buffer = new Uint8Array(segmentBytes);
  let filled = 0;
  let held: Uint8Array | null = null;
  let number = 0;
  const seal = async (plain: Uint8Array, last: boolean): Promise<SealedSegment> => {
    number += 1;
    const bytes = await sealSegment(cipher, number, last, plain);
    return { number, last, bytes, sha256: await sha256BytesHex(bytes), plainBytes: plain.length };
  };
  for await (const chunk of source) {
    let offset = 0;
    while (offset < chunk.length) {
      if (held !== null) {
        yield await seal(held, false);
        held = null;
      }
      const take = Math.min(segmentBytes - filled, chunk.length - offset);
      buffer.set(chunk.subarray(offset, offset + take), filled);
      filled += take;
      offset += take;
      if (filled === segmentBytes) {
        held = buffer;
        buffer = new Uint8Array(segmentBytes);
        filled = 0;
      }
    }
  }
  yield await seal(held ?? buffer.subarray(0, filled), true);
}

/** The cipher a manifest describes, with the key from `passphrase`. */
export async function manifestCipher(
  manifest: BackupManifest,
  passphrase: string,
): Promise<ArchiveCipher> {
  return {
    archiveId: manifest.archiveId,
    key: await deriveArchiveKey(
      passphrase,
      base64UrlDecode(manifest.kdf.salt),
      manifest.kdf.iterations,
    ),
    noncePrefix: base64UrlDecode(manifest.cipher.noncePrefix),
  };
}

/** The manifest's key-derivation and cipher fields for an archive sealed with these parameters. */
export function cipherFields(
  salt: Uint8Array,
  noncePrefix: Uint8Array,
  iterations: number = BACKUP_PBKDF2_ITERATIONS,
): Pick<BackupManifest, 'kdf' | 'cipher'> {
  return {
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: base64UrlEncode(salt) },
    cipher: {
      name: 'AES-256-GCM',
      noncePrefix: base64UrlEncode(noncePrefix),
      segmentBytes: BACKUP_SEGMENT_BYTES,
      tagBytes: BACKUP_TAG_BYTES,
    },
  };
}

/**
 * An archive to open, read a part at a time: one can be larger than Node reads
 * in one piece (2 GiB), and it need not be in memory beside what it opens to.
 */
export interface ArchiveSource {
  readonly bytes: number;
  readonly read: (offset: number, length: number) => Uint8Array;
}

/** An archive that is already in memory. */
export function bytesSource(archive: Uint8Array): ArchiveSource {
  return {
    bytes: archive.length,
    read: (offset, length) => archive.subarray(offset, offset + length),
  };
}

/**
 * Open a whole archive: check its size and every part's SHA-256 against the
 * manifest first (a damaged download is named by part before any decryption),
 * then open the parts in order. Answers the plain archive, a stored ZIP.
 */
export async function openArchive(
  manifest: BackupManifest,
  archive: ArchiveSource,
  passphrase: string,
): Promise<Uint8Array> {
  if (archive.bytes !== manifest.archive.bytes) {
    throw new ArchiveError(
      `The archive is ${String(archive.bytes)} bytes; its manifest says ${String(manifest.archive.bytes)}`,
    );
  }
  const offsets: number[] = [];
  let offset = 0;
  for (const [index, part] of manifest.parts.entries()) {
    if (part.number !== index + 1) {
      throw new ArchiveError(
        `The manifest lists part ${String(part.number)} in place ${String(index + 1)}`,
      );
    }
    const bytes = archive.read(offset, part.bytes);
    offsets.push(offset);
    offset += part.bytes;
    if ((await sha256BytesHex(bytes)) !== part.sha256) {
      throw new ArchiveError(
        `Part ${String(part.number)} does not match its SHA-256 in the manifest`,
      );
    }
  }
  const cipher = await manifestCipher(manifest, passphrase);
  const plain = new Uint8Array(manifest.plain.bytes);
  let written = 0;
  for (const [index, part] of manifest.parts.entries()) {
    const sealed = archive.read(offsets[index] ?? 0, part.bytes);
    const last = index === manifest.parts.length - 1;
    const opened = await openSegment(cipher, part.number, last, sealed);
    if (written + opened.length > plain.length) {
      throw new ArchiveError('The archive opens to more bytes than its manifest says');
    }
    plain.set(opened, written);
    written += opened.length;
  }
  if (written !== plain.length) {
    throw new ArchiveError('The archive opens to fewer bytes than its manifest says');
  }
  return plain;
}
