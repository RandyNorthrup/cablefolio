// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createExecutionContext, createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  MILLISECONDS_PER_SECOND,
  WEBHOOK_DELIVERIES_LISTED,
  WEBHOOK_DISABLE_AFTER_FAILURES,
  WEBHOOK_HEADERS,
  WEBHOOK_PING_EVENT,
  WEBHOOK_RETRY_MINUTES,
  WEBHOOK_URL_MAX_LENGTH,
} from '../shared/constants.ts';
import { createDelivery, listDueDeliveries } from '../worker/db/webhooks.ts';
import { loadConfig } from '../worker/env.ts';
import worker from '../worker/index.ts';
import { retryDueDeliveries } from '../worker/webhooks/dispatch.ts';
import { verifyWebhookSignature } from '../worker/webhooks/signature.ts';
import { TEST_ORIGIN, TEST_PASSWORD, TEST_USERNAME } from './fixtures.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { RECEIVER_ORIGIN, type ReceivedRequest } from './webhooks/fake-receiver.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { User } from '../shared/schemas/user.ts';
import type { Webhook, WebhookCreated, WebhookDelivery } from '../shared/schemas/webhook.ts';

// Webhooks against the real Worker and a fake receiver (test/webhooks/
// fake-receiver.ts, reached through the outbound service): managed by
// managers only, pointed only at public https addresses, told about the
// events they subscribe to and no others, each delivery signed so the
// receiver can check it, failures recorded and retried on the schedule
// until the webhook turns itself off, and the whole feature off without
// CREDENTIAL_KEY.

const PASSWORD = 'webhook-account-phrase-2026';
const MINUTE_SECONDS = 60;
const WAIT = { timeout: 10_000, interval: 100 };
/** Plain http, spelled so the lint that prefers https does not read it as a slip. */
const PLAIN_HTTP = 'http:';

let owner: ApiClient;
let member: User;
let memberCookie = '';

interface WebhookList {
  webhooks: Webhook[];
}
interface DeliveryList {
  deliveries: WebhookDelivery[];
}

/** A receiver path of the outcome the test wants, unique to the test. */
function hookPath(outcome: 'ok' | 'fail' | 'redirect'): string {
  return `/${outcome}/${crypto.randomUUID()}`;
}

async function addWebhook(
  path: string,
  events: readonly string[] = ['change'],
): Promise<WebhookCreated> {
  return await owner<WebhookCreated>(
    '/api/webhooks',
    { method: 'POST', json: { url: `${RECEIVER_ORIGIN}${path}`, events } },
    HTTP_STATUS.CREATED,
  );
}

/** What the receiver was sent at a path, once at least `count` requests have landed. */
async function receivedAt(path: string, count: number): Promise<ReceivedRequest[]> {
  return await vi.waitFor(async () => {
    const response = await fetch(`${RECEIVER_ORIGIN}/_received?path=${encodeURIComponent(path)}`);
    const entries = await response.json<ReceivedRequest[]>();
    expect(entries.length).toBeGreaterThanOrEqual(count);
    return entries;
  }, WAIT);
}

/** The webhook's deliveries once the newest has been attempted `attempts` times. */
async function deliveriesOf(webhookId: string, attempts: number): Promise<WebhookDelivery[]> {
  return await vi.waitFor(async () => {
    const { deliveries } = await owner<DeliveryList>(`/api/webhooks/${webhookId}/deliveries`);
    expect(deliveries[0]?.attempts).toBeGreaterThanOrEqual(attempts);
    return deliveries;
  }, WAIT);
}

async function webhookById(id: string): Promise<Webhook> {
  const { webhooks } = await owner<WebhookList>('/api/webhooks');
  const found = webhooks.find((webhook) => webhook.id === id);
  if (found === undefined) {
    throw new Error(`webhook ${id} is not listed`);
  }
  return found;
}

async function makeChange(name: string): Promise<string> {
  const { client } = await owner<{ client: { id: string } }>(
    '/api/clients',
    { method: 'POST', json: { name } },
    HTTP_STATUS.CREATED,
  );
  return client.id;
}

async function auditEvents(): Promise<AuditEvent[]> {
  const { events } = await owner<{ events: AuditEvent[] }>('/api/audit');
  return events;
}

async function latestAudit(): Promise<AuditEvent | undefined> {
  const events = await auditEvents();
  return events[0];
}

async function findAudit(action: AuditEvent['action']): Promise<AuditEvent | undefined> {
  const events = await auditEvents();
  return events.find((event) => event.action === action);
}

/** How often the log says a webhook was turned off for failing. */
async function timesDisabled(): Promise<number> {
  const events = await auditEvents();
  return events.filter((event) => event.action === 'webhook_disabled').length;
}

async function deliveryById(webhookId: string, id: string): Promise<WebhookDelivery | undefined> {
  const { deliveries } = await owner<DeliveryList>(`/api/webhooks/${webhookId}/deliveries`);
  return deliveries.find((entry) => entry.id === id);
}

/** Make a delivery's next attempt due now, as if its wait had passed. */
async function makeDue(deliveryId: string): Promise<void> {
  await env.DB.prepare('UPDATE webhook_deliveries SET next_attempt_at = ?1 WHERE id = ?2')
    .bind(new Date(Date.now() - MINUTE_SECONDS * MILLISECONDS_PER_SECOND).toISOString(), deliveryId)
    .run();
}

/** Run the cron handler as the platform would. */
async function runScheduled(): Promise<void> {
  await worker.scheduled(
    createScheduledController({ cron: '*/5 * * * *' }),
    env,
    createExecutionContext(),
  );
}

/** Seconds between a delivery's creation-or-now and its next attempt. */
function minutesUntil(delivery: WebhookDelivery): number {
  return Math.round(
    (Date.parse(delivery.nextAttemptAt ?? '') - Date.now()) /
      MILLISECONDS_PER_SECOND /
      MINUTE_SECONDS,
  );
}

beforeAll(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
  owner = apiClient(await login());
  member = await addAccount(owner, 'webhook-user', PASSWORD);
  memberCookie = await signInAs('webhook-user', PASSWORD);
});

describe('managing webhooks', () => {
  it('adds one with a secret shown once, lists, changes, and removes it, for managers only', async () => {
    const path = hookPath('ok');
    const { webhook, secret } = await addWebhook(path, ['change', 'audit']);
    expect(secret).toMatch(/^[\w-]{43}$/u);
    expect(webhook).toMatchObject({
      url: `${RECEIVER_ORIGIN}${path}`,
      events: ['change', 'audit'],
      enabled: true,
      createdByUsername: TEST_USERNAME,
      lastDeliveryAt: null,
      lastStatus: null,
      failures: 0,
    });
    const row = await env.DB.prepare('SELECT sealed_secret FROM webhooks WHERE id = ?1')
      .bind(webhook.id)
      .first<{ sealed_secret: string }>();
    expect(row?.sealed_secret).toMatch(/^e1\.\d+\.v1\./u);
    expect(row?.sealed_secret).not.toContain(secret);
    expect(JSON.stringify(await webhookById(webhook.id))).not.toContain(secret);
    const created = await findAudit('webhook_created');
    expect(created?.detail).toBe('hooks.example.test: change, audit');
    expect(created?.detail).not.toContain(path);

    const { webhook: changed } = await owner<{ webhook: Webhook }>(`/api/webhooks/${webhook.id}`, {
      method: 'PATCH',
      json: { events: ['audit'], enabled: false },
    });
    expect(changed).toMatchObject({ events: ['audit'], enabled: false, url: webhook.url });
    expect(await latestAudit()).toMatchObject({
      action: 'webhook_updated',
      detail: 'hooks.example.test: events, enabled',
    });

    const asMember = apiClient(memberCookie);
    await asMember('/api/webhooks', {}, HTTP_STATUS.FORBIDDEN);
    await asMember(
      '/api/webhooks',
      { method: 'POST', json: { url: `${RECEIVER_ORIGIN}/ok/x`, events: ['change'] } },
      HTTP_STATUS.FORBIDDEN,
    );
    await asMember(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.FORBIDDEN);
    expect(member.role).toBe('user');

    await owner(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    await owner(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
    await owner(`/api/webhooks/${webhook.id}/deliveries`, {}, HTTP_STATUS.NOT_FOUND);
    expect(await latestAudit()).toMatchObject({ action: 'webhook_deleted' });
  });

  it('takes only an https URL outside private networks, with at least one event', async () => {
    for (const json of [
      { url: `${PLAIN_HTTP}//hooks.example.test/ok/x`, events: ['change'] },
      { url: 'https://10.0.0.1/hook', events: ['change'] },
      { url: 'https://[::1]/hook', events: ['change'] },
      { url: 'https://localhost/hook', events: ['change'] },
      { url: 'https://user:pw@hooks.example.test/hook', events: ['change'] },
      { url: `${RECEIVER_ORIGIN}/ok/x`, events: [] },
      { url: `${RECEIVER_ORIGIN}/ok/x`, events: ['everything'] },
      { url: `${RECEIVER_ORIGIN}/${'a'.repeat(WEBHOOK_URL_MAX_LENGTH)}`, events: ['change'] },
    ]) {
      const refused = await owner<{ error: string }>(
        '/api/webhooks',
        { method: 'POST', json },
        HTTP_STATUS.BAD_REQUEST,
      );
      expect(refused.error).toBe(API_ERROR.VALIDATION);
    }
    const { webhook } = await addWebhook(hookPath('ok'));
    await owner(
      `/api/webhooks/${webhook.id}`,
      { method: 'PATCH', json: { url: 'https://192.168.0.1/' } },
      HTTP_STATUS.BAD_REQUEST,
    );
  });
});

describe('deliveries', () => {
  it('tells the webhooks subscribed to a change, and only those, with a signature that verifies', async () => {
    const changePath = hookPath('ok');
    const auditPath = hookPath('ok');
    const offPath = hookPath('ok');
    const { webhook: onChange, secret } = await addWebhook(changePath, ['change']);
    const { webhook: onAudit } = await addWebhook(auditPath, ['audit']);
    const { webhook: off } = await addWebhook(offPath, ['change']);
    await owner(`/api/webhooks/${off.id}`, { method: 'PATCH', json: { enabled: false } });

    const clientId = await makeChange('Hooked Co');
    const [request] = await receivedAt(changePath, 1);
    expect(request?.method).toBe('POST');
    expect(request?.headers['content-type']).toBe('application/json');
    expect(request?.headers[WEBHOOK_HEADERS.EVENT.toLowerCase()]).toBe('change');
    const deliveryId = request?.headers[WEBHOOK_HEADERS.DELIVERY.toLowerCase()] ?? '';
    const timestamp = request?.headers[WEBHOOK_HEADERS.TIMESTAMP.toLowerCase()] ?? '';
    const signature = request?.headers[WEBHOOK_HEADERS.SIGNATURE.toLowerCase()] ?? '';
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/u);
    expect(await verifyWebhookSignature(secret, timestamp, request?.body ?? '', signature)).toBe(
      true,
    );
    expect(await verifyWebhookSignature('wrong', timestamp, request?.body ?? '', signature)).toBe(
      false,
    );
    const payload = JSON.parse(request?.body ?? '{}') as Record<string, unknown>;
    expect(payload).toMatchObject({
      event: 'change',
      actor: { username: TEST_USERNAME },
      action: 'created',
      nodeType: 'client',
      nodeId: clientId,
      summary: 'Client added',
      path: [{ type: 'client', id: clientId, name: 'Hooked Co' }],
    });
    expect(typeof payload['id']).toBe('string');
    expect(typeof payload['occurredAt']).toBe('string');

    const [delivery] = await deliveriesOf(onChange.id, 1);
    expect(delivery).toMatchObject({
      id: deliveryId,
      event: 'change',
      attempts: 1,
      status: HTTP_STATUS.OK,
      nextAttemptAt: null,
      lastError: '',
    });
    expect(delivery?.deliveredAt).not.toBeNull();
    expect(await webhookById(onChange.id)).toMatchObject({
      lastStatus: HTTP_STATUS.OK,
      failures: 0,
    });
    expect(JSON.stringify(delivery)).not.toContain('payload');

    // The audit-only hook heard of the webhooks being set up (audit events),
    // never of the change; the disabled hook heard nothing at all.
    const eventOf = (entry: ReceivedRequest) => entry.headers[WEBHOOK_HEADERS.EVENT.toLowerCase()];
    const setUp = await receivedAt(auditPath, 1);
    expect(setUp.map((entry) => eventOf(entry))).toEqual(setUp.map(() => 'audit'));
    expect(await receivedAt(offPath, 0)).toEqual([]);
    const { deliveries: none } = await owner<DeliveryList>(
      `/api/webhooks/${onAudit.id}/deliveries`,
    );
    expect(none.filter((entry) => entry.event === 'change')).toEqual([]);

    // An audit event reaches the audit hook, with the row's fields and nothing secret.
    await call('/api/auth/login', {
      method: 'POST',
      json: { username: TEST_USERNAME, password: TEST_PASSWORD },
    });
    const auditRequests = await receivedAt(auditPath, setUp.length + 1);
    const signedIn = auditRequests.find((entry) => entry.body.includes('login_succeeded'));
    expect(signedIn?.headers[WEBHOOK_HEADERS.EVENT.toLowerCase()]).toBe('audit');
    const auditBody = JSON.parse(signedIn?.body ?? '{}') as Record<string, unknown>;
    expect(auditBody).toMatchObject({
      event: 'audit',
      action: 'login_succeeded',
      actor: { username: TEST_USERNAME },
      label: 'signed in',
    });
    expect(signedIn?.body).not.toContain(TEST_PASSWORD);
    expect(auditRequests.map((entry) => eventOf(entry))).toEqual(auditRequests.map(() => 'audit'));
    expect(await receivedAt(changePath, 1)).toHaveLength(1);
  });

  it('signs with the new secret once it is regenerated, and the old one no longer verifies', async () => {
    const path = hookPath('ok');
    const { webhook, secret: old } = await addWebhook(path);
    const { secret: fresh } = await owner<{ secret: string }>(
      `/api/webhooks/${webhook.id}/secret`,
      {
        method: 'POST',
      },
    );
    expect(fresh).not.toBe(old);
    expect(await latestAudit()).toMatchObject({ action: 'webhook_secret_regenerated' });
    const { delivery } = await owner<{ delivery: WebhookDelivery }>(
      `/api/webhooks/${webhook.id}/test`,
      { method: 'POST' },
      HTTP_STATUS.ACCEPTED,
    );
    expect(delivery).toMatchObject({ event: WEBHOOK_PING_EVENT, attempts: 0, status: null });
    const [request] = await receivedAt(path, 1);
    expect(request?.headers[WEBHOOK_HEADERS.EVENT.toLowerCase()]).toBe(WEBHOOK_PING_EVENT);
    expect(request?.headers[WEBHOOK_HEADERS.DELIVERY.toLowerCase()]).toBe(delivery.id);
    const timestamp = request?.headers[WEBHOOK_HEADERS.TIMESTAMP.toLowerCase()] ?? '';
    const signature = request?.headers[WEBHOOK_HEADERS.SIGNATURE.toLowerCase()] ?? '';
    expect(await verifyWebhookSignature(fresh, timestamp, request?.body ?? '', signature)).toBe(
      true,
    );
    expect(await verifyWebhookSignature(old, timestamp, request?.body ?? '', signature)).toBe(
      false,
    );
    expect(JSON.parse(request?.body ?? '{}')).toMatchObject({
      event: WEBHOOK_PING_EVENT,
      webhook: { id: webhook.id, url: webhook.url },
    });
    const [attempted] = await deliveriesOf(webhook.id, 1);
    expect(attempted).toMatchObject({ id: delivery.id, status: HTTP_STATUS.OK });
  });

  it('records a failure with its status, schedules a retry, and never follows a redirect', async () => {
    const failPath = hookPath('fail');
    const { webhook: failing } = await addWebhook(failPath);
    await makeChange('Failing Co');
    const [delivery] = await deliveriesOf(failing.id, 1);
    expect(delivery).toMatchObject({
      attempts: 1,
      status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
      deliveredAt: null,
      lastError: 'HTTP 500',
    });
    expect(minutesUntil(delivery!)).toBe(WEBHOOK_RETRY_MINUTES[0]);
    expect(await webhookById(failing.id)).toMatchObject({
      lastStatus: HTTP_STATUS.INTERNAL_SERVER_ERROR,
      failures: 1,
    });
    await owner(`/api/webhooks/${failing.id}`, { method: 'PATCH', json: { enabled: false } });

    const redirectPath = hookPath('redirect');
    const { webhook: redirecting } = await addWebhook(redirectPath);
    await makeChange('Redirected Co');
    const [bounced] = await deliveriesOf(redirecting.id, 1);
    expect(bounced).toMatchObject({ status: HTTP_STATUS.FOUND, deliveredAt: null });
    expect(bounced?.lastError).toContain('redirects are not followed');
    expect(await receivedAt(`/ok${redirectPath.slice('/redirect'.length)}`, 0)).toEqual([]);
    await owner(`/api/webhooks/${redirecting.id}`, { method: 'PATCH', json: { enabled: false } });
  });

  it('retries due deliveries from the schedule, gives up after the last wait, and turns a failing webhook off', async () => {
    const path = hookPath('fail');
    const { webhook } = await addWebhook(path);
    await makeChange('Retried Co');
    const [first] = await deliveriesOf(webhook.id, 1);
    const id = first?.id ?? '';
    // Not due yet: the schedule leaves it alone.
    await runScheduled();
    const [untouched] = await deliveriesOf(webhook.id, 1);
    expect(untouched?.attempts).toBe(1);
    for (const [index, minutes] of WEBHOOK_RETRY_MINUTES.entries()) {
      await makeDue(id);
      await runScheduled();
      const [retried] = await deliveriesOf(webhook.id, index + 2);
      expect(retried?.attempts).toBe(index + 2);
      // After the last wait in the list there is no next attempt.
      const next = WEBHOOK_RETRY_MINUTES[index + 1] ?? null;
      expect(retried?.nextAttemptAt === null ? null : minutesUntil(retried!)).toBe(next);
      expect(minutes).toBeGreaterThan(0);
    }
    expect(await receivedAt(path, WEBHOOK_RETRY_MINUTES.length + 1)).toHaveLength(
      WEBHOOK_RETRY_MINUTES.length + 1,
    );
    // Given up: nothing more is sent however often the schedule runs.
    await runScheduled();
    expect(await receivedAt(path, 0)).toHaveLength(WEBHOOK_RETRY_MINUTES.length + 1);

    // One failure short of the limit, the next failed attempt turns the webhook off.
    await env.DB.prepare('UPDATE webhooks SET failures = ?1 WHERE id = ?2')
      .bind(WEBHOOK_DISABLE_AFTER_FAILURES - 1, webhook.id)
      .run();
    await owner(`/api/webhooks/${webhook.id}/test`, { method: 'POST' }, HTTP_STATUS.ACCEPTED);
    await vi.waitFor(async () => {
      const hook = await webhookById(webhook.id);
      expect(hook.enabled).toBe(false);
    }, WAIT);
    expect(await webhookById(webhook.id)).toMatchObject({
      failures: WEBHOOK_DISABLE_AFTER_FAILURES,
    });
    const disabled = await findAudit('webhook_disabled');
    expect(disabled).toMatchObject({
      actorId: null,
      actorUsername: env.APP_NAME,
      detail: `${String(WEBHOOK_DISABLE_AFTER_FAILURES)} failed deliveries in a row: hooks.example.test`,
    });
    // A disabled webhook's due deliveries wait; turning it on starts the count over.
    const { deliveries } = await owner<DeliveryList>(`/api/webhooks/${webhook.id}/deliveries`);
    const pending = deliveries.find((entry) => entry.nextAttemptAt !== null);
    await makeDue(pending?.id ?? '');
    await runScheduled();
    const waited = await deliveryById(webhook.id, pending?.id ?? '');
    expect(waited?.attempts).toBe(pending?.attempts);
    const { webhook: revived } = await owner<{ webhook: Webhook }>(`/api/webhooks/${webhook.id}`, {
      method: 'PATCH',
      json: { enabled: true },
    });
    expect(revived).toMatchObject({ enabled: true, failures: 0 });
    await owner(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('takes up a delivery the Worker stopped under before its first attempt', async () => {
    const { webhook } = await addWebhook(hookPath('ok'));
    const now = Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
    const { id } = await createDelivery(env.DB, webhook.id, 'change', '{}', now);
    const dueIds = async (at: number): Promise<string[]> => {
      const due = await listDueDeliveries(env.DB, DEFAULT_ORGANIZATION_ID, at, 100);
      return due.map((delivery) => delivery.id);
    };
    // Not while the request that made it is still sending it…
    expect(await dueIds(now)).not.toContain(id);
    // …but from the next scheduled run on.
    expect(await dueIds(now + MINUTE_SECONDS)).toContain(id);
    await owner(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('sends a due delivery once when two scheduled runs overlap', async () => {
    const path = hookPath('ok');
    const { webhook } = await addWebhook(path);
    const now = Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
    await createDelivery(env.DB, webhook.id, 'change', '{}', now - MINUTE_SECONDS);
    const { credentialKeys } = loadConfig(env);
    const run = async (): Promise<number> =>
      await retryDueDeliveries(env.DB, credentialKeys, DEFAULT_ORGANIZATION_ID, now, env.APP_NAME);
    const attempted = await Promise.all([run(), run()]);
    expect(attempted.toSorted()).toEqual([0, 1]);
    expect(await receivedAt(path, 1)).toHaveLength(1);
    await owner(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('turns a webhook off once, however many of its deliveries fail together', async () => {
    const { webhook } = await addWebhook(hookPath('fail'));
    const before = await timesDisabled();
    const now = Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
    for (let index = 0; index < 3; index += 1) {
      await createDelivery(env.DB, webhook.id, 'change', '{}', now - MINUTE_SECONDS);
    }
    await env.DB.prepare('UPDATE webhooks SET failures = ?1 WHERE id = ?2')
      .bind(WEBHOOK_DISABLE_AFTER_FAILURES - 1, webhook.id)
      .run();
    await runScheduled();
    expect(await webhookById(webhook.id)).toMatchObject({ enabled: false });
    expect(await timesDisabled()).toBe(before + 1);
    await owner(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });

  it('lists the newest deliveries, at most the page size', async () => {
    const { webhook } = await addWebhook(hookPath('ok'));
    await owner(`/api/webhooks/${webhook.id}`, { method: 'PATCH', json: { enabled: false } });
    for (let index = 0; index <= WEBHOOK_DELIVERIES_LISTED; index += 1) {
      await createDelivery(env.DB, webhook.id, 'change', `{"n":${String(index)}}`, index);
    }
    const { deliveries } = await owner<DeliveryList>(`/api/webhooks/${webhook.id}/deliveries`);
    expect(deliveries).toHaveLength(WEBHOOK_DELIVERIES_LISTED);
    expect(deliveries[0]?.createdAt).toBe(
      new Date(WEBHOOK_DELIVERIES_LISTED * MILLISECONDS_PER_SECOND).toISOString(),
    );
    expect(deliveries.at(-1)?.createdAt).toBe(new Date(MILLISECONDS_PER_SECOND).toISOString());
    await owner(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    const gone = await env.DB.prepare(
      'SELECT count(*) AS n FROM webhook_deliveries WHERE webhook_id = ?1',
    )
      .bind(webhook.id)
      .first<{ n: number }>();
    expect(gone?.n).toBe(0);
  });
});

describe('without CREDENTIAL_KEY', () => {
  it('answers 503 credentials_unavailable to adding, changing, re-keying, and testing a webhook', async () => {
    const { webhook } = await addWebhook(hookPath('ok'));
    const cookie = await login();
    const keyless = { ...env, CREDENTIAL_KEY: '', CREDENTIAL_KEY_PREVIOUS: '' };
    const attempts: [string, string, unknown][] = [
      ['POST', '/api/webhooks', { url: `${RECEIVER_ORIGIN}/ok/x`, events: ['change'] }],
      ['PATCH', `/api/webhooks/${webhook.id}`, { enabled: false }],
      ['POST', `/api/webhooks/${webhook.id}/secret`, undefined],
      ['POST', `/api/webhooks/${webhook.id}/test`, undefined],
    ];
    for (const [method, path, json] of attempts) {
      const response = await worker.fetch(
        new Request(`${TEST_ORIGIN}${path}`, {
          method,
          headers: {
            Cookie: `pm_session=${cookie}`,
            Origin: TEST_ORIGIN,
            ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(json === undefined ? {} : { body: JSON.stringify(json) }),
        }),
        keyless,
        createExecutionContext(),
      );
      expect(response.status, `${method} ${path}`).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
      expect(await response.json()).toMatchObject({ error: API_ERROR.CREDENTIALS_UNAVAILABLE });
    }
    // Reading stays possible, so what exists can still be seen and removed.
    const list = await worker.fetch(
      new Request(`${TEST_ORIGIN}/api/webhooks`, { headers: { Cookie: `pm_session=${cookie}` } }),
      keyless,
      createExecutionContext(),
    );
    expect(list.status).toBe(HTTP_STATUS.OK);
    await owner(`/api/webhooks/${webhook.id}`, { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
  });
});
