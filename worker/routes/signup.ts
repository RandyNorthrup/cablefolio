// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import {
  API_ERROR,
  DEFAULT_ORGANIZATION_ID,
  HTTP_STATUS,
  TRIAL_SECONDS,
  VERIFY_TOKEN_TTL_MINUTES,
} from '../../shared/constants.ts';
import { isDisposableEmailDomain } from '../../shared/disposable-domains.ts';
import { passwordProblem } from '../../shared/password-policy.ts';
import {
  signupSchema,
  verifyEmailSchema,
  type VerifyResult,
} from '../../shared/schemas/identity.ts';
import { FREE_PLAN_TIER, TRIAL_PLAN_TIER } from '../../shared/schemas/organization.ts';
import { ensureOwner } from '../auth/first-owner.ts';
import { hashPassword } from '../auth/password.ts';
import {
  consumeVerification,
  createAddressVerification,
  createSignupVerification,
  findVerification,
  type PendingSignup,
} from '../db/email-verifications.ts';
import {
  checkEmailTokenAllowed,
  checkSignupAllowed,
  recordAttempt,
  recordSignupAttempt,
} from '../db/login-attempts.ts';
import {
  availableSlug,
  createOrganization,
  discardOrganization,
  type NewOrganization,
} from '../db/organizations.ts';
import { isoAt, nowSeconds } from '../db/time.ts';
import {
  describeRemoved,
  emailHolder,
  getEmailClaim,
  hasVerifiedEmail,
  markEmailVerified,
} from '../db/user-emails.ts';
import { availableUsername, createUser, getAccount, type UserRecord } from '../db/users.ts';
import { trySendMail } from '../email/send.ts';
import { addressMail, existingAccountMail, signupMail } from '../email/templates.ts';
import { AppError, conflict, invalid } from '../http/errors.ts';
import { requestOrigin } from '../http/origin.ts';
import { ACCOUNT_MAIL_QUOTA, perAccountQuota } from '../http/quota.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit, auditAs } from './audit.ts';
import { assertAllowed, signInOrganization } from './sign-in-attempts.ts';
import type { SignupPlan } from '../../shared/schemas/organization.ts';
import type { AppEnv } from '../app-env.ts';
import type { MailConfig } from '../email/send.ts';
import type { AppConfig } from '../env.ts';
import type { Context } from 'hono';

// Self sign-up and the links that prove a mailbox:
//   POST /api/auth/signup                  an address, a password, an organization's name
//   POST /api/auth/verify                  the token from a link: makes the account, or proves an address
//   POST /api/users/me/email/verification  send the signed-in account a link to its address
//
// A sign-up makes nothing but a link: the account, its organization (the person
// its owner), and the organization's plan — the trial (TRIAL_DAYS on the trial
// tier), or the Free plan if the form chose it, or none where billing is not
// set up — are made when the link is opened, so an address nobody controls
// never holds an account. The form's answer is the same 204 for every address,
// as a reset request's is: one that already has an account is sent a note
// saying so instead of a link, so only the mailbox learns it exists, and the
// password is hashed either way so the time taken says nothing either. Sign-up
// is throttled per address and per source like a reset request, is off unless
// SELF_SIGNUP is on (a self-hosted install keeps main's behavior: accounts come
// from a manager or an invitation), and needs mail.

const LINK_SPENT = 'This link has expired or was already used';

/** 503 without mail, as a reset by email answers: the flow has no other way to prove an address. */
function mailOf(c: Context<AppEnv>, what: string): MailConfig {
  const mail = c.get('config').mail;
  if (mail === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.MAIL_UNAVAILABLE,
      `${what} by email is not set up here; ask an admin`,
    );
  }
  return mail;
}

/** 404 while sign-up is off: the route is not there for this install. */
function assertSignupOpen(c: Context<AppEnv>): void {
  if (!c.get('config').signup) {
    throw new AppError(HTTP_STATUS.NOT_FOUND, API_ERROR.NOT_FOUND, 'Sign-up is not open here');
  }
}

/**
 * Abuse control for open sign-up: when `SELF_SIGNUP` is on, a tenant
 * organization's manager must have a verified email address before sending
 * invitations or creating anonymous share / one-time links. Self-hosted
 * installs (`SELF_SIGNUP=off`) and the installation's default organization are
 * unaffected.
 */
export async function assertVerifiedForOutbound(c: Context<AppEnv>, action: string): Promise<void> {
  if (!c.get('config').signup || c.get('organizationId') === DEFAULT_ORGANIZATION_ID) {
    return;
  }
  if (!(await hasVerifiedEmail(c.env.DB, c.get('user').id))) {
    throw new AppError(
      HTTP_STATUS.FORBIDDEN,
      API_ERROR.EMAIL_VERIFICATION_REQUIRED,
      `Confirm your email address before ${action}`,
    );
  }
}

function origin(c: Context<AppEnv>): string {
  return new URL(c.req.url).origin;
}

export const signupRoutes = new Hono<AppEnv>();

signupRoutes.post('/signup', async (c) => {
  assertSignupOpen(c);
  const config = c.get('config');
  const mail = mailOf(c, 'Sign-up');
  const input = await parseJsonBody(c, signupSchema);
  if (isDisposableEmailDomain(input.email)) {
    throw invalid(
      'Disposable email addresses cannot be used to sign up; use a work or personal mailbox',
    );
  }
  const problem = passwordProblem(input.password, input.email);
  if (problem !== null) {
    throw invalid(problem);
  }
  const now = nowSeconds();
  const source = requestOrigin(c);
  await assertAllowed(
    c,
    await checkSignupAllowed(c.env.DB, source.ip, input.email, now),
    '',
    'Too many sign-ups; try again later',
  );
  await recordSignupAttempt(c.env.DB, source.ip, input.email, now);
  // Hashed for every address, so an existing one answers no faster.
  const passwordHash = await hashPassword(input.password);
  const holder = await emailHolder(c.env.DB, input.email);
  if (holder !== null) {
    const account = await getAccount(c.env.DB, holder.userId);
    const sent = await trySendMail(
      mail,
      existingAccountMail('en', {
        to: input.email,
        app: config.appName,
        signInLink: `${origin(c)}/login`,
      }),
      c.get('requestId'),
    );
    await auditAs(
      c,
      { id: null, username: input.email },
      'signup_requested',
      {
        target: { id: holder.userId, username: account?.username ?? '' },
        detail: sent
          ? 'the address already has an account; told so by mail'
          : 'the address already has an account; the mail failed',
      },
      await signInOrganization(c.env.DB, account),
    );
    return c.body(null, HTTP_STATUS.NO_CONTENT);
  }
  const pending: PendingSignup = {
    email: input.email,
    passwordHash,
    organizationName: input.organizationName,
    displayName: input.displayName,
    plan: input.plan,
  };
  const token = await createSignupVerification(c.env.DB, pending, now);
  const sent = await trySendMail(
    mail,
    signupMail('en', {
      to: input.email,
      app: config.appName,
      organization: input.organizationName,
      link: `${origin(c)}/verify?token=${token}`,
      minutes: VERIFY_TOKEN_TTL_MINUTES,
    }),
    c.get('requestId'),
  );
  await auditAs(
    c,
    { id: null, username: input.email },
    'signup_requested',
    { detail: sent ? 'link sent' : 'link not sent: mail failed' },
    null,
  );
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/** What a new organization starts on, and the audit row's words for it. */
interface StartingPlan {
  readonly fields: Pick<NewOrganization, 'tier' | 'trialEndsAt'>;
  readonly words: string;
}

/**
 * What a new organization starts on: the trial tier until its trial ends, or
 * the Free plan. Where billing is not set up there is nothing to buy, so it has
 * no plan at all, as the installation's own organization has none: every
 * feature, no cap, and no trial to run out.
 */
export function startingPlan(config: AppConfig, plan: SignupPlan, now: number): StartingPlan {
  if (config.billing === null) {
    return { fields: {}, words: 'with every feature (billing is not set up)' };
  }
  return plan === 'free'
    ? { fields: { tier: FREE_PLAN_TIER }, words: 'on the Free plan' }
    : {
        fields: { tier: TRIAL_PLAN_TIER, trialEndsAt: isoAt(now + TRIAL_SECONDS) },
        words: `on the ${TRIAL_PLAN_TIER} trial`,
      };
}

/**
 * The account and organization a sign-up's link makes: the organization on its
 * trial with the built-in procedures, then its owner with the address proven.
 * An address claimed in the meantime (two sign-ups, one link opened first) is
 * refused, and the organization made for it is taken away again.
 */
async function completeSignup(
  c: Context<AppEnv>,
  pending: PendingSignup,
  now: number,
): Promise<void> {
  const db = c.env.DB;
  if ((await emailHolder(db, pending.email)) !== null) {
    throw conflict('This address already has an account; sign in instead');
  }
  await ensureOwner(c);
  const start = startingPlan(c.get('config'), pending.plan, now);
  const organization = await createOrganization(db, {
    name: pending.organizationName,
    slug: await availableSlug(db, pending.organizationName),
    ...start.fields,
  });
  let owner: UserRecord;
  try {
    owner = await createUser(db, organization.id, {
      username: await availableUsername(db, pending.email),
      email: pending.email,
      role: 'owner',
      passwordHash: pending.passwordHash,
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
      emailVerified: true,
      displayName: pending.displayName,
    });
  } catch (error) {
    await discardOrganization(db, organization.id);
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) {
      throw conflict('This address already has an account; sign in instead');
    }
    throw error;
  }
  await auditAs(
    c,
    { id: owner.id, username: owner.username },
    'signup_completed',
    { detail: `${organization.name}, ${start.words}` },
    organization.id,
  );
}

signupRoutes.post('/verify', async (c) => {
  const { token } = await parseJsonBody(c, verifyEmailSchema);
  const now = nowSeconds();
  const source = requestOrigin(c);
  await assertAllowed(
    c,
    await checkEmailTokenAllowed(c.env.DB, source.ip, now),
    '',
    'Too many links that did not work; try again later',
  );
  const found = await findVerification(c.env.DB, token, now);
  if (found === null || !(await consumeVerification(c.env.DB, found.id, now))) {
    await recordAttempt(
      c.env.DB,
      { kind: 'email_token', ip: source.ip, subject: '', success: false },
      now,
    );
    throw invalid(LINK_SPENT);
  }
  if (found.kind === 'signup') {
    assertSignupOpen(c);
    await completeSignup(c, found, now);
  } else {
    const proof = await markEmailVerified(c.env.DB, found.userId, found.email);
    if (proof === null) {
      throw invalid('This address is no longer the one on the account');
    }
    const account = await getAccount(c.env.DB, found.userId);
    await auditAs(
      c,
      { id: found.userId, username: account?.username ?? '' },
      'email_verified',
      { detail: [found.email, describeRemoved(proof)].filter((part) => part !== '').join('; ') },
      await signInOrganization(c.env.DB, account),
    );
  }
  const result: VerifyResult = { verified: found.kind, email: found.email };
  return c.json(result);
});

/**
 * Send a link to the address an account has, for proving it: what the
 * profile offers for an address saved but not yet confirmed, and what a
 * changed address is sent at once (worker/routes/users.ts). The caller
 * checked that mail is set up. False when the account has no address.
 */
export async function sendAddressLink(
  c: Context<AppEnv>,
  mail: MailConfig,
  userId: string,
): Promise<boolean> {
  const claim = await getEmailClaim(c.env.DB, userId);
  if (claim === null) {
    return false;
  }
  const token = await createAddressVerification(c.env.DB, userId, claim.email, nowSeconds());
  const sent = await trySendMail(
    mail,
    addressMail('en', {
      to: claim.email,
      app: c.get('config').appName,
      link: `${origin(c)}/verify?token=${token}`,
      minutes: VERIFY_TOKEN_TTL_MINUTES,
    }),
    c.get('requestId'),
  );
  await audit(c, 'email_verification_sent', {
    detail: sent ? claim.email : `${claim.email}: the mail failed`,
  });
  return true;
}

/** The signed-in account's own link, mounted under /api/users/me with the other routes of the account. */
export const emailRoutes = new Hono<AppEnv>();

emailRoutes.post('/verification', perAccountQuota(ACCOUNT_MAIL_QUOTA), async (c) => {
  const mail = mailOf(c, 'Confirming an address');
  const user = c.get('user');
  const claim = await getEmailClaim(c.env.DB, user.id);
  if (claim?.verifiedAt !== null && claim !== null) {
    throw invalid('This address is already confirmed');
  }
  if (!(await sendAddressLink(c, mail, user.id))) {
    throw invalid('Add an email address to your profile first');
  }
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
