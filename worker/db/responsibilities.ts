// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  responsiblePersonSchema,
  type ResponsiblePerson,
  type ResponsibilityInput,
} from '../../shared/schemas/responsibility.ts';
import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type { NodeType } from '../../shared/schemas/common.ts';

/** Names are joined live; a renamed contact or account changes every display and filter. */
const PERSON_SELECT = `SELECT CASE WHEN r.contact_id IS NULL THEN 'account' ELSE 'contact' END AS kind,
  coalesce(r.contact_id, r.user_id) AS id,
  coalesce(c.name, nullif(u.display_name, ''), u.username) AS name
  FROM responsibilities r LEFT JOIN contacts c ON c.id = r.contact_id LEFT JOIN users u ON u.id = r.user_id`;

export async function getResponsible(
  db: D1Database,
  type: NodeType,
  id: string,
): Promise<ResponsiblePerson | null> {
  const row = await selectOne<ResponsiblePerson>(
    db.prepare(`${PERSON_SELECT} WHERE r.node_type = ?1 AND r.node_id = ?2`).bind(type, id),
  );
  return row === null ? null : z.parse(responsiblePersonSchema, row);
}

/**
 * Contacts of this client and its properties, and the members of the client's
 * organization allowed to work on this client (their membership's scope, 0106):
 * never another organization's people.
 */
export async function responsibleChoices(
  db: D1Database,
  clientId: string,
  scoped: boolean,
): Promise<ResponsiblePerson[]> {
  const rows = await selectAll<ResponsiblePerson>(
    db
      .prepare(
        `
    SELECT 'contact' AS kind, c.id AS id, c.name AS name FROM contacts c
    LEFT JOIN properties p ON c.node_type = 'property' AND c.node_id = p.id
    WHERE (c.node_type = 'client' AND c.node_id = ?1) OR p.client_id = ?1
    UNION ALL
    SELECT 'account', u.id, coalesce(nullif(u.display_name, ''), u.username) FROM users u
    JOIN memberships m ON m.user_id = u.id
      AND m.organization_id = (SELECT organization_id FROM clients WHERE id = ?1)
    WHERE m.client_scope = ?1 OR (m.client_scope IS NULL AND ?2 = 0)
    ORDER BY name COLLATE NOCASE, id`,
      )
      .bind(clientId, scoped ? 1 : 0),
  );
  return rows.map((row) => z.parse(responsiblePersonSchema, row));
}

export async function setResponsible(
  db: D1Database,
  type: NodeType,
  id: string,
  input: ResponsibilityInput,
): Promise<void> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO responsibilities (id, node_type, node_id, user_id, contact_id, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) ON CONFLICT (node_type, node_id)
    DO UPDATE SET user_id = excluded.user_id, contact_id = excluded.contact_id, updated_at = excluded.updated_at`,
    )
    .bind(
      newId(),
      type,
      id,
      input.kind === 'account' ? input.id : null,
      input.kind === 'contact' ? input.id : null,
      now,
    )
    .run();
}

export async function clearResponsible(db: D1Database, type: NodeType, id: string): Promise<void> {
  await db
    .prepare('DELETE FROM responsibilities WHERE node_type = ?1 AND node_id = ?2')
    .bind(type, id)
    .run();
}
