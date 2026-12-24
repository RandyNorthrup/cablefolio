// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  AUDIT_EXPORT_MAX_ROWS,
  HTTP_STATUS,
  DEFAULT_ORGANIZATION_ID,
} from '../shared/constants.ts';
import { recordAuditEvent } from '../worker/db/audit.ts';
import { addAccount, type ApiClient, apiClient, call, login, signInAs } from './helpers.ts';
import { createSite } from './site.ts';
import type { AuditList } from '../shared/schemas/audit.ts';

// The audit log as CSV: the filtered log, every matching entry, written
// formula-safe after a byte-order mark; for managers only, like the log;
// refused with the count past AUDIT_EXPORT_MAX_ROWS rather than cut short; and
// itself an audit row that names what it held.

const USER_PASSWORD = 'audit-export-phrase-1';
const SCOPED_PASSWORD = 'audit-export-phrase-2';
/** U+FEFF as UTF-8: what makes Excel read the file as UTF-8. */
const BOM_BYTES = [0xef, 0xbb, 0xbf];

let cookie = '';
let owner: ApiClient;

async function exportCsv(query = '', as = cookie): Promise<Response> {
  return await call(`/api/audit/export.csv${query}`, { cookie: as });
}

beforeAll(async () => {
  cookie = await login();
  owner = apiClient(cookie);
  await env.DB.prepare('DELETE FROM audit_events').run();
  const seed = async (
    action: 'login_succeeded' | 'login_failed',
    actor: string,
    detail = '',
  ): Promise<void> => {
    await recordAuditEvent(env.DB, {
      organizationId: DEFAULT_ORGANIZATION_ID,
      action,
      actorId: null,
      actorUsername: actor,
      ip: '203.0.113.1',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
      detail,
    });
  };
  await seed('login_succeeded', 'alice');
  await seed('login_failed', '=cmd|calc', '@SUM(1+1), "quoted"');
  await seed('login_failed', 'bob');
});

describe('GET /api/audit/export.csv', () => {
  it('writes the filtered log as formula-safe CSV, and records the export after it', async () => {
    const response = await exportCsv('?action=login_failed');
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="audit-log-\d{4}-\d{2}-\d{2}\.csv"$/u,
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.subarray(0, BOM_BYTES.length)]).toEqual(BOM_BYTES);
    // The decoder takes the byte-order mark off, as a spreadsheet does.
    const text = new TextDecoder().decode(bytes);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(
      'When (UTC),Action,Who,Who (username),Who (account id),What happened,To whom,To whom (username),To whom (account id),Detail,Address,Device,Browser (user agent)',
    );
    // Newest first, failed sign-ins only; a cell that opens like a formula is defused.
    expect(lines.slice(1, -1).map((line) => line.split(',', 3)[2])).toEqual(['bob', "'=cmd|calc"]);
    expect(lines[2]).toContain(`"'@SUM(1+1), ""quoted"""`);
    expect(lines[2]).toContain(',login_failed,');
    expect(lines[2]).toContain(',failed to sign in,');
    expect(lines.at(-1)).toBe('');
    expect(text).not.toContain('alice');

    // The export is an audit row of its own, naming what it held, and not inside the file.
    const { events } = await owner<AuditList>('/api/audit?action=export_downloaded');
    expect(events.map((event) => event.detail)).toEqual([
      'The audit log as CSV: 2 entries (action login_failed)',
    ]);
    expect(text).not.toContain('export_downloaded');
  });

  it('writes every entry when no filter is set, and names that in the audit row', async () => {
    const everything = await exportCsv();
    const text = await everything.text();
    expect(text.split('\r\n').filter((line) => line.includes(',login_')).length).toBe(3);
    const { events } = await owner<AuditList>('/api/audit?action=export_downloaded');
    expect(events[0]?.detail).toMatch(/^The audit log as CSV: \d+ entries \(every entry\)$/u);
  });

  it('refuses more entries than one file carries, with the count, and writes no audit row', async () => {
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
       INSERT INTO audit_events (id, at, action, actor_username, ip, user_agent, detail)
       SELECT 'bulk-' || i, '2026-01-01T00:00:00.000Z', 'login_failed', 'bulkbot', '', '', '' FROM n`,
    )
      .bind(AUDIT_EXPORT_MAX_ROWS + 1)
      .run();
    const before = await owner<AuditList>('/api/audit?action=export_downloaded');
    const refused = await exportCsv('?user=bulkbot');
    expect(refused.status).toBe(HTTP_STATUS.PAYLOAD_TOO_LARGE);
    expect(await refused.json()).toMatchObject({
      error: 'payload_too_large',
      message: `${String(AUDIT_EXPORT_MAX_ROWS + 1)} audit entries match these filters; one download carries at most ${String(AUDIT_EXPORT_MAX_ROWS)}. Narrow the dates and download the rest separately.`,
    });
    const after = await owner<AuditList>('/api/audit?action=export_downloaded');
    expect(after.events.length).toBe(before.events.length);
    // Exactly the ceiling is not refused.
    await env.DB.prepare("DELETE FROM audit_events WHERE id = 'bulk-1'").run();
    const atCeiling = await exportCsv('?user=bulkbot');
    expect(atCeiling.status).toBe(HTTP_STATUS.OK);
  });

  it('is for managers only: a user is refused, a limited manager is refused, and no session is a 401', async () => {
    const anonymous = await call('/api/audit/export.csv');
    expect(anonymous.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    await addAccount(owner, 'csvuser', USER_PASSWORD, 'user');
    const user = await exportCsv('', await signInAs('csvuser', USER_PASSWORD));
    expect(user.status).toBe(HTTP_STATUS.FORBIDDEN);
    const site = await createSite(owner, { client: 'Audit Scope Co' });
    const scoped = await addAccount(owner, 'csvscoped', SCOPED_PASSWORD, 'admin');
    await env.DB.prepare('UPDATE memberships SET client_scope = ?2 WHERE user_id = ?1')
      .bind(scoped.id, site.client)
      .run();
    const limited = await exportCsv('', await signInAs('csvscoped', SCOPED_PASSWORD));
    expect(limited.status).toBe(HTTP_STATUS.FORBIDDEN);
  });
});
