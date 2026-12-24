// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { newId } from './ids.ts';
import { displayNameColumn, selectAll, selectOne } from './sql.ts';
import { nowIso } from './time.ts';
import {
  acceptSubmittedEntry,
  discardSubmittedEntry,
  fileSubmittedEntry,
  type SubmittedEntry,
} from './vault.ts';
import type {
  CredentialRequest,
  CredentialRequestInput,
  CredentialRequestState,
} from '../../shared/schemas/credential-request.ts';
import type { VaultCategory } from '../../shared/schemas/vault.ts';

// Credential requests (migration 0102): a manager asks a client's portal
// account for one login; the answer is filed in the vault as an entry awaiting
// review; a manager accepts or rejects it. Each step that touches the vault
// runs as one D1 batch (one transaction) with the request's own change, and
// each is guarded by the state it starts from, so two answers to one request,
// or an accept racing a reject, leave exactly one outcome. No query here reads
// or returns a sealed value.

interface RequestRow {
  id: string;
  client_id: string;
  label: string;
  category: string;
  message: string;
  state: string;
  vault_entry_id: string | null;
  requested_by_username: string;
  requested_at: string;
  submitted_by_username: string;
  submitted_at: string | null;
  decided_by_username: string;
  decided_at: string | null;
  requested_by_display_name: string;
  submitted_by_display_name: string;
  decided_by_display_name: string;
}

/** The stored columns, and each step's account's display name as it is now. */
const COLUMNS = `id, client_id, label, category, message, state, vault_entry_id, requested_by_username, requested_at, submitted_by_username, submitted_at, decided_by_username, decided_at,
  ${displayNameColumn('credential_requests.requested_by', 'requested_by_display_name')},
  ${displayNameColumn('credential_requests.submitted_by', 'submitted_by_display_name')},
  ${displayNameColumn('credential_requests.decided_by', 'decided_by_display_name')}`;

function toRequest(row: RequestRow): CredentialRequest {
  return {
    id: row.id,
    clientId: row.client_id,
    label: row.label,
    category: row.category as VaultCategory,
    message: row.message,
    state: row.state as CredentialRequestState,
    vaultEntryId: row.vault_entry_id,
    requestedByUsername: row.requested_by_username,
    requestedAt: row.requested_at,
    submittedByUsername: row.submitted_by_username,
    submittedAt: row.submitted_at,
    decidedByUsername: row.decided_by_username,
    decidedAt: row.decided_at,
    requestedByDisplayName: row.requested_by_display_name,
    submittedByDisplayName: row.submitted_by_display_name,
    decidedByDisplayName: row.decided_by_display_name,
  };
}

/**
 * Who did a step, as the row records it: the account's id and its name at
 * the time, and its display name now, for the reply a create answers with
 * (a read takes it from the account, never from the row).
 */
export interface RequestActor {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
}

/** A client's requests, newest first; canceled ones only when `withCancelled`. */
export async function listCredentialRequests(
  db: D1Database,
  clientId: string,
  withCancelled: boolean,
): Promise<CredentialRequest[]> {
  const rows = await selectAll<RequestRow>(
    db
      .prepare(
        `SELECT ${COLUMNS} FROM credential_requests WHERE client_id = ?1${
          withCancelled ? '' : " AND state <> 'cancelled'"
        } ORDER BY requested_at DESC, id DESC`,
      )
      .bind(clientId),
  );
  return rows.map((row) => toRequest(row));
}

export async function getCredentialRequest(
  db: D1Database,
  id: string,
): Promise<CredentialRequest | null> {
  const row = await selectOne<RequestRow>(
    db.prepare(`SELECT ${COLUMNS} FROM credential_requests WHERE id = ?1`).bind(id),
  );
  return row === null ? null : toRequest(row);
}

export async function createCredentialRequest(
  db: D1Database,
  clientId: string,
  input: CredentialRequestInput,
  by: RequestActor,
): Promise<CredentialRequest> {
  const request: CredentialRequest = {
    id: newId(),
    clientId,
    label: input.label,
    category: input.category,
    message: input.message,
    state: 'open',
    vaultEntryId: null,
    requestedByUsername: by.username,
    requestedAt: nowIso(),
    submittedByUsername: '',
    submittedAt: null,
    decidedByUsername: '',
    decidedAt: null,
    requestedByDisplayName: by.displayName,
    submittedByDisplayName: '',
    decidedByDisplayName: '',
  };
  await db
    .prepare(
      `INSERT INTO credential_requests (id, client_id, label, category, message, requested_by, requested_by_username, requested_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(
      request.id,
      clientId,
      request.label,
      request.category,
      request.message,
      by.id,
      by.username,
      request.requestedAt,
    )
    .run();
  return request;
}

/** Cancel a request nobody has answered yet; false when it is no longer open. */
export async function cancelCredentialRequest(
  db: D1Database,
  id: string,
  by: RequestActor,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE credential_requests SET state = 'cancelled', decided_by = ?2, decided_by_username = ?3, decided_at = ?4
       WHERE id = ?1 AND state = 'open'`,
    )
    .bind(id, by.id, by.username, nowIso())
    .run();
  return result.meta.changes > 0;
}

/**
 * File a client's sealed answer as a vault entry awaiting review and mark the
 * request submitted, in one transaction; false when the request was no
 * longer open, in which case nothing at all was written.
 */
export async function submitCredentialRequest(
  db: D1Database,
  requestId: string,
  entry: SubmittedEntry,
  by: RequestActor,
): Promise<boolean> {
  const at = nowIso();
  const [, marked] = await db.batch([
    fileSubmittedEntry(db, entry, requestId, at),
    db
      .prepare(
        `UPDATE credential_requests
         SET state = 'submitted', vault_entry_id = ?2, submitted_by = ?3, submitted_by_username = ?4, submitted_at = ?5
         WHERE id = ?1 AND state = 'open' AND EXISTS (SELECT 1 FROM client_credentials WHERE id = ?2)`,
      )
      .bind(requestId, entry.id, by.id, by.username, at),
  ]);
  return (marked?.meta.changes ?? 0) > 0;
}

/** The request's half of a decision: submitted → `state`, stamped with who and when. */
function decide(
  db: D1Database,
  requestId: string,
  state: 'accepted' | 'rejected',
  by: RequestActor,
  at: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE credential_requests SET state = ?2, decided_by = ?3, decided_by_username = ?4, decided_at = ?5
       WHERE id = ?1 AND state = 'submitted'`,
    )
    .bind(requestId, state, by.id, by.username, at);
}

/** Accept the answer: the entry becomes an ordinary vault entry. False when there was nothing to accept. */
export async function acceptCredentialRequest(
  db: D1Database,
  request: CredentialRequest & { readonly vaultEntryId: string },
  by: RequestActor,
): Promise<boolean> {
  const at = nowIso();
  const [accepted, decided] = await db.batch([
    acceptSubmittedEntry(db, request.vaultEntryId, by.id, at),
    decide(db, request.id, 'accepted', by, at),
  ]);
  return (accepted?.meta.changes ?? 0) > 0 && (decided?.meta.changes ?? 0) > 0;
}

/** Reject the answer: the sealed entry is deleted. False when there was nothing to reject. */
export async function rejectCredentialRequest(
  db: D1Database,
  request: CredentialRequest & { readonly vaultEntryId: string },
  by: RequestActor,
): Promise<boolean> {
  const at = nowIso();
  const [, decided] = await db.batch([
    discardSubmittedEntry(db, request.vaultEntryId),
    decide(db, request.id, 'rejected', by, at),
  ]);
  return (decided?.meta.changes ?? 0) > 0;
}
