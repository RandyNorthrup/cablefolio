// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import * as z from 'zod/mini';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  MFA_COOKIE_NAME,
  OIDC_PROVIDERS,
  PASSWORD_MAX_LENGTH,
  RESET_TOKEN_TTL_MINUTES,
} from '../../shared/constants.ts';
import { passwordProblem } from '../../shared/password-policy.ts';
import { canManageUsers } from '../../shared/roles.ts';
import { type LoginResult, mfaChallengeInputSchema } from '../../shared/schemas/mfa.ts';
import {
  loginIdentifierSchema,
  resetRequestSchema,
  resetSchema,
  type SessionStatus,
} from '../../shared/schemas/user.ts';
import {
  challengeCookie,
  clearChallengeCookie,
  createChallengeToken,
  verifyChallengeToken,
} from '../auth/challenge.ts';
import { hashPassword, parsePasswordHash, verifyPassword } from '../auth/password.ts';
import { clearSessionCookie, createSessionToken, sessionCookie } from '../auth/session.ts';
import { readCookie } from '../auth/signed-token.ts';
import { revokeAllApiTokens } from '../db/api-tokens.ts';
import {
  checkResetAllowed,
  checkResetRequestAllowed,
  recordAttempt,
} from '../db/login-attempts.ts';
import { firstMembership, listMemberships } from '../db/memberships.ts';
import { getMfa } from '../db/mfa.ts';
import { getOrganization, hasTenants } from '../db/organizations.ts';
import { createSession, deleteSession, deleteUserSessions, pruneSessions } from '../db/sessions.ts';
import { nowSeconds } from '../db/time.ts';
import { describeRemoved, getEmailClaim, markEmailVerified } from '../db/user-emails.ts';
import {
  consumeResetToken,
  countUsers,
  createResetToken,
  findResetToken,
  createUser,
  getAccount,
  getAccountByLogin,
  hasPassword,
  setPassword,
} from '../db/users.ts';
import { trySendMail } from '../email/send.ts';
import { passwordChangedMail, resetMail } from '../email/templates.ts';
import { AppError, invalid } from '../http/errors.ts';
import { isSecureRequest, resolveSession } from '../http/middleware.ts';
import { requestOrigin } from '../http/origin.ts';
import { parseJsonBody } from '../http/validate.ts';
import { auditAs } from './audit.ts';
import { acceptRecoveryCode, acceptTotp, looksLikeRecoveryCode } from './mfa.ts';
import { keysOf } from './sealed.ts';
import { assertAllowed, countedCheck, signInOrganization } from './sign-in-attempts.ts';
import type { TermsConfig, TermsLinks } from '../../shared/schemas/terms.ts';
import type { AppEnv } from '../app-env.ts';
import type { AccountRecord } from '../db/users.ts';
import type { AppConfig } from '../env.ts';
import type { Context } from 'hono';

// Sign-in, sign-out, session status, and the two halves of a password reset by
// email. Accounts live in the `users` table; the AUTH_USERNAME and
// AUTH_PASSWORD_HASH secrets only seed the owner account the first time anyone
// signs in after migration 0005, as the owner of the default organization
// (0106). A sign-in opens a session into the account's first organization, and
// every audit row about a known account is filed under that organization; one
// about a username nobody has belongs to none.

/** `username` holds what was typed: a username, or the address the account signs in with. */
const loginBody = z.object({
  username: loginIdentifierSchema,
  password: z.string().check(z.minLength(1), z.maxLength(PASSWORD_MAX_LENGTH)),
});

/**
 * The first sign-in after migration 0005 turns the configured login into the
 * owner of the default organization (0106): a fresh self-hosted install, or a
 * test database, has that organization and no account yet.
 */
async function ensureOwner(db: D1Database, config: AppConfig): Promise<void> {
  if ((await countUsers(db)) === 0) {
    await createUser(db, DEFAULT_ORGANIZATION_ID, {
      username: config.username,
      email: '',
      role: 'owner',
      passwordHash: config.passwordHashText,
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
    });
  }
}

/** What a reset link that no longer works is answered with, unknown, expired, and used alike. */
const RESET_SPENT = 'This reset link has expired or was already used';

/**
 * What a sign-in or reset attempt is counted under: the account's username
 * when what was typed names an account, else what was typed.
 */
function attemptSubject(account: AccountRecord | null, typed: string): string {
  return account?.username ?? typed;
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.post('/login', async (c) => {
  const { username, password } = await parseJsonBody(c, loginBody);
  const config = c.get('config');
  const now = nowSeconds();
  await ensureOwner(c.env.DB, config);
  const user = await getAccountByLogin(c.env.DB, username);
  // Failures count against the account however it was named — its address
  // or its username — so the two together buy no more guesses than one.
  const ok = await countedCheck(
    c,
    attemptSubject(user, username),
    async () => {
      // Always run the password check so an unknown username, or an account
      // made with Google or Microsoft that has no password, costs the same
      // time as a wrong password.
      const usable = user !== null && hasPassword(user);
      const passwordOk = await verifyPassword(
        password,
        usable ? parsePasswordHash(user.passwordHash) : config.passwordHash,
      );
      return usable && passwordOk;
    },
    username,
  );
  if (!ok || user === null) {
    await auditAs(
      c,
      { id: user?.id ?? null, username },
      'login_failed',
      {},
      await signInOrganization(c.env.DB, user),
    );
    throw new AppError(
      HTTP_STATUS.UNAUTHORIZED,
      API_ERROR.INVALID_CREDENTIALS,
      'Incorrect email, username, or password',
    );
  }

  if (user.mfaEnabled) {
    // The password is right, but a code is still owed: a short challenge
    // cookie instead of a session, and 200 so the form knows to ask.
    await challengeSecondFactor(c, user, now);
    const result: LoginResult = { mfaRequired: true };
    return c.json(result);
  }
  await openSession(c, user, now);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/**
 * The first step of a sign-in is done for an account with a second factor:
 * the challenge cookie the code step presents, instead of a session. A
 * password sign-in and a Google or Microsoft one (worker/routes/oidc.ts)
 * both end here when a code is owed.
 */
export async function challengeSecondFactor(
  c: Context<AppEnv>,
  user: AccountRecord,
  now: number,
  detail = '',
): Promise<void> {
  const challenge = await createChallengeToken(c.get('config').sessionSecret, now, user.id);
  await auditAs(
    c,
    { id: user.id, username: user.username },
    'mfa_challenged',
    detail === '' ? {} : { detail },
    await signInOrganization(c.env.DB, user),
  );
  c.header('Set-Cookie', challengeCookie(challenge, isSecureRequest(c.req.url)), {
    append: true,
  });
}

/**
 * The session for an account whose sign-in is complete — row, cookie, audit row
 * — opened into its first organization; the caller answers. An account that
 * belongs to none (every membership taken away) has nowhere to sign in to.
 */
export async function openSession(
  c: Context<AppEnv>,
  user: AccountRecord,
  now: number,
  detail = '',
): Promise<void> {
  const config = c.get('config');
  const membership = await firstMembership(c.env.DB, user.id);
  if (membership === null) {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      API_ERROR.FORBIDDEN,
      'This account belongs to no organization',
    );
  }
  await pruneSessions(c.env.DB, now);
  const session = await createSession(
    c.env.DB,
    user.id,
    membership.organizationId,
    requestOrigin(c),
    now,
  );
  const token = await createSessionToken(config.sessionSecret, now, {
    sub: user.id,
    epoch: user.sessionEpoch,
    sid: session.id,
  });
  await auditAs(
    c,
    { id: user.id, username: user.username },
    'login_succeeded',
    detail === '' ? {} : { detail },
    membership.organizationId,
  );
  c.header('Set-Cookie', sessionCookie(token, isSecureRequest(c.req.url)), { append: true });
}

// The second step of a sign-in: a code from the authenticator app, or a
// recovery code, presented with the challenge cookie. A wrong code counts
// as a failed sign-in against the account, so guessing locks it like a
// wrong password would.
authRoutes.post('/login/mfa', async (c) => {
  const { code } = await parseJsonBody(c, mfaChallengeInputSchema);
  const config = c.get('config');
  const now = nowSeconds();
  const secure = isSecureRequest(c.req.url);
  const token = readCookie(c.req.header('Cookie') ?? null, MFA_COOKIE_NAME);
  const challenge =
    token === undefined ? null : await verifyChallengeToken(config.sessionSecret, token, now);
  const user = challenge === null ? null : await getAccount(c.env.DB, challenge.sub);
  const record = user === null ? null : await getMfa(c.env.DB, user.id);
  if (user === null || record?.enabledAt === null || record === null) {
    c.header('Set-Cookie', clearChallengeCookie(secure));
    throw new AppError(
      HTTP_STATUS.UNAUTHORIZED,
      API_ERROR.CHALLENGE_EXPIRED,
      'Start signing in again',
    );
  }
  const keys = keysOf(c, 'The second factor');
  const recovery = looksLikeRecoveryCode(code);
  const accepted = await countedCheck(c, user.username, async () =>
    recovery
      ? await acceptRecoveryCode(c.env.DB, keys, user.id, code)
      : (await acceptTotp(c.env.DB, keys, record, code)) !== null,
  );
  const organizationId = await signInOrganization(c.env.DB, user);
  if (!accepted) {
    await auditAs(c, { id: user.id, username: user.username }, 'mfa_failed', {}, organizationId);
    throw new AppError(HTTP_STATUS.UNAUTHORIZED, API_ERROR.INVALID_CODE, 'That code is not right');
  }
  if (recovery) {
    await auditAs(
      c,
      { id: user.id, username: user.username },
      'recovery_code_used',
      {},
      organizationId,
    );
  }
  c.header('Set-Cookie', clearChallengeCookie(secure));
  await openSession(c, user, now);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

// Signing out ends the session on the server, so a copy of the cookie
// taken before this point no longer opens anything. A request without a
// live session still gets the cleared cookie and a 204.
authRoutes.post('/logout', async (c) => {
  const config = c.get('config');
  const live = await resolveSession(
    c.env.DB,
    config.sessionSecret,
    c.req.header('Cookie') ?? null,
    nowSeconds(),
  );
  if (live !== null) {
    await deleteSession(c.env.DB, live.user.id, live.session.id);
    await auditAs(
      c,
      { id: live.user.id, username: live.user.username },
      'logged_out',
      {},
      live.session.organizationId,
    );
  }
  c.header('Set-Cookie', clearSessionCookie(isSecureRequest(c.req.url)));
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/** Where the service's terms are read; the version matters only once an organization agrees. */
function termsLinks(terms: TermsConfig | null): TermsLinks | null {
  return terms === null
    ? null
    : { termsUrl: terms.termsUrl, dpaUrl: terms.dpaUrl, privacyUrl: terms.privacyUrl };
}

authRoutes.get('/session', async (c) => {
  const config = c.get('config');
  const mail = config.mail !== null;
  const credentials = config.credentialKeys !== null;
  const addressLookup = config.mapboxToken !== null;
  const live = await resolveSession(
    c.env.DB,
    config.sessionSecret,
    c.req.header('Cookie') ?? null,
    nowSeconds(),
  );
  const organization =
    live === null ? null : await getOrganization(c.env.DB, live.session.organizationId);
  // Sign-up needs a link to prove the address, so it is offered only where mail works.
  const signup = config.signup && config.mail !== null;
  const providers = OIDC_PROVIDERS.filter((provider) => config.oidc[provider] !== undefined);
  const claim = live === null ? null : await getEmailClaim(c.env.DB, live.user.id);
  const memberships = live === null ? [] : await listMemberships(c.env.DB, live.user.id);
  // The installation's own organization, whose managers run it for the others.
  const runs = organization?.id === DEFAULT_ORGANIZATION_ID;
  const terms = termsLinks(config.terms);
  const status: SessionStatus =
    live === null || organization === null
      ? {
          authenticated: false,
          revealGranted: false,
          mail,
          credentials,
          passwordChangeRequired: false,
          mfaEnabled: false,
          displayName: '',
          avatarUpdatedAt: null,
          addressLookup,
          signup,
          providers,
          emailVerified: false,
          organizations: [],
          billing: config.billing !== null,
          tenants: false,
          terms,
        }
      : {
          authenticated: true,
          userId: live.user.id,
          username: live.user.username,
          role: live.user.role,
          clientScope: live.user.clientScope,
          revealGranted: live.user.revealGranted,
          organizationId: organization.id,
          organizationName: organization.name,
          email: live.user.email,
          mail,
          credentials,
          passwordChangeRequired: live.user.mustChangePassword,
          mfaEnabled: live.user.mfaEnabled,
          displayName: live.user.displayName,
          avatarUpdatedAt: live.user.avatarUpdatedAt,
          addressLookup,
          signup,
          providers,
          emailVerified: claim !== null && claim.verifiedAt !== null,
          locale: live.user.locale ?? null,
          organizationLocale: organization.locale,
          organizationCurrency: organization.currency,
          organizations: memberships.map((membership) => ({
            id: membership.organizationId,
            name: membership.organizationName,
          })),
          billing: organization.tier !== null || (config.billing !== null && !runs),
          tenants:
            runs &&
            canManageUsers(live.user.role) &&
            live.user.clientScope === null &&
            (await hasTenants(c.env.DB)),
          terms,
        };
  return c.json(status);
});

// "Forgot password": answers 204 No Content for any username or address, so
// it never says whether one exists (or 429 past the rate limit, for every one
// alike). A mail goes out only for an account with an email address, and
// only where mail is configured; without mail the route answers 503 and the
// person is told to ask an admin, which is not a secret. Every flow that
// needs mail — sign-up, invitations, confirming an address — keeps the same
// rule.
authRoutes.post('/reset/request', async (c) => {
  const { username } = await parseJsonBody(c, resetRequestSchema);
  const config = c.get('config');
  if (config.mail === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.MAIL_UNAVAILABLE,
      'Password reset by email is not set up here; ask an admin to set a new password',
    );
  }
  const now = nowSeconds();
  const origin = requestOrigin(c);
  await ensureOwner(c.env.DB, config);
  const user = await getAccountByLogin(c.env.DB, username);
  const subject = attemptSubject(user, username);
  await assertAllowed(
    c,
    await checkResetRequestAllowed(c.env.DB, origin.ip, subject, now),
    username,
    'Too many reset requests; try again later',
  );
  await recordAttempt(
    c.env.DB,
    { kind: 'reset_request', ip: origin.ip, subject, success: true },
    now,
  );
  let detail = 'no such account';
  if (user !== null && user.email !== '') {
    const token = await createResetToken(c.env.DB, user, now);
    const link = `${new URL(c.req.url).origin}/reset?token=${token}`;
    const mail = resetMail('en', {
      to: user.email,
      app: config.appName,
      link,
      minutes: RESET_TOKEN_TTL_MINUTES,
    });
    // The answer stays 204 either way: a failing provider must not reveal the account.
    detail = (await trySendMail(config.mail, mail, c.get('requestId')))
      ? 'reset link sent'
      : 'reset link not sent: mail failed';
  } else if (user !== null) {
    detail = 'no email address on the account';
  }
  await auditAs(
    c,
    { id: user?.id ?? null, username },
    'password_reset_requested',
    { detail },
    await signInOrganization(c.env.DB, user),
  );
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

// A reset by token: the token proves the mailbox, so this is the person's
// own choice of password and clears any handover flag. It is how an account
// is taken back, so it ends every session and revokes every API token, and
// the address, proven here for the first time, loses the provider sign-ins
// linked before (markEmailVerified). A mail says so.
authRoutes.post('/reset', async (c) => {
  const { token, password } = await parseJsonBody(c, resetSchema);
  const now = nowSeconds();
  const origin = requestOrigin(c);
  await assertAllowed(
    c,
    await checkResetAllowed(c.env.DB, origin.ip, now),
    '',
    'Too many failed reset attempts; try again later',
  );
  const found = await findResetToken(c.env.DB, token, now);
  if (found === null) {
    await recordAttempt(
      c.env.DB,
      { kind: 'reset', ip: origin.ip, subject: '', success: false },
      now,
    );
    throw invalid(RESET_SPENT);
  }
  const problem = passwordProblem(password, found.username);
  if (problem !== null) {
    throw invalid(problem);
  }
  const passwordHash = await hashPassword(password);
  if (!(await consumeResetToken(c.env.DB, token, now))) {
    throw invalid(RESET_SPENT);
  }
  await setPassword(c.env.DB, found.userId, passwordHash, false);
  await deleteUserSessions(c.env.DB, found.userId, null);
  const apiTokens = await revokeAllApiTokens(c.env.DB, found.userId, now);
  const proof = await markEmailVerified(c.env.DB, found.userId, found.email);
  const { mail, appName } = c.get('config');
  if (mail !== null && found.email !== '') {
    await trySendMail(
      mail,
      passwordChangedMail('en', {
        to: found.email,
        app: appName,
        apiTokens,
        link: `${new URL(c.req.url).origin}/login`,
      }),
      c.get('requestId'),
    );
  }
  await auditAs(
    c,
    { id: found.userId, username: found.username },
    'password_reset',
    { detail: describeRemoved({ identities: proof?.identities ?? 0, apiTokens }) },
    await signInOrganization(c.env.DB, { id: found.userId }),
  );
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
