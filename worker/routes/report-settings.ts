// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { REPORT_LOGO_MAX_BYTES } from '../../shared/constants.ts';
import { reportSettingsInputSchema, type ReportSettings } from '../../shared/report-settings.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { PHOTO_FORM_FIELDS } from '../../shared/schemas/photo.ts';
import {
  getReportSettings,
  setReportLogo,
  setReportSettings,
  type StoredReportSettings,
} from '../db/report-settings.ts';
import { forbidden, invalid, notFound } from '../http/errors.ts';
import { serveObject } from '../http/serve-object.ts';
import { parseFormBody, parseJsonBody } from '../http/validate.ts';
import { inspectImage } from '../photos/inspect.ts';
import { logoContentType, logoKey } from '../report/branding.ts';
import { audit, fieldsInWords } from './audit.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Report branding and section defaults (migration 0064):
//   GET    /api/report-settings        the words, the section defaults, and whether a logo is set
//   PUT    /api/report-settings        the words and the defaults (an unscoped admin or the owner)
//   PUT    /api/report-settings/logo   upload the logo (multipart `file`, an image; same manager rule)
//   DELETE /api/report-settings/logo   remove it
//   GET    /api/report-settings/logo   the bytes, session required
// The logo's bytes live in the photos bucket like a profile picture, keyed
// afresh on every upload so the URL the app builds (with `logoUpdatedAt`)
// can be cached for good.

export const reportSettingsRoutes = new Hono<AppEnv>();

const LOGO_CACHE_CONTROL = 'private, max-age=31536000, immutable';

/** The API's view: never the bucket key. */
function toSettings(stored: StoredReportSettings): ReportSettings {
  return {
    company: stored.company,
    cover: stored.cover,
    footer: stored.footer,
    logoUpdatedAt: stored.logoUpdatedAt,
    sections: stored.sections,
  };
}

/** Only an unscoped manager changes what every report carries, as with the naming scheme. */
function requireManager(c: Context<AppEnv>): void {
  const user = c.get('user');
  if (!canManageUsers(user.role) || user.clientScope !== null) {
    throw forbidden(
      'Only the owner, or an admin not limited to one client, can change the report settings',
    );
  }
}

reportSettingsRoutes.get('/report-settings', async (c) =>
  c.json(toSettings(await getReportSettings(c.env.DB, c.get('organizationId')))),
);

reportSettingsRoutes.put('/report-settings', async (c) => {
  requireManager(c);
  const input = await parseJsonBody(c, reportSettingsInputSchema);
  const settings = await setReportSettings(c.env.DB, c.get('organizationId'), input);
  await audit(c, 'report_settings_updated', { detail: fieldsInWords(Object.keys(input)) });
  return c.json(toSettings(settings));
});

reportSettingsRoutes.put('/report-settings/logo', async (c) => {
  requireManager(c);
  const form = await parseFormBody(c);
  const part = form.get(PHOTO_FORM_FIELDS.file);
  if (!(part instanceof File)) {
    throw invalid('The logo is missing');
  }
  const image = await inspectImage(part, REPORT_LOGO_MAX_BYTES, 'logo');
  const key = logoKey(c.get('organizationId'), image.contentType);
  await c.env.PHOTOS.put(key, image.bytes, { httpMetadata: { contentType: image.contentType } });
  const before = await getReportSettings(c.env.DB, c.get('organizationId'));
  const settings = await setReportLogo(c.env.DB, c.get('organizationId'), key);
  if (before.logoKey !== null) {
    await c.env.PHOTOS.delete(before.logoKey);
  }
  await audit(c, 'report_settings_updated', { detail: 'logo' });
  return c.json(toSettings(settings));
});

reportSettingsRoutes.delete('/report-settings/logo', async (c) => {
  requireManager(c);
  const before = await getReportSettings(c.env.DB, c.get('organizationId'));
  if (before.logoKey === null) {
    throw notFound('The logo');
  }
  const settings = await setReportLogo(c.env.DB, c.get('organizationId'), null);
  await c.env.PHOTOS.delete(before.logoKey);
  await audit(c, 'report_settings_updated', { detail: 'logo removed' });
  return c.json(toSettings(settings));
});

reportSettingsRoutes.get('/report-settings/logo', async (c) => {
  const settings = await getReportSettings(c.env.DB, c.get('organizationId'));
  if (settings.logoKey === null) {
    throw notFound('The logo');
  }
  return await serveObject(
    c,
    settings.logoKey,
    logoContentType(settings.logoKey),
    LOGO_CACHE_CONTROL,
    'The logo',
  );
});
