// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env, exports } from 'cloudflare:workers';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, JSON_BODY_MAX_BYTES } from '../shared/constants.ts';
import { APP_VERSION } from '../shared/version.ts';
import { handleError } from '../worker/http/errors.ts';
import { REQUEST_ID_HEADER, requestContext } from '../worker/http/request-context.ts';
import { healthRoutes } from '../worker/routes/health.ts';
import { call, login, schemaTables } from './helpers.ts';
import type { AppEnv } from '../worker/app-env.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

afterEach(() => {
  vi.restoreAllMocks();
});

function silence(): void {
  // Keeps the log lines under test out of the test output.
}

const EXPECTED_TABLES = [
  'api_tokens',
  'article_reviews',
  'articles',
  'attachments',
  'audit_events',
  'backup_destinations',
  'backup_runs',
  'cable_drops',
  'cable_readings',
  'changes',
  'checklist_items',
  'checklist_templates',
  'checklists',
  'circuits',
  'client_credentials',
  'clients',
  'connections',
  'contacts',
  'credential_requests',
  'custom_types',
  'dante_routes',
  'digest_subscriptions',
  'email_verifications',
  'floors',
  'guest_passes',
  'idempotency_keys',
  'import_batches',
  'import_rows',
  'invitations',
  'ip_reservations',
  'item_credentials',
  'item_presets',
  'item_service_entries',
  'items',
  'login_attempts',
  'memberships',
  'mfa_recovery_codes',
  'node_tags',
  'notes',
  'oidc_used_states',
  'organization_keys',
  'organization_naming',
  'organization_report_settings',
  'organizations',
  'password_resets',
  'pathway_runs',
  'pathways',
  'photos',
  'plan_pins',
  'plan_shapes',
  'port_groups',
  'power_feeds',
  'properties',
  'property_access',
  'property_snapshots',
  'rack_reservations',
  'racks',
  'records',
  'recycle_bin',
  'recycle_bin_rows',
  'relationships',
  'responsibilities',
  'rooms',
  'secret_links',
  'service_notice_deliveries',
  'service_notices',
  'service_requests',
  'sessions',
  'share_links',
  'signoffs',
  'stock_places',
  'stripe_events',
  'support_grants',
  'switch_stack_members',
  'switch_stacks',
  'tags',
  'topology_views',
  'user_emails',
  'user_identities',
  'user_mfa',
  'users',
  'vlans',
  'webhook_deliveries',
  'webhooks',
  'wlans',
  'work_order_lines',
  'work_orders',
];

describe('GET /api/health', () => {
  it('reports ok with the app name, the release, and a database round trip', async () => {
    const response = await exports.default.fetch(new Request('http://localhost/api/health'));
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({
      status: 'ok',
      app: env.APP_NAME,
      version: APP_VERSION,
      database: 'ok',
    });
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/u);
  });

  it('answers 503 degraded when the database does not answer, logging why', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(silence);
    // A stand-in for the binding that fails as D1 does when it is away.
    const broken = {
      prepare: () => ({ first: () => Promise.reject(new Error('D1 is away')) }),
    } as unknown as D1Database;
    const response = await healthRoutes.request('/', {}, { ...env, DB: broken });
    expect(response.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await response.json()).toEqual({
      status: 'degraded',
      app: env.APP_NAME,
      version: APP_VERSION,
      database: 'error',
    });
    const line = consoleError.mock.calls[0]?.[0] as string;
    expect(JSON.parse(line)).toMatchObject({
      level: 'error',
      event: 'database',
      message: 'D1 is away',
    });
  });

  it('returns a JSON 404 for an unknown API path once signed in', async () => {
    const response = await call('/api/does-not-exist', { cookie: await login() });
    expect(response.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await response.json()).toEqual({
      error: 'not_found',
      message: 'No such route',
      requestId: response.headers.get(REQUEST_ID_HEADER),
    });
  });

  it('refuses a JSON body over the ceiling before parsing it, whatever the header says', async () => {
    const cookie = await login();
    const huge = JSON.stringify({ name: 'x'.repeat(JSON_BODY_MAX_BYTES + 1) });
    const declared = await call('/api/clients', { method: 'POST', cookie, body: huge });
    expect(declared.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(await declared.json()).toMatchObject({ error: 'payload_too_large' });
    const undeclared = await call('/api/clients', {
      method: 'POST',
      cookie,
      body: huge,
      headers: { 'Content-Length': '10' },
    });
    expect(undeclared.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    const fine = await call('/api/clients', {
      method: 'POST',
      cookie,
      json: { name: 'Small' },
    });
    expect(fine.status).toBe(HTTP_STATUS.CREATED);
  });
});

describe('request ids and the request log', () => {
  it('gives every reply an X-Request-Id and writes one JSON line for it', async () => {
    const consoleInfo = vi.spyOn(console, 'info').mockImplementation(silence);
    const cookie = await login();
    const response = await call('/api/clients?q=secret%20term', {
      cookie,
      headers: { 'CF-Ray': 'ray-123' },
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const requestId = response.headers.get(REQUEST_ID_HEADER);
    expect(requestId).toMatch(UUID);
    const lines = consoleInfo.mock.calls.map((args) => JSON.parse(args[0] as string) as unknown);
    const entry = lines.find(
      (line) => (line as { requestId?: string }).requestId === requestId,
    ) as Record<string, unknown>;
    expect(entry).toMatchObject({
      level: 'info',
      event: 'request',
      method: 'GET',
      path: '/api/clients',
      status: HTTP_STATUS.OK,
      ray: 'ray-123',
    });
    expect(typeof entry['userId']).toBe('string');
    expect(typeof entry['durationMs']).toBe('number');
    const serialised = JSON.stringify(entry);
    expect(serialised).not.toContain('secret');
    expect(serialised).not.toContain(cookie);
  });

  it('writes no link’s secret to the log, the audit log, or the attempt counts, whatever the kind', async () => {
    const written = (['info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(silence),
    );
    const secret = `Zq7RtY0${'aB3x'.repeat(9)}`;
    const paths = [
      `/share/${secret}`,
      `/share/${secret}/photos`,
      `/share/once/${secret}`,
      `/share/guest/${secret}`,
      `/share/unsubscribe/${secret}`,
    ];
    for (const path of paths) {
      await call(path);
    }
    const sent = ['note', 'photo', 'drop', 'file'].map((kind) => `/share/guest/${secret}/${kind}`);
    for (const path of [...sent, `/share/once/${secret}`, `/share/unsubscribe/${secret}`]) {
      await call(path, { method: 'POST' });
    }
    const lines = written.flatMap((spy) => spy.mock.calls.map((args) => String(args[0])));
    expect(lines.filter((line) => line.includes('"event":"request"'))).toHaveLength(11);
    expect(lines.filter((line) => line.includes(secret))).toEqual([]);
    const { results } = await env.DB.prepare(
      `SELECT detail AS kept FROM audit_events WHERE instr(detail, ?1) > 0
       UNION ALL SELECT subject FROM login_attempts WHERE instr(subject, ?1) > 0`,
    )
      .bind(secret)
      .all();
    expect(results).toEqual([]);
  });

  it('carries the request id in error bodies and logs an unhandled error with its stack', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(silence);
    const unauthenticated = await call('/api/clients');
    expect(unauthenticated.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    expect(await unauthenticated.json()).toMatchObject({
      error: 'unauthenticated',
      requestId: unauthenticated.headers.get(REQUEST_ID_HEADER),
    });
    expect(consoleError).not.toHaveBeenCalled();

    const app = new Hono<AppEnv>();
    app.onError(handleError);
    app.use('*', requestContext);
    app.get('/boom', () => {
      throw new Error('kaboom');
    });
    const response = await app.request('/boom', {}, env);
    expect(response.status).toBe(HTTP_STATUS.INTERNAL_SERVER_ERROR);
    const requestId = response.headers.get(REQUEST_ID_HEADER);
    expect(await response.json()).toEqual({
      error: 'internal_error',
      message: 'Unexpected server error',
      requestId,
    });
    const logged = JSON.parse(consoleError.mock.calls[0]?.[0] as string) as Record<string, unknown>;
    expect(logged).toMatchObject({
      level: 'error',
      event: 'unhandled',
      requestId,
      name: 'Error',
      message: 'kaboom',
    });
    expect(logged['stack']).toContain('kaboom');
  });
});

describe('database migrations', () => {
  it('applied the initial schema to the test database', async () => {
    expect(await schemaTables()).toEqual(EXPECTED_TABLES);
  });

  it('rejects an item in both a room and a rack, but allows one in neither (inventory)', async () => {
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO clients (id, name, created_at, updated_at, organization_id) VALUES ('c3', 'Client', ?1, ?1, (SELECT id FROM organizations WHERE slug = 'default'))",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p3', 'c3', 'Property', ?1, ?1)",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO rooms (id, property_id, name, created_at, updated_at) VALUES ('r3', 'p3', 'Room', ?1, ?1)",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO racks (id, room_id, name, created_at, updated_at) VALUES ('k3', 'r3', 'Rack', ?1, ?1)",
      ).bind(now),
    ]);
    // A room and a rack at once is not allowed.
    await expect(
      env.DB.prepare(
        "INSERT INTO items (id, property_id, room_id, rack_id, type, name, created_at, updated_at) VALUES ('both', 'p3', 'r3', 'k3', 'switch', 'Both', ?1, ?1)",
      )
        .bind(now)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/u);
    // Neither is allowed: the item waits in the property's inventory.
    await env.DB.prepare(
      "INSERT INTO items (id, property_id, type, name, created_at, updated_at) VALUES ('spare', 'p3', 'switch', 'Spare', ?1, ?1)",
    )
      .bind(now)
      .run();
    const { results } = await env.DB.prepare(
      "SELECT count(*) AS n FROM items WHERE id = 'spare' AND room_id IS NULL AND rack_id IS NULL",
    ).all<{ n: number }>();
    expect(results[0]?.n).toBe(1);
  });

  it('rejects a rack-only item placed directly in a room', async () => {
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO clients (id, name, created_at, updated_at, organization_id) VALUES ('c1', 'Client', ?1, ?1, (SELECT id FROM organizations WHERE slug = 'default'))",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p1', 'c1', 'Property', ?1, ?1)",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO rooms (id, property_id, name, created_at, updated_at) VALUES ('r1', 'p1', 'Room', ?1, ?1)",
      ).bind(now),
    ]);
    await expect(
      env.DB.prepare(
        "INSERT INTO items (id, property_id, room_id, type, name, created_at, updated_at) VALUES ('pp', 'p1', 'r1', 'patch_panel', 'Panel', ?1, ?1)",
      )
        .bind(now)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/u);
  });

  it('cascades a client delete through the tree', async () => {
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO clients (id, name, created_at, updated_at, organization_id) VALUES ('c2', 'Client', ?1, ?1, (SELECT id FROM organizations WHERE slug = 'default'))",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO properties (id, client_id, name, created_at, updated_at) VALUES ('p2', 'c2', 'Property', ?1, ?1)",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO rooms (id, property_id, name, created_at, updated_at) VALUES ('r2', 'p2', 'Room', ?1, ?1)",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO racks (id, room_id, name, created_at, updated_at) VALUES ('k2', 'r2', 'Rack', ?1, ?1)",
      ).bind(now),
      env.DB.prepare(
        "INSERT INTO items (id, property_id, rack_id, type, name, created_at, updated_at) VALUES ('i2', 'p2', 'k2', 'switch', 'Switch', ?1, ?1)",
      ).bind(now),
    ]);
    await env.DB.prepare("DELETE FROM clients WHERE id = 'c2'").run();
    const { results } = await env.DB.prepare(
      "SELECT (SELECT count(*) FROM rooms WHERE id = 'r2') + (SELECT count(*) FROM racks WHERE id = 'k2') + (SELECT count(*) FROM items WHERE id = 'i2') AS remaining",
    ).all<{ remaining: number }>();
    expect(results[0]?.remaining).toBe(0);
  });
});
