// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  SNAPSHOT_ATTESTATION_MAX_LENGTH,
  SNAPSHOT_DEFAULT_ATTESTATION,
  SNAPSHOT_LABEL_MAX_LENGTH,
  SNAPSHOT_NOTES_MAX_LENGTH,
  SNAPSHOT_SHA256_LENGTH,
  SNAPSHOT_SHORT_HASH_LENGTH,
} from '../constants.ts';
import {
  isSnapshotSigned,
  shortSha256,
  snapshotAttestationHref,
  snapshotDownloadHref,
  snapshotFileName,
  snapshotInputSchema,
  snapshotSignatureHref,
  snapshotSignoffFieldsSchema,
} from './snapshot.ts';

const SAMPLE_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SAMPLE_ID = '11111111-1111-4111-8111-111111111111';

describe('snapshot schemas and helpers', () => {
  it('validates snapshot input bounds and rejects empty or unknown fields', () => {
    expect(
      snapshotInputSchema.parse({
        label: '  Q4 2026 Audit  ',
        purpose: 'insurance',
        notes: '  Annual renewal  ',
      }),
    ).toEqual({
      label: 'Q4 2026 Audit',
      purpose: 'insurance',
      notes: 'Annual renewal',
    });

    expect(
      snapshotInputSchema.safeParse({ label: ' '.repeat(3), purpose: 'audit', notes: '' }).success,
    ).toBe(false);
    expect(
      snapshotInputSchema.safeParse({
        label: 'x'.repeat(SNAPSHOT_LABEL_MAX_LENGTH + 1),
        purpose: 'audit',
        notes: '',
      }).success,
    ).toBe(false);
    expect(
      snapshotInputSchema.safeParse({
        label: 'Valid',
        purpose: 'audit',
        notes: 'x'.repeat(SNAPSHOT_NOTES_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      snapshotInputSchema.safeParse({ label: 'Valid', purpose: 'unknown', notes: '' }).success,
    ).toBe(false);
    expect(
      snapshotInputSchema.safeParse({ label: 'Valid', purpose: 'audit', notes: '', extra: 1 })
        .success,
    ).toBe(false);
  });

  it('validates sign-off fields including optional email and attestation bounds', () => {
    expect(
      snapshotSignoffFieldsSchema.safeParse({
        signerName: 'Dana Reyes',
        signerRole: 'IT Director',
        signerEmail: '',
        method: 'typed',
        attestation: SNAPSHOT_DEFAULT_ATTESTATION,
      }).success,
    ).toBe(true);

    expect(
      snapshotSignoffFieldsSchema.safeParse({
        signerName: 'Dana Reyes',
        signerRole: '',
        signerEmail: 'dana@client.example',
        method: 'drawn',
        attestation: 'Accepted as documented.',
      }).success,
    ).toBe(true);

    expect(
      snapshotSignoffFieldsSchema.safeParse({
        signerName: 'Dana Reyes',
        signerRole: '',
        signerEmail: 'not-an-email',
        method: 'typed',
        attestation: 'Accepted.',
      }).success,
    ).toBe(false);

    expect(
      snapshotSignoffFieldsSchema.safeParse({
        signerName: 'Dana Reyes',
        signerRole: '',
        signerEmail: '',
        method: 'typed',
        attestation: ' '.repeat(3),
      }).success,
    ).toBe(false);

    expect(
      snapshotSignoffFieldsSchema.safeParse({
        signerName: 'Dana Reyes',
        signerRole: '',
        signerEmail: '',
        method: 'typed',
        attestation: 'a'.repeat(SNAPSHOT_ATTESTATION_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it('formats short digests, URLs, download filenames, and signed state', () => {
    expect(SAMPLE_HASH).toHaveLength(SNAPSHOT_SHA256_LENGTH);
    expect(shortSha256(SAMPLE_HASH)).toBe(SAMPLE_HASH.slice(0, SNAPSHOT_SHORT_HASH_LENGTH));
    expect(snapshotDownloadHref(SAMPLE_ID)).toBe(`/api/snapshots/${SAMPLE_ID}/download.zip`);
    expect(snapshotAttestationHref(SAMPLE_ID)).toBe(`/api/snapshots/${SAMPLE_ID}/attestation`);
    expect(snapshotSignatureHref(SAMPLE_ID)).toBe(`/api/snapshots/${SAMPLE_ID}/signature`);
    expect(snapshotFileName('HQ / Q4: Audit', '2026-12-06T15:30:00.000Z')).toMatch(
      /HQ.*2026-12-06\.zip$/u,
    );
    expect(isSnapshotSigned({ signoff: null })).toBe(false);
    expect(
      isSnapshotSigned({
        signoff: {
          signedAt: '2026-12-06T16:00:00.000Z',
          signerName: 'Dana Reyes',
          signerRole: 'CISO',
          signerEmail: 'dana@client.example',
          method: 'typed',
          hasImage: false,
          attestation: SNAPSHOT_DEFAULT_ATTESTATION,
          signedSha256: SAMPLE_HASH,
          signedByUserId: SAMPLE_ID,
          signedByUsername: 'dana',
          signedVia: 'portal',
        },
      }),
    ).toBe(true);
  });
});
