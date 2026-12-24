// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  SNAPSHOT_SIGNOFF_FIELDS,
  snapshotEnvelopeSchema,
  type SnapshotInput,
  snapshotListSchema,
  type SnapshotVerification,
  snapshotVerificationSchema,
} from '../../shared/schemas/snapshot.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';
import type { SignoffMethod } from '../../shared/schemas/signoff.ts';

// Point-in-time sealed property snapshots and client sign-offs (SaaS Business).
// Staff and client portal accounts read, download, verify, and sign off
// snapshots; managers freeze new snapshots and delete unsigned ones.

const snapshotKeys = {
  list: (propertyId: string) => ['snapshots', propertyId] as const,
};

export interface SnapshotSignoffUpload {
  readonly id: string;
  readonly signerName: string;
  readonly signerRole: string;
  readonly signerEmail: string;
  readonly method: SignoffMethod;
  readonly attestation: string;
  readonly image: Blob | null;
}

export function useSnapshots(propertyId: string) {
  return useQuery({
    queryKey: snapshotKeys.list(propertyId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/snapshots`, snapshotListSchema, { signal }),
  });
}

export function useCreateSnapshot(propertyId: string) {
  return useInvalidatingMutation(
    async (input: SnapshotInput) =>
      await apiRequest(`/api/properties/${propertyId}/snapshots`, snapshotEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Snapshot sealed' },
  );
}

export function useSignOffSnapshot() {
  return useInvalidatingMutation(
    async (payload: SnapshotSignoffUpload) => {
      const form = new FormData();
      form.set(SNAPSHOT_SIGNOFF_FIELDS.signerName, payload.signerName);
      form.set(SNAPSHOT_SIGNOFF_FIELDS.signerRole, payload.signerRole);
      form.set(SNAPSHOT_SIGNOFF_FIELDS.signerEmail, payload.signerEmail);
      form.set(SNAPSHOT_SIGNOFF_FIELDS.method, payload.method);
      form.set(SNAPSHOT_SIGNOFF_FIELDS.attestation, payload.attestation);
      if (payload.image !== null) {
        form.set(SNAPSHOT_SIGNOFF_FIELDS.file, payload.image, 'signature.png');
      }
      return await apiRequest(`/api/snapshots/${payload.id}/signoff`, snapshotEnvelopeSchema, {
        method: 'POST',
        form,
      });
    },
    { done: 'Snapshot signed off' },
  );
}

export function useDeleteSnapshot() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/snapshots/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Snapshot deleted' },
  );
}

export async function verifySnapshot(id: string): Promise<SnapshotVerification> {
  return await apiRequest(`/api/snapshots/${id}/verify`, snapshotVerificationSchema);
}
