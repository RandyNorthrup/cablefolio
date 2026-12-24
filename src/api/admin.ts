// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as z from 'zod/mini';
import { useToast } from '../components/Toast.tsx';
import { refreshAll, useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// What a manager (an admin or the owner) does to someone else's account
// beyond editing it: ending every session it has, and taking off a second
// factor whose phone and recovery codes are gone. The Worker refuses both
// for the owner's account (shared/roles.ts), as the page does. The export
// is not here: it is a plain download link to /api/export, so the browser
// saves the file itself with the session cookie along.

/** The path a manager's browser downloads the whole map from. */
export const EXPORT_PATH = '/api/export';

const revokedSchema = z.object({ revoked: z.number() });

/** How a sign-out-everywhere reports itself: the count is the whole story. */
function describeRevoked(revoked: number): string {
  if (revoked === 0) {
    return 'No sessions to end';
  }
  return revoked === 1 ? 'Ended 1 session' : `Ended ${String(revoked)} sessions`;
}

/**
 * Sign `id` out everywhere. The toast carries the count, so the notice is
 * built here from the reply rather than fixed up front.
 */
export function useRevokeUserSessions(id: string) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  return useMutation({
    mutationFn: async () => {
      const reply = await apiRequest(`/api/users/${id}/sessions`, revokedSchema, {
        method: 'DELETE',
      });
      return reply.revoked;
    },
    onSuccess: async (revoked) => {
      notify(describeRevoked(revoked));
      await refreshAll(queryClient);
    },
  });
}

export function useRemoveUserMfa(id: string) {
  return useInvalidatingMutation(
    async () => {
      await apiRequest(`/api/users/${id}/mfa`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Second factor removed' },
  );
}
