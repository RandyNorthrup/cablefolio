// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { API_ERROR, HTTP_STATUS } from '../../shared/constants.ts';
import { parsePasswordHash, verifyPassword } from '../auth/password.ts';
import {
  countLoginAttempt,
  type RateLimitDecision,
  settleLoginAttempt,
} from '../db/login-attempts.ts';
import { firstMembership } from '../db/memberships.ts';
import { nowSeconds } from '../db/time.ts';
import { getAccountByLogin, hasPassword } from '../db/users.ts';
import { AppError } from '../http/errors.ts';
import { requestOrigin } from '../http/origin.ts';
import { auditAs } from './audit.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// The throttle on everything a person proves themselves with: the password
// and the code of a sign-in (worker/routes/auth.ts), and the same two asked
// again inside a session (worker/routes/users.ts, worker/routes/mfa.ts), so a
// stolen session guesses no more often than a stranger at the sign-in page.

/**
 * The organization a sign-in event of this account is filed under: its first,
 * the one a session would open into; null for no account at all.
 */
export async function signInOrganization(
  db: D1Database,
  account: { readonly id: string } | null,
): Promise<string | null> {
  if (account === null) {
    return null;
  }
  const membership = await firstMembership(db, account.id);
  return membership?.organizationId ?? null;
}

/** 429 when the account or the source is locked out; the lockout itself is audited. */
export async function assertAllowed(
  c: Context<AppEnv>,
  decision: RateLimitDecision,
  username: string,
  message: string,
): Promise<void> {
  if (!decision.allowed) {
    const account = username === '' ? null : await getAccountByLogin(c.env.DB, username);
    await auditAs(
      c,
      { id: null, username },
      'login_locked',
      { detail: message },
      await signInOrganization(c.env.DB, account),
    );
    throw new AppError(HTTP_STATUS.TOO_MANY_REQUESTS, API_ERROR.RATE_LIMITED, message, {
      'Retry-After': String(decision.retryAfterSeconds),
    });
  }
}

/**
 * Check what a person presents, counted before it is looked at: the attempt
 * is a failure from the moment it is made, so requests sent together each
 * see the others, and one that turns out right stops being one. 429 past the
 * limit, with `verify` never run. `subject` is whom the attempt counts
 * against, and `typed` what the person called themselves, for the audit log.
 */
export async function countedCheck(
  c: Context<AppEnv>,
  subject: string,
  verify: () => Promise<boolean>,
  typed = subject,
): Promise<boolean> {
  const { id, decision } = await countLoginAttempt(
    c.env.DB,
    requestOrigin(c).ip,
    subject,
    nowSeconds(),
  );
  await assertAllowed(c, decision, typed, 'Too many failed sign-in attempts; try again later');
  const accepted = await verify();
  if (accepted) {
    await settleLoginAttempt(c.env.DB, id);
  }
  return accepted;
}

/** Whether this is the signed-in person's password, counted as a sign-in attempt is. */
export async function isOwnPassword(c: Context<AppEnv>, password: string): Promise<boolean> {
  const user = c.get('user');
  return await countedCheck(
    c,
    user.username,
    async () =>
      hasPassword(user) && (await verifyPassword(password, parsePasswordHash(user.passwordHash))),
  );
}
