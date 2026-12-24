// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  serviceRequestEnvelopeSchema,
  type ServiceRequestInput,
  serviceRequestListSchema,
  type ServiceRequestPatch,
  type ServiceRequestState,
} from '../../shared/schemas/service-request.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

// Service requests: the client's list is one query, and every write refetches
// everything (a request raised, answered, closed, or reopened is a history
// entry on the client or its property). They are online-only
// (shared/offline-policy.ts): a request is a message to the team, not a fact
// about the site to keep a copy of.

const serviceRequestKeys = {
  list: (clientId: string) => ['service-requests', clientId] as const,
};

export function useServiceRequests(clientId: string) {
  return useQuery({
    queryKey: serviceRequestKeys.list(clientId),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/clients/${clientId}/service-requests`, serviceRequestListSchema, {
        signal,
      }),
  });
}

/** Raise one: from the portal by the client, or by staff writing a call down. */
export function useRaiseServiceRequest(clientId: string) {
  return useInvalidatingMutation(
    async (input: ServiceRequestInput) =>
      await apiRequest(`/api/clients/${clientId}/service-requests`, serviceRequestEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Request sent' },
  );
}

async function patchServiceRequest(id: string, patch: ServiceRequestPatch) {
  return await apiRequest(`/api/service-requests/${id}`, serviceRequestEnvelopeSchema, {
    method: 'PATCH',
    body: patch,
  });
}

/** The team's answer, from its form, which shows a refusal itself. */
export function useAnswerServiceRequest(id: string) {
  return useInvalidatingMutation(
    async (patch: ServiceRequestPatch) => await patchServiceRequest(id, patch),
    { done: 'Saved' },
  );
}

/** Closing or reopening; a refusal is a toast, since the button has no form. */
export function useSetServiceRequestState(id: string) {
  return useInvalidatingMutation(
    async (state: ServiceRequestState) => await patchServiceRequest(id, { state }),
    { done: 'Saved', toastFailure: true },
  );
}
