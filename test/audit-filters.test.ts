// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ORGANIZATION_ID } from '../shared/constants.ts';
import { recordAuditEvent } from '../worker/db/audit.ts';
import { type ApiClient, apiClient, login } from './helpers.ts';
import type { AuditEvent, AuditList } from '../shared/schemas/audit.ts';

// The audit-log filters: the manager's log, narrowable by date range, action,
// and user (the audit log has no resource type). The unfiltered page is
// unchanged.

let owner: ApiClient;

async function audit(query = ''): Promise<AuditEvent[]> {
  const { events } = await owner<AuditList>(`/api/audit${query}`);
  return events;
}

beforeAll(async () => {
  owner = apiClient(await login());
  // Start from a known set: the sign-in above wrote one row; clear it, then
  // seed three events by different people and of different kinds.
  await env.DB.prepare('DELETE FROM audit_events').run();
  const seed = async (
    action: 'login_succeeded' | 'login_failed' | 'user_created',
    actor: string,
  ) => {
    await recordAuditEvent(env.DB, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      action,
      actorId: null,
      actorUsername: actor,
      ip: '203.0.113.1',
      userAgent: 'Mozilla/5.0',
    });
  };
  await seed('login_succeeded', 'alice');
  await seed('login_failed', 'bob');
  await seed('user_created', 'alice');
});

describe('GET /api/audit with filters', () => {
  it('returns every seeded event by default', async () => {
    expect(await audit()).toHaveLength(3);
  });

  it('narrows to one action', async () => {
    const failed = await audit('?action=login_failed');
    expect(failed.map((event) => event.actorUsername)).toEqual(['bob']);
    expect(await audit('?action=password_reset')).toEqual([]);
  });

  it('narrows to a user by a substring of the actor name', async () => {
    const alice = await audit('?user=ali');
    expect(alice).toHaveLength(2);
    expect(alice.every((event) => event.actorUsername === 'alice')).toBe(true);
    expect(await audit('?user=nobody')).toEqual([]);
  });

  it('narrows by a date range', async () => {
    expect(await audit('?from=2000-01-01&to=2999-12-31')).toHaveLength(3);
    expect(await audit('?to=2000-01-01')).toEqual([]);
    expect(await audit('?from=2999-01-01')).toEqual([]);
  });

  it('combines an action and a user', async () => {
    const combined = await audit('?action=login_succeeded&user=alice');
    expect(combined).toHaveLength(1);
    expect(combined[0]?.action).toBe('login_succeeded');
  });
});

describe('GET /api/audit order', () => {
  it('lists entries written in the same millisecond newest-written first, whatever their ids', async () => {
    const at = '2001-01-01T00:00:00.000Z';
    // The first row written has the larger id, so ordering by id would flip them.
    for (const [id, actor] of [
      ['ffffffff-ffff-4fff-8fff-ffffffffffff', 'written-first'],
      ['00000000-0000-4000-8000-000000000000', 'written-second'],
    ] as const) {
      await env.DB.prepare(
        "INSERT INTO audit_events (id, at, action, actor_username) VALUES (?1, ?2, 'login_failed', ?3)",
      )
        .bind(id, at, actor)
        .run();
    }
    const tied = await audit('?from=2001-01-01&to=2001-01-01');
    expect(tied.map((event) => event.actorUsername)).toEqual(['written-second', 'written-first']);
  });
});
