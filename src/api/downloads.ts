// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { saveBlob } from '../save-file.ts';
import { apiDownload } from './http.ts';

// A download the page fetches itself and then saves, so a refusal reads as
// words beside the button rather than as a broken file. Each of these downloads
// is an audit row of its own, so a saved one refetches the audit log; nothing
// else changes, and no toast is raised.

/** The audit log's queries, every page and filter of them (src/api/audit.ts). */
const AUDIT_QUERY_KEY = ['audit'] as const;

/** Fetch `path` and save it; `fallbackName` names it when the reply does not. */
export function useSaveDownload() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ path, fallbackName }: { path: string; fallbackName: string }) => {
      const file = await apiDownload(path, fallbackName);
      saveBlob(file.blob, file.fileName);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}
