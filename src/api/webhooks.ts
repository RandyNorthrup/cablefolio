// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  webhookCreatedSchema,
  webhookDeliveryEnvelopeSchema,
  webhookDeliveryListSchema,
  webhookEnvelopeSchema,
  type WebhookInput,
  webhookListSchema,
  type WebhookPatch,
  webhookSecretSchema,
} from '../../shared/schemas/webhook.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Webhooks, for managers: the list, the writes, a test delivery, and each
// webhook's deliveries. A secret arrives only in the create and re-key
// replies; the list never carries one.

export const webhookKeys = {
  list: ['webhooks'] as const,
  deliveries: (id: string) => ['webhooks', id, 'deliveries'] as const,
};

/** `enabled` false leaves the list unfetched (a user never sees it). */
export function useWebhooks(enabled: boolean) {
  return useQuery({
    queryKey: webhookKeys.list,
    enabled,
    queryFn: async ({ signal }) => await apiRequest('/api/webhooks', webhookListSchema, { signal }),
  });
}

/** Add a webhook; the reply carries the signing secret this once. */
export function useCreateWebhook() {
  return useInvalidatingMutation(
    async (input: WebhookInput) =>
      await apiRequest('/api/webhooks', webhookCreatedSchema, { method: 'POST', body: input }),
    { done: null },
  );
}

export function useUpdateWebhook(id: string) {
  return useInvalidatingMutation(
    async (patch: WebhookPatch) =>
      await apiRequest(`/api/webhooks/${id}`, webhookEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    // The enabled switch stands alone on a row: no form to show a failure in.
    { done: 'Webhook saved', toastFailure: true },
  );
}

export function useDeleteWebhook() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/webhooks/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: 'Webhook removed' },
  );
}

/** A new signing secret, returned this once; the old one stops at once. */
export function useRegenerateWebhookSecret() {
  return useInvalidatingMutation(
    async (id: string) =>
      await apiRequest(`/api/webhooks/${id}/secret`, webhookSecretSchema, { method: 'POST' }),
    { done: null },
  );
}

/** Queue a `ping` delivery, so the receiver can be checked end to end. */
export function useTestWebhook() {
  return useInvalidatingMutation(
    async (id: string) =>
      await apiRequest(`/api/webhooks/${id}/test`, webhookDeliveryEnvelopeSchema, {
        method: 'POST',
      }),
    { done: 'Test delivery queued', toastFailure: true },
  );
}

export function useWebhookDeliveries(id: string) {
  return useQuery({
    queryKey: webhookKeys.deliveries(id),
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/webhooks/${id}/deliveries`, webhookDeliveryListSchema, { signal }),
  });
}
