// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { RECYCLE_BIN_RETENTION_DAYS } from '../../shared/constants.ts';
import {
  recycleBinListSchema,
  restoreResultSchema,
  revertResultSchema,
} from '../../shared/schemas/recycle-bin.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';
import { useOrganization } from './identity.ts';

// The recycle bin and version restore.

export const RECYCLE_BIN_PATH = '/api/recycle-bin';

/**
 * How many days the organization's recycle bin keeps a deletion: its tier's (a
 * Business organization keeps them 90), which the Worker purges by. The
 * installation's own organization, and an install without tiers, keep
 * RECYCLE_BIN_RETENTION_DAYS, which is also what is said until the organization
 * has been read.
 */
export function useRecycleBinDays(): number {
  return useOrganization().data?.organization.limits.recycleBinDays ?? RECYCLE_BIN_RETENTION_DAYS;
}

export function useRecycleBin() {
  return useQuery({
    queryKey: ['recycle-bin'],
    queryFn: async ({ signal }) =>
      await apiRequest(RECYCLE_BIN_PATH, recycleBinListSchema, { signal }),
  });
}

/** Put an entry back; the reply says where the node is now and what had to be left out. */
export function useRestoreEntry() {
  return useInvalidatingMutation(
    async (id: string) =>
      await apiRequest(`${RECYCLE_BIN_PATH}/${id}/restore`, restoreResultSchema, {
        method: 'POST',
      }),
    { done: 'Restored', toastFailure: true },
  );
}

export function usePurgeEntry() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`${RECYCLE_BIN_PATH}/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Removed for good', toastFailure: true },
  );
}

/** Roll one edit back to the values before it, through the node's own edit path. */
export function useRevertChange() {
  return useInvalidatingMutation(
    async (changeId: string) =>
      await apiRequest(`/api/changes/${changeId}/revert`, revertResultSchema, { method: 'POST' }),
    { done: 'Edit reverted', toastFailure: true },
  );
}
