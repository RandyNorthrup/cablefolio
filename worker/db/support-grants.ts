// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  MILLISECONDS_PER_SECOND,
  PLATFORM_ORGANIZATIONS_LIMIT,
  SECONDS_PER_HOUR,
} from '../../shared/constants.ts';
import { standingOf } from '../billing/state.ts';
import { newId } from './ids.ts';
import { getOrganization, type OrganizationRecord, storageUsedBytes } from './organizations.ts';
import { selectAll, selectOne } from './sql.ts';
import { isoAt, nowIso, nowSeconds } from './time.ts';
import type { PlatformOrganization, SupportGrant } from '../../shared/schemas/organization.ts';

// Recorded, time-limited support grants and aggregate platform-operator reads
// (migration 0129). The operator's list and detail views return billing state
// and counts ONLY — never tenant record names, emails, notes, or secrets.
// Reading tenant diagnostics requires an active, unrevoked, unexpired grant
// created by that organization's owner or admin.

interface SupportGrantRow {
  id: string;
  organization_id: string;
  granted_by_username: string;
  reason: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_by_username: string;
}

const GRANT_COLUMNS = `id, organization_id, granted_by_username, reason, created_at,
  expires_at, revoked_at, revoked_by_username`;

function toGrant(row: SupportGrantRow, now: string): SupportGrant {
  return {
    id: row.id,
    organizationId: row.organization_id,
    grantedByUsername: row.granted_by_username,
    reason: row.reason,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revokedByUsername: row.revoked_by_username,
    active: row.revoked_at === null && row.expires_at > now,
  };
}

/** List an organization's support grants, newest first. */
export async function listSupportGrants(
  db: D1Database,
  organizationId: string,
  now: string = nowIso(),
): Promise<SupportGrant[]> {
  const rows = await selectAll<SupportGrantRow>(
    db
      .prepare(
        `SELECT ${GRANT_COLUMNS} FROM support_grants
         WHERE organization_id = ?1
         ORDER BY created_at DESC, id`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => toGrant(row, now));
}

/** Return the newest active, unrevoked, unexpired support grant for an organization, or null. */
export async function getActiveSupportGrant(
  db: D1Database,
  organizationId: string,
  now: string = nowIso(),
): Promise<SupportGrant | null> {
  const row = await selectOne<SupportGrantRow>(
    db
      .prepare(
        `SELECT ${GRANT_COLUMNS} FROM support_grants
         WHERE organization_id = ?1 AND revoked_at IS NULL AND expires_at > ?2
         ORDER BY expires_at DESC, id LIMIT 1`,
      )
      .bind(organizationId, now),
  );
  return row === null ? null : toGrant(row, now);
}

/** Create a time-limited support grant for the platform operator. */
export async function createSupportGrant(
  db: D1Database,
  input: {
    readonly organizationId: string;
    readonly grantedBy: string;
    readonly grantedByUsername: string;
    readonly reason: string;
    readonly durationHours: number;
  },
  atSeconds: number = nowSeconds(),
): Promise<SupportGrant> {
  const id = newId();
  const createdAt = isoAt(atSeconds);
  const expiresAt = new Date(
    (atSeconds + input.durationHours * SECONDS_PER_HOUR) * MILLISECONDS_PER_SECOND,
  ).toISOString();
  await db
    .prepare(
      `INSERT INTO support_grants
         (id, organization_id, granted_by, granted_by_username, reason, expires_at, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
    .bind(
      id,
      input.organizationId,
      input.grantedBy,
      input.grantedByUsername,
      input.reason,
      expiresAt,
      createdAt,
    )
    .run();
  return {
    id,
    organizationId: input.organizationId,
    grantedByUsername: input.grantedByUsername,
    reason: input.reason,
    createdAt,
    expiresAt,
    revokedAt: null,
    revokedByUsername: '',
    active: true,
  };
}

/** Revoke an unrevoked support grant belonging to `organizationId`. False when absent or already revoked. */
export async function revokeSupportGrant(
  db: D1Database,
  organizationId: string,
  grantId: string,
  revokedBy: string,
  revokedByUsername: string,
  at: string = nowIso(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE support_grants
       SET revoked_at = ?3, revoked_by = ?4, revoked_by_username = ?5
       WHERE id = ?1 AND organization_id = ?2 AND revoked_at IS NULL`,
    )
    .bind(grantId, organizationId, at, revokedBy, revokedByUsername)
    .run();
  return result.meta.changes > 0;
}

interface UsageRow {
  staff_seats: number;
  field_seats: number;
  portal_accounts: number;
  clients: number;
  properties: number;
  items: number;
  key_version: number | null;
  key_shredded_at: string | null;
  deletion_scheduled_for: string | null;
}

async function organizationSummary(
  db: D1Database,
  organization: OrganizationRecord,
  now: string,
): Promise<PlatformOrganization> {
  const [counts, storageBytes, grant] = await Promise.all([
    selectOne<UsageRow>(
      db
        .prepare(
          `SELECT
             (SELECT count(*) FROM memberships WHERE organization_id = ?1 AND portal = 0 AND field = 0) AS staff_seats,
             (SELECT count(*) FROM memberships WHERE organization_id = ?1 AND field = 1) AS field_seats,
             (SELECT count(*) FROM memberships WHERE organization_id = ?1 AND portal = 1) AS portal_accounts,
             (SELECT count(*) FROM clients WHERE organization_id = ?1) AS clients,
             (SELECT count(*) FROM properties p JOIN clients c ON c.id = p.client_id WHERE c.organization_id = ?1) AS properties,
             (SELECT count(*) FROM items i JOIN properties p ON p.id = i.property_id JOIN clients c ON c.id = p.client_id WHERE c.organization_id = ?1) AS items,
             (SELECT version FROM organization_keys WHERE organization_id = ?1) AS key_version,
             o.key_shredded_at,
             o.deletion_scheduled_for
           FROM organizations o WHERE o.id = ?1`,
        )
        .bind(organization.id),
    ),
    storageUsedBytes(db, organization.id),
    getActiveSupportGrant(db, organization.id, now),
  ]);
  return {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    tier: organization.tier,
    standing: standingOf(organization, now),
    subscriptionStatus: organization.status,
    trialEndsAt: organization.trialEndsAt,
    createdAt: organization.createdAt,
    deletionScheduledFor: counts?.deletion_scheduled_for ?? null,
    keyVersion: counts?.key_version ?? null,
    keyShreddedAt: counts?.key_shredded_at ?? null,
    usage: {
      staffSeats: counts?.staff_seats ?? 0,
      fieldSeats: counts?.field_seats ?? 0,
      portalAccounts: counts?.portal_accounts ?? 0,
      clients: counts?.clients ?? 0,
      properties: counts?.properties ?? 0,
      items: counts?.items ?? 0,
      storageUsedBytes: storageBytes,
    },
    activeSupportGrant:
      grant === null
        ? null
        : {
            id: grant.id,
            reason: grant.reason,
            grantedByUsername: grant.grantedByUsername,
            expiresAt: grant.expiresAt,
          },
  };
}

/** One organization's aggregate metadata and usage counts for the platform operator, or null. */
export async function getPlatformOrganization(
  db: D1Database,
  organizationId: string,
  now: string = nowIso(),
): Promise<PlatformOrganization | null> {
  const organization = await getOrganization(db, organizationId);
  return organization === null ? null : await organizationSummary(db, organization, now);
}

/** List organizations with plan, billing state, and aggregate usage counts (no tenant data). */
export async function listPlatformOrganizations(
  db: D1Database,
  now: string = nowIso(),
): Promise<PlatformOrganization[]> {
  const ids = await selectAll<{ id: string }>(
    db
      .prepare('SELECT id FROM organizations ORDER BY created_at DESC, id LIMIT ?1')
      .bind(PLATFORM_ORGANIZATIONS_LIMIT),
  );
  const summaries: PlatformOrganization[] = [];
  for (const { id } of ids) {
    const summary = await getPlatformOrganization(db, id, now);
    if (summary !== null) {
      summaries.push(summary);
    }
  }
  return summaries;
}
