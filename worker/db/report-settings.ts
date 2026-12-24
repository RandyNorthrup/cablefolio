// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  type ReportSettings,
  type ReportSettingsInput,
  reportSectionsSchema,
} from '../../shared/report-settings.ts';
import { selectOne } from './sql.ts';
import { nowIso } from './time.ts';

// Each organization's report settings (migration 0064, one per organization
// since 0107), seeded with the organization the way its naming scheme is
// (worker/db/organizations.ts). Missing or malformed persistence is an explicit
// error, never a silent default.

interface SettingsRow {
  company: string;
  cover: string;
  footer: string;
  logo_key: string | null;
  logo_updated_at: string | null;
  sections: string;
}

/** The settings with the logo's bucket key, for the routes that read or replace the bytes. */
export interface StoredReportSettings extends ReportSettings {
  readonly logoKey: string | null;
}

function toSettings(row: SettingsRow): StoredReportSettings {
  const sections: unknown = JSON.parse(row.sections);
  const parsed = z.safeParse(reportSectionsSchema, sections);
  if (!parsed.success) {
    throw new Error('The stored report sections are invalid');
  }
  return {
    company: row.company,
    cover: row.cover,
    footer: row.footer,
    logoUpdatedAt: row.logo_updated_at,
    logoKey: row.logo_key,
    sections: parsed.data,
  };
}

export async function getReportSettings(
  db: D1Database,
  organizationId: string,
): Promise<StoredReportSettings> {
  const row = await selectOne<SettingsRow>(
    db
      .prepare(
        'SELECT company, cover, footer, logo_key, logo_updated_at, sections FROM organization_report_settings WHERE organization_id = ?1',
      )
      .bind(organizationId),
  );
  if (row === null) {
    throw new Error('The report settings are missing; apply database migrations');
  }
  return toSettings(row);
}

/** Save the words and the section defaults; the logo has its own write. */
export async function setReportSettings(
  db: D1Database,
  organizationId: string,
  input: ReportSettingsInput,
): Promise<StoredReportSettings> {
  await db
    .prepare(
      'UPDATE organization_report_settings SET company = ?1, cover = ?2, footer = ?3, sections = ?4, updated_at = ?5 WHERE organization_id = ?6',
    )
    .bind(
      input.company,
      input.cover,
      input.footer,
      JSON.stringify(input.sections),
      nowIso(),
      organizationId,
    )
    .run();
  return await getReportSettings(db, organizationId);
}

/** Point the settings at a new logo in the bucket, or at none; the previous key is the caller's to remove. */
export async function setReportLogo(
  db: D1Database,
  organizationId: string,
  key: string | null,
): Promise<StoredReportSettings> {
  const now = nowIso();
  await db
    .prepare(
      'UPDATE organization_report_settings SET logo_key = ?1, logo_updated_at = ?2, updated_at = ?3 WHERE organization_id = ?4',
    )
    .bind(key, key === null ? null : now, now, organizationId)
    .run();
  return await getReportSettings(db, organizationId);
}
