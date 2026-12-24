// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import { healthReportSchema } from '../../shared/schemas/health.ts';
import { apiRequest } from './http.ts';

// The server's own word on which release it runs (GET /api/health, open to
// anyone), so the About page can say when the server has moved on from the app
// this browser loaded. Never retried: with no signal the page simply says
// nothing about the server.

export function useServerHealth() {
  return useQuery({
    queryKey: ['health'],
    retry: false,
    queryFn: async ({ signal }) => await apiRequest('/api/health', healthReportSchema, { signal }),
  });
}
