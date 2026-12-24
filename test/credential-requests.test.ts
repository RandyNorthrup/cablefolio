// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { API_ERROR, HTTP_STATUS } from '../shared/constants.ts';
import { credentialRequestRoutes } from '../worker/routes/credential-requests.ts';
import {
  addAccount,
  type ApiClient,
  apiClient,
  call,
  errorCode,
  login,
  signInAs,
} from './helpers.ts';
import { keylessApp } from './keyless.ts';
import { createSite, nodeHistory, type Site } from './site.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { AuditEvent, AuditList } from '../shared/schemas/audit.ts';
import type { CredentialRequest } from '../shared/schemas/credential-request.ts';
import type { VaultList, VaultReveal } from '../shared/schemas/vault.ts';

// Credential requests through the real Worker: a manager asks a client's portal
// account for a login; the portal sees its own client's requests and nothing of
// anyone else's; its answer is sealed the moment it arrives and filed in the
// vault awaiting review, never sent back; a manager accepts it into the vault
// or rejects it, which destroys it; and every step is an audit row with no
// value in it. A plain user may not ask or decide, staff may not answer in the
// client's place, and API tokens reach none of it.

const PORTAL_PASSWORD = 'portal-asks-phrase-9';
const MEMBER_PASSWORD = 'member-asks-phrase-4';
const ANSWER = 'Isp-Admin-P@ss-sent-by-client-6b3e';
const NOTES = 'Account number 4471';

let ownerCookie = '';
let owner: ApiClient;
let portalCookie = '';
let portal: ApiClient;
let site: Site;
let other: Site;

async function addPortalAccount(username: string, clientId: string): Promise<string> {
  await owner(
    '/api/users',
    {
      method: 'POST',
      json: {
        username,
        email: '',
        role: 'client',
        password: PORTAL_PASSWORD,
        mustChangePassword: false,
        clientScope: clientId,
      },
    },
    HTTP_STATUS.CREATED,
  );
  return await signInAs(username, PORTAL_PASSWORD);
}

async function ask(clientId: string, label: string): Promise<CredentialRequest> {
  const { request } = await owner<{ request: CredentialRequest }>(
    `/api/clients/${clientId}/credential-requests`,
    {
      method: 'POST',
      json: { label, category: 'isp', message: 'The login you use at comcast.com' },
    },
    HTTP_STATUS.CREATED,
  );
  return request;
}

async function answer(id: string, expected: number = HTTP_STATUS.OK): Promise<unknown> {
  return await portal(
    `/api/credential-requests/${id}/submit`,
    { method: 'POST', json: { username: 'admin@acme', password: ANSWER, notes: NOTES } },
    expected,
  );
}

async function auditActions(): Promise<AuditEvent[]> {
  const { events } = await owner<AuditList>('/api/audit');
  return events;
}

/** The newest audit row of `action`, if there is one. */
async function latest(action: string): Promise<AuditEvent | undefined> {
  const events = await auditActions();
  return events.find((event) => event.action === action);
}

async function actionsLogged(): Promise<string[]> {
  const events = await auditActions();
  return events.map((event) => event.action);
}

beforeAll(async () => {
  ownerCookie = await login();
  owner = apiClient(ownerCookie);
  site = await createSite(owner, { client: 'Asks Co', property: 'HQ' });
  other = await createSite(owner, { client: 'Not Asked Co' });
  portalCookie = await addPortalAccount('asks-portal', site.client);
  portal = apiClient(portalCookie);
});

describe('credential requests: asking', () => {
  it('lets a manager ask, the portal read its own, and audits the asking', async () => {
    const request = await ask(site.client, 'ISP admin login');
    expect(request).toMatchObject({ state: 'open', clientId: site.client, vaultEntryId: null });
    const { requests } = await portal<{ requests: CredentialRequest[] }>(
      `/api/clients/${site.client}/credential-requests`,
    );
    expect(requests.map((each) => each.id)).toContain(request.id);
    const asked = await latest('credential_requested');
    expect(asked?.detail).toBe('ISP admin login (ISP portal)');
  });

  it('refuses a plain user, the portal, an API token, and a write without its origin', async () => {
    await addAccount(owner, 'asks-member', MEMBER_PASSWORD);
    const member = apiClient(await signInAs('asks-member', MEMBER_PASSWORD));
    const body = { label: 'DNS login', category: 'dns', message: '' };
    const refused = await member<{ error: string }>(
      `/api/clients/${site.client}/credential-requests`,
      { method: 'POST', json: body },
      HTTP_STATUS.FORBIDDEN,
    );
    expect(refused.error).toBe(API_ERROR.FORBIDDEN);
    await portal(
      `/api/clients/${site.client}/credential-requests`,
      { method: 'POST', json: body },
      HTTP_STATUS.FORBIDDEN,
    );
    const { secret } = await owner<ApiTokenCreated>(
      '/api/users/me/tokens',
      { method: 'POST', json: { name: 'asks script', scope: 'write', expiresInDays: 1 } },
      HTTP_STATUS.CREATED,
    );
    const viaToken = await call(`/api/clients/${site.client}/credential-requests`, {
      method: 'POST',
      bearer: secret,
      json: body,
    });
    expect(viaToken.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await errorCode(viaToken)).toBe(API_ERROR.TOKEN_NOT_ALLOWED);
    const crossSite = await call(`/api/clients/${site.client}/credential-requests`, {
      method: 'POST',
      cookie: ownerCookie,
      json: body,
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await errorCode(crossSite)).toBe(API_ERROR.CSRF);
  });

  it("answers the portal with a 404 for another client's requests", async () => {
    const foreign = await ask(other.client, 'Registrar login');
    await portal(`/api/clients/${other.client}/credential-requests`, {}, HTTP_STATUS.NOT_FOUND);
    await answer(foreign.id, HTTP_STATUS.NOT_FOUND);
    const row = await env.DB.prepare('SELECT state FROM credential_requests WHERE id = ?1')
      .bind(foreign.id)
      .first<{ state: string }>();
    expect(row?.state).toBe('open');
  });

  it('cancels an unanswered request, hides it from the portal, and refuses a second cancel', async () => {
    const request = await ask(site.client, 'Camera cloud login');
    await owner(`/api/credential-requests/${request.id}`, { method: 'DELETE' }, 204);
    const { requests: seen } = await portal<{ requests: CredentialRequest[] }>(
      `/api/clients/${site.client}/credential-requests`,
    );
    expect(seen.map((each) => each.id)).not.toContain(request.id);
    const { requests: staff } = await owner<{ requests: CredentialRequest[] }>(
      `/api/clients/${site.client}/credential-requests`,
    );
    expect(staff.find((each) => each.id === request.id)?.state).toBe('cancelled');
    await owner(
      `/api/credential-requests/${request.id}`,
      { method: 'DELETE' },
      HTTP_STATUS.CONFLICT,
    );
    await answer(request.id, HTTP_STATUS.CONFLICT);
  });
});

describe('credential requests: answering and deciding', () => {
  it('seals the answer into the vault awaiting review, once, and never sends it back', async () => {
    const request = await ask(site.client, 'Router admin');
    const reply = await answer(request.id);
    expect(JSON.stringify(reply)).not.toContain(ANSWER);
    expect(reply).toMatchObject({ request: { state: 'submitted' } });
    const row = await env.DB.prepare(
      'SELECT c.sealed, c.review FROM credential_requests r JOIN client_credentials c ON c.id = r.vault_entry_id WHERE r.id = ?1',
    )
      .bind(request.id)
      .first<{ sealed: string; review: string }>();
    expect(row?.review).toBe('submitted');
    expect(row?.sealed).not.toContain(ANSWER);
    expect(row?.sealed).not.toContain(NOTES);
    // A second answer files nothing more.
    await answer(request.id, HTTP_STATUS.CONFLICT);
    const filed = await env.DB.prepare(
      "SELECT count(*) AS n FROM client_credentials WHERE client_id = ?1 AND label = 'Router admin'",
    )
      .bind(site.client)
      .first<{ n: number }>();
    expect(filed?.n).toBe(1);
    const { requests } = await portal<{ requests: CredentialRequest[] }>(
      `/api/clients/${site.client}/credential-requests`,
    );
    expect(JSON.stringify(requests)).not.toContain(ANSWER);
    // The portal reaches neither the vault nor the entry it filed.
    await portal(`/api/clients/${site.client}/vault`, {}, HTTP_STATUS.FORBIDDEN);
    const submitted = await latest('credential_submitted');
    expect(submitted?.actorUsername).toBe('asks-portal');
    expect(submitted?.detail).not.toContain(ANSWER);
  });

  it('refuses staff answering in the client’s place and an empty password', async () => {
    const request = await ask(site.client, 'Wi-Fi controller');
    await owner(
      `/api/credential-requests/${request.id}/submit`,
      { method: 'POST', json: { username: 'x', password: 'y', notes: '' } },
      HTTP_STATUS.FORBIDDEN,
    );
    await portal(
      `/api/credential-requests/${request.id}/submit`,
      { method: 'POST', json: { username: 'x', password: '', notes: '' } },
      HTTP_STATUS.BAD_REQUEST,
    );
    const crossSite = await call(`/api/credential-requests/${request.id}/submit`, {
      method: 'POST',
      cookie: portalCookie,
      json: { username: 'x', password: 'y', notes: '' },
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await errorCode(crossSite)).toBe(API_ERROR.CSRF);
  });

  it('accepts an answer into an ordinary vault entry a manager can reveal', async () => {
    const request = await ask(site.client, 'Fiber ONT admin');
    await answer(request.id);
    const { entries: before } = await owner<VaultList>(`/api/clients/${site.client}/vault`);
    const pending = before.find((each) => each.label === 'Fiber ONT admin');
    expect(pending?.review).toBe('submitted');
    // Deciding is a manager's: a plain user and the portal are refused.
    const member = apiClient(await signInAs('asks-member', MEMBER_PASSWORD));
    await member(
      `/api/credential-requests/${request.id}/accept`,
      { method: 'POST' },
      HTTP_STATUS.FORBIDDEN,
    );
    await portal(
      `/api/credential-requests/${request.id}/accept`,
      { method: 'POST' },
      HTTP_STATUS.FORBIDDEN,
    );
    // A submitted entry cannot be deleted around the review.
    await owner(`/api/vault/${pending?.id ?? ''}`, { method: 'DELETE' }, HTTP_STATUS.CONFLICT);
    // Nor sent on by a one-time link before it is accepted.
    await owner(
      `/api/vault/${pending?.id ?? ''}/secret-links`,
      { method: 'POST', json: { label: '', expiresInDays: 1 } },
      HTTP_STATUS.CONFLICT,
    );

    const { request: accepted } = await owner<{ request: CredentialRequest }>(
      `/api/credential-requests/${request.id}/accept`,
      { method: 'POST' },
    );
    expect(accepted.state).toBe('accepted');
    const { entries: after } = await owner<VaultList>(`/api/clients/${site.client}/vault`);
    expect(after.find((each) => each.id === pending?.id)?.review).toBe('accepted');
    const reveal = await owner<VaultReveal>(`/api/vault/${pending?.id ?? ''}/reveal`);
    expect(reveal.secret.password).toBe(ANSWER);
    expect(reveal.secret.notes).toBe(NOTES);
    expect(reveal.entry.username).toBe('admin@acme');
    // An accepted request cannot be decided again.
    await owner(
      `/api/credential-requests/${request.id}/reject`,
      { method: 'POST' },
      HTTP_STATUS.CONFLICT,
    );
    expect(await actionsLogged()).toContain('credential_accepted');
    const history = await nodeHistory(owner, 'clients', site.client);
    expect(history.some((summary) => summary.includes('Fiber ONT admin'))).toBe(true);
  });

  it('rejects an answer by destroying its sealed entry', async () => {
    const request = await ask(site.client, 'Old NAS');
    await answer(request.id);
    const filed = await env.DB.prepare(
      'SELECT vault_entry_id FROM credential_requests WHERE id = ?1',
    )
      .bind(request.id)
      .first<{ vault_entry_id: string }>();
    const { request: rejected } = await owner<{ request: CredentialRequest }>(
      `/api/credential-requests/${request.id}/reject`,
      { method: 'POST' },
    );
    expect(rejected).toMatchObject({ state: 'rejected', vaultEntryId: null });
    const gone = await env.DB.prepare('SELECT id FROM client_credentials WHERE id = ?1')
      .bind(filed?.vault_entry_id ?? '')
      .first();
    expect(gone).toBeNull();
    const { requests } = await portal<{ requests: CredentialRequest[] }>(
      `/api/clients/${site.client}/credential-requests`,
    );
    expect(requests.find((each) => each.id === request.id)?.state).toBe('rejected');
    expect(await actionsLogged()).toContain('credential_rejected');
    // An open request has no answer to decide.
    const open = await ask(site.client, 'Doorbell cloud');
    await owner(
      `/api/credential-requests/${open.id}/reject`,
      { method: 'POST' },
      HTTP_STATUS.CONFLICT,
    );
  });

  it('answers 503 rather than storing an answer when the key is not set', async () => {
    const request = await ask(site.client, 'Keyless');
    // The key is checked before anything else, so no account is needed to reach it.
    const app = keylessApp((mounted) => {
      mounted.route('/api', credentialRequestRoutes);
    });
    const response = await app.request(
      `/api/credential-requests/${request.id}/submit`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'u', password: 'p', notes: '' }),
      },
      env,
    );
    expect(response.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    const row = await env.DB.prepare('SELECT state FROM credential_requests WHERE id = ?1')
      .bind(request.id)
      .first<{ state: string }>();
    expect(row?.state).toBe('open');
  });
});

describe('who asked, answered, and decided', () => {
  it('names each step’s account by its display name as it is now, and by username alone without one', async () => {
    await owner('/api/users/me', { method: 'PATCH', json: { displayName: 'Olive Owner' } });
    await portal('/api/users/me', { method: 'PATCH', json: { displayName: 'Ana at Asks Co' } });
    const steps = async (id: string): Promise<CredentialRequest | undefined> => {
      const { requests } = await owner<{ requests: CredentialRequest[] }>(
        `/api/clients/${site.client}/credential-requests`,
      );
      return requests.find((each) => each.id === id);
    };
    try {
      const request = await ask(site.client, 'Named steps login');
      expect(request).toMatchObject({
        requestedByDisplayName: 'Olive Owner',
        submittedByDisplayName: '',
        decidedByDisplayName: '',
      });
      await answer(request.id);
      await owner(`/api/credential-requests/${request.id}/accept`, { method: 'POST' });
      expect(await steps(request.id)).toMatchObject({
        requestedByDisplayName: 'Olive Owner',
        submittedByUsername: 'asks-portal',
        submittedByDisplayName: 'Ana at Asks Co',
        decidedByDisplayName: 'Olive Owner',
      });
      // Read as the accounts are now: a cleared name leaves the username alone.
      await owner('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
      expect(await steps(request.id)).toMatchObject({
        requestedByDisplayName: '',
        decidedByDisplayName: '',
        submittedByDisplayName: 'Ana at Asks Co',
      });
    } finally {
      await owner('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
      await portal('/api/users/me', { method: 'PATCH', json: { displayName: '' } });
    }
  });
});
