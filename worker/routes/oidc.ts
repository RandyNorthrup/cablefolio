// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import { API_ERROR, HTTP_STATUS, OIDC_COOKIE_NAME } from '../../shared/constants.ts';
import { isRtlLocale } from '../../shared/i18n/core.ts';
import {
  OIDC_PROVIDER_LABELS,
  type OidcOutcome,
  type OidcProvider,
  oidcProviderSchema,
  oidcStartSchema,
  type IdentityList,
} from '../../shared/schemas/identity.ts';
import { ensureOwner } from '../auth/first-owner.ts';
import {
  clearFlowCookie,
  createFlowToken,
  flowCookie,
  verifyFlowToken,
} from '../auth/oidc-flow.ts';
import {
  authorizationUrl,
  exchangeCode,
  OidcRejection,
  pkceChallenge,
  PROVIDER_DEFINITIONS,
  providerKeys,
  randomValue,
  verifyIdToken,
  type VerifiedIdentity,
} from '../auth/oidc.ts';
import { readCookie } from '../auth/signed-token.ts';
import { identityOwner, linkIdentity, listIdentities, unlinkIdentity } from '../db/identities.ts';
import { checkProviderSignInAllowed, recordAttempt } from '../db/login-attempts.ts';
import { listMemberships } from '../db/memberships.ts';
import { consumeState } from '../db/oidc-states.ts';
import {
  availableSlug,
  createOrganization,
  discardOrganization,
  getOrganization,
} from '../db/organizations.ts';
import { getSession, isSessionLive } from '../db/sessions.ts';
import { nowSeconds } from '../db/time.ts';
import { emailHolder } from '../db/user-emails.ts';
import {
  type AccountRecord,
  availableUsername,
  createUser,
  getAccount,
  hasPassword,
  NO_PASSWORD,
  type UserRecord,
} from '../db/users.ts';
import { AppError, invalid, notFound } from '../http/errors.ts';
import { isSecureRequest, resolveSession } from '../http/middleware.ts';
import { requestOrigin } from '../http/origin.ts';
import { featuresOf } from '../http/plan.ts';
import { parseJsonBody } from '../http/validate.ts';
import { tWorker } from '../i18n.ts';
import { escapeHtml } from '../report/escape.ts';
import { audit, auditAs } from './audit.ts';
import { challengeSecondFactor, openSession } from './auth.ts';
import { signInOrganization } from './sign-in-attempts.ts';
import { startingPlan } from './signup.ts';
import type { SignupPlan } from '../../shared/schemas/organization.ts';
import type { AppEnv } from '../app-env.ts';
import type { OidcFlowPayload } from '../auth/oidc-flow.ts';
import type { OidcClient } from '../env.ts';
import type { Context } from 'hono';

// Google and Microsoft sign-in:
//   POST   /api/auth/oidc/:provider/start      the provider's sign-in page, and the pm_oidc cookie
//   GET    /api/auth/oidc/:provider/callback   where the provider sends the browser back
//   GET    /api/users/me/identities            the account's linked sign-ins
//   DELETE /api/users/me/identities/:provider  unlink one, while another way in is left
//
// The start is a same-origin POST (CSRF-checked) that answers the URL to go
// to, so no other site can begin a sign-in or a link in someone's browser;
// the SPA then navigates there. The callback is a GET in the public auth
// block, which the CSRF check passes as a safe method: it is a cross-site
// navigation by design, and what makes it safe is the signed `pm_oidc` cookie
// whose `state` it must match, used once (worker/db/oidc-states.ts), with
// the PKCE verifier only that cookie holds. It answers a small same-origin
// page that moves on with `<meta http-equiv="refresh">` — no script, so the
// API's CSP is unchanged — because the Strict session cookie it sets is not
// sent on the provider's redirect chain but is on that second navigation.
//
// Who the person is: an account the provider's subject is already linked to
// signs in. Otherwise the address the token carries decides: an account with
// that address is linked automatically only when the provider vouches for the
// address (Google's `email_verified`, Microsoft's `xms_edov`) and the account's
// own address is confirmed — a provider identity never takes over an account by
// an unproven address alone; otherwise the person signs in as usual and links
// from Security. An address with no account is a sign-up, when sign-up is open:
// a new organization, its owner, and its trial.
//
// An account with a second factor is still asked for its code after a provider
// sign-in, unless every organization it belongs to trusts the provider's own
// second factor (a Business setting, worker/routes/organizations.ts).

export const oidcRoutes = new Hono<AppEnv>();
export const identityRoutes = new Hono<AppEnv>();

/** The provider a path names, or a 404 for a word that is none. */
function providerOf(c: Context<AppEnv>): OidcProvider {
  const parsed = z.safeParse(oidcProviderSchema, c.req.param('provider'));
  if (!parsed.success) {
    throw notFound('Provider');
  }
  return parsed.data;
}

/** The provider's registration, or 404 while this server has none: no button is shown for it. */
function clientOf(c: Context<AppEnv>, provider: OidcProvider): OidcClient {
  const client = c.get('config').oidc[provider];
  if (client === undefined) {
    throw new AppError(
      HTTP_STATUS.NOT_FOUND,
      API_ERROR.PROVIDER_UNAVAILABLE,
      `Signing in with ${OIDC_PROVIDER_LABELS[provider]} is not set up here`,
    );
  }
  return client;
}

function redirectUri(c: Context<AppEnv>, provider: OidcProvider): string {
  return `${new URL(c.req.url).origin}/api/auth/oidc/${provider}/callback`;
}

oidcRoutes.post('/oidc/:provider/start', async (c) => {
  const provider = providerOf(c);
  const client = clientOf(c, provider);
  const { intent, plan } = await parseJsonBody(c, oidcStartSchema);
  const config = c.get('config');
  const now = nowSeconds();
  let userId: string | null = null;
  let sessionId: string | null = null;
  if (intent === 'link') {
    const live = await resolveSession(
      c.env.DB,
      config.sessionSecret,
      c.req.header('Cookie') ?? null,
      now,
    );
    if (live === null) {
      throw new AppError(HTTP_STATUS.UNAUTHORIZED, API_ERROR.UNAUTHENTICATED, 'Sign in required');
    }
    userId = live.user.id;
    sessionId = live.session.id;
  }
  const flow = {
    provider,
    state: randomValue(),
    nonce: randomValue(),
    verifier: randomValue(),
    intent,
    plan,
    userId,
    sessionId,
  };
  const url = authorizationUrl(PROVIDER_DEFINITIONS[provider], client, {
    redirectUri: redirectUri(c, provider),
    state: flow.state,
    nonce: flow.nonce,
    codeChallenge: await pkceChallenge(flow.verifier),
  });
  const token = await createFlowToken(config.sessionSecret, now, flow);
  c.header('Set-Cookie', flowCookie(token, isSecureRequest(c.req.url)));
  return c.json({ url });
});

/**
 * The page the callback answers: it moves the browser on to `path` on this
 * site, with a link for a browser that does not follow the refresh.
 */
function onwardPage(c: Context<AppEnv>, path: string): Response {
  const target = escapeHtml(path);
  const app = c.get('config').appName;
  const locale = c.get('locale');
  const dirAttr = isRtlLocale(locale) ? ' dir="rtl"' : '';
  const heading = escapeHtml(tWorker('page.oidc_signing_in', { app }, locale));
  const action = escapeHtml(tWorker('page.oidc_continue', { app }, locale));
  c.header('Content-Type', 'text/html; charset=utf-8');
  return c.body(
    `<!doctype html><html lang="${escapeHtml(locale)}"${dirAttr}><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${target}"><meta name="robots" content="noindex, nofollow"><title>${heading}</title></head><body><main><h1>${heading}</h1><p><a href="${target}">${action}</a></p></main></body></html>`,
    HTTP_STATUS.OK,
  );
}

/** Where an outcome is told: Security for a link, the sign-in page for a sign-in. */
function outcomePath(provider: OidcProvider, outcome: OidcOutcome, link: boolean): string {
  const query = new URLSearchParams({ oidc: outcome, provider });
  return `${link ? '/security' : '/login'}?${query.toString()}`;
}

interface Refusal {
  readonly outcome: OidcOutcome;
  /** What the audit row says; never a token or a code. */
  readonly detail: string;
  /** The account it was about, once one is known. */
  readonly account?: AccountRecord | null;
  /** Whether it counts towards the source's lockout: a cancel does not. */
  readonly counted?: boolean;
}

class CallbackRefused extends Error {
  override readonly name = 'CallbackRefused';
  constructor(readonly refusal: Refusal) {
    super(refusal.detail);
  }
}

function refuse(refusal: Refusal): never {
  throw new CallbackRefused(refusal);
}

/** The sign-in the cookie carries, checked against what the provider sent back. */
async function flowOf(
  c: Context<AppEnv>,
  provider: OidcProvider,
  now: number,
): Promise<OidcFlowPayload> {
  const cookie = readCookie(c.req.header('Cookie') ?? null, OIDC_COOKIE_NAME);
  const flow =
    cookie === undefined || cookie === ''
      ? null
      : await verifyFlowToken(c.get('config').sessionSecret, cookie, now);
  if (flow === null) {
    refuse({
      outcome: 'expired',
      detail:
        cookie === undefined || cookie === ''
          ? 'no sign-in cookie'
          : 'the sign-in cookie did not verify',
    });
  }
  if (flow.provider !== provider) {
    refuse({ outcome: 'expired', detail: 'the sign-in cookie is for another provider' });
  }
  if (c.req.query('state') !== flow.state) {
    refuse({ outcome: 'expired', detail: 'the state does not match the sign-in cookie' });
  }
  return flow;
}

/** The ID token's identity, from the code the provider sent back. */
async function identityOf(
  c: Context<AppEnv>,
  provider: OidcProvider,
  flow: OidcFlowPayload,
  now: number,
): Promise<VerifiedIdentity> {
  const error = c.req.query('error');
  if (error !== undefined) {
    refuse({ outcome: 'cancelled', detail: `the provider answered ${error}`, counted: false });
  }
  if (!(await consumeState(c.env.DB, flow.state, now))) {
    refuse({ outcome: 'expired', detail: 'the state was already used (a replay)' });
  }
  const client = c.get('config').oidc[provider];
  if (client === undefined) {
    refuse({ outcome: 'unavailable', detail: 'the provider is not set up here', counted: false });
  }
  const code = c.req.query('code');
  if (code === undefined || code === '') {
    refuse({ outcome: 'rejected', detail: 'no code' });
  }
  const definition = PROVIDER_DEFINITIONS[provider];
  try {
    const idToken = await exchangeCode(
      definition,
      client,
      { code, codeVerifier: flow.verifier, redirectUri: redirectUri(c, provider) },
      async (input, init) => await fetch(input, init),
    );
    return await verifyIdToken(idToken, {
      provider: definition,
      clientId: client.clientId,
      nonce: flow.nonce,
      now,
      keys: providerKeys,
    });
  } catch (error_) {
    if (error_ instanceof OidcRejection) {
      refuse({ outcome: 'rejected', detail: `the ID token was refused: ${error_.reason}` });
    }
    refuse({
      outcome: 'unavailable',
      detail: `the provider could not be reached: ${error_ instanceof Error ? error_.message : String(error_)}`,
      counted: false,
    });
  }
}

/**
 * The account a sign-in names: the one its subject is linked to, one whose
 * confirmed address the provider vouches for (linked now), or a new one when
 * sign-up is open. Anything else is a refusal that says what to do instead.
 */
async function accountOf(
  c: Context<AppEnv>,
  provider: OidcProvider,
  identity: VerifiedIdentity,
  now: number,
  plan: SignupPlan,
): Promise<{ readonly account: AccountRecord; readonly detail: string }> {
  const db = c.env.DB;
  const label = OIDC_PROVIDER_LABELS[provider];
  const linked = await identityOwner(db, provider, identity.subject);
  const owner = linked === null ? null : await getAccount(db, linked);
  if (owner !== null) {
    return { account: owner, detail: `with ${label}` };
  }
  const holder = identity.email === '' ? null : await emailHolder(db, identity.email);
  if (holder !== null) {
    const account = await getAccount(db, holder.userId);
    if (account === null || !identity.vouched || holder.verifiedAt === null) {
      refuse({
        outcome: 'link_first',
        detail: identity.vouched
          ? 'the address has an account whose address is not confirmed; not linked'
          : `the address has an account and ${label} does not vouch for it; not linked`,
        account,
        counted: false,
      });
    }
    const result = await linkIdentity(db, {
      provider,
      subject: identity.subject,
      userId: account.id,
      email: identity.email,
    });
    if (result !== 'linked') {
      // The account has another sign-in of this provider (or lost a race for
      // this one): nothing was linked, so nothing signs in by it.
      refuse({
        outcome: result === 'taken' ? 'linked_elsewhere' : 'already_linked',
        detail: `the address has an account with another ${label} sign-in; not linked`,
        account,
        counted: false,
      });
    }
    await auditAs(
      c,
      { id: account.id, username: account.username },
      'identity_linked',
      { detail: `${label}, linked automatically: ${label} vouches for ${identity.email}` },
      await signInOrganization(db, account),
    );
    return { account, detail: `with ${label}, linked by its vouched address` };
  }
  return {
    account: await signUpWithProvider(c, provider, identity, now, plan),
    detail: `with ${label}`,
  };
}

/** A first sign-in with no account: a sign-up, when sign-up is open. */
async function signUpWithProvider(
  c: Context<AppEnv>,
  provider: OidcProvider,
  identity: VerifiedIdentity,
  now: number,
  plan: SignupPlan,
): Promise<AccountRecord> {
  const db = c.env.DB;
  const label = OIDC_PROVIDER_LABELS[provider];
  if (!c.get('config').signup) {
    refuse({
      outcome: 'no_account',
      detail: `no account uses this ${label} sign-in`,
      counted: false,
    });
  }
  await ensureOwner(c);
  const shown = identity.name === '' ? (identity.email.split('@', 1)[0] ?? '') : identity.name;
  const organizationName = shown === '' ? 'My organization' : `${shown}’s organization`;
  const start = startingPlan(c.get('config'), plan, now);
  const organization = await createOrganization(db, {
    name: organizationName,
    slug: await availableSlug(db, organizationName),
    ...start.fields,
  });
  let created: UserRecord;
  try {
    created = await createUser(db, organization.id, {
      username: await availableUsername(db, identity.email === '' ? shown : identity.email),
      // An address the provider does not vouch for is only what someone wrote
      // down: it stays on the link, for show, and never becomes the account's,
      // where it would stand between its real owner and an account of theirs.
      email: identity.vouched ? identity.email : '',
      role: 'owner',
      passwordHash: NO_PASSWORD,
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
      emailVerified: identity.vouched,
      displayName: identity.name,
    });
  } catch (error) {
    // Another sign-in claimed the address in the meantime.
    await discardOrganization(db, organization.id);
    throw error;
  }
  await linkIdentity(db, {
    provider,
    subject: identity.subject,
    userId: created.id,
    email: identity.email,
  });
  await auditAs(
    c,
    { id: created.id, username: created.username },
    'signup_completed',
    { detail: `${organization.name}, with ${label}, ${start.words}` },
    organization.id,
  );
  const account = await getAccount(db, created.id);
  if (account === null) {
    throw new Error(`Account ${created.id} vanished after sign-up`);
  }
  return account;
}

/** Whether an organization accepts the provider's own second factor, on a tier that still includes that. */
async function trustsProvider(c: Context<AppEnv>, organizationId: string): Promise<boolean> {
  const organization = await getOrganization(c.env.DB, organizationId);
  return (
    organization !== null &&
    organization.trustProviderMfa &&
    featuresOf(organization, c.get('config').tiers).includes('provider_mfa_trust')
  );
}

/**
 * Finish a provider sign-in: the code step when one is owed, else the session.
 * Owed when the account has a second factor, unless every organization it
 * belongs to trusts the provider's own: a session moves between them all, so
 * one of them cannot waive the code for the others.
 */
async function finishSignIn(
  c: Context<AppEnv>,
  provider: OidcProvider,
  account: AccountRecord,
  detail: string,
  now: number,
): Promise<string> {
  const memberships = await listMemberships(c.env.DB, account.id);
  if (memberships.length === 0) {
    refuse({
      outcome: 'no_organization',
      detail: 'the account belongs to no organization',
      account,
    });
  }
  const trust = account.mfaEnabled
    ? await Promise.all(
        memberships.map(async (entry) => await trustsProvider(c, entry.organizationId)),
      )
    : [];
  if (trust.includes(false)) {
    await challengeSecondFactor(
      c,
      account,
      now,
      `after a ${OIDC_PROVIDER_LABELS[provider]} sign-in`,
    );
    return '/login?step=code';
  }
  await openSession(
    c,
    account,
    now,
    account.mfaEnabled
      ? `${detail}; every organization of the account trusts its second factor`
      : detail,
  );
  return '/';
}

/** A link from Security: the signed-in account (named by the cookie) gains the provider's sign-in. */
async function finishLink(
  c: Context<AppEnv>,
  provider: OidcProvider,
  flow: OidcFlowPayload,
  identity: VerifiedIdentity,
  now: number,
): Promise<string> {
  const db = c.env.DB;
  const session = flow.sessionId === null ? null : await getSession(db, flow.sessionId);
  const account = flow.userId === null ? null : await getAccount(db, flow.userId);
  if (account === null || session?.userId !== account.id || !isSessionLive(session, now)) {
    refuse({ outcome: 'expired', detail: 'the session that started the link has ended', account });
  }
  const result = await linkIdentity(db, {
    provider,
    subject: identity.subject,
    userId: account.id,
    email: identity.email,
  });
  if (result !== 'linked') {
    refuse({
      outcome: result === 'taken' ? 'linked_elsewhere' : 'already_linked',
      detail:
        result === 'taken'
          ? 'the provider sign-in is linked to another account'
          : 'the account already has a sign-in of this provider',
      account,
      counted: false,
    });
  }
  await auditAs(
    c,
    { id: account.id, username: account.username },
    'identity_linked',
    {
      detail: `${OIDC_PROVIDER_LABELS[provider]} (${identity.email === '' ? 'no address' : identity.email})`,
    },
    session.organizationId,
  );
  return outcomePath(provider, 'linked', true);
}

oidcRoutes.get('/oidc/:provider/callback', async (c) => {
  const provider = providerOf(c);
  const now = nowSeconds();
  const source = requestOrigin(c);
  c.header('Set-Cookie', clearFlowCookie(isSecureRequest(c.req.url)), { append: true });
  let link = false;
  try {
    const decision = await checkProviderSignInAllowed(c.env.DB, source.ip, now);
    if (!decision.allowed) {
      refuse({
        outcome: 'too_many',
        detail: 'too many failed sign-ins from this address',
        counted: false,
      });
    }
    const flow = await flowOf(c, provider, now);
    link = flow.intent === 'link';
    const identity = await identityOf(c, provider, flow, now);
    if (link) {
      return onwardPage(c, await finishLink(c, provider, flow, identity, now));
    }
    const { account, detail } = await accountOf(c, provider, identity, now, flow.plan);
    return onwardPage(c, await finishSignIn(c, provider, account, detail, now));
  } catch (error) {
    if (!(error instanceof CallbackRefused)) {
      throw error;
    }
    const { refusal } = error;
    if (refusal.counted !== false) {
      await recordAttempt(
        c.env.DB,
        { kind: 'login', ip: source.ip, subject: `provider:${provider}`, success: false },
        now,
      );
    }
    const account = refusal.account ?? null;
    await auditAs(
      c,
      { id: account?.id ?? null, username: account?.username ?? '' },
      'provider_sign_in_refused',
      { detail: `${OIDC_PROVIDER_LABELS[provider]}: ${refusal.detail}` },
      await signInOrganization(c.env.DB, account),
    );
    return onwardPage(c, outcomePath(provider, refusal.outcome, link));
  }
});

identityRoutes.get('/', async (c) => {
  const user = c.get('user');
  const list: IdentityList = {
    identities: await listIdentities(c.env.DB, user.id),
    password: hasPassword(user),
  };
  return c.json(list);
});

// Unlinking leaves the account another way in: a password, or another
// provider's sign-in. The last one is refused, so nobody locks themselves out.
identityRoutes.delete('/:provider', async (c) => {
  const provider = providerOf(c);
  const user = c.get('user');
  const identities = await listIdentities(c.env.DB, user.id);
  if (!identities.some((identity) => identity.provider === provider)) {
    throw notFound('Linked sign-in');
  }
  const others = identities.filter((identity) => identity.provider !== provider).length;
  if (!hasPassword(user) && others === 0) {
    throw invalid(
      `This is your only way to sign in. Set a password (Forgot password on the sign-in page) or link another provider before unlinking ${OIDC_PROVIDER_LABELS[provider]}.`,
    );
  }
  await unlinkIdentity(c.env.DB, user.id, provider);
  await audit(c, 'identity_unlinked', { detail: OIDC_PROVIDER_LABELS[provider] });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
