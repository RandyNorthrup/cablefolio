// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as z from 'zod/mini';
import { mfaSetupSchema, mfaStatusSchema, recoveryCodesSchema } from '../../shared/schemas/mfa.ts';
import { sessionEntrySchema } from '../../shared/schemas/user.ts';
import { useToast } from '../components/Toast.tsx';
import { refreshAll, useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// The signed-in account's own security: the devices it is signed in on,
// and its second factor. Reads are queries; every write refetches
// everything, because turning the factor on or off changes what the
// session says about itself.

export const securityKeys = {
  sessions: ['sessions'] as const,
  mfa: ['mfa'] as const,
};

const sessionListSchema = z.object({ sessions: z.array(sessionEntrySchema) });
const revokedSchema = z.object({ revoked: z.number() });

export function useSessions() {
  return useQuery({
    queryKey: securityKeys.sessions,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/users/me/sessions', sessionListSchema, { signal }),
  });
}

/** End one other session of this account. */
export function useEndSession() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/users/me/sessions/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Session ended' },
  );
}

/** End every session but this one; the toast says how many there were. */
export function useEndOtherSessions() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn: async () =>
      await apiRequest('/api/users/me/sessions', revokedSchema, { method: 'DELETE' }),
    onSuccess: async ({ revoked }) => {
      notify(
        revoked === 1
          ? 'Signed out of 1 other device'
          : `Signed out of ${String(revoked)} other devices`,
      );
      await refreshAll(queryClient);
    },
  });
}

export function useMfaStatus() {
  return useQuery({
    queryKey: securityKeys.mfa,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/users/me/mfa', mfaStatusSchema, { signal }),
  });
}

/** Start enrollment: a fresh secret to scan or type; nothing is on yet. */
export function useSetupMfa() {
  return useMutation({
    mutationFn: async () =>
      await apiRequest('/api/users/me/mfa/setup', mfaSetupSchema, { method: 'POST' }),
  });
}

/** The first code proves the app; the recovery codes come back once. */
export function useEnableMfa() {
  return useInvalidatingMutation(
    async (code: string) =>
      await apiRequest('/api/users/me/mfa/enable', recoveryCodesSchema, {
        method: 'POST',
        body: { code },
      }),
    { done: 'Second factor on' },
  );
}

/** A code from the app buys a fresh set of recovery codes; the old ones stop working. */
export function useNewRecoveryCodes() {
  return useInvalidatingMutation(
    async (code: string) =>
      await apiRequest('/api/users/me/mfa/recovery-codes', recoveryCodesSchema, {
        method: 'POST',
        body: { code },
      }),
    { done: 'New recovery codes issued' },
  );
}

export function useDisableMfa() {
  return useInvalidatingMutation(
    async (input: { readonly password: string; readonly code: string }) => {
      await apiRequest('/api/users/me/mfa/disable', NO_CONTENT, { method: 'POST', body: input });
    },
    { done: 'Second factor off' },
  );
}
