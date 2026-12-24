// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  DEFAULT_ORGANIZATION_ID,
  MILLISECONDS_PER_SECOND,
  ORGANIZATION_CANCELLED_NOTICE_SECONDS,
  ORGANIZATION_DELETION_WAIT_DAYS,
  ORGANIZATION_DELETION_WAIT_SECONDS,
  ORGANIZATION_OBJECT_PREFIX,
} from '../../shared/constants.ts';
import { plural } from '../../shared/plural.ts';
import { keptUntil, standingOf } from '../billing/state.ts';
import { sendMail } from '../email/send.ts';
import { deletionCancelledMail, deletionNoticeMail } from '../email/templates.ts';
import { logEvent } from '../log.ts';
import { recordAuditEvent } from './audit.ts';
import { shredOrganizationKey } from './organization-keys.ts';
import { getOrganization, type OrganizationRecord } from './organizations.ts';
import { deleteObjects, purgeOrganizationBin } from './recycle-bin.ts';
import { subtreeCte, subtreeNodes } from './scope.ts';
import { selectAll, selectOne } from './sql.ts';
import { isoAt, nowIso } from './time.ts';
import { listManagerEmails } from './users.ts';
import type { OrganizationDeletion } from '../../shared/schemas/organization.ts';
import type { AppConfig } from '../env.ts';

// Organization deletion lifecycle (migration 0128):
//   - Owner requests deletion -> 14-day waiting period, notice emailed to managers,
//     cancelable at any time until the scheduled purge runs.
//   - Canceled subscription retention -> advance email notice 7 days before
//     `keptUntil` (and if `keptUntil` already passed without notice, notice is
//     sent first and purge waits a full 7 days from that notice).
//   - Purge -> crypto-shred organization DEK first (so every sealed secret is
//     immediately unopenable even if a later step is interrupted), purge every
//     recycle-bin entry, remove every polymorphic row and organization-rooted
//     row in FK-safe order, delete every stored R2 object (both DB-referenced
//     and any remaining key under `orgs/{organizationId}/`), delete the account
//     of every member who belongs to no other organization, picture and all,
//     and record a content-free platform audit row on the default organization.

interface DeletionRow {
  deletion_requested_at: string | null;
  deletion_scheduled_for: string | null;
  deletion_requested_by: string | null;
  deletion_reason: string | null;
  deletion_notified_at: string | null;
}

export interface DeletionRecord {
  readonly requestedAt: string | null;
  readonly scheduledFor: string | null;
  readonly requestedBy: string | null;
  readonly reason: string;
  readonly notifiedAt: string | null;
}

/** Read raw deletion columns for an organization, or null if the org is gone. */
export async function getDeletionRecord(
  db: D1Database,
  organizationId: string,
): Promise<DeletionRecord | null> {
  const row = await selectOne<DeletionRow>(
    db
      .prepare(
        `SELECT deletion_requested_at, deletion_scheduled_for, deletion_requested_by,
           deletion_reason, deletion_notified_at
         FROM organizations WHERE id = ?1`,
      )
      .bind(organizationId),
  );
  if (row === null) {
    return null;
  }
  return {
    requestedAt: row.deletion_requested_at,
    scheduledFor: row.deletion_scheduled_for,
    requestedBy: row.deletion_requested_by,
    reason: row.deletion_reason ?? '',
    notifiedAt: row.deletion_notified_at,
  };
}

/**
 * When the notice that the data is kept until `keepDate` went out, or null.
 * One sent before an earlier end is not it: the organization subscribed again
 * after that, and ends anew.
 */
function noticeBefore(keepDate: string, record: DeletionRecord): string | null {
  const opens = addSecondsIso(keepDate, -ORGANIZATION_CANCELLED_NOTICE_SECONDS);
  return record.notifiedAt !== null && record.notifiedAt >= opens ? record.notifiedAt : null;
}

/** Build the API view of an organization's deletion state. */
export function buildDeletionView(
  organization: OrganizationRecord,
  record: DeletionRecord,
  nowSeconds: number,
): OrganizationDeletion {
  const canDelete = organization.id !== DEFAULT_ORGANIZATION_ID;
  if (record.scheduledFor !== null) {
    return {
      state: 'scheduled',
      requestedAt: record.requestedAt,
      scheduledFor: record.scheduledFor,
      requestedBy: record.requestedBy,
      reason: record.reason,
      notifiedAt: record.notifiedAt,
      canCancel: true,
      canDelete,
      waitDays: ORGANIZATION_DELETION_WAIT_DAYS,
    };
  }
  const now = isoAt(nowSeconds);
  const currentStanding = standingOf(organization, now);
  const keepDate = currentStanding === 'cancelled' ? keptUntil(organization) : null;
  if (keepDate !== null) {
    return {
      state: 'cancelled_retention',
      requestedAt: null,
      scheduledFor: keepDate,
      requestedBy: null,
      reason: 'Subscription ended',
      notifiedAt: noticeBefore(keepDate, record),
      canCancel: false,
      canDelete,
      waitDays: ORGANIZATION_DELETION_WAIT_DAYS,
    };
  }
  return {
    state: 'none',
    requestedAt: null,
    scheduledFor: null,
    requestedBy: null,
    reason: '',
    notifiedAt: null,
    canCancel: false,
    canDelete,
    waitDays: ORGANIZATION_DELETION_WAIT_DAYS,
  };
}

/** Schedule owner-requested deletion after the waiting period. False if already scheduled. */
export async function scheduleOrganizationDeletion(
  db: D1Database,
  organizationId: string,
  requestedBy: string,
  reason: string,
  nowSeconds: number,
): Promise<{ readonly requestedAt: string; readonly scheduledFor: string } | null> {
  if (organizationId === DEFAULT_ORGANIZATION_ID) {
    throw new Error('The default organization cannot be deleted');
  }
  const requestedAt = isoAt(nowSeconds);
  const scheduledFor = isoAt(nowSeconds + ORGANIZATION_DELETION_WAIT_SECONDS);
  const result = await db
    .prepare(
      `UPDATE organizations
       SET deletion_requested_at = ?2,
           deletion_scheduled_for = ?3,
           deletion_requested_by = ?4,
           deletion_reason = ?5,
           deletion_notified_at = ?2,
           updated_at = ?2
       WHERE id = ?1 AND deletion_scheduled_for IS NULL`,
    )
    .bind(organizationId, requestedAt, scheduledFor, requestedBy, reason)
    .run();
  return result.meta.changes > 0 ? { requestedAt, scheduledFor } : null;
}

/** Cancel a scheduled owner-requested deletion. False if none was scheduled. */
export async function cancelOrganizationDeletion(
  db: D1Database,
  organizationId: string,
  at: string = nowIso(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE organizations
       SET deletion_requested_at = NULL,
           deletion_scheduled_for = NULL,
           deletion_requested_by = NULL,
           deletion_reason = NULL,
           deletion_notified_at = NULL,
           updated_at = ?2
       WHERE id = ?1 AND deletion_scheduled_for IS NOT NULL`,
    )
    .bind(organizationId, at)
    .run();
  return result.meta.changes > 0;
}

async function markDeletionNotified(
  db: D1Database,
  organizationId: string,
  at: string,
): Promise<void> {
  await db
    .prepare('UPDATE organizations SET deletion_notified_at = ?2, updated_at = ?2 WHERE id = ?1')
    .bind(organizationId, at)
    .run();
}

/**
 * Deletion notice emailed to every unscoped manager with an address. False
 * when there was somebody to tell and not one mail could be sent; without
 * mail set up, or an address to send to, there is nothing to wait for.
 */
export async function notifyManagersOfDeletion(
  db: D1Database,
  config: AppConfig,
  organization: Pick<OrganizationRecord, 'id' | 'name'>,
  scheduledFor: string,
  reason: string,
  link: string,
): Promise<boolean> {
  if (config.mail === null) {
    return true;
  }
  let sent = 0;
  const managers = await listManagerEmails(db, organization.id);
  for (const to of managers) {
    try {
      await sendMail(
        config.mail,
        deletionNoticeMail('en', {
          to,
          app: config.appName,
          organization: organization.name,
          scheduledFor,
          reason,
          link,
        }),
      );
      sent += 1;
    } catch (error) {
      logEvent({
        level: 'warn',
        event: 'mail',
        message: 'organization deletion notice mail not sent',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return sent > 0 || managers.length === 0;
}

/** Best-effort cancellation confirmation emailed to every unscoped manager with an address. */
export async function notifyManagersOfCancellation(
  db: D1Database,
  config: AppConfig,
  organization: Pick<OrganizationRecord, 'id' | 'name'>,
  link: string,
): Promise<number> {
  if (config.mail === null) {
    return 0;
  }
  let sent = 0;
  for (const to of await listManagerEmails(db, organization.id)) {
    try {
      await sendMail(
        config.mail,
        deletionCancelledMail('en', {
          to,
          app: config.appName,
          organization: organization.name,
          link,
        }),
      );
      sent += 1;
    } catch (error) {
      logEvent({
        level: 'warn',
        event: 'mail',
        message: 'organization deletion cancellation mail not sent',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return sent;
}

async function listPrefixKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await bucket.list(cursor === undefined ? { prefix } : { prefix, cursor });
    for (const object of page.objects) {
      keys.push(object.key);
    }
    if (!page.truncated) {
      break;
    }
    cursor = page.cursor;
  }
  return keys;
}

async function collectOrganizationObjectKeys(
  db: D1Database,
  bucket: R2Bucket,
  organizationId: string,
  clientIds: readonly string[],
): Promise<string[]> {
  const keys = new Set<string>();
  const add = (value: string | null | undefined) => {
    if (typeof value === 'string' && value !== '') {
      keys.add(value);
    }
  };
  const logo = await selectOne<{ logo_key: string | null }>(
    db
      .prepare('SELECT logo_key FROM organization_report_settings WHERE organization_id = ?1')
      .bind(organizationId),
  );
  add(logo?.logo_key);
  const presets = await selectAll<{ picture_key: string | null }>(
    db
      .prepare(
        "SELECT picture_key FROM item_presets WHERE organization_id = ?1 AND picture_key <> ''",
      )
      .bind(organizationId),
  );
  for (const row of presets) {
    add(row.picture_key);
  }
  for (const clientId of clientIds) {
    const cte = subtreeCte('client');
    const nodes = subtreeNodes('client');
    const photos = await selectAll<{ r2_key: string; thumb_key: string }>(
      db
        .prepare(`${cte} SELECT r2_key, thumb_key FROM photos WHERE client_id = ?1 OR ${nodes}`)
        .bind(clientId),
    );
    for (const row of photos) {
      add(row.r2_key);
      add(row.thumb_key);
    }
    const attachments = await selectAll<{ r2_key: string }>(
      db
        .prepare(
          `${cte} SELECT r2_key FROM attachments WHERE json_extract(path, '$[0].id') = ?1 OR ${nodes}`,
        )
        .bind(clientId),
    );
    for (const row of attachments) {
      add(row.r2_key);
    }
    const signoffs = await selectAll<{ image_key: string }>(
      db
        .prepare(
          `SELECT s.image_key FROM signoffs s
           LEFT JOIN checklists c ON c.id = s.checklist_id
           LEFT JOIN work_orders w ON w.id = s.work_order_id
           JOIN properties p ON p.id = coalesce(c.property_id, w.property_id)
           WHERE p.client_id = ?1 AND s.image_key <> ''`,
        )
        .bind(clientId),
    );
    for (const row of signoffs) {
      add(row.image_key);
    }
  }
  for (const key of await listPrefixKeys(
    bucket,
    `${ORGANIZATION_OBJECT_PREFIX}/${organizationId}/`,
  )) {
    add(key);
  }
  return [...keys];
}

function clientPolymorphicDeletes(db: D1Database, clientId: string): D1PreparedStatement[] {
  const cte = subtreeCte('client');
  const nodes = subtreeNodes('client');
  const idMatch = (column: string) =>
    `(${column} = ?1
      OR ${column} IN (SELECT id FROM property_set)
      OR ${column} IN (SELECT id FROM room_set)
      OR ${column} IN (SELECT id FROM rack_set)
      OR ${column} IN (SELECT id FROM item_set)
      OR ${column} IN (SELECT id FROM cable_drops WHERE room_id IN (SELECT id FROM room_set))
      OR ${column} IN (SELECT id FROM articles WHERE client_id = ?1)
      OR ${column} IN (SELECT id FROM records WHERE client_id = ?1)
      OR ${column} IN (SELECT id FROM client_credentials WHERE client_id = ?1)
      OR ${column} IN (SELECT id FROM attachments WHERE json_extract(path, '$[0].id') = ?1 OR ${nodes}))`;
  return [
    db
      .prepare(
        `${cte} DELETE FROM relationships WHERE ${idMatch('from_node_id')} OR ${idMatch('to_node_id')}`,
      )
      .bind(clientId),
    db.prepare(`${cte} DELETE FROM responsibilities WHERE ${nodes}`).bind(clientId),
    db.prepare(`${cte} DELETE FROM plan_pins WHERE ${nodes}`).bind(clientId),
    db.prepare(`${cte} DELETE FROM notes WHERE ${nodes}`).bind(clientId),
    db.prepare(`${cte} DELETE FROM contacts WHERE ${nodes}`).bind(clientId),
    db
      .prepare(
        `${cte} DELETE FROM attachments WHERE json_extract(path, '$[0].id') = ?1 OR ${nodes}`,
      )
      .bind(clientId),
    db.prepare(`${cte} DELETE FROM photos WHERE client_id = ?1 OR ${nodes}`).bind(clientId),
  ];
}

/**
 * Permanently purge one organization: crypto-shred its DEK first, purge its
 * recycle bin, delete every stored R2 object, delete every D1 row in FK-safe
 * order, and record a content-free audit event on the default organization.
 * The rows go after the objects because they are all that names them: a purge
 * the storage fails is run again whole on the next turn.
 */
export async function purgeOrganization(
  db: D1Database,
  bucket: R2Bucket,
  appName: string,
  organizationId: string,
  reason: string,
): Promise<{ readonly purged: boolean; readonly deletedObjects: number }> {
  if (organizationId === DEFAULT_ORGANIZATION_ID) {
    throw new Error('The default organization cannot be purged');
  }
  const organization = await getOrganization(db, organizationId);
  if (organization === null) {
    return { purged: false, deletedObjects: 0 };
  }
  // 1. Crypto-shred immediately so all sealed rows fail closed even if a later step fails.
  await shredOrganizationKey(db, organizationId);
  // 2. Purge recycle-bin entries and their archived media via the canonical bin purger.
  await purgeOrganizationBin(db, bucket, organizationId);
  // 3. Gather every remaining DB-referenced and org-prefixed R2 object key before rows go.
  const clients = await selectAll<{ id: string }>(
    db.prepare('SELECT id FROM clients WHERE organization_id = ?1').bind(organizationId),
  );
  const clientIds = clients.map((row) => row.id);
  const objectKeys = await collectOrganizationObjectKeys(db, bucket, organizationId, clientIds);
  const members = await selectAll<{ user_id: string }>(
    db.prepare('SELECT user_id FROM memberships WHERE organization_id = ?1').bind(organizationId),
  );
  // 4. Remove those objects in batches.
  await deleteObjects(bucket, objectKeys);
  // 5. Delete D1 rows in FK-safe order (memberships before clients for trg_clients_keep_scoped_members).
  const polymorphic = clientIds.flatMap((clientId) => clientPolymorphicDeletes(db, clientId));
  // Last, the accounts of members who belong nowhere else, as removing the person would
  // (worker/db/users.ts `removeUser`): what is left of them is an address and a password hash.
  const results = await db.batch<{ avatar_key: string | null }>([
    ...polymorphic,
    db.prepare('DELETE FROM sessions WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM api_tokens WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM invitations WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM memberships WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM import_batches WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM backup_destinations WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM webhooks WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM recycle_bin WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM clients WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM item_presets WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM custom_types WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM checklist_templates WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM stock_places WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM changes WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM idempotency_keys WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM login_attempts WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM audit_events WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM support_grants WHERE organization_id = ?1').bind(organizationId),
    db.prepare('DELETE FROM organizations WHERE id = ?1').bind(organizationId),
    db
      .prepare(
        `DELETE FROM users WHERE id IN (SELECT value FROM json_each(?1))
         AND NOT EXISTS (SELECT 1 FROM memberships WHERE user_id = users.id)
         RETURNING avatar_key`,
      )
      .bind(JSON.stringify(members.map((member) => member.user_id))),
  ]);
  const removedAccounts = results.at(-1)?.results ?? [];
  const avatars = removedAccounts.flatMap((account) =>
    account.avatar_key === null ? [] : [account.avatar_key],
  );
  await deleteObjects(bucket, avatars);
  const deletedObjects = objectKeys.length + avatars.length;
  // 6. Content-free operator audit line (slug + id only, never tenant data).
  await recordAuditEvent(db, {
    organizationId: DEFAULT_ORGANIZATION_ID,
    action: 'organization_purged',
    actorId: null,
    actorUsername: appName,
    ip: '',
    userAgent: '',
    detail: `${organization.slug} (${organization.id}): ${reason}; removed ${plural(removedAccounts.length, 'account', 'accounts')} and ${String(deletedObjects)} stored objects`,
  });
  return { purged: true, deletedObjects };
}

function addSecondsIso(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * MILLISECONDS_PER_SECOND).toISOString();
}

function laterIso(a: string, b: string): string {
  return new Date(Math.max(Date.parse(a), Date.parse(b))).toISOString();
}

/**
 * Scheduled deletion check for one organization. Sends advance notice before
 * purging a canceled organization whose retention window is ending, and purges
 * once the waiting period and notice window have both elapsed. While no notice
 * can be sent it tries again on every run, until the day itself; from then the
 * notice counts as given, and its window still runs in full. Returns 'purged',
 * 'notified', or 'none'.
 */
export async function processOrganizationDeletion(
  db: D1Database,
  bucket: R2Bucket,
  config: AppConfig,
  organizationId: string,
  nowSeconds: number,
): Promise<'purged' | 'notified' | 'none'> {
  if (organizationId === DEFAULT_ORGANIZATION_ID) {
    return 'none';
  }
  const [organization, record] = await Promise.all([
    getOrganization(db, organizationId),
    getDeletionRecord(db, organizationId),
  ]);
  if (organization === null || record === null) {
    return 'none';
  }
  const now = isoAt(nowSeconds);
  // Owner-requested deletion: guarantee notice was recorded before purging.
  if (record.scheduledFor !== null) {
    if (record.notifiedAt === null) {
      const told = await notifyManagersOfDeletion(
        db,
        config,
        organization,
        record.scheduledFor,
        record.reason || 'Owner-requested deletion',
        '',
      );
      if (!told && now < record.scheduledFor) {
        return 'none';
      }
      await markDeletionNotified(db, organizationId, now);
      await recordAuditEvent(db, {
        organizationId,
        action: 'organization_deletion_notified',
        actorId: null,
        actorUsername: config.appName,
        ip: '',
        userAgent: '',
        detail: `scheduled for ${record.scheduledFor}`,
      });
      return 'notified';
    }
    if (now >= record.scheduledFor) {
      await purgeOrganization(
        db,
        bucket,
        config.appName,
        organizationId,
        'scheduled owner-requested deletion',
      );
      return 'purged';
    }
    return 'none';
  }
  // Canceled subscription retention expiry: send notice 7 days before
  // `keptUntil`, and always wait at least 7 days after notice before purging.
  if (standingOf(organization, now) !== 'cancelled') {
    return 'none';
  }
  const keepDate = keptUntil(organization);
  if (keepDate === null) {
    return 'none';
  }
  const noticeAt = addSecondsIso(keepDate, -ORGANIZATION_CANCELLED_NOTICE_SECONDS);
  if (now < noticeAt) {
    return 'none';
  }
  const notifiedAt = noticeBefore(keepDate, record);
  if (notifiedAt === null) {
    const earliestPurge = addSecondsIso(now, ORGANIZATION_CANCELLED_NOTICE_SECONDS);
    const effectiveDate = laterIso(earliestPurge, keepDate);
    const told = await notifyManagersOfDeletion(
      db,
      config,
      organization,
      effectiveDate,
      'Subscription ended and the retention period is expiring',
      '',
    );
    if (!told && now < keepDate) {
      return 'none';
    }
    await markDeletionNotified(db, organizationId, now);
    await recordAuditEvent(db, {
      organizationId,
      action: 'organization_deletion_notified',
      actorId: null,
      actorUsername: config.appName,
      ip: '',
      userAgent: '',
      detail: `retention notice sent; earliest purge ${effectiveDate}`,
    });
    return 'notified';
  }
  const afterNotice = addSecondsIso(notifiedAt, ORGANIZATION_CANCELLED_NOTICE_SECONDS);
  const purgeAt = laterIso(afterNotice, keepDate);
  if (now >= purgeAt) {
    await purgeOrganization(
      db,
      bucket,
      config.appName,
      organizationId,
      'canceled subscription retention ended after notice',
    );
    return 'purged';
  }
  return 'none';
}
