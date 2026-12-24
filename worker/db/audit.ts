// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  AUDIT_USERNAME_MAX_LENGTH,
  DEFAULT_ORGANIZATION_ID,
  SESSION_USER_AGENT_MAX_LENGTH,
} from '../../shared/constants.ts';
import { EMPTY_LOG_FILTERS, type LogFilters } from '../../shared/log-filters.ts';
import {
  AUDIT_LABELS,
  type AuditAction,
  auditActionSchema,
  type AuditEvent,
  type AuditList,
} from '../../shared/schemas/audit.ts';
import { describeUserAgent } from '../../shared/user-agent.ts';
import { newId } from './ids.ts';
import { appendDateAndAction, appendUser } from './log-conditions.ts';
import { displayNameColumn, selectAll } from './sql.ts';
import { nowIso } from './time.ts';

// The security audit log (migration 0020): append-only rows, one per auth
// or account event. Nothing here updates or deletes a row.

interface AuditRow {
  id: string;
  at: string;
  action: string;
  actor_id: string | null;
  actor_username: string;
  target_id: string | null;
  target_username: string;
  ip: string;
  user_agent: string;
  detail: string;
}

const COLUMNS =
  'id, at, action, actor_id, actor_username, target_id, target_username, ip, user_agent, detail';
/**
 * What a read selects: the stored row and the actor's and target's display
 * names as they are now (`displayNameColumn`), never stored, so a
 * renamed account reads by its new name and a removed one by the username
 * the row was written with.
 */
const READ_COLUMNS = `${COLUMNS}, ${displayNameColumn('audit_events.actor_id', 'actor_display_name')},
  ${displayNameColumn('audit_events.target_id', 'target_display_name')}`;

interface AuditReadRow extends AuditRow {
  actor_display_name: string;
  target_display_name: string;
}

/**
 * An event as it was written: everything but the display names, which are
 * the people's names as they are when the log is read, not when it was
 * written. What `recordAuditEvent` answers and a webhook carries.
 */
export type WrittenAuditEvent = Omit<AuditEvent, 'actorDisplayName' | 'targetDisplayName'>;

export interface NewAuditEvent {
  /** The organization the event happened in; null for one no organization can be named for. */
  readonly organizationId: string | null;
  readonly action: AuditAction;
  readonly actorId: string | null;
  readonly actorUsername: string;
  readonly targetId?: string | null;
  readonly targetUsername?: string;
  readonly ip: string;
  readonly userAgent: string;
  readonly detail?: string;
  /** The record the event is about when it is not an account (a revealed vault entry); null otherwise. */
  readonly subjectId?: string | null;
}

function rowToEvent(row: AuditRow): WrittenAuditEvent {
  const action = z.parse(auditActionSchema, row.action);
  return {
    id: row.id,
    at: row.at,
    action,
    actorId: row.actor_id,
    actorUsername: row.actor_username,
    targetId: row.target_id,
    targetUsername: row.target_username,
    ip: row.ip,
    userAgent: row.user_agent,
    device: describeUserAgent(row.user_agent),
    detail: row.detail,
    label: AUDIT_LABELS[action],
  };
}

/** Write the row and return it as written: what a webhook carries. */
export async function recordAuditEvent(
  db: D1Database,
  event: NewAuditEvent,
): Promise<WrittenAuditEvent> {
  const row: AuditRow = {
    id: newId(),
    at: nowIso(),
    action: event.action,
    actor_id: event.actorId,
    actor_username: event.actorUsername.slice(0, AUDIT_USERNAME_MAX_LENGTH),
    target_id: event.targetId ?? null,
    target_username: (event.targetUsername ?? '').slice(0, AUDIT_USERNAME_MAX_LENGTH),
    ip: event.ip,
    user_agent: event.userAgent.slice(0, SESSION_USER_AGENT_MAX_LENGTH),
    detail: event.detail ?? '',
  };
  await db
    .prepare(
      `INSERT INTO audit_events (${COLUMNS}, subject_id, organization_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    )
    .bind(
      row.id,
      row.at,
      row.action,
      row.actor_id,
      row.actor_username,
      row.target_id,
      row.target_username,
      row.ip,
      row.user_agent,
      row.detail,
      event.subjectId ?? null,
      event.organizationId,
    )
    .run();
  return rowToEvent(row);
}

/**
 * The WHERE conditions and their bound values for the `before` cursor and a
 * filter set. With no cursor and no filters the list is empty, so the query is
 * the unfiltered newest-first page the log always answered. The date, action,
 * and user conditions are shared with the change history
 * (worker/db/log-conditions.ts); the audit log has no resource type, so
 * `filters.nodeType` is ignored, and the user matches the actor's name. Every
 * list is one organization's. The events no organization can be named for (a
 * sign-in under a username nobody has, a token or a link nobody issued) are the
 * platform's, and the platform's operator reads them in the default
 * organization's log until it has an administration of its own — which keeps
 * the installation's own log as it was.
 */
function auditConditions(
  organizationId: string,
  before: string | null,
  filters: LogFilters,
): { conditions: string[]; binds: unknown[] } {
  const conditions: string[] = [
    organizationId === DEFAULT_ORGANIZATION_ID
      ? '(organization_id = ? OR organization_id IS NULL)'
      : 'organization_id = ?',
  ];
  const binds: unknown[] = [organizationId];
  if (before !== null) {
    conditions.push('at < ?');
    binds.push(before);
  }
  appendDateAndAction(conditions, binds, filters);
  appendUser(conditions, binds, 'actor_username', filters.user);
  return { conditions, binds };
}

/** How many entries a filter set matches: what an export too large to send says it held. */
export async function countAuditEvents(
  db: D1Database,
  organizationId: string,
  filters: LogFilters,
): Promise<number> {
  const { conditions, binds } = auditConditions(organizationId, null, filters);
  const where = ` WHERE ${conditions.join(' AND ')}`;
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM audit_events${where}`)
    .bind(...binds)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * The newest entries, or the newest before a timestamp; one more than
 * `limit` is asked for so the reply can say whether older ones exist.
 * Optional `filters` narrow by date range, action, and user; every field
 * blank (the default) is the unfiltered page the log always answered.
 * Entries written in the same millisecond keep the order they were written
 * (the table's rowid), not the order of their random ids.
 */
export async function listAuditEvents(
  db: D1Database,
  organizationId: string,
  before: string | null,
  limit: number,
  filters: LogFilters = EMPTY_LOG_FILTERS,
): Promise<AuditList> {
  const { conditions, binds } = auditConditions(organizationId, before, filters);
  const where = ` WHERE ${conditions.join(' AND ')}`;
  const rows = await selectAll<AuditReadRow>(
    db
      .prepare(
        `SELECT ${READ_COLUMNS} FROM audit_events${where} ORDER BY at DESC, audit_events.rowid DESC LIMIT ?`,
      )
      .bind(...binds, limit + 1),
  );
  return {
    events: rows.slice(0, limit).map((row) => ({
      ...rowToEvent(row),
      actorDisplayName: row.actor_display_name,
      targetDisplayName: row.target_display_name,
    })),
    truncated: rows.length > limit,
  };
}
