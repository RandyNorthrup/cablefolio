// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  SECONDS_PER_MINUTE,
  WEBHOOK_CLAIM_SECONDS,
  WEBHOOK_ERROR_MAX_LENGTH,
} from '../../shared/constants.ts';
import {
  type Webhook,
  type WebhookDelivery,
  type WebhookEvent,
  webhookEventSchema,
} from '../../shared/schemas/webhook.ts';
import { newId } from './ids.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { isoAt, nowIso } from './time.ts';

// Webhooks and their deliveries (migration 0033). The repository stores and
// returns the sealed secret; opening it is the delivery code's job
// (worker/webhooks/dispatch.ts), which has the key. A webhook belongs to one
// organization (0107): it is read, changed, and fanned out to only within it,
// and its deliveries reach the organization through it.

export interface WebhookRecord extends Webhook {
  readonly sealedSecret: string;
  readonly organizationId: string;
}

interface WebhookRow {
  id: string;
  organization_id: string;
  url: string;
  events: string;
  sealed_secret: string;
  enabled: number;
  created_by: string | null;
  created_by_username: string;
  created_by_display_name: string;
  created_at: string;
  updated_at: string;
  last_delivery_at: string | null;
  last_status: number | null;
  failures: number;
}

const WEBHOOK_COLUMNS =
  'id, organization_id, url, events, sealed_secret, enabled, created_by, created_by_username, created_at, updated_at, last_delivery_at, last_status, failures';
/** What a read returns: the row, and the adding account's display name as it is now. */
const WEBHOOK_READ_COLUMNS = `${WEBHOOK_COLUMNS}, ${displayNameColumn('webhooks.created_by', 'created_by_display_name')}`;

function toWebhookRecord(row: WebhookRow): WebhookRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    url: row.url,
    events: z.parse(z.array(webhookEventSchema), JSON.parse(row.events)),
    sealedSecret: row.sealed_secret,
    enabled: row.enabled === 1,
    createdBy: row.created_by,
    createdByUsername: row.created_by_username,
    createdByDisplayName: row.created_by_display_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastDeliveryAt: row.last_delivery_at,
    lastStatus: row.last_status,
    failures: row.failures,
  };
}

/** The API's view: never the sealed secret. */
export function toWebhook(record: WebhookRecord): Webhook {
  const { sealedSecret: _sealed, organizationId: _organizationId, ...webhook } = record;
  return webhook;
}

export interface NewWebhook {
  readonly url: string;
  readonly events: readonly WebhookEvent[];
  readonly sealedSecret: string;
  readonly createdBy: string;
  readonly createdByUsername: string;
}

/** The id is chosen before the insert: the secret is sealed with it as associated data. */
export async function createWebhook(
  db: D1Database,
  organizationId: string,
  id: string,
  input: NewWebhook,
): Promise<WebhookRecord> {
  const at = nowIso();
  await db
    .prepare(
      `INSERT INTO webhooks (${WEBHOOK_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8, ?8, NULL, NULL, 0)`,
    )
    .bind(
      id,
      organizationId,
      input.url,
      JSON.stringify(input.events),
      input.sealedSecret,
      input.createdBy,
      input.createdByUsername,
      at,
    )
    .run();
  const created = await getWebhook(db, organizationId, id);
  if (created === null) {
    throw new Error('webhook vanished after insert');
  }
  return created;
}

/** One of the organization's webhooks; null for another organization's, as for one that is not there. */
export async function getWebhook(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<WebhookRecord | null> {
  const row = await selectOne<WebhookRow>(
    db
      .prepare(
        `SELECT ${WEBHOOK_READ_COLUMNS} FROM webhooks WHERE id = ?1 AND organization_id = ?2`,
      )
      .bind(id, organizationId),
  );
  return row === null ? null : toWebhookRecord(row);
}

export async function listWebhooks(
  db: D1Database,
  organizationId: string,
): Promise<WebhookRecord[]> {
  const rows = await selectAll<WebhookRow>(
    db
      .prepare(
        `SELECT ${WEBHOOK_READ_COLUMNS} FROM webhooks WHERE organization_id = ?1 ORDER BY created_at DESC`,
      )
      .bind(organizationId),
  );
  return rows.map((row) => toWebhookRecord(row));
}

/** Every webhook of every organization: what a rotation of the platform's credential key re-seals. */
export async function listAllWebhooks(db: D1Database): Promise<WebhookRecord[]> {
  const rows = await selectAll<WebhookRow>(
    db.prepare(`SELECT ${WEBHOOK_READ_COLUMNS} FROM webhooks ORDER BY created_at DESC`),
  );
  return rows.map((row) => toWebhookRecord(row));
}

/**
 * The organization's enabled webhooks subscribed to an event: where a delivery
 * fans out to. One organization's events never reach another's hook.
 */
export async function listSubscribedWebhooks(
  db: D1Database,
  organizationId: string,
  event: WebhookEvent,
): Promise<WebhookRecord[]> {
  const rows = await selectAll<WebhookRow>(
    db
      .prepare(
        `SELECT ${WEBHOOK_READ_COLUMNS} FROM webhooks WHERE organization_id = ?2 AND enabled = 1 AND EXISTS (SELECT 1 FROM json_each(webhooks.events) WHERE json_each.value = ?1)`,
      )
      .bind(event, organizationId),
  );
  return rows.map((row) => toWebhookRecord(row));
}

export interface WebhookPatchFields {
  readonly url?: string | undefined;
  readonly events?: readonly WebhookEvent[] | undefined;
  readonly enabled?: boolean | undefined;
}

/** Change one of the organization's webhooks; turning it on starts its failure count over. */
export async function updateWebhook(
  db: D1Database,
  organizationId: string,
  id: string,
  patch: WebhookPatchFields,
): Promise<WebhookRecord | null> {
  const existing = await getWebhook(db, organizationId, id);
  if (existing === null) {
    return null;
  }
  const enabled = patch.enabled ?? existing.enabled;
  await db
    .prepare(
      'UPDATE webhooks SET url = ?1, events = ?2, enabled = ?3, failures = ?4, updated_at = ?5 WHERE id = ?6',
    )
    .bind(
      patch.url ?? existing.url,
      JSON.stringify(patch.events ?? existing.events),
      enabled ? 1 : 0,
      enabled && !existing.enabled ? 0 : existing.failures,
      nowIso(),
      id,
    )
    .run();
  return await getWebhook(db, organizationId, id);
}

export async function replaceWebhookSecret(
  db: D1Database,
  organizationId: string,
  id: string,
  sealedSecret: string,
): Promise<void> {
  await db
    .prepare(
      'UPDATE webhooks SET sealed_secret = ?1, updated_at = ?2 WHERE id = ?3 AND organization_id = ?4',
    )
    .bind(sealedSecret, nowIso(), id, organizationId)
    .run();
}

/**
 * Re-seal one webhook's secret in place under a new key (POST
 * /api/credentials/rotate): the same secret in a new sealed form, so the
 * webhook's `updatedAt` stays as it was — nothing about the webhook changed.
 * Only while it still holds `was`: a secret issued meanwhile stays.
 */
export async function resealWebhookSecret(
  db: D1Database,
  id: string,
  was: string,
  sealedSecret: string,
): Promise<void> {
  await db
    .prepare('UPDATE webhooks SET sealed_secret = ?2 WHERE id = ?1 AND sealed_secret = ?3')
    .bind(id, sealedSecret, was)
    .run();
}

export async function deleteWebhook(
  db: D1Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM webhooks WHERE id = ?1 AND organization_id = ?2')
    .bind(id, organizationId)
    .run();
  return result.meta.changes > 0;
}

// --- Deliveries -----------------------------------------------------------

export interface DeliveryRecord extends WebhookDelivery {
  /** The body as sent, byte for byte, so a retry carries the same signature input. */
  readonly payload: string;
}

interface DeliveryRow {
  id: string;
  webhook_id: string;
  event: string;
  payload: string;
  attempts: number;
  status: number | null;
  next_attempt_at: string | null;
  delivered_at: string | null;
  created_at: string;
  last_error: string;
}

const DELIVERY_COLUMNS =
  'id, webhook_id, event, payload, attempts, status, next_attempt_at, delivered_at, created_at, last_error';
/** The same columns off the `d` alias, for the join with `webhooks`. */
const DUE_COLUMNS = DELIVERY_COLUMNS.split(', ')
  .map((column) => `d.${column}`)
  .join(', ');

function toDeliveryRecord(row: DeliveryRow): DeliveryRecord {
  return {
    id: row.id,
    webhookId: row.webhook_id,
    event: row.event,
    payload: row.payload,
    attempts: row.attempts,
    status: row.status,
    nextAttemptAt: row.next_attempt_at,
    deliveredAt: row.delivered_at,
    createdAt: row.created_at,
    lastError: row.last_error,
  };
}

/** The API's view: without the payload, which can be long and is the receiver's. */
export function toDelivery(record: DeliveryRecord): WebhookDelivery {
  const { payload: _payload, ...delivery } = record;
  return delivery;
}

/**
 * Queue a delivery that is about to be attempted. The scheduled job takes it
 * up from a minute later, if the attempt never got to say what came of it.
 */
export async function createDelivery(
  db: D1Database,
  webhookId: string,
  event: string,
  payload: string,
  nowSeconds: number,
): Promise<DeliveryRecord> {
  const record: DeliveryRecord = {
    id: newId(),
    webhookId,
    event,
    payload,
    attempts: 0,
    status: null,
    nextAttemptAt: isoAt(nowSeconds + SECONDS_PER_MINUTE),
    deliveredAt: null,
    createdAt: isoAt(nowSeconds),
    lastError: '',
  };
  await db
    .prepare(
      `INSERT INTO webhook_deliveries (${DELIVERY_COLUMNS}) VALUES (?1, ?2, ?3, ?4, 0, NULL, ?5, NULL, ?6, '')`,
    )
    .bind(record.id, webhookId, event, payload, record.nextAttemptAt, record.createdAt)
    .run();
  return record;
}

/** A webhook's newest deliveries. */
export async function listDeliveries(
  db: D1Database,
  webhookId: string,
  limit: number,
): Promise<DeliveryRecord[]> {
  const rows = await selectAll<DeliveryRow>(
    db
      .prepare(
        `SELECT ${DELIVERY_COLUMNS} FROM webhook_deliveries WHERE webhook_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2`,
      )
      .bind(webhookId, limit),
  );
  return rows.map((row) => toDeliveryRecord(row));
}

/**
 * Undelivered rows whose next attempt is due, of the organization's webhooks
 * still on; oldest due first. The scheduled job asks once per organization, so
 * one organization's backlog never holds up another's retries.
 */
export async function listDueDeliveries(
  db: D1Database,
  organizationId: string,
  nowSeconds: number,
  limit: number,
): Promise<DeliveryRecord[]> {
  const rows = await selectAll<DeliveryRow>(
    db
      .prepare(
        `SELECT ${DUE_COLUMNS} FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id WHERE w.organization_id = ?3 AND w.enabled = 1 AND d.delivered_at IS NULL AND d.next_attempt_at IS NOT NULL AND d.next_attempt_at <= ?1 ORDER BY d.next_attempt_at LIMIT ?2`,
      )
      .bind(isoAt(nowSeconds), limit, organizationId),
  );
  return rows.map((row) => toDeliveryRecord(row));
}

/**
 * Take a due delivery for one attempt: false when another run of the scheduled
 * job has it. It is due again after `WEBHOOK_CLAIM_SECONDS` if this one never
 * records what came of it.
 */
export async function claimDelivery(
  db: D1Database,
  delivery: DeliveryRecord,
  nowSeconds: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE webhook_deliveries SET next_attempt_at = ?3
       WHERE id = ?1 AND next_attempt_at = ?2 AND delivered_at IS NULL`,
    )
    .bind(delivery.id, delivery.nextAttemptAt, isoAt(nowSeconds + WEBHOOK_CLAIM_SECONDS))
    .run();
  return result.meta.changes === 1;
}

export interface AttemptOutcome {
  /** The HTTP status the receiver answered, or null when it never answered. */
  readonly status: number | null;
  /** Empty for a success; otherwise what went wrong, for the deliveries list. */
  readonly error: string;
  /** When the next attempt is due (Unix seconds), or null when there is none. */
  readonly nextAttemptSeconds: number | null;
  readonly delivered: boolean;
}

/**
 * Record one attempt on the delivery and on its webhook: the attempt
 * count, status, error, and next due time on the row; the last delivery
 * time and status on the webhook, whose failure streak grows or resets.
 * Returns the webhook's failures in a row after this attempt.
 */
export async function recordAttempt(
  db: D1Database,
  delivery: DeliveryRecord,
  outcome: AttemptOutcome,
  nowSeconds: number,
): Promise<number> {
  const at = isoAt(nowSeconds);
  await db.batch([
    db
      .prepare(
        'UPDATE webhook_deliveries SET attempts = attempts + 1, status = ?1, last_error = ?2, next_attempt_at = ?3, delivered_at = ?4 WHERE id = ?5',
      )
      .bind(
        outcome.status,
        outcome.error.slice(0, WEBHOOK_ERROR_MAX_LENGTH),
        outcome.nextAttemptSeconds === null ? null : isoAt(outcome.nextAttemptSeconds),
        outcome.delivered ? at : null,
        delivery.id,
      ),
    db
      .prepare(
        `UPDATE webhooks SET last_delivery_at = ?1, last_status = ?2, failures = ${outcome.delivered ? '0' : 'failures + 1'} WHERE id = ?3`,
      )
      .bind(at, outcome.status, delivery.webhookId),
  ]);
  const row = await selectOne<{ failures: number }>(
    db.prepare('SELECT failures FROM webhooks WHERE id = ?1').bind(delivery.webhookId),
  );
  return row?.failures ?? 0;
}

/** Turn a webhook off by itself, after too many failures in a row. False when it already was. */
export async function disableWebhook(db: D1Database, id: string): Promise<boolean> {
  const result = await db
    .prepare('UPDATE webhooks SET enabled = 0, updated_at = ?1 WHERE id = ?2 AND enabled = 1')
    .bind(nowIso(), id)
    .run();
  return result.meta.changes === 1;
}
