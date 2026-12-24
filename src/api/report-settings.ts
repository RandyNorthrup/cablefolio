// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useQuery } from '@tanstack/react-query';
import {
  type ReportSettings,
  type ReportSettingsInput,
  reportSettingsSchema,
} from '../../shared/report-settings.ts';
import { PHOTO_FORM_FIELDS } from '../../shared/schemas/photo.ts';
import { useInvalidatingMutation } from './hooks.ts';
import { apiRequest } from './http.ts';

// Report branding and section defaults: one query the settings page edits and
// the report links read for their defaults; the logo has its own upload and
// removal. Every write refetches everything, since the settings page and the
// report cards both show the result.

export const REPORT_SETTINGS_PATH = '/api/report-settings';
const LOGO_PATH = `${REPORT_SETTINGS_PATH}/logo`;

export function useReportSettings() {
  return useQuery({
    queryKey: ['report-settings'],
    queryFn: async ({ signal }) =>
      await apiRequest(REPORT_SETTINGS_PATH, reportSettingsSchema, { signal }),
  });
}

export function useSaveReportSettings() {
  return useInvalidatingMutation(
    async (input: ReportSettingsInput) =>
      await apiRequest(REPORT_SETTINGS_PATH, reportSettingsSchema, { method: 'PUT', body: input }),
    { done: 'Report settings saved' },
  );
}

export function useUploadReportLogo() {
  return useInvalidatingMutation(
    async (file: File) => {
      const form = new FormData();
      form.set(PHOTO_FORM_FIELDS.file, file, file.name);
      return await apiRequest(LOGO_PATH, reportSettingsSchema, { method: 'PUT', form });
    },
    { done: 'Logo saved', toastFailure: true },
  );
}

export function useRemoveReportLogo() {
  return useInvalidatingMutation(
    async () => await apiRequest(LOGO_PATH, reportSettingsSchema, { method: 'DELETE' }),
    { done: 'Logo removed', toastFailure: true },
  );
}

/** Where the logo's bytes are served from, keyed so a new one shows at once; null without one. */
export function reportLogoHref(settings: Pick<ReportSettings, 'logoUpdatedAt'>): string | null {
  return settings.logoUpdatedAt === null
    ? null
    : `${LOGO_PATH}?v=${encodeURIComponent(settings.logoUpdatedAt)}`;
}
