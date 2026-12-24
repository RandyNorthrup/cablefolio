// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { openApiDocumentSchema } from '../../shared/schemas/openapi.ts';
import { apiRequest } from './http.ts';

// The API reference: the Worker's OpenAPI 3.1 document, parsed with the schema
// the Worker's own test holds the document to. It is the same for a whole
// release, so one read lasts the session.

/** Where the document is served; also the page's download link, so the browser saves it. */
export const OPENAPI_DOCUMENT_PATH = '/api/openapi.json';

export function useOpenApiDocument() {
  return useQuery({
    queryKey: ['openapi'],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async ({ signal }) =>
      await apiRequest(OPENAPI_DOCUMENT_PATH, openApiDocumentSchema, { signal }),
  });
}
