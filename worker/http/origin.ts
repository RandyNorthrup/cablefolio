// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { UNKNOWN_ADDRESS } from '../../shared/constants.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

/**
 * The connecting address as seen by Cloudflare. Local dev and tests have no
 * such header; everything without one shares a single bucket, which only
 * makes a rate limit stricter there.
 */
export function clientIp(header: string | undefined): string {
  return header ?? UNKNOWN_ADDRESS;
}

export interface RequestOrigin {
  readonly ip: string;
  readonly userAgent: string;
}

/** Where a request came from, for session rows and audit entries. */
export function requestOrigin(c: Context<AppEnv>): RequestOrigin {
  return {
    ip: clientIp(c.req.header('CF-Connecting-IP')),
    userAgent: c.req.header('User-Agent') ?? '',
  };
}
