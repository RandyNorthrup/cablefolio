// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { SupportedLocale } from '../shared/i18n/core.ts';
import type { SessionPayload } from './auth/session.ts';
import type { ApiTokenRecord } from './db/api-tokens.ts';
import type { UserRecord } from './db/users.ts';
import type { AppConfig } from './env.ts';
import type { RequestPlace } from './http/client-scope.ts';

/** Hono generic: bindings from wrangler.jsonc plus per-request variables. */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    /** Per-request id, echoed as X-Request-Id and carried in error bodies. */
    requestId: string;
    config: AppConfig;
    /** The session behind the cookie; unset on a request signed in with a token (those routes never take one). */
    session: SessionPayload;
    /**
     * The signed-in account as a member of the request's organization (set by
     * requireSession): its role and client scope are the membership's, and
     * every role and scope check reads them here.
     */
    user: UserRecord;
    /** The organization the session or token acts in; every tenant read and write is filtered by it. */
    organizationId: string;
    /** The API token the request presented, or null when it came with the session cookie. */
    apiToken: ApiTokenRecord | null;
    /** What the request's path names, placed once by the tenant guard and read again by the archive guard. */
    requestPlace?: RequestPlace;
    /** A quota rejected admission before invoking any mutation handler. */
    replayAdmissionRefused?: boolean;
    /** The signed-in account's id, or undefined before/without a session; for the request log. */
    actorId: string | undefined;
    /** Effective BCP-47 locale resolved for this request (user -> organization -> Accept-Language -> 'en'). */
    locale: SupportedLocale;
  };
}
