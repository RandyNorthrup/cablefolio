// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { itemEnvelopeSchema } from '../../shared/schemas/responses.ts';
import {
  type StockPlace,
  stockPlaceEnvelopeSchema,
  type StockPlaceInput,
  type StockPlacePatch,
  stockListSchema,
} from '../../shared/schemas/stock-place.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest, NO_CONTENT } from './http.ts';

// Stock and movement. The places are one list the whole account shares, so
// there is a single query key and every write refetches everything the way the
// preset hooks do; the same query carries the devices sitting in them, since
// the Stock page shows both and the item page needs only the names. None of it
// is kept offline: shared/offline-policy.ts says why.

const stockKeys = { list: ['stock-places'] as const };

/** The account's stock places, and every device in one the account may see. */
export function useStock() {
  return useQuery({
    queryKey: stockKeys.list,
    queryFn: async ({ signal }) =>
      await apiRequest('/api/stock-places', stockListSchema, { signal }),
  });
}

/** Just the places, or none while they load: what the move sheet's picker offers. */
export function useStockPlaceOptions(): readonly StockPlace[] {
  return useStock().data?.places ?? [];
}

export function useCreateStockPlace() {
  return useInvalidatingMutation(
    async (input: StockPlaceInput) =>
      await apiRequest('/api/stock-places', stockPlaceEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Stock place added' },
  );
}

export function useUpdateStockPlace(id: string) {
  return useInvalidatingMutation(
    async (patch: StockPlacePatch) =>
      await apiRequest(`/api/stock-places/${id}`, stockPlaceEnvelopeSchema, {
        method: 'PATCH',
        body: patch,
      }),
    { done: 'Stock place saved' },
  );
}

export function useDeleteStockPlace() {
  return useInvalidatingMutation(
    async (id: string) => {
      await apiRequest(`/api/stock-places/${id}`, NO_CONTENT, { method: 'DELETE' });
    },
    // The confirm shows the refusal itself.
    { done: 'Stock place removed' },
  );
}

/**
 * Move one device into a stock place, or out of stock with `null`. The answer
 * is the device itself, so the item page's own query is refreshed with the
 * rest by the invalidation.
 */
export function useMoveItemStock(itemId: string) {
  return useInvalidatingMutation(
    async (input: { readonly stockPlaceId: string | null }) =>
      await apiRequest(`/api/items/${itemId}/stock`, itemEnvelopeSchema, {
        method: 'POST',
        body: input,
      }),
    { done: 'Stock updated' },
  );
}
