// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation } from '@tanstack/react-query';
import {
  type ImportRequest,
  importResultSchema,
  type PropertyImportRequest,
  propertyImportResultSchema,
} from '../../shared/schemas/import.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

/** Add the mapped rows to a room in one request; the reply says what was added and what was skipped. */
export function useImportDevices(roomId: string) {
  return useInvalidatingMutation(
    async (request: ImportRequest) =>
      await apiRequest(`/api/rooms/${roomId}/import`, importResultSchema, {
        method: 'POST',
        body: request,
      }),
    // The page lists what happened; a blanket "done" would say less than it shows.
    { done: null },
  );
}

/** Add a property's rooms, racks, runs, or links from mapped rows in one request. */
export function useImportIntoProperty(propertyId: string) {
  return useInvalidatingMutation(
    async (request: PropertyImportRequest) =>
      await apiRequest(`/api/properties/${propertyId}/import`, propertyImportResultSchema, {
        method: 'POST',
        body: request,
      }),
    { done: null },
  );
}

/**
 * Read a tester file's rows against the property without writing anything:
 * which rows match a run, which do not and why, and which are already recorded.
 * Nothing changes, so nothing is refetched or announced.
 */
export function usePreviewImportIntoProperty(propertyId: string) {
  return useMutation({
    mutationFn: async (request: PropertyImportRequest) =>
      await apiRequest(`/api/properties/${propertyId}/import/preview`, propertyImportResultSchema, {
        method: 'POST',
        body: request,
      }),
  });
}
