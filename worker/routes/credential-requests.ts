// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { canManageUsers, isPortalAccount } from '../../shared/roles.ts';
import {
  type CredentialRequest,
  credentialRequestInputSchema,
  credentialSubmissionSchema,
} from '../../shared/schemas/credential-request.ts';
import { VAULT_CATEGORY_LABELS, type VaultSecret } from '../../shared/schemas/vault.ts';
import { getClient } from '../db/clients.ts';
import {
  acceptCredentialRequest,
  cancelCredentialRequest,
  createCredentialRequest,
  getCredentialRequest,
  listCredentialRequests,
  rejectCredentialRequest,
  type RequestActor,
  submitCredentialRequest,
} from '../db/credential-requests.ts';
import { newId } from '../db/ids.ts';
import { conflict, forbidden, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit } from './audit.ts';
import { logChange } from './history.ts';
import { keysOf, sealOrgValue } from './sealed.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Credential requests (migration 0102): asking a client's own portal account
// for a login rather than having it read out on the phone.
//
//   GET    /api/clients/:id/credential-requests   the client's requests
//   POST   /api/clients/:id/credential-requests   ask (managers)
//   DELETE /api/credential-requests/:id           cancel an unanswered one (managers)
//   POST   /api/credential-requests/:id/submit    answer (the client's portal account)
//   POST   /api/credential-requests/:id/accept    file the answer in the vault (managers)
//   POST   /api/credential-requests/:id/reject    destroy the answer (managers)
//
// The answer is sealed under CREDENTIAL_KEY in the same request that brings
// it, before anything is written, and filed in the vault as an entry awaiting
// review; nothing ever sends it back to the portal. The client scope places
// every route under its client (worker/db/ownership.ts), so a portal account
// reaches only its own client's requests and another client's are a 404; the
// portal allowlist (worker/http/portal.ts) lets it read the list and submit,
// nothing else. API tokens are refused all of it (worker/auth/api-token.ts).
// Every step is an audit row; filing, accepting, and rejecting an answer are
// also vault history on the client, as every vault write is.

export const credentialRequestRoutes = new Hono<AppEnv>();

const FEATURE = 'Credential requests';
const MANAGERS_ONLY = 'Only a manager asks a client for a login or decides on the answer';

/** The signed-in account as a request records it. */
function actor(c: Context<AppEnv>): RequestActor {
  const user = c.get('user');
  return { id: user.id, username: user.username, displayName: user.displayName };
}

function assertManager(c: Context<AppEnv>): void {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden(MANAGERS_ONLY);
  }
}

/** "ISP admin login (ISP portal)", the request's name in audit rows; never a value. */
function describe(request: CredentialRequest): string {
  return `${request.label} (${VAULT_CATEGORY_LABELS[request.category]})`;
}

async function requestOr404(c: Context<AppEnv>): Promise<CredentialRequest> {
  const request = await getCredentialRequest(c.env.DB, c.req.param('id') ?? '');
  if (request === null) {
    throw notFound('Credential request');
  }
  return request;
}

/** A request with an answer waiting for review, or a 409 saying why it cannot be decided. */
function awaitingReview(
  request: CredentialRequest,
): CredentialRequest & { readonly vaultEntryId: string } {
  const { vaultEntryId } = request;
  if (request.state !== 'submitted' || vaultEntryId === null) {
    throw conflict('This request has no answer waiting for review');
  }
  return { ...request, vaultEntryId };
}

credentialRequestRoutes.get('/clients/:id/credential-requests', async (c) => {
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  // A canceled request is the team's own housekeeping; the client never sees it.
  const withCancelled = !isPortalAccount(c.get('user').role);
  return c.json({ requests: await listCredentialRequests(c.env.DB, id, withCancelled) });
});

credentialRequestRoutes.post('/clients/:id/credential-requests', async (c) => {
  assertManager(c);
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  const input = await parseJsonBody(c, credentialRequestInputSchema);
  const request = await createCredentialRequest(c.env.DB, id, input, actor(c));
  await audit(c, 'credential_requested', { detail: describe(request) });
  return c.json({ request }, HTTP_STATUS.CREATED);
});

credentialRequestRoutes.delete('/credential-requests/:id', async (c) => {
  assertManager(c);
  const request = await requestOr404(c);
  if (!(await cancelCredentialRequest(c.env.DB, request.id, actor(c)))) {
    throw conflict('Only a request nobody has answered can be canceled');
  }
  await audit(c, 'credential_request_cancelled', { detail: describe(request) });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

credentialRequestRoutes.post('/credential-requests/:id/submit', async (c) => {
  const keys = keysOf(c, FEATURE);
  if (!isPortalAccount(c.get('user').role)) {
    throw forbidden(
      "A request is answered from the client's own portal account; add the login to the vault directly",
    );
  }
  const request = await requestOr404(c);
  const answer = await parseJsonBody(c, credentialSubmissionSchema);
  if (request.state !== 'open') {
    throw conflict('This request has already been answered or closed');
  }
  const entryId = newId();
  const secret: VaultSecret = { password: answer.password, totpSeed: '', notes: answer.notes };
  const sealed = await sealOrgValue(
    c.env.DB,
    keys,
    c.get('organizationId'),
    JSON.stringify(secret),
    entryId,
  );
  const filed = await submitCredentialRequest(
    c.env.DB,
    request.id,
    {
      id: entryId,
      clientId: request.clientId,
      meta: { label: request.label, category: request.category, username: answer.username },
      sealed,
      submittedBy: c.get('user').id,
    },
    actor(c),
  );
  if (!filed) {
    throw conflict('This request has already been answered or closed');
  }
  await audit(c, 'credential_submitted', { detail: describe(request) });
  await logChange(c, {
    action: 'vault_set',
    type: 'client',
    id: request.clientId,
    summary: `Vault entry sent by the client for review: ${describe(request)}`,
  });
  const answered = await getCredentialRequest(c.env.DB, request.id);
  return c.json({ request: answered ?? request });
});

credentialRequestRoutes.post('/credential-requests/:id/accept', async (c) => {
  assertManager(c);
  const request = awaitingReview(await requestOr404(c));
  if (!(await acceptCredentialRequest(c.env.DB, request, actor(c)))) {
    throw conflict('This request has no answer waiting for review');
  }
  await audit(c, 'credential_accepted', { detail: describe(request) });
  await logChange(c, {
    action: 'vault_set',
    type: 'client',
    id: request.clientId,
    summary: `Vault entry added from the client's answer: ${describe(request)}`,
  });
  const decided = await getCredentialRequest(c.env.DB, request.id);
  return c.json({ request: decided ?? request });
});

credentialRequestRoutes.post('/credential-requests/:id/reject', async (c) => {
  assertManager(c);
  const request = awaitingReview(await requestOr404(c));
  if (!(await rejectCredentialRequest(c.env.DB, request, actor(c)))) {
    throw conflict('This request has no answer waiting for review');
  }
  await audit(c, 'credential_rejected', { detail: describe(request) });
  await logChange(c, {
    action: 'vault_removed',
    type: 'client',
    id: request.clientId,
    summary: `Vault entry the client sent was rejected and destroyed: ${describe(request)}`,
  });
  const decided = await getCredentialRequest(c.env.DB, request.id);
  return c.json({ request: decided ?? request });
});
