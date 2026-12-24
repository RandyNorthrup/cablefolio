// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, BACKUP_TAG_BYTES } from '../../shared/constants.ts';
import { sha256BytesHex } from '../crypto/hex.ts';
import {
  type ArchiveCipher,
  ArchiveError,
  bytesSource,
  cipherFields,
  deriveArchiveKey,
  freshArchiveParameters,
  openArchive,
  openSegment,
  sealSegment,
  sealStream,
  segmentAad,
  segmentNonce,
} from './archive.ts';
import type { BackupManifest } from '../../shared/schemas/backup.ts';

// The archive's encryption on its own: segments cut where they should be, the
// last one marked, and an archive that opens only whole, in order, and with
// its passphrase. A low PBKDF2 count keeps the tests quick; the derivation is
// the same function the Worker calls with the real count.

const PASSPHRASE = 'correct horse battery staple, twice';
const ROUNDS = 1000;
const SEGMENT = 64;

async function cipher(): Promise<{ cipher: ArchiveCipher; salt: Uint8Array }> {
  const { salt, noncePrefix } = freshArchiveParameters();
  return {
    cipher: {
      archiveId: crypto.randomUUID(),
      key: await deriveArchiveKey(PASSPHRASE, salt, ROUNDS),
      noncePrefix,
    },
    salt,
  };
}

async function* chunks(...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) {
    // A source hands its chunks over a tick at a time, as a stream does.
    yield await Promise.resolve(part);
  }
}

function bytes(length: number, seed = 1): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (index * 31 + seed) % 256);
}

/** Seal `plain` in segments and describe it as a manifest would. */
async function sealedArchive(plain: Uint8Array, splitAt: number[] = []) {
  const { cipher: c, salt } = await cipher();
  const pieces: Uint8Array[] = [];
  let from = 0;
  for (const at of [...splitAt, plain.length]) {
    pieces.push(plain.subarray(from, at));
    from = at;
  }
  const segments = [];
  for await (const segment of sealStream(chunks(...pieces), c, SEGMENT)) {
    segments.push(segment);
  }
  const archive = new Uint8Array(segments.reduce((sum, s) => sum + s.bytes.length, 0));
  let offset = 0;
  for (const segment of segments) {
    archive.set(segment.bytes, offset);
    offset += segment.bytes.length;
  }
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    archiveId: c.archiveId,
    createdAt: '2026-11-14T03:00:00.000Z',
    app: 'Test',
    organization: { id: '00000000-0000-4000-8000-0000000000aa', name: 'Harbor IT' },
    archive: { key: 'a.enc', bytes: archive.length },
    ...cipherFields(salt, c.noncePrefix, ROUNDS),
    parts: segments.map((s) => ({ number: s.number, bytes: s.bytes.length, sha256: s.sha256 })),
    plain: { bytes: plain.length },
    contents: { exportFormat: 4, tables: 0, rows: 0, files: 0, fileBytes: 0, missing: [] },
  };
  return {
    segments,
    archive,
    manifest: { ...manifest, cipher: { ...manifest.cipher, segmentBytes: SEGMENT } },
  };
}

describe('sealStream', () => {
  it('cuts full segments, marks only the one that ends the archive, and carries every byte', async () => {
    const plain = bytes(SEGMENT * 2 + 10);
    const { segments } = await sealedArchive(plain, [5, 100]);
    expect(segments.map((s) => [s.number, s.last, s.plainBytes])).toEqual([
      [1, false, SEGMENT],
      [2, false, SEGMENT],
      [3, true, 10],
    ]);
    expect(segments.every((s) => s.bytes.length === s.plainBytes + BACKUP_TAG_BYTES)).toBe(true);
    for (const segment of segments) {
      expect(segment.sha256).toBe(await sha256BytesHex(segment.bytes));
    }
  });

  it('marks a full final segment as the last rather than adding an empty one', async () => {
    const { segments } = await sealedArchive(bytes(SEGMENT * 2), [SEGMENT]);
    expect(segments.map((s) => [s.last, s.plainBytes])).toEqual([
      [false, SEGMENT],
      [true, SEGMENT],
    ]);
  });

  it('seals an empty source as one empty last segment', async () => {
    const { segments } = await sealedArchive(new Uint8Array());
    expect(segments.map((s) => [s.last, s.plainBytes])).toEqual([[true, 0]]);
  });
});

describe('openArchive', () => {
  it('opens a whole archive with its passphrase to the plain bytes', async () => {
    const plain = bytes(SEGMENT * 3 + 7);
    const { archive, manifest } = await sealedArchive(plain);
    expect(await openArchive(manifest, bytesSource(archive), PASSPHRASE)).toEqual(plain);
  });

  it('refuses a wrong passphrase, a changed byte, a short download, and parts out of place', async () => {
    const { archive, manifest } = await sealedArchive(bytes(SEGMENT * 2 + 1));
    await expect(
      openArchive(manifest, bytesSource(archive), 'not the passphrase at all'),
    ).rejects.toThrow(/Part 1 does not open/u);
    const changed = Uint8Array.from(archive);
    changed[3] = (changed[3] ?? 0) ^ 1;
    await expect(openArchive(manifest, bytesSource(changed), PASSPHRASE)).rejects.toThrow(
      /Part 1 does not match its SHA-256/u,
    );
    await expect(
      openArchive(manifest, bytesSource(archive.subarray(1)), PASSPHRASE),
    ).rejects.toThrow(ArchiveError);
    const renumbered = {
      ...manifest,
      parts: manifest.parts.map((part, index) => ({
        ...part,
        number: index === 0 ? 2 : part.number,
      })),
    };
    await expect(openArchive(renumbered, bytesSource(archive), PASSPHRASE)).rejects.toThrow(
      /in place 1/u,
    );
  });

  it('refuses an archive cut off after a full segment, since that segment was not the last', async () => {
    const { archive, manifest } = await sealedArchive(bytes(SEGMENT * 2 + 3));
    const first = manifest.parts[0];
    if (first === undefined) {
      throw new Error('no parts');
    }
    const cut = {
      ...manifest,
      archive: { ...manifest.archive, bytes: first.bytes },
      parts: [first],
      plain: { bytes: SEGMENT },
    };
    await expect(
      openArchive(cut, bytesSource(archive.subarray(0, first.bytes)), PASSPHRASE),
    ).rejects.toThrow(/Part 1 does not open/u);
  });

  it('refuses an archive whose manifest misstates the plain size', async () => {
    const { archive, manifest } = await sealedArchive(bytes(SEGMENT + 5));
    await expect(
      openArchive({ ...manifest, plain: { bytes: SEGMENT } }, bytesSource(archive), PASSPHRASE),
    ).rejects.toThrow(/more bytes/u);
    await expect(
      openArchive({ ...manifest, plain: { bytes: SEGMENT * 3 } }, bytesSource(archive), PASSPHRASE),
    ).rejects.toThrow(/fewer bytes/u);
  });
});

describe('segments', () => {
  it('number each nonce after the prefix, big-endian, and bind the place and the end in the AAD', () => {
    const nonce = segmentNonce(new Uint8Array(8).fill(9), 258);
    expect([...nonce]).toEqual([9, 9, 9, 9, 9, 9, 9, 9, 0, 0, 1, 2]);
    expect(new TextDecoder().decode(segmentAad('abc', 4, true))).toBe(`${BACKUP_FORMAT}|abc|4|1`);
  });

  it('opens only in the place and with the end flag it was sealed with', async () => {
    const { cipher: c } = await cipher();
    const sealed = await sealSegment(c, 2, false, bytes(10));
    expect(await openSegment(c, 2, false, sealed)).toEqual(bytes(10));
    await expect(openSegment(c, 3, false, sealed)).rejects.toThrow(ArchiveError);
    await expect(openSegment(c, 2, true, sealed)).rejects.toThrow(ArchiveError);
    await expect(openSegment({ ...c, archiveId: 'other' }, 2, false, sealed)).rejects.toThrow(
      ArchiveError,
    );
  });
});
