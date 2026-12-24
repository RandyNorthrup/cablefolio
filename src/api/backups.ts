// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  type BackupDestinationInput,
  backupDestinationEnvelopeSchema,
  type BackupDestinationPatch,
  backupListSchema,
  backupRunEnvelopeSchema,
  backupRunListSchema,
  backupTestResultSchema,
} from '../../shared/schemas/backup.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Backup destinations, for an owner or admin with every client: the list with
// each one's newest run, the writes, the probe, Back up now, and a
// destination's history. The secret and the passphrase go up in a create or a
// change and never come back.

export const backupKeys = {
  list: ['backups'] as const,
  runs: (id: string) => ['backups', id, 'runs'] as const,
};

/** `enabled` false leaves the list unfetched (anyone but a manager never sees it). */
export function useBackups(enabled: boolean) {
  return useQuery({
    queryKey: backupKeys.list,
    enabled,
    queryFn: async ({ signal }) => await apiRequest('/api/backups', backupListSchema, { signal }),
  });
}

export function useCreateBackup() {
  return useInvalidatingMutation(
    async (input: BackupDestinationInput) =>
      await apiRequest('/api/backups', backupDestinationEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Backup destination added' },
  );
}

export function useUpdateBackup(id: string) {
  return useInvalidatingMutation(
    async (patch: BackupDestinationPatch) =>
      await apiRequest(`/api/backups/${id}`, backupDestinationEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: 'Backup destination saved', toastFailure: true },
  );
}

export function useDeleteBackup() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/backups/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Backup destination removed' },
  );
}

/** Write and delete a probe object; the reply says what was written. */
export function useTestBackup() {
  return useInvalidatingMutation(
    async (id: string) =>
      await apiRequest(`/api/backups/${id}/test`, backupTestResultSchema, { method: 'POST' }),
    { done: 'The destination took a test object and gave it back', toastFailure: true },
  );
}

/** Back up now; answers the finished run, which may have failed. */
export function useRunBackup() {
  return useInvalidatingMutation(
    async (id: string) =>
      await apiRequest(`/api/backups/${id}/run`, backupRunEnvelopeSchema, { method: 'POST' }),
    { done: null, toastFailure: true },
  );
}

export function useBackupRuns(id: string) {
  return useQuery({
    queryKey: backupKeys.runs(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/backups/${id}/runs`, backupRunListSchema, { signal }),
  });
}
