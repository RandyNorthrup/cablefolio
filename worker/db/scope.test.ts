// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { SCOPED_TABLES, scopedPrepare } from './scope.ts';

const ORG = '00000000-0000-4000-8000-000000000099';
const CLIENT = '00000000-0000-4000-8000-000000000001';

// The estate scope's WITH clause, as the statement it wraps would be sent:
// a stand-in database whose `prepare` hands back the text it was given.
function scopeSql(clientId: string | null, includeArchived: boolean): string {
  const db = { prepare: (sql: string) => sql } as unknown as Parameters<typeof scopedPrepare>[0];
  return scopedPrepare(
    db,
    { organizationId: ORG, clientId },
    includeArchived,
  )('SELECT 1') as unknown as string;
}

describe('the estate scope', () => {
  it('writes every table against the real tables, naming no other scoped table', () => {
    // Newer workerd caps the views and subqueries one statement may expand
    // (2026-11-16): a CTE that named its parent's made every reference expand
    // the chain down to the clients, and the dashboard's counts went past it.
    for (const sql of [
      scopeSql(CLIENT, true),
      scopeSql(CLIENT, false),
      scopeSql(null, true),
      scopeSql(null, false),
    ]) {
      for (const table of SCOPED_TABLES) {
        expect({ table, named: sql.includes(`(SELECT id FROM ${table})`) }).toEqual({
          table,
          named: false,
        });
      }
    }
  });

  it('still narrows a room to its organization and client through the properties and the clients', () => {
    const sql = scopeSql(CLIENT, false);
    const rooms = /rooms AS \((?<body>[^\n]*)\)/u.exec(sql)?.groups?.['body'] ?? '';
    expect(rooms).toContain('FROM main.rooms WHERE property_id IN (SELECT id FROM main.properties');
    expect(rooms).toContain(
      `(SELECT id FROM main.clients WHERE organization_id = '${ORG}' AND id = '${CLIENT}' AND archived_at IS NULL)`,
    );
    expect(rooms).toContain('AND archived_at IS NULL');
  });

  it('still narrows an org-wide read (no client filter, archived included) to its organization', () => {
    const sql = scopeSql(null, true);
    expect(sql).toContain(
      `clients AS (SELECT * FROM main.clients WHERE organization_id = '${ORG}')`,
    );
    expect(sql).toContain('SELECT 1');
  });
});
