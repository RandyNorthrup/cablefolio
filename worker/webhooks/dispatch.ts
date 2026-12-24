// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  WEBHOOK_DELIVERY_TIMEOUT_MS,
  WEBHOOK_DISABLE_AFTER_FAILURES,
  WEBHOOK_HEADERS,
  WEBHOOK_PING_EVENT,
  WEBHOOK_RETRIES_AT_ONCE,
  WEBHOOK_RETRY_BATCH,
  WEBHOOK_RETRY_MINUTES,
} from '../../shared/constants.ts';
import { recordAuditEvent, type WrittenAuditEvent } from '../db/audit.ts';
import { isoAt, nowSeconds } from '../db/time.ts';
import {
  type AttemptOutcome,
  claimDelivery,
  createDelivery,
  type DeliveryRecord,
  disableWebhook,
  getWebhook,
  listDueDeliveries,
  listSubscribedWebhooks,
  recordAttempt,
  type WebhookRecord,
} from '../db/webhooks.ts';
import { describeError, logEvent } from '../log.ts';
import { openOrgSealed } from '../routes/sealed.ts';
import { signWebhookPayload } from './signature.ts';
import type { Change } from '../../shared/schemas/history.ts';
import type { WebhookEvent } from '../../shared/schemas/webhook.ts';
import type { AppEnv } from '../app-env.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// Getting an event to the webhooks that want it. A map change
// (worker/routes/history.ts) or an audit row (worker/routes/audit.ts)
// fans out to every enabled webhook subscribed to its kind: one delivery
// row each, attempted at once but off the request (`waitUntil`), so the
// person who made the change is not kept waiting on someone's server. A
// failed attempt schedules the next after WEBHOOK_RETRY_MINUTES, and the
// scheduled handler (worker/index.ts) re-attempts what is due. Too many
// failures in a row turn the webhook off, with an audit row saying so.
//
// A delivery is a POST of the payload as JSON, signed under the webhook's
// secret (sealed at rest; worker/webhooks/signature.ts). It waits at most
// WEBHOOK_DELIVERY_TIMEOUT_MS and follows no redirect: a receiver that
// answers 3xx is a failure, so the signed body never travels on to an
// address nobody vetted.

const SECONDS_PER_MINUTE = 60;
/** The 3xx range: a redirect, which a delivery never follows. */
const REDIRECT_MIN = HTTP_STATUS.MULTIPLE_CHOICES;
const REDIRECT_MAX = HTTP_STATUS.BAD_REQUEST - 1;

/** Associated data for a sealed signing secret: bound to its webhook. */
export const webhookSecretContext = (id: string): string => `webhook:${id}`;

/** A payload as sent: plain JSON, never a secret, token, password, or credential value. */
export type WebhookPayload = Readonly<Record<string, unknown>>;

/** What a receiver is told about a map change. */
export function changePayload(change: Change): WebhookPayload {
  return {
    id: change.id,
    event: 'change',
    occurredAt: change.at,
    actor: { id: change.userId, username: change.username },
    action: change.action,
    nodeType: change.nodeType,
    nodeId: change.nodeId,
    summary: change.summary,
    path: change.path,
  };
}

/** What a receiver is told about an audit event: the row's fields (its detail never carries a secret). */
export function auditPayload(event: WrittenAuditEvent): WebhookPayload {
  return {
    id: event.id,
    event: 'audit',
    occurredAt: event.at,
    actor: { id: event.actorId, username: event.actorUsername },
    action: event.action,
    label: event.label,
    target: { id: event.targetId, username: event.targetUsername },
    ip: event.ip,
    device: event.device,
    detail: event.detail,
  };
}

/** What a test delivery carries. */
export function pingPayload(webhook: WebhookRecord, now: number): WebhookPayload {
  return {
    id: webhook.id,
    event: WEBHOOK_PING_EVENT,
    occurredAt: isoAt(now),
    webhook: { id: webhook.id, url: webhook.url, events: webhook.events },
  };
}

/** The hostname alone: what logs and audit rows say about a URL that may carry a path token. */
export function webhookHost(url: string): string {
  return new URL(url).hostname;
}

/** When the next attempt is due after `attempts` have been made, or null once they run out. */
function nextAttemptAfter(attempts: number, now: number): number | null {
  const minutes = WEBHOOK_RETRY_MINUTES[attempts - 1];
  return minutes === undefined ? null : now + minutes * SECONDS_PER_MINUTE;
}

interface Result {
  readonly status: number | null;
  readonly error: string;
}

function failed(status: number | null, error: string): Result {
  return { status, error };
}

/** One POST to the receiver; never throws, so the outcome can be recorded whatever happened. */
async function deliver(
  db: D1Database,
  keys: CredentialKeys | null,
  webhook: WebhookRecord,
  delivery: DeliveryRecord,
  now: number,
): Promise<Result> {
  if (keys === null) {
    return failed(null, 'CREDENTIAL_KEY is not set on the Worker');
  }
  let secret: string;
  try {
    secret = await openOrgSealed(
      db,
      keys,
      webhook.organizationId,
      webhook.sealedSecret,
      webhookSecretContext(webhook.id),
    );
  } catch {
    return failed(null, 'The signing secret does not open with the configured key');
  }
  const timestamp = isoAt(now);
  const headers = {
    'Content-Type': 'application/json',
    [WEBHOOK_HEADERS.EVENT]: delivery.event,
    [WEBHOOK_HEADERS.DELIVERY]: delivery.id,
    [WEBHOOK_HEADERS.TIMESTAMP]: timestamp,
    [WEBHOOK_HEADERS.SIGNATURE]: await signWebhookPayload(secret, timestamp, delivery.payload),
  };
  try {
    const response = await fetch(webhook.url, {
      method: 'POST',
      headers,
      body: delivery.payload,
      redirect: 'manual',
      signal: AbortSignal.timeout(WEBHOOK_DELIVERY_TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (response.ok) {
      return { status: response.status, error: '' };
    }
    if (response.status >= REDIRECT_MIN && response.status <= REDIRECT_MAX) {
      return failed(response.status, `HTTP ${String(response.status)}: redirects are not followed`);
    }
    return failed(response.status, `HTTP ${String(response.status)}`);
  } catch (error) {
    const described = describeError(error);
    return failed(
      null,
      described.name === 'TimeoutError'
        ? `No answer within ${String(WEBHOOK_DELIVERY_TIMEOUT_MS / MILLISECONDS_PER_SECOND)} s`
        : `Could not reach the receiver: ${described.message}`,
    );
  }
}

/**
 * Attempt a delivery and record what came of it: the row's status, error,
 * and next due time; the webhook's last delivery and failure streak. A
 * streak past WEBHOOK_DISABLE_AFTER_FAILURES turns the webhook off and
 * writes an audit row in the app's own name: `appName`, the deployment's
 * (wrangler.jsonc `APP_NAME`).
 */
export async function attemptDelivery(
  db: D1Database,
  keys: CredentialKeys | null,
  webhook: WebhookRecord,
  delivery: DeliveryRecord,
  now: number,
  appName: string,
): Promise<void> {
  const result = await deliver(db, keys, webhook, delivery, now);
  const delivered = result.error === '';
  const outcome: AttemptOutcome = {
    status: result.status,
    error: result.error,
    nextAttemptSeconds: delivered ? null : nextAttemptAfter(delivery.attempts + 1, now),
    delivered,
  };
  const failures = await recordAttempt(db, delivery, outcome, now);
  if (delivered) {
    return;
  }
  logEvent({
    level: 'warn',
    event: 'webhook',
    message: 'delivery failed',
    detail: `${webhookHost(webhook.url)}: ${result.error}`,
  });
  if (failures >= WEBHOOK_DISABLE_AFTER_FAILURES && (await disableWebhook(db, webhook.id))) {
    await recordAuditEvent(db, {
      organizationId: webhook.organizationId,
      action: 'webhook_disabled',
      actorId: null,
      actorUsername: appName,
      ip: '',
      userAgent: '',
      detail: `${String(failures)} failed deliveries in a row: ${webhookHost(webhook.url)}`,
    });
  }
}

/** Queue one delivery for a webhook and attempt it off the request. */
export async function queueDelivery(
  c: Context<AppEnv>,
  webhook: WebhookRecord,
  event: string,
  payload: WebhookPayload,
): Promise<DeliveryRecord> {
  const now = nowSeconds();
  const delivery = await createDelivery(c.env.DB, webhook.id, event, JSON.stringify(payload), now);
  c.executionCtx.waitUntil(
    attemptDelivery(
      c.env.DB,
      c.get('config').credentialKeys,
      webhook,
      delivery,
      now,
      c.env.APP_NAME,
    ),
  );
  return delivery;
}

async function fanOut(
  db: D1Database,
  keys: CredentialKeys | null,
  organizationId: string,
  event: WebhookEvent,
  payload: WebhookPayload,
  appName: string,
): Promise<void> {
  const now = nowSeconds();
  const body = JSON.stringify(payload);
  const webhooks = await listSubscribedWebhooks(db, organizationId, event);
  // Every delivery is on record before the first is attempted, and none waits
  // for another's receiver: the work after a response is cut off in time.
  const queued = await Promise.all(
    webhooks.map(async (webhook) => ({
      webhook,
      delivery: await createDelivery(db, webhook.id, event, body, now),
    })),
  );
  await Promise.all(
    queued.map(async ({ webhook, delivery }) => {
      await attemptDelivery(db, keys, webhook, delivery, now, appName);
    }),
  );
}

/**
 * Tell every enabled webhook of the organization subscribed to the event,
 * without slowing the request: the fan-out runs after the response under
 * `waitUntil`. The organization is the one the event happened in, so one
 * tenant's changes and audit entries never reach another tenant's receiver.
 *
 */
export function emitWebhookEvent(
  c: Context<AppEnv>,
  organizationId: string,
  event: WebhookEvent,
  payload: WebhookPayload,
): void {
  c.executionCtx.waitUntil(
    fanOut(
      c.env.DB,
      c.get('config').credentialKeys,
      organizationId,
      event,
      payload,
      c.env.APP_NAME,
    ),
  );
}

/**
 * Re-attempt the organization's deliveries that are due, a batch at a time; the
 * scheduled handler's work, run once per organization. How many were attempted:
 * one another run has taken, or whose webhook an earlier one of the batch
 * turned off, is not.
 */
export async function retryDueDeliveries(
  db: D1Database,
  keys: CredentialKeys | null,
  organizationId: string,
  now: number,
  appName: string,
): Promise<number> {
  const due = await listDueDeliveries(db, organizationId, now, WEBHOOK_RETRY_BATCH);
  let attempted = 0;
  for (let at = 0; at < due.length; at += WEBHOOK_RETRIES_AT_ONCE) {
    await Promise.all(
      due.slice(at, at + WEBHOOK_RETRIES_AT_ONCE).map(async (delivery) => {
        const webhook = await getWebhook(db, organizationId, delivery.webhookId);
        if (webhook?.enabled === true && (await claimDelivery(db, delivery, now))) {
          attempted += 1;
          await attemptDelivery(db, keys, webhook, delivery, now, appName);
        }
      }),
    );
  }
  return attempted;
}
