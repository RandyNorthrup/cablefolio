// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  credentialRequestEnvelopeSchema,
  type CredentialRequestInput,
  credentialRequestListSchema,
  type CredentialSubmission,
} from '../../shared/schemas/credential-request.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Credential requests: the team asks a client's portal account for a login, the
// portal answers, a manager accepts or rejects. Every write refetches
// everything, so the vault list shows an answer the moment it is filed or
// decided. Online-only (shared/offline-policy.ts): an answer is a secret, and
// nothing secret is kept for replay.

const requestKeys = {
  list: (clientId: string) => ['credential-requests', clientId] as const,
};

export function useCredentialRequests(clientId: string) {
  return useQuery({
    queryKey: requestKeys.list(clientId),
    queryFn: async ({ signal }) =>
      await apiRequest(
        `/api/clients/${clientId}/credential-requests`,
        credentialRequestListSchema,
        { signal },
      ),
  });
}

export function useAskForCredential(clientId: string) {
  return useInvalidatingMutation(
    async (input: CredentialRequestInput) =>
      await apiRequest(
        `/api/clients/${clientId}/credential-requests`,
        credentialRequestEnvelopeSchema,
        { method: 'POST', body: input },
      ),
    { done: 'Request sent to the client' },
  );
}

/** The client's answer, from the portal; the reply never carries it back. */
export function useAnswerCredentialRequest(id: string) {
  return useInvalidatingMutation(
    async (answer: CredentialSubmission) =>
      await apiRequest(`/api/credential-requests/${id}/submit`, credentialRequestEnvelopeSchema, {
        method: 'POST',
        body: answer,
      }),
    { done: 'Sent to the team' },
  );
}

/**
 * A manager's decision on an answer, by request id: accepting files it in the
 * vault, rejecting destroys it. A refusal is a toast, since accepting has no form.
 */
export function useDecideCredentialRequest(decision: 'accept' | 'reject') {
  return useInvalidatingMutation(
    async (id: string) =>
      await apiRequest(
        `/api/credential-requests/${id}/${decision}`,
        credentialRequestEnvelopeSchema,
        { method: 'POST' },
      ),
    {
      done: decision === 'accept' ? 'Added to the vault' : 'Rejected and destroyed',
      toastFailure: true,
    },
  );
}

export function useCancelCredentialRequest() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/credential-requests/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Request canceled' },
  );
}
