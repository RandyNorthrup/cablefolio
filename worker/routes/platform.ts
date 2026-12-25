// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  SUPPORT_VIEW_AUDIT_LIMIT,
} from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { listAuditEvents } from '../db/audit.ts';
import { listClientsWithSummary } from '../db/clients.ts';
import { selectAll } from '../db/sql.ts';
import {
  getActiveSupportGrant,
  getPlatformOrganization,
  listPlatformOrganizations,
} from '../db/support-grants.ts';
import { nowIso } from '../db/time.ts';
import { listUsers } from '../db/users.ts';
import { AppError, forbidden, notFound } from '../http/errors.ts';
import { auditAs } from './audit.ts';
import type { PlatformSupportView } from '../../shared/schemas/organization.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Platform administration for the operator:
//   GET /api/platform/organizations             every org's plan, standing, and aggregate usage counts
//   GET /api/platform/organizations/:id         one org's metadata and aggregate usage counts
//   GET /api/platform/organizations/:id/support read-only tenant diagnostics ONLY when the org has an
//                                               active, unrevoked, unexpired support grant
//
// Only an unscoped owner or admin acting in the installation's default
// organization may call these routes (same operator identity rule as platform
// KEK rotation). API tokens, field seats, portal accounts, and client-scoped
// accounts are all refused. The list and detail endpoints never return tenant
// data; the support endpoint refuses 403 `support_grant_required` without a
// live grant and writes a `support_access_viewed` event into the tenant's own
// audit log on every read.

export const platformRoutes = new Hono<AppEnv>();

/** Refuse anyone but the operator; the notices (worker/routes/service-notices.ts) keep to the same rule. */
export function assertOperator(c: Context<AppEnv>): void {
  const user = c.get('user');
  if (
    c.get('organizationId') !== DEFAULT_ORGANIZATION_ID ||
    !canManageUsers(user.role) ||
    user.clientScope !== null
  ) {
    throw forbidden('Only the platform operator can access platform administration');
  }
}

platformRoutes.get('/organizations', async (c) => {
  assertOperator(c);
  const organizations = await listPlatformOrganizations(c.env.DB, nowIso());
  return c.json({ organizations });
});

platformRoutes.get('/organizations/:id', async (c) => {
  assertOperator(c);
  const organization = await getPlatformOrganization(c.env.DB, c.req.param('id'), nowIso());
  if (organization === null) {
    throw notFound('Organization');
  }
  return c.json({ organization });
});

platformRoutes.get('/organizations/:id/support', async (c) => {
  assertOperator(c);
  const organizationId = c.req.param('id');
  const now = nowIso();
  const organization = await getPlatformOrganization(c.env.DB, organizationId, now);
  if (organization === null) {
    throw notFound('Organization');
  }
  const grant = await getActiveSupportGrant(c.env.DB, organizationId, now);
  if (grant === null) {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      API_ERROR.SUPPORT_GRANT_REQUIRED,
      'This organization has not granted active support access',
    );
  }
  const [clients, users, verifiedRows, auditPage] = await Promise.all([
    listClientsWithSummary(c.env.DB, organizationId),
    listUsers(c.env.DB, organizationId),
    selectAll<{ user_id: string }>(
      c.env.DB.prepare(
        `SELECT ue.user_id FROM user_emails ue
           JOIN memberships m ON m.user_id = ue.user_id
           WHERE m.organization_id = ?1 AND ue.verified_at IS NOT NULL`,
      ).bind(organizationId),
    ),
    listAuditEvents(c.env.DB, organizationId, null, SUPPORT_VIEW_AUDIT_LIMIT),
  ]);
  const verified = new Set(verifiedRows.map((row) => row.user_id));
  const actor = c.get('user');
  await auditAs(
    c,
    { id: actor.id, username: actor.username },
    'support_access_viewed',
    { detail: `grant ${grant.id}: ${grant.reason}` },
    organizationId,
  );
  const body: PlatformSupportView = {
    organization,
    grant,
    clients: clients.map((client) => ({
      id: client.id,
      name: client.name,
      identifier: client.identifier,
      archived: client.archivedAt !== null,
      properties: client.summary.properties,
      rooms: client.summary.rooms,
      items: client.summary.items,
      drops: client.summary.drops,
    })),
    members: users.map((user) => ({
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      clientScope: user.clientScope,
      mfaEnabled: user.mfaEnabled,
      emailVerified: verified.has(user.id),
    })),
    recentAudit: auditPage.events,
  };
  return c.json(body);
});
