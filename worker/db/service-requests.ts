// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import type {
  ServiceRequest,
  ServiceRequestInput,
  ServiceRequestPatch,
} from '../../shared/schemas/service-request.ts';

// Service requests on a client (migration 0063). A request is raised once and
// then answered and closed (or reopened) by the team; the property it names is
// read through a join so the row shows the property's name as it is now.

interface Row {
  id: string;
  client_id: string;
  property_id: string | null;
  property_name: string | null;
  title: string;
  body: string;
  state: ServiceRequest['state'];
  response: string;
  user_id: string | null;
  username: string;
  display_name: string;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Who is raising the request: the account and its names as they are now. */
export interface ServiceRequestActor {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
}

const SELECT = `SELECT r.id, r.client_id, r.property_id, p.name AS property_name, r.title, r.body, r.state,
    r.response, r.user_id, r.username, r.display_name, r.closed_at, r.created_at, r.updated_at
  FROM service_requests r
  LEFT JOIN properties p ON p.id = r.property_id`;
/** Newest first: the queue the team works from the top of. */
const ORDER = 'ORDER BY r.created_at DESC, r.id';

function toServiceRequest(row: Row): ServiceRequest {
  return {
    id: row.id,
    clientId: row.client_id,
    propertyId: row.property_id,
    propertyName: row.property_name ?? '',
    title: row.title,
    body: row.body,
    state: row.state,
    response: row.response,
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listServiceRequests(
  db: D1Database,
  clientId: string,
): Promise<ServiceRequest[]> {
  const rows = await selectAll<Row>(
    db.prepare(`${SELECT} WHERE r.client_id = ?1 ${ORDER}`).bind(clientId),
  );
  return rows.map((row) => toServiceRequest(row));
}

export async function getServiceRequest(
  db: D1Database,
  id: string,
): Promise<ServiceRequest | null> {
  const row = await selectOne<Row>(db.prepare(`${SELECT} WHERE r.id = ?1`).bind(id));
  return row === null ? null : toServiceRequest(row);
}

export async function createServiceRequest(
  db: D1Database,
  fields: ServiceRequestActor & { readonly clientId: string; readonly input: ServiceRequestInput },
): Promise<ServiceRequest> {
  const id = newId();
  const at = nowIso();
  await db
    .prepare(
      `INSERT INTO service_requests (id, client_id, property_id, title, body, state, response, user_id, username, display_name, closed_at, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, 'open', '', ?6, ?7, ?8, NULL, ?9, ?9)`,
    )
    .bind(
      id,
      fields.clientId,
      fields.input.propertyId,
      fields.input.title,
      fields.input.body,
      fields.userId,
      fields.username,
      fields.displayName,
      at,
    )
    .run();
  const created = await getServiceRequest(db, id);
  if (created === null) {
    throw new Error('service request vanished after insert');
  }
  return created;
}

/** The state and the answer; closing stamps the time, reopening clears it. */
export async function updateServiceRequest(
  db: D1Database,
  id: string,
  patch: ServiceRequestPatch,
): Promise<ServiceRequest | null> {
  const existing = await getServiceRequest(db, id);
  if (existing === null) {
    return null;
  }
  const at = nowIso();
  const state = patch.state ?? existing.state;
  const closedAt = state === 'closed' ? (existing.closedAt ?? at) : null;
  await db
    .prepare(
      'UPDATE service_requests SET state = ?2, response = ?3, closed_at = ?4, updated_at = ?5 WHERE id = ?1',
    )
    .bind(id, state, patch.response ?? existing.response, closedAt, at)
    .run();
  return await getServiceRequest(db, id);
}
