// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  SNAPSHOT_ATTESTATION_MAX_LENGTH,
  SNAPSHOT_LABEL_MAX_LENGTH,
  SNAPSHOT_NOTES_MAX_LENGTH,
  SNAPSHOT_SHA256_LENGTH,
  SNAPSHOT_SHORT_HASH_LENGTH,
  SNAPSHOT_SIGNER_EMAIL_MAX_LENGTH,
} from '../constants.ts';
import { safeFileName } from '../report.ts';
import { idSchema, timestampSchema } from './common.ts';
import { signerNameSchema, signerRoleSchema, signoffMethodSchema } from './signoff.ts';

// Point-in-time sealed property snapshots & client sign-off for auditors and
// cyber-insurers (migration 0137, SaaS Business tier).

export const SNAPSHOT_PURPOSES = ['handover', 'audit', 'insurance', 'compliance', 'other'] as const;
export type SnapshotPurpose = (typeof SNAPSHOT_PURPOSES)[number];
export const snapshotPurposeSchema = z.enum(SNAPSHOT_PURPOSES);

export const SNAPSHOT_PURPOSE_LABELS: Readonly<Record<SnapshotPurpose, string>> = {
  handover: 'Client handover',
  audit: 'External audit',
  insurance: 'Cyber insurance',
  compliance: 'Compliance review',
  other: 'Other milestone',
};

export const SNAPSHOT_SIGNED_VIA = ['staff', 'portal'] as const;
export const snapshotSignedViaSchema = z.enum(SNAPSHOT_SIGNED_VIA);

export const SNAPSHOT_EXCLUSIONS = [
  'device_credentials',
  'vault_secrets',
  'property_access_codes',
  'internal_staff_notes',
  'vendor_invoices',
] as const;

export const snapshotFileEntrySchema = z.object({
  path: z.string(),
  sizeBytes: z.int().check(z.nonnegative()),
  sha256: z.string().check(z.length(SNAPSHOT_SHA256_LENGTH)),
});
export type SnapshotFileEntry = z.infer<typeof snapshotFileEntrySchema>;

export const snapshotCountsSchema = z.object({
  rooms: z.int().check(z.nonnegative()),
  racks: z.int().check(z.nonnegative()),
  items: z.int().check(z.nonnegative()),
  drops: z.int().check(z.nonnegative()),
  connections: z.int().check(z.nonnegative()),
  checklists: z.int().check(z.nonnegative()),
  signoffs: z.int().check(z.nonnegative()),
  photos: z.int().check(z.nonnegative()),
});

export const snapshotManifestSchema = z.object({
  schemaVersion: z.int().check(z.positive()),
  snapshotId: idSchema,
  propertyId: idSchema,
  propertyName: z.string(),
  clientName: z.string(),
  organizationName: z.string(),
  label: z.string(),
  purpose: snapshotPurposeSchema,
  notes: z.string(),
  capturedAt: timestampSchema,
  createdByUsername: z.string(),
  pdfIncluded: z.boolean(),
  pdfNote: z.string(),
  counts: snapshotCountsSchema,
  exclusions: z.array(z.string()),
  files: z.array(snapshotFileEntrySchema),
});
export type SnapshotManifest = z.infer<typeof snapshotManifestSchema>;

export const snapshotSignoffSchema = z.object({
  signedAt: timestampSchema,
  signerName: z.string(),
  signerRole: z.string(),
  signerEmail: z.string(),
  method: signoffMethodSchema,
  hasImage: z.boolean(),
  attestation: z.string(),
  signedSha256: z.string().check(z.length(SNAPSHOT_SHA256_LENGTH)),
  signedByUserId: z.nullable(idSchema),
  signedByUsername: z.string(),
  signedVia: snapshotSignedViaSchema,
});

export const snapshotSchema = z.object({
  id: idSchema,
  propertyId: idSchema,
  label: z.string(),
  purpose: snapshotPurposeSchema,
  notes: z.string(),
  capturedAt: timestampSchema,
  sizeBytes: z.int().check(z.positive()),
  archiveSha256: z.string().check(z.length(SNAPSHOT_SHA256_LENGTH)),
  fileCount: z.int().check(z.positive()),
  createdBy: z.nullable(idSchema),
  createdByUsername: z.string(),
  createdByDisplayName: z._default(z.string(), ''),
  createdAt: timestampSchema,
  signoff: z.nullable(snapshotSignoffSchema),
  manifest: snapshotManifestSchema,
});
export type PropertySnapshot = z.infer<typeof snapshotSchema>;

export const snapshotInputSchema = z.strictObject({
  label: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, 'Label is required'),
      z.maxLength(
        SNAPSHOT_LABEL_MAX_LENGTH,
        `At most ${String(SNAPSHOT_LABEL_MAX_LENGTH)} characters`,
      ),
    ),
  purpose: snapshotPurposeSchema,
  notes: z.string().check(z.trim(), z.maxLength(SNAPSHOT_NOTES_MAX_LENGTH)),
});
export type SnapshotInput = z.infer<typeof snapshotInputSchema>;

export const snapshotSignoffFieldsSchema = z.strictObject({
  signerName: signerNameSchema,
  signerRole: signerRoleSchema,
  signerEmail: z.union([
    z.literal(''),
    z.email().check(z.maxLength(SNAPSHOT_SIGNER_EMAIL_MAX_LENGTH)),
  ]),
  method: signoffMethodSchema,
  attestation: z
    .string()
    .check(
      z.trim(),
      z.minLength(1, 'Attestation text is required'),
      z.maxLength(SNAPSHOT_ATTESTATION_MAX_LENGTH),
    ),
});

export const SNAPSHOT_SIGNOFF_FIELDS = {
  signerName: 'signerName',
  signerRole: 'signerRole',
  signerEmail: 'signerEmail',
  method: 'method',
  attestation: 'attestation',
  file: 'file',
} as const;

export const snapshotListSchema = z.object({
  snapshots: z.array(snapshotSchema),
});

export const snapshotEnvelopeSchema = z.object({
  snapshot: snapshotSchema,
});

export const snapshotVerificationSchema = z.object({
  snapshotId: idSchema,
  verified: z.boolean(),
  objectPresent: z.boolean(),
  expectedSha256: z.string().check(z.length(SNAPSHOT_SHA256_LENGTH)),
  actualSha256: z.nullable(z.string()),
  expectedBytes: z.int().check(z.positive()),
  actualBytes: z.nullable(z.int().check(z.nonnegative())),
  signedOff: z.boolean(),
  signedSha256Matches: z.boolean(),
  checkedAt: timestampSchema,
});
export type SnapshotVerification = z.infer<typeof snapshotVerificationSchema>;

export function isSnapshotSigned(snapshot: Pick<PropertySnapshot, 'signoff'>): boolean {
  return snapshot.signoff !== null;
}

export function shortSha256(hex: string): string {
  return hex.slice(0, SNAPSHOT_SHORT_HASH_LENGTH);
}

export function snapshotDownloadHref(id: string): string {
  return `/api/snapshots/${id}/download.zip`;
}

export function snapshotAttestationHref(id: string): string {
  return `/api/snapshots/${id}/attestation`;
}

export function snapshotSignatureHref(id: string): string {
  return `/api/snapshots/${id}/signature`;
}

export function snapshotFileName(label: string, capturedAt: string): string {
  const day = capturedAt.slice(0, 'YYYY-MM-DD'.length);
  return `${safeFileName(`${label} ${day}`, 'property-snapshot')}.zip`;
}
