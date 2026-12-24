// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  SESSION_COOKIE_NAME,
  TRIAL_SECONDS,
} from '../shared/constants.ts';
import { type Organization, PLAN_FEATURES } from '../shared/schemas/organization.ts';
import { isoAt, nowSeconds } from '../worker/db/time.ts';
import { apiClient, call, errorCode, login, signInAs } from './helpers.ts';
import {
  cookieFrom,
  freshAddress,
  freshStart,
  identityWorker,
  type IdentityWorker,
  jsonOf,
  linkIn,
  statusOf,
  tokenIn,
} from './identity.ts';
import { createTenant, type Tenant } from './tenancy.ts';
import type { Invitation, InvitationPreview } from '../shared/schemas/invitation.ts';
import type { User } from '../shared/schemas/user.ts';

// Invitations by email through the real Worker with mail on and recorded: a
// manager invites an address with a role and a client scope; the link joins the
// organization, making the account when the address has none and confirming the
// address either way; an existing account accepts signed in as itself; a resend
// replaces the link and a revoke closes it; and staff seats are counted at the
// invitation and again at acceptance, portal sign-ins free, against the tier's
// cap from configuration.

const PASSWORD = 'an invited phrase 2026';

let worker: IdentityWorker;
let ownerCookie = '';

beforeAll(async () => {
  worker = identityWorker();
  ownerCookie = await login();
});

beforeEach(async () => {
  await freshStart(worker);
});

/** A call to the identity Worker as the holder of a session cookie. */
async function as(cookie: string, path: string, method = 'GET', json?: unknown): Promise<Response> {
  return await worker.call(path, {
    method,
    ...(json === undefined ? {} : { json }),
    cookies: { [SESSION_COOKIE_NAME]: cookie },
  });
}

async function invite(cookie: string, input: Record<string, unknown>): Promise<Response> {
  return await as(cookie, '/api/invitations', 'POST', input);
}

async function invited(cookie: string, input: Record<string, unknown>): Promise<string> {
  const response = await invite(cookie, input);
  expect(response.status).toBe(HTTP_STATUS.CREATED);
  return tokenIn(linkIn(worker.mails.at(-1)));
}

/** The organization's open invitations, as its manager lists them. */
async function invitationsOf(cookie: string): Promise<Invitation[]> {
  const { invitations } = await jsonOf<{ invitations: Invitation[] }>(
    as(cookie, '/api/invitations'),
  );
  return invitations;
}

async function lookup(token: string, cookie = ''): Promise<Response> {
  return await worker.call('/api/auth/invitations/lookup', {
    method: 'POST',
    json: { token },
    cookies: { [SESSION_COOKIE_NAME]: cookie },
  });
}

async function accept(
  token: string,
  extra: Record<string, unknown> = {},
  cookie = '',
): Promise<Response> {
  return await worker.call('/api/auth/invitations/accept', {
    method: 'POST',
    json: { token, ...extra },
    cookies: { [SESSION_COOKIE_NAME]: cookie },
  });
}

describe('inviting by email', () => {
  it('mails a link that makes the account, with the role, its address confirmed', async () => {
    const email = freshAddress('newcomer');
    const token = await invited(ownerCookie, { email, role: 'user' });
    const [mail] = worker.mails;
    expect(mail?.to).toBe(email);
    expect(mail?.subject).toContain('invited you to Default organization');
    expect(mail?.html).toContain('Accept the invitation to Default organization');
    const list = await invitationsOf(ownerCookie);
    expect(list.find((entry) => entry.email === email)?.state).toBe('open');
    const preview = await jsonOf<InvitationPreview>(lookup(token));
    expect(preview).toMatchObject({
      organizationName: 'Default organization',
      email,
      role: 'user',
      accountExists: false,
      signedInAsInvitee: false,
    });
    // A new account needs a password.
    expect(await statusOf(accept(token))).toBe(HTTP_STATUS.BAD_REQUEST);
    const accepted = await accept(token, { password: PASSWORD, displayName: 'Nia Okafor' });
    expect(accepted.status).toBe(HTTP_STATUS.NO_CONTENT);
    const session = cookieFrom(accepted, SESSION_COOKIE_NAME) ?? '';
    const status = await apiClient(session)<{
      role: string;
      emailVerified: boolean;
      email: string;
    }>('/api/auth/session');
    expect(status).toMatchObject({ role: 'user', emailVerified: true, email });
    // The link is spent, and the invitation leaves the list.
    expect(await statusOf(accept(token, { password: PASSWORD }))).toBe(HTTP_STATUS.BAD_REQUEST);
    const after = await invitationsOf(ownerCookie);
    expect(after.some((entry) => entry.email === email)).toBe(false);
  });

  it('lets an existing account accept only signed in as itself, and lands it in the organization', async () => {
    const tenant: Tenant = await createTenant(`host-${crypto.randomUUID().slice(0, 6)}`, PASSWORD);
    const email = freshAddress('existing');
    const { user } = await apiClient(ownerCookie)<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: `existing-${crypto.randomUUID().slice(0, 6)}`,
          email,
          role: 'user',
          password: PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    const token = await invited(tenant.cookie, { email, role: 'admin' });
    const before = await jsonOf<InvitationPreview>(lookup(token));
    expect(before.accountExists).toBe(true);
    // Not signed in, or signed in as someone else: refused.
    expect(await statusOf(accept(token))).toBe(HTTP_STATUS.FORBIDDEN);
    expect(await statusOf(accept(token, {}, ownerCookie))).toBe(HTTP_STATUS.FORBIDDEN);
    const cookie = await signInAs(user.username, PASSWORD);
    const signedIn = await jsonOf<InvitationPreview>(lookup(token, cookie));
    expect(signedIn.signedInAsInvitee).toBe(true);
    expect(await statusOf(accept(token, {}, cookie))).toBe(HTTP_STATUS.NO_CONTENT);
    const status = await apiClient(cookie)<{
      organizationId: string;
      role: string;
      organizations: unknown[];
    }>('/api/auth/session');
    expect(status).toMatchObject({ organizationId: tenant.organizationId, role: 'admin' });
    expect(status.organizations).toHaveLength(2);
  });

  it('limits a client’s invitation to the client, and makes a portal sign-in of it', async () => {
    const owner = apiClient(ownerCookie);
    const { client } = await owner<{ client: { id: string } }>(
      '/api/clients',
      { method: 'POST', json: { name: 'Invited Client Co' } },
      HTTP_STATUS.CREATED,
    );
    const email = freshAddress('portal');
    expect(await statusOf(invite(ownerCookie, { email, role: 'client' }))).toBe(
      HTTP_STATUS.BAD_REQUEST,
    );
    const token = await invited(ownerCookie, { email, role: 'client', clientScope: client.id });
    const accepted = await accept(token, { password: PASSWORD });
    const status = await apiClient(cookieFrom(accepted, SESSION_COOKIE_NAME) ?? '')<{
      role: string;
      clientScope: string | null;
    }>('/api/auth/session');
    expect(status).toEqual(expect.objectContaining({ role: 'client', clientScope: client.id }));
  });

  it('sends again with a fresh link, revokes, and refuses an address already invited or already in', async () => {
    const email = freshAddress('again');
    const first = await invited(ownerCookie, { email, role: 'user' });
    const duplicate = await invite(ownerCookie, { email, role: 'user' });
    expect(duplicate.status).toBe(HTTP_STATUS.CONFLICT);
    const invitations = await invitationsOf(ownerCookie);
    const id = invitations.find((entry) => entry.email === email)?.id ?? '';
    expect(await statusOf(as(ownerCookie, `/api/invitations/${id}/resend`, 'POST'))).toBe(
      HTTP_STATUS.OK,
    );
    const second = tokenIn(linkIn(worker.mails.at(-1)));
    expect(second).not.toBe(first);
    expect(await statusOf(lookup(first))).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await statusOf(lookup(second))).toBe(HTTP_STATUS.OK);
    expect(await statusOf(as(ownerCookie, `/api/invitations/${id}`, 'DELETE'))).toBe(
      HTTP_STATUS.NO_CONTENT,
    );
    expect(await statusOf(lookup(second))).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await statusOf(as(ownerCookie, `/api/invitations/${id}`, 'DELETE'))).toBe(
      HTTP_STATUS.NOT_FOUND,
    );
    // A member's address is already in the organization.
    const inside = freshAddress('inside');
    await apiClient(ownerCookie)(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: `inside-${crypto.randomUUID().slice(0, 6)}`,
          email: inside,
          role: 'user',
          password: PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    expect(await statusOf(invite(ownerCookie, { email: inside, role: 'user' }))).toBe(
      HTTP_STATUS.CONFLICT,
    );
  });

  it('is for managers, and needs mail as a reset does', async () => {
    const username = `plain-${crypto.randomUUID().slice(0, 6)}`;
    await apiClient(ownerCookie)(
      '/api/users',
      {
        method: 'POST',
        json: { username, email: '', role: 'user', password: PASSWORD, mustChangePassword: false },
      },
      HTTP_STATUS.CREATED,
    );
    const plain = await signInAs(username, PASSWORD);
    expect(await statusOf(invite(plain, { email: freshAddress('x'), role: 'user' }))).toBe(
      HTTP_STATUS.FORBIDDEN,
    );
    expect(await statusOf(as(plain, '/api/invitations'))).toBe(HTTP_STATUS.FORBIDDEN);
    const mailless = await call('/api/invitations', {
      method: 'POST',
      cookie: ownerCookie,
      json: { email: freshAddress('x'), role: 'user' },
    });
    expect(mailless.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await errorCode(mailless)).toBe(API_ERROR.MAIL_UNAVAILABLE);
  });
});

describe('staff seats', () => {
  it('counts members and open staff invitations against the trial’s cap, and not a portal sign-in', async () => {
    const tenant = await createTenant(`trial-${crypto.randomUUID().slice(0, 6)}`, PASSWORD, {
      tier: 'pro',
      trialEndsAt: isoAt(nowSeconds() + TRIAL_SECONDS),
    });
    const seats = async () => {
      const { organization } = await jsonOf<{ organization: Organization }>(
        as(tenant.cookie, '/api/organization'),
      );
      return organization.seats;
    };
    // The Pro trial's cap is PLAN_TIERS' (wrangler.jsonc): five, the owner one of them.
    expect(await seats()).toEqual({ used: 1, cap: 5, max: 5, field: { used: 0, cap: 5, max: 5 } });
    const tokens: string[] = [];
    for (let seat = 2; seat <= 5; seat += 1) {
      tokens.push(
        await invited(tenant.cookie, { email: freshAddress(`seat${String(seat)}`), role: 'user' }),
      );
    }
    expect(await seats()).toEqual({ used: 5, cap: 5, max: 5, field: { used: 0, cap: 5, max: 5 } });
    const full = await invite(tenant.cookie, { email: freshAddress('sixth'), role: 'user' });
    expect(full.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    expect(await errorCode(full)).toBe(API_ERROR.SEAT_LIMIT);
    // Adding the account directly is held to the same cap.
    const direct = await as(tenant.cookie, '/api/users', 'POST', {
      username: `direct-${crypto.randomUUID().slice(0, 6)}`,
      email: '',
      role: 'user',
      password: PASSWORD,
      mustChangePassword: false,
    });
    expect(direct.status).toBe(HTTP_STATUS.PAYMENT_REQUIRED);
    // A client's portal sign-in takes no seat.
    const { client } = await jsonOf<{ client: { id: string } }>(
      as(tenant.cookie, '/api/clients', 'POST', { name: 'Seatless Co' }),
    );
    const portal = await invite(tenant.cookie, {
      email: freshAddress('portal'),
      role: 'client',
      clientScope: client.id,
    });
    expect(portal.status).toBe(HTTP_STATUS.CREATED);
    // An invitation already holding its seat is accepted at a full
    // organization.
    expect(await statusOf(accept(tokens[0] ?? '', { password: PASSWORD }))).toBe(
      HTTP_STATUS.NO_CONTENT,
    );
    expect(await seats()).toEqual({ used: 5, cap: 5, max: 5, field: { used: 0, cap: 5, max: 5 } });
  });

  it('leaves the installation’s own organization without a cap', async () => {
    const { organization } = await apiClient(ownerCookie)<{ organization: Organization }>(
      '/api/organization',
    );
    expect(organization).toMatchObject({
      id: DEFAULT_ORGANIZATION_ID,
      tier: null,
      trialEndsAt: null,
    });
    expect(organization.seats).toMatchObject({ cap: null, max: null });
    expect(organization.features).toEqual([...PLAN_FEATURES]);
  });
});
