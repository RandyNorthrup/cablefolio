// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ACCOUNT_MAILS_PER_HOUR,
  API_ERROR,
  HTTP_STATUS,
  PDF_RENDERS_PER_HOUR,
  QUOTA_WINDOW_SECONDS,
} from '../../shared/constants.ts';
import {
  type AttemptKind,
  checkQuota,
  type RateLimitDecision,
  recordAttempt,
} from '../db/login-attempts.ts';
import { nowSeconds } from '../db/time.ts';
import { AppError } from './errors.ts';
import { requestOrigin } from './origin.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context, MiddlewareHandler } from 'hono';

// Per-account quotas on the routes that cost something beyond a database read:
// a PDF render (Browser Rendering minutes), a photo upload (R2 storage), an
// address lookup (Mapbox requests), a key rotation (every sealed row), a device
// import (hundreds of writes). Each is counted per organization as well: an
// organization may spend ORGANIZATION_QUOTA_ACCOUNTS accounts' worth, however
// many members it has. A signed-in account past either gets 429 with
// Retry-After; the request is counted before it runs, so a failing run still
// spends its slot. Sign-in limits live in worker/routes/auth.ts. An MCP tool
// call is counted the same way, through `admitQuota`, one call at a time inside
// the one POST that carries it.

export interface Quota {
  readonly kind: AttemptKind;
  readonly max: number;
  readonly windowSeconds: number;
  /** What the person is told, in their words: "PDF exports", "photo uploads". */
  readonly what: string;
}

/** The mails a signed-in account causes: invitations, links to confirm an address, and service notices with their tests. */
export const ACCOUNT_MAIL_QUOTA: Quota = {
  kind: 'account_mail',
  max: ACCOUNT_MAILS_PER_HOUR,
  windowSeconds: QUOTA_WINDOW_SECONDS,
  what: 'mails sent',
};

/** The PDFs an account has rendered: a report, an article, or the report in a handover pack or a snapshot. */
export const PDF_QUOTA: Quota = {
  kind: 'pdf',
  max: PDF_RENDERS_PER_HOUR,
  windowSeconds: QUOTA_WINDOW_SECONDS,
  what: 'PDF exports',
};

/**
 * Spend one use of a quota for the signed-in account and its organization:
 * counted when there is one left, refused (with how long until the window frees
 * one) when not.
 */
export async function admitQuota(c: Context<AppEnv>, quota: Quota): Promise<RateLimitDecision> {
  const user = c.get('user');
  const organizationId = c.get('organizationId');
  const now = nowSeconds();
  const decision = await checkQuota(
    c.env.DB,
    quota.kind,
    user.id,
    organizationId,
    quota.max,
    quota.windowSeconds,
    now,
  );
  if (decision.allowed) {
    await recordAttempt(
      c.env.DB,
      {
        kind: quota.kind,
        ip: requestOrigin(c).ip,
        subject: user.id,
        success: true,
        organizationId,
      },
      now,
    );
  }
  return decision;
}

export function perAccountQuota(quota: Quota): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const decision = await admitQuota(c, quota);
    if (!decision.allowed) {
      c.set('replayAdmissionRefused', true);
      throw new AppError(
        HTTP_STATUS.TOO_MANY_REQUESTS,
        API_ERROR.RATE_LIMITED,
        `Too many ${quota.what} in a short time; try again later`,
        { 'Retry-After': String(decision.retryAfterSeconds) },
      );
    }
    await next();
  };
}
