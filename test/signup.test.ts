// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  API_ERROR,
  EMAIL_TOKEN_MAX_FAILURES_PER_IP,
  HTTP_STATUS,
  LOGIN_MAX_FAILURES_PER_ACCOUNT,
  MILLISECONDS_PER_SECOND,
  SESSION_COOKIE_NAME,
  SIGNUPS_PER_ADDRESS,
  TRIAL_SECONDS,
} from '../shared/constants.ts';
import { PLAN_FEATURES, type Organization } from '../shared/schemas/organization.ts';
import {
  createOrganization,
  discardOrganization,
  getOrganization,
} from '../worker/db/organizations.ts';
import { nowSeconds } from '../worker/db/time.ts';
import { markEmailVerified } from '../worker/db/user-emails.ts';
import { billingWorker } from './billing/worker.ts';
import { TEST_PASSWORD } from './fixtures.ts';
import { type ApiClient, apiClient, call, errorCode, login, signInAs } from './helpers.ts';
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
import type { User } from '../shared/schemas/user.ts';

// Self sign-up and the address a person signs in with through the real Worker,
// mail on and recorded: a sign-up makes only a link; the link makes the
// account, its organization on the trial tier, and the built-in procedures; an
// address that already has an account is answered the same way and told so by
// mail; sign-up is throttled, off unless SELF_SIGNUP is on, and needs mail.
// Then signing in by address or by username, one address per account, and
// confirming a new address.

const PASSWORD = 'signup-account-phrase-2026';
/** How long the test may take between the sign-up and reading its trial's end. */
const SLACK_SECONDS = 60;
/** The refusal a taken address gets (worker/routes/users.ts `assertEmailFree`). */
const TAKEN_ADDRESS = 'That address belongs to another account';

let worker: IdentityWorker;
let owner: ApiClient;

beforeAll(async () => {
  worker = billingWorker();
  owner = apiClient(await login());
});

beforeEach(async () => {
  await freshStart(worker);
});

async function signUp(target: IdentityWorker, email: string, organizationName = 'Harbor IT') {
  return await target.call('/api/auth/signup', {
    method: 'POST',
    json: { email, password: PASSWORD, organizationName, displayName: 'Ana Ruiz' },
  });
}

async function verify(target: IdentityWorker, token: string): Promise<Response> {
  return await target.call('/api/auth/verify', { method: 'POST', json: { token } });
}

/** Whether the sign-in page would offer to make an account. */
async function signupOffered(target: IdentityWorker): Promise<boolean> {
  const { signup } = await jsonOf<{ signup: boolean }>(target.call('/api/auth/session'));
  return signup;
}

/** Whether the address of the account a session belongs to is confirmed. */
async function verifiedOf(cookie: string): Promise<boolean> {
  const { emailVerified } = await apiClient(cookie)<{ emailVerified: boolean }>(
    '/api/auth/session',
  );
  return emailVerified;
}

/** What a refusal says: its code and its words (its request id is its own). */
async function said(response: Response): Promise<{ error: string; message: string }> {
  const { error, message } = await response.json<{ error: string; message: string }>();
  return { error, message };
}

async function signInByAddress(email: string): Promise<Response> {
  return await call('/api/auth/login', {
    method: 'POST',
    json: { username: email, password: PASSWORD },
  });
}

describe('self sign-up', () => {
  it('makes nothing but a link, and the link makes the account, its organization, and its trial', async () => {
    const email = freshAddress('ana');
    const asked = await signUp(worker, email.toUpperCase());
    expect(asked.status).toBe(HTTP_STATUS.NO_CONTENT);
    expect(await asked.text()).toBe('');
    // No account exists until the mailbox answers.
    expect(await statusOf(signInByAddress(email))).toBe(HTTP_STATUS.UNAUTHORIZED);
    const [mail] = worker.mails;
    expect(mail?.to).toBe(email);
    expect(mail?.subject).toContain('Harbor IT');
    expect(mail?.html).toContain('<h1');
    const token = tokenIn(linkIn(mail));
    const opened = await verify(worker, token);
    expect(opened.status).toBe(HTTP_STATUS.OK);
    expect(await opened.json()).toEqual({ verified: 'signup', email });
    // The link works once.
    expect(await statusOf(verify(worker, token))).toBe(HTTP_STATUS.BAD_REQUEST);
    // Signed in by the address, the person owns a new organization on the Pro
    // trial.
    const signedIn = await signInByAddress(email);
    expect(signedIn.status).toBe(HTTP_STATUS.NO_CONTENT);
    const person = apiClient(cookieFrom(signedIn, SESSION_COOKIE_NAME) ?? '');
    const { user } = await person<{ user: User }>('/api/users/me');
    expect(user).toMatchObject({ role: 'owner', email, displayName: 'Ana Ruiz' });
    const { organization } = await person<{ organization: Organization }>('/api/organization');
    expect(organization).toMatchObject({
      name: 'Harbor IT',
      tier: 'pro',
      seats: { used: 1, cap: 5 },
    });
    const trialEnds = Date.parse(organization.trialEndsAt ?? '') / MILLISECONDS_PER_SECOND;
    expect(trialEnds).toBeGreaterThan(nowSeconds() + TRIAL_SECONDS - SLACK_SECONDS);
    expect(trialEnds).toBeLessThanOrEqual(nowSeconds() + TRIAL_SECONDS);
    // The built-in procedures are the organization's own.
    const { templates } = await person<{ templates: { key: string; name: string }[] }>(
      '/api/checklist-templates',
    );
    expect(templates.map((template) => template.name)).toEqual([
      'Commissioning',
      'Handover',
      'Annual service',
    ]);
    const status = await person<{ emailVerified: boolean; organizationName: string }>(
      '/api/auth/session',
    );
    expect(status).toMatchObject({ emailVerified: true, organizationName: 'Harbor IT' });
    // None of it reaches the default organization.
    const { users } = await owner<{ users: User[] }>('/api/users');
    expect(users.some((member) => member.email === email)).toBe(false);
  });

  it('starts an organization on no plan, with every feature, where billing is not set up', async () => {
    // As a self-hoster has it: nothing to pay with, and with or without the tiers.
    for (const overrides of [{}, { PLAN_TIERS: undefined, PLAN_POLICY: undefined }]) {
      const unbilled = identityWorker(overrides);
      const email = freshAddress('self-hosted');
      await signUp(unbilled, email);
      expect(await statusOf(verify(unbilled, tokenIn(linkIn(unbilled.mails[0]))))).toBe(
        HTTP_STATUS.OK,
      );
      const signedIn = await signInByAddress(email);
      const cookies = {
        [SESSION_COOKIE_NAME]: cookieFrom(signedIn, SESSION_COOKIE_NAME) ?? '',
      };
      const { organization } = await jsonOf<{ organization: Organization }>(
        unbilled.call('/api/organization', { cookies }),
      );
      expect(organization).toMatchObject({
        tier: null,
        trialEndsAt: null,
        seats: { used: 1, cap: null },
        features: [...PLAN_FEATURES],
      });
      // A paid tier's feature, opened with no plan to buy it on.
      const token = await unbilled.call('/api/users/me/tokens', {
        method: 'POST',
        json: { name: 'unbilled', scope: 'read' },
        cookies,
      });
      expect(token.status).toBe(HTTP_STATUS.CREATED);
    }
  });

  it('answers an address that already has an account the same way, and tells only its mailbox', async () => {
    const email = freshAddress('taken');
    await signUp(worker, email);
    await verify(worker, tokenIn(linkIn(worker.mails[0])));
    worker.mails.length = 0;
    const newcomer = await signUp(worker, freshAddress('new'));
    const existing = await signUp(worker, email, 'Another org');
    expect(existing.status).toBe(newcomer.status);
    expect(await existing.text()).toBe('');
    const told = worker.mails.find((mail) => mail.to === email);
    expect(told?.subject).toContain('already have');
    expect(told?.text).not.toContain('token=');
    // Nothing was made for the second attempt.
    const organizations = await env.DB.prepare(
      "SELECT count(*) AS n FROM organizations WHERE name = 'Another org'",
    ).first<{ n: number }>();
    expect(organizations?.n).toBe(0);
  });

  it('takes away an organization made for a sign-up whose owner could not be made', async () => {
    const organization = await createOrganization(env.DB, {
      name: 'Lost race',
      slug: `lost-${crypto.randomUUID().slice(0, 8)}`,
    });
    await discardOrganization(env.DB, organization.id);
    expect(await getOrganization(env.DB, organization.id)).toBeNull();
    const left = await env.DB.prepare(
      'SELECT count(*) AS n FROM checklist_templates WHERE organization_id = ?1',
    )
      .bind(organization.id)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it('refuses a second account for an address claimed after the link was sent', async () => {
    const email = freshAddress('race');
    await signUp(worker, email, 'First');
    await signUp(worker, email, 'Second');
    const [first, second] = worker.mails;
    expect(await statusOf(verify(worker, tokenIn(linkIn(first))))).toBe(HTTP_STATUS.OK);
    const late = await verify(worker, tokenIn(linkIn(second)));
    expect(late.status).toBe(HTTP_STATUS.CONFLICT);
    const made = await env.DB.prepare(
      "SELECT count(*) AS n FROM organizations WHERE name = 'Second'",
    ).first<{ n: number }>();
    expect(made?.n).toBe(0);
  });

  it('is throttled per address like a reset request', async () => {
    const email = freshAddress('throttle');
    for (let attempt = 0; attempt < SIGNUPS_PER_ADDRESS; attempt += 1) {
      expect(await statusOf(signUp(worker, email))).toBe(HTTP_STATUS.NO_CONTENT);
    }
    const refused = await signUp(worker, email);
    expect(refused.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    expect(refused.headers.get('Retry-After')).not.toBeNull();
  });

  it('is off unless SELF_SIGNUP is on, needs mail, and refuses a weak password', async () => {
    const closed = identityWorker({ SELF_SIGNUP: 'off' });
    expect(await statusOf(signUp(closed, freshAddress('closed')))).toBe(HTTP_STATUS.NOT_FOUND);
    expect(await signupOffered(closed)).toBe(false);
    const mailless = identityWorker({ MAIL_FROM: '' });
    const noMail = await signUp(mailless, freshAddress('mailless'));
    expect(noMail.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
    expect(await errorCode(noMail)).toBe(API_ERROR.MAIL_UNAVAILABLE);
    expect(await signupOffered(worker)).toBe(true);
    // The main suite's Worker has it off, as a self-hosted install does.
    expect(await statusOf(call('/api/auth/signup', { method: 'POST', json: {} }))).toBe(
      HTTP_STATUS.NOT_FOUND,
    );
    const weak = await worker.call('/api/auth/signup', {
      method: 'POST',
      json: { email: freshAddress('weak'), password: 'password', organizationName: 'Weak' },
    });
    expect(weak.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(worker.mails).toEqual([]);
  });

  it('refuses a link that is wrong, and locks out a source that keeps guessing', async () => {
    for (let attempt = 0; attempt < EMAIL_TOKEN_MAX_FAILURES_PER_IP; attempt += 1) {
      expect(await statusOf(verify(worker, `guess-${String(attempt)}`))).toBe(
        HTTP_STATUS.BAD_REQUEST,
      );
    }
    expect(await statusOf(verify(worker, 'one-more-guess'))).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
  });
});

describe('the address an account signs in with', () => {
  it('signs in by address or by username, and answers an unknown one as a wrong password', async () => {
    const email = freshAddress('both');
    const username = `both-${crypto.randomUUID().slice(0, 6)}`;
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: {
          username,
          email: email.toUpperCase(),
          role: 'user',
          password: PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    await signInAs(username, PASSWORD);
    expect(await statusOf(signInByAddress(email))).toBe(HTTP_STATUS.NO_CONTENT);
    expect(await statusOf(signInByAddress(email.toUpperCase()))).toBe(HTTP_STATUS.NO_CONTENT);
    const unknown = await signInByAddress(freshAddress('nobody'));
    expect(unknown.status).toBe(HTTP_STATUS.UNAUTHORIZED);
    const wrong = await call('/api/auth/login', {
      method: 'POST',
      json: { username: email, password: 'not-the-password-2026' },
    });
    const answer = await said(wrong);
    expect(answer).toEqual(await said(unknown));
    expect(answer).toMatchObject({ error: API_ERROR.INVALID_CREDENTIALS });
  });

  it('counts failed sign-ins against the account, by address and by username alike', async () => {
    const email = freshAddress('guessed');
    const username = `guessed-${crypto.randomUUID().slice(0, 6)}`;
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: { username, email, role: 'user', password: PASSWORD, mustChangePassword: false },
      },
      HTTP_STATUS.CREATED,
    );
    const wrong = async (identifier: string) =>
      await statusOf(
        call('/api/auth/login', {
          method: 'POST',
          json: { username: identifier, password: 'not-the-password-2026' },
        }),
      );
    for (let attempt = 0; attempt < LOGIN_MAX_FAILURES_PER_ACCOUNT; attempt += 1) {
      expect(await wrong(attempt % 2 === 0 ? email : username.toUpperCase())).toBe(
        HTTP_STATUS.UNAUTHORIZED,
      );
    }
    // The right password is refused now, by either name.
    expect(await statusOf(signInByAddress(email))).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
    const byName = await call('/api/auth/login', {
      method: 'POST',
      json: { username, password: PASSWORD },
    });
    expect(byName.status).toBe(HTTP_STATUS.TOO_MANY_REQUESTS);
  });

  it('holds one account per address, in any case', async () => {
    const email = freshAddress('unique');
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: {
          username: `unique-${crypto.randomUUID().slice(0, 6)}`,
          email,
          role: 'user',
          password: PASSWORD,
          mustChangePassword: false,
        },
      },
      HTTP_STATUS.CREATED,
    );
    // Named for what it is, not the database's generic clash: the unique
    // index would refuse the row too, but as "That id already belongs to
    // something else", which tells a manager nothing.
    const copy = await call('/api/users', {
      method: 'POST',
      cookie: await login(),
      json: {
        username: `copy-${crypto.randomUUID().slice(0, 6)}`,
        email: email.toUpperCase(),
        role: 'user',
        password: PASSWORD,
        mustChangePassword: false,
      },
    });
    expect(copy.status).toBe(HTTP_STATUS.CONFLICT);
    const copyBody = await copy.json<{ message: string }>();
    expect(copyBody.message).toBe(TAKEN_ADDRESS);
    const taken = await call('/api/users/me', {
      method: 'PATCH',
      cookie: await login(),
      json: { email, currentPassword: TEST_PASSWORD },
    });
    expect(taken.status).toBe(HTTP_STATUS.CONFLICT);
    const takenBody = await taken.json<{ message: string }>();
    expect(takenBody.message).toBe(TAKEN_ADDRESS);
  });

  it('sends a new address a link that confirms it, and refuses one that is already confirmed', async () => {
    const username = `mover-${crypto.randomUUID().slice(0, 6)}`;
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: { username, email: '', role: 'user', password: PASSWORD, mustChangePassword: false },
      },
      HTTP_STATUS.CREATED,
    );
    const cookie = await signInAs(username, PASSWORD);
    const email = freshAddress('mover');
    const saved = await worker.call('/api/users/me', {
      method: 'PATCH',
      json: { email, currentPassword: PASSWORD },
      cookies: { [SESSION_COOKIE_NAME]: cookie },
    });
    expect(saved.status).toBe(HTTP_STATUS.OK);
    const [mail] = worker.mails;
    expect(mail?.to).toBe(email);
    expect(mail?.subject).toContain('Confirm your new');
    expect(await verifiedOf(cookie)).toBe(false);
    expect(await statusOf(verify(worker, tokenIn(linkIn(mail))))).toBe(HTTP_STATUS.OK);
    expect(await verifiedOf(cookie)).toBe(true);
    const again = await worker.call('/api/users/me/email/verification', {
      method: 'POST',
      cookies: { [SESSION_COOKIE_NAME]: cookie },
    });
    expect(again.status).toBe(HTTP_STATUS.BAD_REQUEST);
    // Without mail, asking for a link says so, as a reset does.
    const mailless = await call('/api/users/me/email/verification', { method: 'POST', cookie });
    expect(mailless.status).toBe(HTTP_STATUS.SERVICE_UNAVAILABLE);
  });

  it('needs the current password for a new address, and tells the address it replaces', async () => {
    const username = `changer-${crypto.randomUUID().slice(0, 6)}`;
    const old = freshAddress('changer-old');
    await owner(
      '/api/users',
      {
        method: 'POST',
        json: { username, email: old, role: 'user', password: PASSWORD, mustChangePassword: false },
      },
      HTTP_STATUS.CREATED,
    );
    const cookie = await signInAs(username, PASSWORD);
    const save = async (json: Record<string, unknown>) =>
      await worker.call('/api/users/me', {
        method: 'PATCH',
        json,
        cookies: { [SESSION_COOKIE_NAME]: cookie },
      });
    const next = freshAddress('changer-new');
    const bare = await save({ email: next });
    expect(bare.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await bare.text()).toContain('Enter your current password');
    const wrong = await save({ email: next, currentPassword: 'not-the-phrase' });
    expect(wrong.status).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(await wrong.text()).toContain('The current password is not right');
    // Taking the address off the account is a change of it too.
    expect(await statusOf(save({ email: '' }))).toBe(HTTP_STATUS.BAD_REQUEST);
    expect(worker.mails).toEqual([]);
    // The rest of the profile asks for nothing, with the address as it was.
    expect(await statusOf(save({ email: old.toUpperCase(), title: 'Installer' }))).toBe(
      HTTP_STATUS.OK,
    );
    expect(worker.mails).toEqual([]);
    const saved = await save({ email: next, currentPassword: PASSWORD });
    expect(saved.status).toBe(HTTP_STATUS.OK);
    const { user } = await saved.json<{ user: User }>();
    expect(user.email).toBe(next);
    expect(worker.mails.map((mail) => mail.to)).toEqual([next, old]);
    const told = worker.mails[1];
    expect(told?.subject).toContain('was changed');
    expect(told?.text).toContain(username);
    // It says where the account went to nobody who only has the old mailbox.
    expect(told?.text).not.toContain(next);
  });

  it('revokes the API tokens on a reset, and says so by mail', async () => {
    const username = `resetter-${crypto.randomUUID().slice(0, 6)}`;
    const email = freshAddress('resetter');
    const { user } = await owner<{ user: User }>(
      '/api/users',
      {
        method: 'POST',
        json: { username, email, role: 'user', password: PASSWORD, mustChangePassword: false },
      },
      HTTP_STATUS.CREATED,
    );
    // An address already proven: what follows is the reset's doing, not the first proof's.
    await markEmailVerified(env.DB, user.id, email);
    const api = apiClient(await signInAs(username, PASSWORD));
    const secrets: string[] = [];
    for (const name of ['one', 'two']) {
      const { secret } = await api<{ secret: string }>(
        '/api/users/me/tokens',
        { method: 'POST', json: { name, scope: 'read' } },
        HTTP_STATUS.CREATED,
      );
      secrets.push(secret);
    }
    await worker.call('/api/auth/reset/request', { method: 'POST', json: { username } });
    const [asked] = worker.mails;
    expect(asked?.text).toContain('revokes every API token');
    const done = await worker.call('/api/auth/reset', {
      method: 'POST',
      json: { token: tokenIn(linkIn(asked)), password: 'a-new-phrase-after-reset-1' },
    });
    expect(done.status).toBe(HTTP_STATUS.NO_CONTENT);
    for (const secret of secrets) {
      expect(await statusOf(call('/api/clients', { bearer: secret }))).toBe(
        HTTP_STATUS.UNAUTHORIZED,
      );
    }
    const told = worker.mails[1];
    expect(told?.to).toBe(email);
    expect(told?.subject).toContain('password was reset');
    expect(told?.text).toContain('2 API tokens were revoked');
  });
});
