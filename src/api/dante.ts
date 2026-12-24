// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  type DanteImportInput,
  danteImportResultSchema,
  danteRouteEnvelopeSchema,
  type DanteRouteInput,
  danteRouteListSchema,
  type DanteRoutePatch,
} from '../../shared/dante.ts';
import { t } from '../i18n/index.ts';
import { newClientId } from '../offline/queue.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Property-scoped Dante audio routing hooks (migration 0135).

export function useDanteRoutes(propertyId: string) {
  return useQuery({
    queryKey: ['dante-routes', propertyId] as const,
    queryFn: async ({ signal }) =>
      await apiRequest(`/api/properties/${propertyId}/dante-routes`, danteRouteListSchema, {
        signal,
      }),
  });
}

export function useCreateDanteRoute(propertyId: string) {
  return useInvalidatingMutation(
    async (input: DanteRouteInput) => {
      const id = newClientId();
      return await apiRequest(
        `/api/properties/${propertyId}/dante-routes`,
        danteRouteEnvelopeSchema,
        { method: 'POST', body: { ...input, id } },
      );
    },
    { done: t('dante.done_added') },
  );
}

export function useUpdateDanteRoute(id: string) {
  return useInvalidatingMutation(
    async (patch: DanteRoutePatch) =>
      await apiRequest(`/api/dante-routes/${id}`, danteRouteEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: t('dante.done_saved') },
  );
}

export function useDeleteDanteRoute() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/dante-routes/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    { done: t('dante.done_removed') },
  );
}

export function useImportDanteRoutes(propertyId: string) {
  return useInvalidatingMutation(
    async (input: DanteImportInput) =>
      await apiRequest(
        `/api/properties/${propertyId}/dante-routes/import`,
        danteImportResultSchema,
        { method: 'POST', body: input },
      ),
    { done: t('dante.done_imported') },
  );
}
