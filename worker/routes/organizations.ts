// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  BACKUP_MAX_OBJECTS,
  DEFAULT_ORGANIZATION_ID,
  FILES_ZIP_MAX_BYTES,
  HTTP_STATUS,
  KEY_ROTATIONS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
} from '../../shared/constants.ts';
import { plural } from '../../shared/plural.ts';
import { safeFileName } from '../../shared/report.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { formatFileSize } from '../../shared/schemas/attachment.ts';
import {
  type MembershipEntry,
  organizationDeletionRequestSchema,
  type OrganizationExportSummary,
  type OrganizationKeyStatus,
  organizationPreferencesSchema,
  organizationSignInSchema,
  supportGrantInputSchema,
  switchOrganizationSchema,
} from '../../shared/schemas/organization.ts';
import { termsAcceptanceSchema } from '../../shared/schemas/terms.ts';
import { exportCounts, objectKeysOf } from '../backup/contents.ts';
import { archiveEntries, type ArchiveTally } from '../backup/run.ts';
import { loadExport } from '../db/export.ts';
import { getMembership, listMemberships, removeMembership } from '../db/memberships.ts';
import {
  buildDeletionView,
  cancelOrganizationDeletion,
  getDeletionRecord,
  notifyManagersOfCancellation,
  notifyManagersOfDeletion,
  scheduleOrganizationDeletion,
} from '../db/organization-deletion.ts';
import { getOrganizationKey, getOrganizationKeyShreddedAt } from '../db/organization-keys.ts';
import {
  acceptTerms,
  getOrganization,
  setOrganizationPreferences,
  setTrustProviderMfa,
  storageUsedBytes,
  type OrganizationRecord,
} from '../db/organizations.ts';
import { deleteMemberSessions, setSessionOrganization } from '../db/sessions.ts';
import { createSupportGrant, listSupportGrants, revokeSupportGrant } from '../db/support-grants.ts';
import { nowIso, nowSeconds } from '../db/time.ts';
import { conflict, forbidden, invalid, notFound, tooLarge } from '../http/errors.ts';
import { assertFeature, organizationView, settlePlan, termsOf } from '../http/plan.ts';
import { perAccountQuota } from '../http/quota.ts';
import { parseJsonBody } from '../http/validate.ts';
import { zipStoredStream } from '../office/zip.ts';
import { formatGeneratedAt } from '../report/html.ts';
import { audit, auditAs } from './audit.ts';
import { rotateOrganizationKey } from './credentials.ts';
import { keysOf } from './sealed.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The session's organization, and the person's place in each of theirs:
//   GET  /api/organization                  its plan, seats, subscription, limits, and sign-in setting
//   PUT  /api/organization/sign-in          an owner or admin trusts the providers' second factor, or not
//   POST /api/organization/terms            an owner or admin agrees to the service's terms for it
//   GET  /api/users/me/organizations        every organization the person belongs to, for the switcher
//   POST /api/users/me/organizations/switch the session moves into another of them
//   DELETE /api/users/me/organizations/:id  leave one (the owner hands ownership on first)
//
// The switch and the leave are the session's own: a token acts in the one
// organization it was made in, so both are refused to a bearer
// (worker/auth/api-token.ts), as the sign-in setting is, which decides how a
// person signs in.

export const organizationRoutes = new Hono<AppEnv>();
export const membershipRoutes = new Hono<AppEnv>();

async function current(c: Context<AppEnv>): Promise<OrganizationRecord> {
  const organization = await getOrganization(c.env.DB, c.get('organizationId'));
  if (organization === null) {
    throw new Error(`The session's organization ${c.get('organizationId')} is gone`);
  }
  return organization;
}

// Every page reads this (the plan banner does), so it is where an ended
// trial is moved to the Free plan the moment it fits (`settlePlan`), rather
// than waiting for a write or the cron.
organizationRoutes.get('/', async (c) => {
  const now = nowSeconds();
  const config = c.get('config');
  const settled = await settlePlan(c.env.DB, await current(c), config, now);
  const organization = await organizationView(c.env.DB, settled, config, now);
  return c.json({ organization });
});

organizationRoutes.put('/sign-in', async (c) => {
  const actor = c.get('user');
  if (!canManageUsers(actor.role)) {
    throw forbidden('Only an admin or the owner changes how people sign in');
  }
  const { trustProviderMfa } = await parseJsonBody(c, organizationSignInSchema);
  const before = await current(c);
  if (trustProviderMfa) {
    assertFeature(before, c.get('config').tiers, 'provider_mfa_trust');
  }
  const after = (await setTrustProviderMfa(c.env.DB, before.id, trustProviderMfa)) ?? before;
  if (after.trustProviderMfa !== before.trustProviderMfa) {
    await auditAs(
      c,
      { id: actor.id, username: actor.username },
      'organization_sign_in_updated',
      {
        detail: trustProviderMfa
          ? 'a Google or Microsoft sign-in is accepted without this app’s second factor'
          : 'a Google or Microsoft sign-in is asked for this app’s second factor',
      },
      before.id,
    );
  }
  return c.json({
    organization: await organizationView(c.env.DB, after, c.get('config'), nowSeconds()),
  });
});

organizationRoutes.put('/preferences', async (c) => {
  const actor = c.get('user');
  if (!canManageUsers(actor.role)) {
    throw forbidden('Only an admin or the owner changes organization language and currency');
  }
  const patch = await parseJsonBody(c, organizationPreferencesSchema);
  const before = await current(c);
  if (patch.currency !== undefined) {
    try {
      new Intl.NumberFormat('en', { style: 'currency', currency: patch.currency });
    } catch {
      throw invalid('Unsupported ISO-4217 currency code');
    }
  }
  const after = (await setOrganizationPreferences(c.env.DB, before.id, patch)) ?? before;
  const changes: string[] = [];
  const beforeLocale: string = before.locale;
  const afterLocale: string = after.locale;
  if (afterLocale !== beforeLocale) {
    changes.push(`locale=${afterLocale}`);
  }
  if (after.currency !== before.currency) {
    changes.push(`currency=${after.currency}`);
  }
  if (changes.length > 0) {
    await auditAs(
      c,
      { id: actor.id, username: actor.username },
      'organization_preferences_updated',
      { detail: changes.join(', ') },
      before.id,
    );
  }
  return c.json({
    organization: await organizationView(c.env.DB, after, c.get('config'), nowSeconds()),
  });
});

// Agreeing to the terms, for the organization. The audit row is written before
// the organization's own columns: it is the record of who agreed and from
// where, so there is never an agreement without one. Agreeing again to the
// version already agreed to changes nothing and keeps its first moment.
organizationRoutes.post('/terms', async (c) => {
  const actor = c.get('user');
  if (!canManageUsers(actor.role) || actor.clientScope !== null) {
    throw forbidden(
      'Only the owner, or an admin not limited to one client, agrees to the terms for the organization',
    );
  }
  const { version } = await parseJsonBody(c, termsAcceptanceSchema);
  const before = await current(c);
  const config = c.get('config');
  const terms = termsOf(before, config.terms);
  if (terms === null) {
    throw invalid('There are no terms to agree to for this organization');
  }
  if (version !== terms.version) {
    throw conflict(
      'The terms have changed since this page was opened. Reload it to read the version now in force.',
    );
  }
  if (terms.state !== 'accepted') {
    await audit(c, 'terms_accepted', {
      detail: `terms of service and data processing agreement, version ${version}`,
    });
    await acceptTerms(c.env.DB, before.id, version, nowIso());
  }
  return c.json({
    organization: await organizationView(c.env.DB, await current(c), config, nowSeconds()),
  });
});

organizationRoutes.get('/keys', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner views encryption key status');
  }
  const organizationId = c.get('organizationId');
  const [record, shreddedAt] = await Promise.all([
    getOrganizationKey(c.env.DB, organizationId),
    getOrganizationKeyShreddedAt(c.env.DB, organizationId),
  ]);
  const status: OrganizationKeyStatus = {
    available: c.get('config').credentialKeys !== null,
    configured: record !== null,
    version: record?.version ?? null,
    rotatedAt: record?.rotatedAt ?? null,
    rotating: record?.previousKeySealed !== null && record !== null,
    shreddedAt,
  };
  return c.json(status);
});

organizationRoutes.post(
  '/keys/rotate',
  perAccountQuota({
    kind: 'key_rotation',
    max: KEY_ROTATIONS_PER_HOUR,
    windowSeconds: QUOTA_WINDOW_SECONDS,
    what: 'key rotations',
  }),
  async (c) => {
    if (!canManageUsers(c.get('user').role)) {
      throw forbidden('Only an admin or the owner can rotate the organization’s encryption key');
    }
    const keys = keysOf(c, 'Organization encryption keys');
    const result = await rotateOrganizationKey(c.env.DB, keys, c.get('organizationId'));
    const left =
      result.unreadable === 0
        ? ''
        : `; ${String(result.unreadable)} in the recycle bin did not open, left as they were`;
    await audit(c, 'organization_key_rotated', {
      detail: `version ${String(result.version)}, re-sealed ${String(result.resealed)}${left}`,
    });
    return c.json(result);
  },
);

const ISO_DATE_LENGTH = 'YYYY-MM-DD'.length;
const encoder = new TextEncoder();

async function loadOrganizationArchivePlan(c: Context<AppEnv>) {
  if (!canManageUsers(c.get('user').role) || c.get('user').clientScope !== null) {
    throw forbidden(
      'Only the owner, or an admin not limited to one client, can export the full organization archive',
    );
  }
  const organization = await current(c);
  const body = await loadExport(c.env.DB, c.env.APP_NAME, {
    organizationId: organization.id,
    clientId: null,
  });
  const keys = objectKeysOf(body);
  const counts = exportCounts(body);
  const fileBytes = await storageUsedBytes(c.env.DB, organization.id);
  const summary: OrganizationExportSummary = {
    tables: counts.tables,
    rows: counts.rows,
    files: keys.length,
    fileBytes,
    maxFiles: BACKUP_MAX_OBJECTS,
    maxBytes: FILES_ZIP_MAX_BYTES,
  };
  return { organization, body, keys, summary };
}

organizationRoutes.get('/export', async (c) => {
  const { summary } = await loadOrganizationArchivePlan(c);
  return c.json(summary);
});

organizationRoutes.get('/export.zip', async (c) => {
  const { organization, body, keys, summary } = await loadOrganizationArchivePlan(c);
  if (keys.length > BACKUP_MAX_OBJECTS || summary.fileBytes > FILES_ZIP_MAX_BYTES) {
    throw tooLarge(
      `${organization.name} holds ${plural(keys.length, 'stored object', 'stored objects')} (${formatFileSize(summary.fileBytes)}); ` +
        `one zip carries at most ${String(BACKUP_MAX_OBJECTS)} objects and ${formatFileSize(FILES_ZIP_MAX_BYTES)}`,
    );
  }
  await audit(c, 'export_downloaded', {
    detail: `Full organization archive: ${plural(summary.rows, 'row', 'rows')}, ${plural(summary.files, 'file', 'files')} (${formatFileSize(summary.fileBytes)})`,
  });
  const made = new Date();
  const day = body.exportedAt.slice(0, ISO_DATE_LENGTH);
  const tally: ArchiveTally = { files: [], missing: [] };
  c.header('Content-Type', 'application/zip');
  c.header(
    'Content-Disposition',
    `attachment; filename="${safeFileName(organization.slug, 'organization')}-export-${day}.zip"`,
  );
  return c.body(
    zipStoredStream(
      archiveEntries(c.env.PHOTOS, encoder.encode(JSON.stringify(body)), keys, made, tally),
    ),
  );
});

organizationRoutes.get('/deletion', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner views deletion status');
  }
  const organization = await current(c);
  const record = await getDeletionRecord(c.env.DB, organization.id);
  if (record === null) {
    throw notFound('Organization');
  }
  return c.json(buildDeletionView(organization, record, nowSeconds()));
});

organizationRoutes.post('/deletion', async (c) => {
  const actor = c.get('user');
  if (actor.role !== 'owner') {
    throw forbidden('Only the organization’s owner can request deletion');
  }
  const organization = await current(c);
  if (organization.id === DEFAULT_ORGANIZATION_ID) {
    throw forbidden('The default organization cannot be deleted');
  }
  const input = await parseJsonBody(c, organizationDeletionRequestSchema);
  const typed = input.confirm.trim().toLowerCase();
  if (
    typed !== organization.name.trim().toLowerCase() &&
    typed !== organization.slug.trim().toLowerCase()
  ) {
    throw invalid(`Type “${organization.name}” to confirm scheduling deletion`);
  }
  const now = nowSeconds();
  const scheduled = await scheduleOrganizationDeletion(
    c.env.DB,
    organization.id,
    actor.username,
    input.reason,
    now,
  );
  if (scheduled === null) {
    throw conflict('Deletion is already scheduled for this organization');
  }
  await notifyManagersOfDeletion(
    c.env.DB,
    c.get('config'),
    organization,
    scheduled.scheduledFor,
    input.reason,
    `${new URL(c.req.url).origin}/organization`,
  );
  await audit(c, 'organization_deletion_requested', {
    detail: `scheduled for ${formatGeneratedAt(scheduled.scheduledFor)}${input.reason === '' ? '' : ` · ${input.reason}`}`,
  });
  const record = await getDeletionRecord(c.env.DB, organization.id);
  if (record === null) {
    throw notFound('Organization');
  }
  return c.json(buildDeletionView(organization, record, now));
});

organizationRoutes.delete('/deletion', async (c) => {
  const actor = c.get('user');
  if (actor.role !== 'owner') {
    throw forbidden('Only the organization’s owner can cancel a scheduled deletion');
  }
  const organization = await current(c);
  if (!(await cancelOrganizationDeletion(c.env.DB, organization.id))) {
    throw notFound('Scheduled deletion');
  }
  await notifyManagersOfCancellation(
    c.env.DB,
    c.get('config'),
    organization,
    `${new URL(c.req.url).origin}/organization`,
  );
  await audit(c, 'organization_deletion_cancelled');
  const record = await getDeletionRecord(c.env.DB, organization.id);
  if (record === null) {
    throw notFound('Organization');
  }
  return c.json(buildDeletionView(organization, record, nowSeconds()));
});

organizationRoutes.get('/support-grants', async (c) => {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden('Only an admin or the owner views support grants');
  }
  const grants = await listSupportGrants(c.env.DB, c.get('organizationId'), nowIso());
  return c.json({ grants });
});

organizationRoutes.post('/support-grants', async (c) => {
  const actor = c.get('user');
  if (!canManageUsers(actor.role)) {
    throw forbidden('Only an admin or the owner can grant support access');
  }
  const input = await parseJsonBody(c, supportGrantInputSchema);
  const grant = await createSupportGrant(c.env.DB, {
    organizationId: c.get('organizationId'),
    grantedBy: actor.id,
    grantedByUsername: actor.username,
    reason: input.reason,
    durationHours: input.durationHours,
  });
  await audit(c, 'support_grant_created', {
    detail: `${grant.id} · expires ${formatGeneratedAt(grant.expiresAt)} · ${grant.reason}`,
  });
  return c.json({ grant }, HTTP_STATUS.CREATED);
});

organizationRoutes.delete('/support-grants/:id', async (c) => {
  const actor = c.get('user');
  if (!canManageUsers(actor.role)) {
    throw forbidden('Only an admin or the owner can revoke a support grant');
  }
  const grantId = c.req.param('id');
  const revoked = await revokeSupportGrant(
    c.env.DB,
    c.get('organizationId'),
    grantId,
    actor.id,
    actor.username,
  );
  if (!revoked) {
    throw notFound('Support grant');
  }
  await audit(c, 'support_grant_revoked', { detail: grantId });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

membershipRoutes.get('/', async (c) => {
  const active = c.get('organizationId');
  const memberships = await listMemberships(c.env.DB, c.get('user').id);
  const organizations: MembershipEntry[] = memberships.map((membership) => ({
    organizationId: membership.organizationId,
    name: membership.organizationName,
    role: membership.role,
    current: membership.organizationId === active,
  }));
  return c.json({ organizations });
});

// The switcher: the session moves server-side, only into an organization the
// person belongs to (0106's trigger refuses any other whatever this checks),
// and the move is in the audit log of the organization it went to.
membershipRoutes.post('/switch', async (c) => {
  const user = c.get('user');
  const { organizationId } = await parseJsonBody(c, switchOrganizationSchema);
  const membership = await getMembership(c.env.DB, organizationId, user.id);
  if (membership === null) {
    throw notFound('Organization');
  }
  if (organizationId !== c.get('organizationId')) {
    await setSessionOrganization(c.env.DB, user.id, c.get('session').sid, organizationId);
    await auditAs(
      c,
      { id: user.id, username: user.username },
      'organization_switched',
      {},
      organizationId,
    );
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

// Leaving an organization: never the owner's (ownership is handed on first, one
// owner per organization), and never the last one the person has, which would
// leave an account nobody can sign in to. Their sessions in it end; this
// session, if it was in it, moves to their first remaining one.
membershipRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const organizationId = c.req.param('id');
  const membership = await getMembership(c.env.DB, organizationId, user.id);
  if (membership === null) {
    throw notFound('Organization');
  }
  if (membership.role === 'owner') {
    throw forbidden('The owner cannot leave; transfer ownership on the Accounts page first');
  }
  const memberships = await listMemberships(c.env.DB, user.id);
  const remaining = memberships.find((entry) => entry.organizationId !== organizationId);
  if (remaining === undefined) {
    throw invalid('This is your only organization; leaving it would leave your account in none');
  }
  const sessionId = c.get('session').sid;
  if (organizationId === c.get('organizationId')) {
    await setSessionOrganization(c.env.DB, user.id, sessionId, remaining.organizationId);
  }
  await removeMembership(c.env.DB, organizationId, user.id);
  await deleteMemberSessions(c.env.DB, organizationId, user.id);
  await auditAs(
    c,
    { id: user.id, username: user.username },
    'organization_left',
    {},
    organizationId,
  );
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
