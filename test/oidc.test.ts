// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  HTTP_STATUS,
  LOGIN_MAX_FAILURES_PER_IP,
  MFA_COOKIE_NAME,
  OIDC_COOKIE_NAME,
  OIDC_FLOW_TTL_SECONDS,
  SESSION_COOKIE_NAME,
} from '../shared/constants.ts';
import { totpCode } from '../worker/auth/totp.ts';
import { base32Decode } from '../worker/crypto/base32.ts';
import { base64UrlDecode, base64UrlEncode } from '../worker/crypto/base64url.ts';
import { identityOwner } from '../worker/db/identities.ts';
import { addMembershipStatement } from '../worker/db/memberships.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { emailHolder, markEmailVerified } from '../worker/db/user-emails.ts';
import { billingWorker } from './billing/worker.ts';
import { TEST_OIDC_CLIENTS } from './fixtures.ts';
import { type ApiClient, apiClient, call, errorCode, login, signInAs } from './helpers.ts';
import {
  callback,
  codeFor,
  cookieFrom,
  identityWorker,
  type IdentityWorker,
  jsonOf,
  linkIn,
  startSignIn,
  type StartedSignIn,
  statusOf,
  tokenIn,
} from './identity.ts';
import { createTenant, setOrganizationColumns } from './tenancy.ts';
import type { ApiTokenCreated } from '../shared/schemas/api-token.ts';
import type { AuditEvent } from '../shared/schemas/audit.ts';
import type { IdentityList } from '../shared/schemas/identity.ts';
import type { MfaSetup } from '../shared/schemas/mfa.ts';
import type { Organization } from '../shared/schemas/organization.ts';
import type { User } from '../shared/schemas/user.ts';

// Google and Microsoft sign-in end to end: the real Worker, its start and
// callback routes, against the OIDC test double (test/oidc/fake-provider.ts),
// which signs real RS256 ID tokens. Each test starts a sign-in as the button
// would, then plays the provider's redirect back with a code that tells the
// double what to sign. Refused: no cookie, a forged cookie, a state that does
// not match, a replayed state, and an ID token with the wrong issuer, audience,
// or nonce, expired, or badly signed. Then who the person is: an account linked
// automatically only when the provider vouches for the address and the
// account's own is confirmed, linking and unlinking from Security, the second
// factor still asked after a provider sign-in unless the organization trusts
// the provider's, and a first sign-in that signs up.

const PASSWORD = 'oidc-account-phrase-2026';
const TENANT = '72f988bf-86f1-41af-91ab-2d7cd011db47';

let worker: IdentityWorker;
let owner: ApiClient;

beforeAll(async () => {
  worker = billingWorker();
  owner = apiClient(await login());
});

// Every request here comes from one address, and a refused callback counts
// as a failed sign-in from it; each test starts with the source's slate clean.
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM login_attempts').run();
});

/** The claims of a good Google ID token for a sign-in, with `overrides`. */
function google(started: StartedSignIn, overrides: Record<string, unknown> = {}) {
  const now = nowSeconds();
  return {
    iss: 'https://accounts.google.com',
    aud: TEST_OIDC_CLIENTS.google.clientId,
    azp: TEST_OIDC_CLIENTS.google.clientId,
    sub: `google-${crypto.randomUUID()}`,
    email: `${crypto.randomUUID().slice(0, 8)}@example.test`,
    email_verified: true,
    hd: 'example.test',
    name: 'Ana Ruiz',
    iat: now,
    exp: now + OIDC_FLOW_TTL_SECONDS,
    nonce: started.nonce,
    ...overrides,
  };
}

/** Play the provider's redirect back with a code for these claims. */
async function finish(
  started: StartedSignIn,
  claims: Record<string, unknown>,
  signer: 'published' | 'rogue' = 'published',
) {
  return await callback(
    worker,
    started.provider,
    {
      code: codeFor({ claims, signer, challenge: started.challenge }),
      state: started.state,
    },
    started.flowCookie,
  );
}

/** A default-organization account with an address, signed in by password. */
async function account(name: string, verified: boolean): Promise<{ user: User; cookie: string }> {
  const email = `${name}-${crypto.randomUUID().slice(0, 6)}@example.test`;
  const { user } = await owner<{ user: User }>(
    '/api/users',
    {
      method: 'POST',
      json: {
        username: `${name}-${crypto.randomUUID().slice(0, 6)}`,
        email,
        role: 'user',
        password: PASSWORD,
        mustChangePassword: false,
      },
    },
    HTTP_STATUS.CREATED,
  );
  if (verified) {
    await markEmailVerified(env.DB, user.id, email);
  }
  return { user, cookie: await signInAs(user.username, PASSWORD) };
}

/** The newest refusal of a provider sign-in in the default organization's log. */
async function lastRefusal(): Promise<string> {
  const { events } = await owner<{ events: AuditEvent[] }>(
    '/api/audit?action=provider_sign_in_refused',
  );
  return events[0]?.detail ?? '';
}

/** The providers linked to the account a session belongs to. */
async function providersOf(cookie: string): Promise<string[]> {
  const { identities } = await apiClient(cookie)<IdentityList>('/api/users/me/identities');
  return identities.map((identity) => identity.provider);
}

describe('the provider sign-in flow', () => {
  it('starts with PKCE S256, a state, and a nonce in a signed, Lax, ten-minute cookie', async () => {
    const response = await worker.call('/api/auth/oidc/google/start', {
      method: 'POST',
      json: { intent: 'signin' },
    });
    expect(response.status).toBe(HTTP_STATUS.OK);
    const { url } = await response.json<{ url: string }>();
    const query = new URL(url).searchParams;
    expect(url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?')).toBe(true);
    expect(query.get('code_challenge_method')).toBe('S256');
    expect(query.get('redirect_uri')).toBe('http://localhost/api/auth/oidc/google/callback');
    const cookie = response.headers
      .getSetCookie()
      .find((header) => header.startsWith(OIDC_COOKIE_NAME));
    const value = cookieFrom(response, OIDC_COOKIE_NAME) ?? '';
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain(`Max-Age=${String(OIDC_FLOW_TTL_SECONDS)}`);
    // The cookie carries the state and the nonce the URL does, signed.
    const [payload = ''] = value.split('.', 1);
    const flow = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as Record<
      string,
      unknown
    >;
    expect(flow['state']).toBe(query.get('state'));
    expect(flow['nonce']).toBe(query.get('nonce'));
  });

  it('refuses a start from another site, a provider that is not set up, and a link without a session', async () => {
    const crossSite = await worker.call('/api/auth/oidc/google/start', {
      method: 'POST',
      json: { intent: 'signin' },
      headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(HTTP_STATUS.FORBIDDEN);
    const unset = identityWorker({
      OIDC_MICROSOFT_CLIENT_ID: '',
      OIDC_MICROSOFT_CLIENT_SECRET: '',
    });
    const absent = await unset.call('/api/auth/oidc/microsoft/start', {
      method: 'POST',
      json: { intent: 'signin' },
    });
    expect(absent.status).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await errorCode(absent)).toBe(API_ERROR.PROVIDER_UNAVAILABLE);
    const status = await jsonOf<{ providers: string[] }>(unset.call('/api/auth/session'));
    expect(status.providers).toEqual(['google']);
    const link = await worker.call('/api/auth/oidc/google/start', {
      method: 'POST',
      json: { intent: 'link' },
    });
    expect(link.status).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('answers the callback, a cross-site GET, with a same-origin refresh page under the API’s CSP', async () => {
    const { user, cookie: _cookie } = await account('page', true);
    const started = await startSignIn(worker, 'google');
    const response = await worker.call(
      `/api/auth/oidc/google/callback?${new URLSearchParams({
        code: codeFor({
          claims: google(started, { email: user.email }),
          signer: 'published',
          challenge: started.challenge,
        }),
        state: started.state,
      }).toString()}`,
      {
        cookies: { [OIDC_COOKIE_NAME]: started.flowCookie },
        headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' },
      },
    );
    expect(response.status).toBe(HTTP_STATUS.OK);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    const page = await response.text();
    expect(page).toContain('<meta http-equiv="refresh" content="0;url=/">');
    expect(page).not.toContain('<script');
    const session = response.headers
      .getSetCookie()
      .find((header) => header.startsWith(`${SESSION_COOKIE_NAME}=`));
    expect(session).toContain('SameSite=Strict');
  });
});

describe('what the callback refuses', () => {
  it('refuses a callback without the pm_oidc cookie, with a forged one, or with a state it does not carry', async () => {
    const started = await startSignIn(worker, 'google');
    const claims = google(started);
    const code = codeFor({ claims, signer: 'published', challenge: started.challenge });
    const none = await callback(worker, 'google', { code, state: started.state }, '');
    expect(none).toMatchObject({
      onward: '/login?oidc=expired&provider=google',
      session: undefined,
    });
    expect(await lastRefusal()).toBe('Google: no sign-in cookie');
    // A cookie whose payload is rewritten keeps a signature that no longer matches it.
    const [payload = '', signature = ''] = started.flowCookie.split('.');
    const flow = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as Record<
      string,
      unknown
    >;
    const forgedPayload = base64UrlEncode(
      new TextEncoder().encode(JSON.stringify({ ...flow, state: 'chosen-by-attacker' })),
    );
    const forged = await callback(
      worker,
      'google',
      { code, state: 'chosen-by-attacker' },
      `${forgedPayload}.${signature}`,
    );
    expect(forged).toMatchObject({
      onward: '/login?oidc=expired&provider=google',
      session: undefined,
    });
    expect(await lastRefusal()).toBe('Google: the sign-in cookie did not verify');
    const mismatched = await callback(
      worker,
      'google',
      { code, state: 'another-state' },
      started.flowCookie,
    );
    expect(mismatched.session).toBeUndefined();
    expect(await lastRefusal()).toBe('Google: the state does not match the sign-in cookie');
  });

  it('refuses a replayed state: the same answer played twice signs in once', async () => {
    const { user } = await account('replay', true);
    const started = await startSignIn(worker, 'google');
    const claims = google(started, { email: user.email });
    const first = await finish(started, claims);
    expect(first.session).toBeDefined();
    expect(first.flowCleared).toBe(true);
    const again = await finish(started, claims);
    expect(again).toMatchObject({
      onward: '/login?oidc=expired&provider=google',
      session: undefined,
    });
    expect(await lastRefusal()).toBe('Google: the state was already used (a replay)');
  });

  it.each<[string, (started: StartedSignIn) => Record<string, unknown>, 'published' | 'rogue']>([
    ['issuer', (started) => google(started, { iss: 'https://accounts.evil.example' }), 'published'],
    [
      'audience',
      (started) => google(started, { aud: 'someone-elses-client', azp: undefined }),
      'published',
    ],
    ['nonce', (started) => google(started, { nonce: 'not-the-nonce' }), 'published'],
    [
      'expired',
      (started) => google(started, { exp: nowSeconds() - OIDC_FLOW_TTL_SECONDS }),
      'published',
    ],
    ['signature', (started) => google(started), 'rogue'],
  ])('refuses an ID token that fails its %s check', async (reason, claims, signer) => {
    const started = await startSignIn(worker, 'google');
    const result = await finish(started, claims(started), signer);
    expect(result).toMatchObject({
      onward: '/login?oidc=rejected&provider=google',
      session: undefined,
      challenge: undefined,
    });
    expect(await lastRefusal()).toBe(`Google: the ID token was refused: ${reason}`);
  });
  it('checks a Microsoft token’s issuer against its own tenant', async () => {
    const started = await startSignIn(worker, 'microsoft');
    const now = nowSeconds();
    const claims = {
      iss: 'https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0',
      aud: TEST_OIDC_CLIENTS.microsoft.clientId,
      tid: TENANT,
      oid: crypto.randomUUID(),
      sub: 'pairwise',
      iat: now,
      exp: now + OIDC_FLOW_TTL_SECONDS,
      nonce: started.nonce,
    };
    const result = await finish(started, claims);
    expect(result).toMatchObject({
      onward: '/login?oidc=rejected&provider=microsoft',
      session: undefined,
    });
    expect(await lastRefusal()).toBe('Microsoft: the ID token was refused: issuer');
  });

  it('locks a source out after as many refused callbacks as failed sign-ins', async () => {
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES_PER_IP; attempt += 1) {
      const started = await startSignIn(worker, 'google');
      await callback(worker, 'google', { code: 'x', state: 'wrong' }, started.flowCookie);
    }
    const started = await startSignIn(worker, 'google');
    const locked = await finish(started, google(started));
    expect(locked).toMatchObject({
      onward: '/login?oidc=too_many&provider=google',
      session: undefined,
    });
  });

  it('says a sign-in was canceled without counting it against the source', async () => {
    const started = await startSignIn(worker, 'google');
    const result = await callback(
      worker,
      'google',
      { error: 'access_denied', state: started.state },
      started.flowCookie,
    );
    expect(result.onward).toBe('/login?oidc=cancelled&provider=google');
  });
});

describe('who a provider sign-in names', () => {
  it('links automatically only when the provider vouches for the address and the account’s own is confirmed', async () => {
    // The account's address was never proven: a vouched sign-in must not take it.
    const unproven = await account('unproven', false);
    let started = await startSignIn(worker, 'google');
    const takeover = await finish(started, google(started, { email: unproven.user.email }));
    expect(takeover).toMatchObject({
      onward: '/login?oidc=link_first&provider=google',
      session: undefined,
    });
    expect(await providersOf(unproven.cookie)).toEqual([]);
    // A confirmed address the provider does not vouch for: not linked either.
    const proven = await account('proven', true);
    started = await startSignIn(worker, 'google');
    const unvouched = await finish(
      started,
      google(started, { email: proven.user.email, email_verified: false }),
    );
    expect(unvouched).toMatchObject({
      onward: '/login?oidc=link_first&provider=google',
      session: undefined,
    });
    expect(await providersOf(proven.cookie)).toEqual([]);
    // Verified, but at a mailbox Google does not run: not vouched for, so not linked.
    started = await startSignIn(worker, 'google');
    const elsewhere = await finish(
      started,
      google(started, { email: proven.user.email, hd: undefined }),
    );
    expect(elsewhere).toMatchObject({
      onward: '/login?oidc=link_first&provider=google',
      session: undefined,
    });
    expect(await providersOf(proven.cookie)).toEqual([]);
    // Both: linked, and signed in as that account.
    started = await startSignIn(worker, 'google');
    const subject = `google-${crypto.randomUUID()}`;
    const linked = await finish(
      started,
      google(started, { email: proven.user.email, sub: subject }),
    );
    expect(linked.onward).toBe('/');
    const me = await apiClient(linked.session ?? '')<{ user: User }>('/api/users/me');
    expect(me.user.id).toBe(proven.user.id);
    expect(await providersOf(proven.cookie)).toEqual(['google']);
    // The next sign-in finds the account by its subject, whatever address the token carries.
    started = await startSignIn(worker, 'google');
    const bySubject = await finish(
      started,
      google(started, { sub: subject, email: 'changed@example.test', email_verified: false }),
    );
    expect(bySubject.onward).toBe('/');
  });

  it('does not sign in by a second sign-in of a provider the account already has', async () => {
    const person = await account('second-google', true);
    let started = await startSignIn(worker, 'google');
    const first = await finish(started, google(started, { email: person.user.email }));
    expect(first.onward).toBe('/');
    // Another Google account with the same address: nothing links, nothing opens.
    started = await startSignIn(worker, 'google');
    const second = await finish(started, google(started, { email: person.user.email }));
    expect(second).toMatchObject({
      onward: '/login?oidc=already_linked&provider=google',
      session: undefined,
    });
  });

  it('links from Security and unlinks while another way in is left', async () => {
    const person = await account('linker', false);
    const subject = `google-${crypto.randomUUID()}`;
    let started = await startSignIn(worker, 'google', 'link', person.cookie);
    // The callback carries the Lax pm_oidc cookie only, as the provider's redirect does.
    const linked = await finish(started, google(started, { sub: subject, email_verified: false }));
    expect(linked.onward).toBe('/security?oidc=linked&provider=google');
    expect(linked.session).toBeUndefined();
    expect(await providersOf(person.cookie)).toEqual(['google']);
    // The same Google account cannot be linked to a second account.
    const other = await account('second', false);
    started = await startSignIn(worker, 'google', 'link', other.cookie);
    const elsewhere = await finish(started, google(started, { sub: subject }));
    expect(elsewhere.onward).toBe('/security?oidc=linked_elsewhere&provider=google');
    // A password is another way in, so the link can go.
    const me = apiClient(person.cookie);
    await me('/api/users/me/identities/google', { method: 'DELETE' }, HTTP_STATUS.NO_CONTENT);
    expect(await providersOf(person.cookie)).toEqual([]);
    await me('/api/users/me/identities/google', { method: 'DELETE' }, HTTP_STATUS.NOT_FOUND);
  });

  it('refuses to unlink the only way in, and signs up a first-time person when sign-up is open', async () => {
    const started = await startSignIn(worker, 'google');
    const email = `newcomer-${crypto.randomUUID().slice(0, 6)}@example.test`;
    const signedUp = await finish(started, google(started, { email, name: 'Nia Okafor' }));
    expect(signedUp.onward).toBe('/');
    const newcomer = apiClient(signedUp.session ?? '');
    const { organization } = await newcomer<{ organization: Organization }>('/api/organization');
    expect(organization).toMatchObject({ name: 'Nia Okafor’s organization', tier: 'pro' });
    expect(organization.trialEndsAt).not.toBeNull();
    const { templates } = await newcomer<{ templates: { key: string }[] }>(
      '/api/checklist-templates',
    );
    expect(templates.map((template) => template.key)).toEqual([
      'commissioning',
      'handover',
      'annual_service',
    ]);
    const list = await newcomer<IdentityList>('/api/users/me/identities');
    expect(list).toMatchObject({ password: false });
    const refused = await call('/api/users/me/identities/google', {
      method: 'DELETE',
      cookie: signedUp.session ?? '',
    });
    expect(refused.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await refused.text()).toContain('only way to sign in');
    // The address the provider vouched for is the account's, confirmed.
    const status = await newcomer<{ email: string; emailVerified: boolean }>('/api/auth/session');
    expect(status).toMatchObject({ email, emailVerified: true });
  });

  it('signs a first-time person up on the Free plan when the sign-up page chose it', async () => {
    const started = await startSignIn(worker, 'google', 'signin', '', 'free');
    const email = `free-${crypto.randomUUID().slice(0, 6)}@example.test`;
    const signedUp = await finish(started, google(started, { email, name: 'Ola Free' }));
    expect(signedUp.onward).toBe('/');
    const { organization } = await apiClient(signedUp.session ?? '')<{
      organization: Organization;
    }>('/api/organization');
    expect(organization).toMatchObject({ tier: 'free', trialEndsAt: null });
  });

  it('never makes an address the provider does not vouch for the new account’s own', async () => {
    const email = `victim-${crypto.randomUUID().slice(0, 6)}@example.test`;
    const started = await startSignIn(worker, 'google');
    const signedUp = await finish(started, google(started, { email, email_verified: false }));
    expect(signedUp.onward).toBe('/');
    const newcomer = apiClient(signedUp.session ?? '');
    expect(await newcomer('/api/auth/session')).toMatchObject({ email: '', emailVerified: false });
    // The link keeps it for show; nobody holds the address, so its owner can sign up with it.
    const { identities } = await newcomer<IdentityList>('/api/users/me/identities');
    expect(identities.map((identity) => identity.email)).toEqual([email]);
    expect(await emailHolder(env.DB, email)).toBeNull();
    // With no password and no address yet, one is added as it is; once it is
    // confirmed, a session alone no longer moves it.
    const save = async (address: string) =>
      await call('/api/users/me', {
        method: 'PATCH',
        cookie: signedUp.session ?? '',
        json: { email: address },
      });
    const own = `own-${crypto.randomUUID().slice(0, 6)}@example.test`;
    const added = await save(own);
    expect(added.status).toBe(HTTP_STATUS.OK);
    const { user } = await added.json<{ user: User }>();
    await markEmailVerified(env.DB, user.id, own);
    const moved = await save(email);
    expect(moved.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await moved.text()).toContain('Forgot password');
  });

  it('puts a first-time person on no plan where billing is not set up, whatever the page chose', async () => {
    const unbilled = identityWorker();
    for (const plan of ['trial', 'free'] as const) {
      const started = await startSignIn(unbilled, 'google', 'signin', '', plan);
      const signedUp = await callback(
        unbilled,
        'google',
        {
          code: codeFor({
            claims: google(started),
            signer: 'published',
            challenge: started.challenge,
          }),
          state: started.state,
        },
        started.flowCookie,
      );
      const { organization } = await apiClient(signedUp.session ?? '')<{
        organization: Organization;
      }>('/api/organization');
      expect(organization).toMatchObject({ tier: null, trialEndsAt: null });
    }
  });

  it('refuses a first-time person when sign-up is off', async () => {
    const closed = identityWorker({ SELF_SIGNUP: 'off' });
    const started = await startSignIn(closed, 'google');
    const result = await callback(
      closed,
      'google',
      {
        code: codeFor({
          claims: google(started),
          signer: 'published',
          challenge: started.challenge,
        }),
        state: started.state,
      },
      started.flowCookie,
    );
    expect(result).toMatchObject({
      onward: '/login?oidc=no_account&provider=google',
      session: undefined,
    });
  });

  it('still asks for the second factor after a provider sign-in, unless the organization trusts the provider’s', async () => {
    const person = await account('factor', true);
    const me = apiClient(person.cookie);
    const { secret } = await me<MfaSetup>('/api/users/me/mfa/setup', { method: 'POST' });
    const key = base32Decode(secret);
    await me('/api/users/me/mfa/enable', {
      method: 'POST',
      json: { code: await totpCode(key, nowSeconds(), -1) },
    });
    const subject = `google-${crypto.randomUUID()}`;
    let started = await startSignIn(worker, 'google');
    const challenged = await finish(
      started,
      google(started, { email: person.user.email, sub: subject }),
    );
    expect(challenged).toMatchObject({ onward: '/login?step=code', session: undefined });
    expect(challenged.challenge).toBeDefined();
    const codeStep = await worker.call('/api/auth/login/mfa', {
      method: 'POST',
      json: { code: await totpCode(key, nowSeconds(), 1) },
      cookies: { [MFA_COOKIE_NAME]: challenged.challenge ?? '' },
    });
    expect(codeStep.status).toBe(HTTP_STATUS.NO_CONTENT);
    // The organization's owner turns the trust on (audited): the code is no
    // longer asked.
    await owner('/api/organization/sign-in', { method: 'PUT', json: { trustProviderMfa: true } });
    started = await startSignIn(worker, 'google');
    const trusted = await finish(started, google(started, { sub: subject }));
    expect(trusted.onward).toBe('/');
    expect(trusted.session).toBeDefined();
    const { events } = await owner<{ events: AuditEvent[] }>(
      '/api/audit?action=organization_sign_in_updated',
    );
    expect(events[0]?.detail).toContain('accepted without this app’s second factor');
    // Another organization the person belongs to has not turned it on: one
    // organization cannot waive the code for a session that reaches the others.
    const strict = await createTenant(`strict-${crypto.randomUUID().slice(0, 6)}`, PASSWORD);
    await addMembershipStatement(env.DB, {
      organizationId: strict.organizationId,
      userId: person.user.id,
      role: 'user',
      clientScope: null,
      invitedBy: null,
    }).run();
    started = await startSignIn(worker, 'google');
    const mixed = await finish(started, google(started, { sub: subject }));
    expect(mixed).toMatchObject({ onward: '/login?step=code', session: undefined });
    await setOrganizationColumns(strict.organizationId, { trust_provider_mfa: 1 });
    started = await startSignIn(worker, 'google');
    const allTrust = await finish(started, google(started, { sub: subject }));
    expect(allTrust.onward).toBe('/');
    await owner('/api/organization/sign-in', { method: 'PUT', json: { trustProviderMfa: false } });
    started = await startSignIn(worker, 'google');
    const askedAgain = await finish(started, google(started, { sub: subject }));
    expect(askedAgain).toMatchObject({ onward: '/login?step=code', session: undefined });
  });
});

async function linkGoogle(cookie: string, subject: string): Promise<void> {
  const started = await startSignIn(worker, 'google', 'link', cookie);
  const linked = await finish(started, google(started, { sub: subject }));
  expect(linked.onward).toBe('/security?oidc=linked&provider=google');
}

async function tokenOf(cookie: string): Promise<string> {
  const { secret } = await apiClient(cookie)<ApiTokenCreated>(
    '/api/users/me/tokens',
    { method: 'POST', json: { name: 'made early', scope: 'read' } },
    HTTP_STATUS.CREATED,
  );
  return secret;
}

async function tokenStatus(secret: string): Promise<number> {
  return await statusOf(call('/api/clients', { bearer: secret }));
}

/** Ask for a reset link and give back its token, as the mailbox's owner reads it. */
async function resetTokenFor(email: string): Promise<string> {
  worker.mails.length = 0;
  const asked = await worker.call('/api/auth/reset/request', {
    method: 'POST',
    json: { username: email },
  });
  expect(asked.status).toBe(HTTP_STATUS.NO_CONTENT);
  return tokenIn(linkIn(worker.mails[0]));
}

async function reset(token: string, password: string): Promise<number> {
  return await statusOf(
    worker.call('/api/auth/reset', { method: 'POST', json: { token, password } }),
  );
}

/** An account whose address nobody has proven, with a Google sign-in linked and an API token made. */
async function claimed(name: string) {
  const person = await account(name, false);
  const subject = `google-${crypto.randomUUID()}`;
  await linkGoogle(person.cookie, subject);
  return { ...person, subject, secret: await tokenOf(person.cookie) };
}

describe('the first proof of an address', () => {
  it('by a reset link takes off the sign-ins and tokens made before it, once', async () => {
    const taken = await claimed('prehijack');
    expect(await tokenStatus(taken.secret)).toBe(HTTP_STATUS.OK);
    const next = 'the-real-owner-phrase-1';
    expect(await reset(await resetTokenFor(taken.user.email), next)).toBe(HTTP_STATUS.NO_CONTENT);
    // Whoever linked their Google account to it signs in to it no more, nor does the token.
    expect(await identityOwner(env.DB, 'google', taken.subject)).toBeNull();
    const started = await startSignIn(worker, 'google');
    const back = await finish(started, google(started, { sub: taken.subject }));
    const intruder = await apiClient(back.session ?? '')<{ user: User }>('/api/users/me');
    expect(intruder.user.id).not.toBe(taken.user.id);
    expect(await tokenStatus(taken.secret)).toBe(HTTP_STATUS.UNAUTHORIZED);
    const cookie = await signInAs(taken.user.username, next);
    expect(await apiClient(cookie)('/api/auth/session')).toMatchObject({ emailVerified: true });
    const { events } = await owner<{ events: AuditEvent[] }>('/api/audit?action=password_reset');
    expect(events[0]?.detail).toBe('unlinked 1 provider sign-in; revoked 1 API token');
    // The address is proven now, so what its owner links from here on stays through a reset.
    const subject = `google-${crypto.randomUUID()}`;
    await linkGoogle(cookie, subject);
    const again = await resetTokenFor(taken.user.email);
    expect(await reset(again, 'the-real-owner-phrase-2')).toBe(HTTP_STATUS.NO_CONTENT);
    expect(await identityOwner(env.DB, 'google', subject)).toBe(taken.user.id);
  });

  it('by a confirmation link does the same, and leaves the session that asked for it', async () => {
    const taken = await claimed('confirmed-late');
    worker.mails.length = 0;
    const asked = await worker.call('/api/users/me/email/verification', {
      method: 'POST',
      cookies: { [SESSION_COOKIE_NAME]: taken.cookie },
    });
    expect(asked.status).toBe(HTTP_STATUS.NO_CONTENT);
    expect(worker.mails[0]?.text).toContain('are taken off the account');
    const token = tokenIn(linkIn(worker.mails[0]));
    const verified = await worker.call('/api/auth/verify', { method: 'POST', json: { token } });
    expect(verified.status).toBe(HTTP_STATUS.OK);
    expect(await providersOf(taken.cookie)).toEqual([]);
    expect(await tokenStatus(taken.secret)).toBe(HTTP_STATUS.UNAUTHORIZED);
  });

  it('is never made by a reset link mailed to an address the account has left', async () => {
    const mover = await account('address-mover', false);
    const token = await resetTokenFor(mover.user.email);
    const moved = await call('/api/users/me', {
      method: 'PATCH',
      cookie: mover.cookie,
      json: {
        email: `moved-${crypto.randomUUID().slice(0, 6)}@example.test`,
        currentPassword: PASSWORD,
      },
    });
    expect(moved.status).toBe(HTTP_STATUS.OK);
    expect(await reset(token, 'the-old-mailbox-phrase-1')).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await apiClient(mover.cookie)('/api/auth/session')).toMatchObject({
      emailVerified: false,
    });
  });
});
