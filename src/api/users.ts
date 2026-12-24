// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { exposureReportSchema } from '../../shared/schemas/exposure.ts';
import {
  type PasswordChange,
  type PasswordSet,
  type Transfer,
  userEnvelopeSchema,
  type UserInput,
  userListSchema,
  type UserPatch,
} from '../../shared/schemas/user.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Accounts follow the photo hooks: one list query, and writes that refetch
// everything (a role change alters what the session may do, so the session
// query has to come back too).

export const userKeys = {
  list: ['users'] as const,
  /** One account's credential exposure report. */
  exposure: (id: string) => ['users', id, 'exposure'] as const,
};

export function useUsers(enabled: boolean) {
  return useQuery({
    queryKey: userKeys.list,
    enabled,
    queryFn: async ({ signal }) => await apiRequest('/api/users', userListSchema, { signal }),
  });
}

export function useCreateUser() {
  return useInvalidatingMutation(
    async (input: UserInput) =>
      await apiRequest('/api/users', userEnvelopeSchema, { method: 'POST', body: input }),
    { done: 'Account added' },
  );
}

export function useUpdateUser(id: string) {
  return useInvalidatingMutation(
    async (patch: UserPatch) =>
      await apiRequest(`/api/users/${id}`, userEnvelopeSchema, { method: 'PATCH', body: patch }),
    { done: 'Account saved' },
  );
}

export function useDeleteUser() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/users/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Account removed' },
  );
}

export function useSetUserPassword(id: string) {
  return useInvalidatingMutation(
    async (input: PasswordSet) => {
      await apiRequest(`/api/users/${id}/password`, NO_CONTENT, { method: 'POST', body: input });
    },
    { done: 'Password set' },
  );
}

export function useChangePassword() {
  return useInvalidatingMutation(
    async (input: PasswordChange) => {
      await apiRequest('/api/users/me/password', NO_CONTENT, { method: 'POST', body: input });
    },
    { done: 'Password changed' },
  );
}

export function useTransferOwnership() {
  return useInvalidatingMutation(
    async (input: Transfer) => {
      await apiRequest('/api/users/transfer', NO_CONTENT, { method: 'POST', body: input });
    },
    { done: 'Ownership transferred' },
  );
}

/**
 * The credential exposure report of one account: every stored secret it
 * revealed that has not changed since. Managers only; `enabled` false leaves it
 * unfetched for anyone else.
 */
export function useExposureReport(id: string, enabled: boolean) {
  return useQuery({
    queryKey: userKeys.exposure(id),
    enabled,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/users/${id}/exposure`, exposureReportSchema, { signal }),
  });
}

/** The same report as CSV, an audited export. */
export function exposureCsvPath(id: string): string {
  return `/api/users/${id}/exposure.csv`;
}

/** The report's page in the app. */
export function exposureHref(id: string): string {
  return `/users/${id}/exposure`;
}
