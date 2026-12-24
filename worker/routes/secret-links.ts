// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS, SECRET_LINK_PATH_PREFIX, SHARE_AUDIT_ACTOR } from '../../shared/constants.ts';
import { canManageUsers } from '../../shared/roles.ts';
import {
  type SecretLink,
  secretLinkInputSchema,
  secretLinkState,
} from '../../shared/schemas/secret-link.ts';
import { shareExpiryFrom } from '../../shared/schemas/share-link.ts';
import { recordAuditEvent } from '../db/audit.ts';
import { getClient, organizationOfClient } from '../db/clients.ts';
import { getSealedCredentials } from '../db/credentials.ts';
import { getItem } from '../db/items.ts';
import { checkShareAllowed, recordAttempt, type ShareAttemptKind } from '../db/login-attempts.ts';
import { pathFor } from '../db/paths.ts';
import {
  createSecretLink,
  expireSecretLinks,
  findSecretLinkBySecret,
  getSecretLink,
  listSecretLinks,
  revokeSecretLink,
  spendSecretLink,
} from '../db/secret-links.ts';
import { nowIso, nowSeconds } from '../db/time.ts';
import { getVaultEntry } from '../db/vault.ts';
import { AppError, conflict, forbidden, notFound } from '../http/errors.ts';
import { isSameOriginRequest } from '../http/middleware.ts';
import { requestOrigin } from '../http/origin.ts';
import { parseJsonBody } from '../http/validate.ts';
import { formatGeneratedAt } from '../report/html.ts';
import {
  BUSY_BODY,
  BUSY_TITLE,
  CROSS_SITE_BODY,
  CROSS_SITE_TITLE,
  onceAnswer,
  REFUSED_BODY,
  REFUSED_TITLE,
  type RevealedLogin,
  revealedBody,
  revealPromptBody,
  UNAVAILABLE_BODY,
  UNAVAILABLE_TITLE,
} from '../secret-links/page.ts';
import { audit, auditAs } from './audit.ts';
import { openCredentials } from './credentials.ts';
import { keysOf } from './sealed.ts';
import { assertVerifiedForOutbound } from './signup.ts';
import { openVaultSecret } from './vault.ts';
import type { AppEnv } from '../app-env.ts';
import type { CredentialKeys } from '../env.ts';
import type { Context } from 'hono';

// One-time secret links (migration 0102): one stored login — a client vault
// entry or a device's admin login — handed to someone with no account, once.
// Two halves, read together like the share links':
//
//   GET    /api/clients/:id/secret-links   a client's links (managers)
//   POST   /api/vault/:id/secret-links     a link to a vault entry (managers)
//   POST   /api/items/:id/secret-links     a link to a device's login (managers)
//   DELETE /api/secret-links/:id           revoke one not yet opened (managers)
//   GET    /share/once/:secret             the page that asks; spends nothing
//   POST   /share/once/:secret             the press: shows the login once
//
// The managing half sits behind the session, CSRF, the client scope, and is
// refused to API tokens (worker/auth/api-token.ts), as every route that
// touches a secret is. A plain user may not make one: making a link is a
// reveal by another name, so it takes the reveal's role.
//
// The anonymous half is mounted beside the share report and gets exactly its
// treatment: no cookie or bearer is read, the same per-address limits count
// guessing and opening (SHARE_MAX_FAILURES_PER_IP, SHARE_VIEWS_PER_HOUR),
// every refusal is the same 404 page whatever the reason, and every answer is
// no-store, noindex, no-referrer, under a script-free policy.
//
// Why there is no CSRF token on the press. CSRF is a page making a browser
// spend authority it holds — a cookie. This page holds none: the secret in
// the URL is the whole of the authority, and whoever has the URL can press
// the button. What must still be stopped is another site's page spending the
// link from the recipient's browser (an auto-submitting form aimed at a URL
// it learned), and anything spending it without a person pressing. So the
// POST must say it came from this origin — Fetch Metadata or Origin, which a
// page cannot forge — and the link is only shown in answer to it; preview
// bots and mail scanners GET, so they see the question, never the answer.

export const secretLinkRoutes = new Hono<AppEnv>();
export const secretLinkPublicRoutes = new Hono<AppEnv>();

const FEATURE = 'One-time links';
const MANAGERS_ONLY = 'Only a manager can send a stored login by one-time link';
const UNDER_REVIEW =
  'This login was sent by the client and is waiting for review; accept it before sending it on';

/**
 * The signed-in account, refused unless it is a manager: sending a login on to
 * someone outside the team is a manager's decision. A field seat granted to
 * reveal a secret may read it, not pass it on.
 */
function assertMayReveal(c: Context<AppEnv>): void {
  if (!canManageUsers(c.get('user').role)) {
    throw forbidden(MANAGERS_ONLY);
  }
}

/** "3f9a2b7c · For Dave", the audit note that names a link without its secret. */
function describeLink(link: { readonly prefix: string; readonly label: string }): string {
  return link.label === '' ? link.prefix : `${link.prefix} · ${link.label}`;
}

/** Make a link for one login and answer with its URL, the only time the secret is seen. */
async function issue(
  c: Context<AppEnv>,
  source: { readonly type: SecretLink['sourceType']; readonly id: string; readonly name: string },
  clientId: string,
): Promise<Response> {
  const input = await parseJsonBody(c, secretLinkInputSchema);
  const user = c.get('user');
  const { link, secret } = await createSecretLink(c.env.DB, {
    clientId,
    sourceType: source.type,
    sourceId: source.id,
    label: input.label,
    expiresAt: shareExpiryFrom(nowIso(), input.expiresInDays),
    createdBy: user.id,
    createdByUsername: user.username,
  });
  await audit(c, 'secret_link_created', {
    detail: `${describeLink(link)} · ${source.name} · expires ${formatGeneratedAt(link.expiresAt)}`,
  });
  return c.json(
    { link, url: `${new URL(c.req.url).origin}${SECRET_LINK_PATH_PREFIX}/${secret}` },
    HTTP_STATUS.CREATED,
  );
}

secretLinkRoutes.get('/clients/:id/secret-links', async (c) => {
  assertMayReveal(c);
  const id = c.req.param('id');
  if ((await getClient(c.env.DB, id)) === null) {
    throw notFound('Client');
  }
  return c.json({ links: await listSecretLinks(c.env.DB, id) });
});

secretLinkRoutes.post('/vault/:id/secret-links', async (c) => {
  keysOf(c, FEATURE);
  assertMayReveal(c);
  await assertVerifiedForOutbound(c, 'creating a one-time link');
  const entry = await getVaultEntry(c.env.DB, c.req.param('id'));
  if (entry === null) {
    throw notFound('Vault entry');
  }
  if (entry.review !== 'accepted') {
    throw conflict(UNDER_REVIEW);
  }
  return await issue(c, { type: 'vault', id: entry.id, name: entry.label }, entry.clientId);
});

secretLinkRoutes.post('/items/:id/secret-links', async (c) => {
  keysOf(c, FEATURE);
  assertMayReveal(c);
  await assertVerifiedForOutbound(c, 'creating a one-time link');
  const id = c.req.param('id');
  const item = await getItem(c.env.DB, id);
  const path = await pathFor(c.env.DB, 'item', id);
  const clientId = path?.[0]?.id;
  if (item === null || clientId === undefined) {
    throw notFound('Device');
  }
  if ((await getSealedCredentials(c.env.DB, id)) === null) {
    throw notFound('Credentials');
  }
  return await issue(c, { type: 'item', id, name: item.name }, clientId);
});

secretLinkRoutes.delete('/secret-links/:id', async (c) => {
  assertMayReveal(c);
  const link = await getSecretLink(c.env.DB, c.req.param('id'));
  if (link === null) {
    throw notFound('One-time link');
  }
  if (!(await revokeSecretLink(c.env.DB, link.id, nowIso()))) {
    throw conflict('This link has already been opened, revoked, or has expired');
  }
  await audit(c, 'secret_link_revoked', { detail: `${describeLink(link)} · ${link.sourceName}` });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/**
 * Close every link of the organization past its date that nobody opened, and
 * say so in its audit log, one row each, as the app itself (`appName`, the
 * deployment's name). The cron trigger runs it once per organization; nothing
 * it closes could have been opened anyway, since the reveal checks the date
 * too.
 */
export async function sweepExpiredSecretLinks(
  db: D1Database,
  organizationId: string,
  appName: string,
): Promise<number> {
  const expired = await expireSecretLinks(db, organizationId, nowIso());
  for (const link of expired) {
    await recordAuditEvent(db, {
      organizationId,
      action: 'secret_link_expired',
      actorId: null,
      actorUsername: appName,
      ip: '',
      userAgent: '',
      detail: describeLink(link),
    });
  }
  return expired.length;
}

/** The secret in the URL; the route pattern guarantees the segment is there. */
function secretOf(c: Context<AppEnv>): string {
  return c.req.param('secret') ?? '';
}

/** Count one anonymous attempt of `kind` from this address, in the share links' buckets. */
async function countAttempt(c: Context<AppEnv>, kind: ShareAttemptKind, at: number): Promise<void> {
  await recordAttempt(
    c.env.DB,
    { kind, ip: requestOrigin(c).ip, subject: '', success: kind === 'share_view' },
    at,
  );
}

/**
 * The organization a link's audit rows go to: its client's. A presented secret
 * that matches no link belongs to none.
 */
async function linkOrganization(
  c: Context<AppEnv>,
  link: { readonly clientId: string } | null,
): Promise<string | null> {
  return link === null ? null : await organizationOfClient(c.env.DB, link.clientId);
}

/** Refuse a presented link: counted as a guess, audited with why, answered with the one page. */
async function refuse(
  c: Context<AppEnv>,
  at: number,
  why: string,
  link: { readonly clientId: string } | null,
): Promise<Response> {
  await countAttempt(c, 'share_reject', at);
  await auditAs(
    c,
    { id: null, username: SHARE_AUDIT_ACTOR },
    'secret_link_refused',
    { detail: why },
    await linkOrganization(c, link),
  );
  return await onceAnswer(c, REFUSED_TITLE, REFUSED_BODY, HTTP_STATUS.NOT_FOUND);
}

/**
 * The checks every anonymous request passes before anything is shown: the
 * guessing limit, then the link itself, which must exist and still be live.
 * Either the live link, or the page the visitor gets instead.
 */
async function admit(
  c: Context<AppEnv>,
  at: number,
): Promise<{ readonly link: SecretLink } | { readonly refusal: Response }> {
  const guessing = await checkShareAllowed(c.env.DB, 'share_reject', requestOrigin(c).ip, at);
  if (!guessing.allowed) {
    return {
      refusal: await onceAnswer(c, BUSY_TITLE, BUSY_BODY, HTTP_STATUS.TOO_MANY_REQUESTS),
    };
  }
  const link = await findSecretLinkBySecret(c.env.DB, secretOf(c));
  if (link === null) {
    return { refusal: await refuse(c, at, 'unknown link', null) };
  }
  const state = secretLinkState(link, Date.now());
  if (state !== 'live') {
    return { refusal: await refuse(c, at, `${describeLink(link)} · ${state}`, link) };
  }
  return { link };
}

/** The login a live link reveals, opened from its own sealed value; null when it is gone. */
async function openLogin(
  db: D1Database,
  keys: CredentialKeys,
  link: SecretLink,
): Promise<RevealedLogin | null> {
  const organizationId = await organizationOfClient(db, link.clientId);
  if (organizationId === null) {
    return null;
  }
  if (link.sourceType === 'vault') {
    const entry = await getVaultEntry(db, link.sourceId);
    if (entry?.review !== 'accepted') {
      return null;
    }
    const secret = await openVaultSecret(db, keys, organizationId, entry.sealed, entry.id);
    return { name: entry.label, username: entry.username, password: secret.password };
  }
  const item = await getItem(db, link.sourceId);
  const stored = await getSealedCredentials(db, link.sourceId);
  if (item === null || stored === null) {
    return null;
  }
  const credentials = await openCredentials(db, keys, organizationId, stored.sealed, link.sourceId);
  return {
    name: `${item.name} — admin login`,
    username: credentials.username,
    password: credentials.password,
  };
}

secretLinkPublicRoutes.get('/:secret', async (c) => {
  const admitted = await admit(c, nowSeconds());
  if ('refusal' in admitted) {
    return admitted.refusal;
  }
  // Asking spends nothing and shows nothing, so it is neither counted nor audited.
  return await onceAnswer(
    c,
    'A login was sent to you',
    revealPromptBody(formatGeneratedAt(admitted.link.expiresAt)),
    HTTP_STATUS.OK,
  );
});

secretLinkPublicRoutes.post('/:secret', async (c) => {
  const at = nowSeconds();
  if (!isSameOriginRequest(c)) {
    await countAttempt(c, 'share_reject', at);
    await auditAs(
      c,
      { id: null, username: SHARE_AUDIT_ACTOR },
      'secret_link_refused',
      { detail: 'not sent from its own page' },
      null,
    );
    return await onceAnswer(c, CROSS_SITE_TITLE, CROSS_SITE_BODY, HTTP_STATUS.FORBIDDEN);
  }
  const admitted = await admit(c, at);
  if ('refusal' in admitted) {
    return admitted.refusal;
  }
  const { link } = admitted;
  const opening = await checkShareAllowed(c.env.DB, 'share_view', requestOrigin(c).ip, at);
  if (!opening.allowed) {
    return await onceAnswer(c, BUSY_TITLE, BUSY_BODY, HTTP_STATUS.TOO_MANY_REQUESTS);
  }
  // Without the key, or with a value the key does not open, nothing is
  // spent: the link stays live, so once the key is right the same link works.
  const keys = c.get('config').credentialKeys;
  if (keys === null) {
    return await onceAnswer(
      c,
      UNAVAILABLE_TITLE,
      UNAVAILABLE_BODY,
      HTTP_STATUS.SERVICE_UNAVAILABLE,
    );
  }
  let login: RevealedLogin | null;
  try {
    login = await openLogin(c.env.DB, keys, link);
  } catch (error) {
    if (error instanceof AppError) {
      return await onceAnswer(
        c,
        UNAVAILABLE_TITLE,
        UNAVAILABLE_BODY,
        HTTP_STATUS.SERVICE_UNAVAILABLE,
      );
    }
    throw error;
  }
  if (login === null) {
    return await refuse(c, at, `${describeLink(link)} · the login is gone`, link);
  }
  // Spent here, after the login has opened and before it is sent: of two
  // presses at once, exactly one is shown it.
  if (!(await spendSecretLink(c.env.DB, link.id, nowIso()))) {
    return await refuse(c, at, `${describeLink(link)} · opened by another request`, link);
  }
  await countAttempt(c, 'share_view', at);
  await auditAs(
    c,
    { id: null, username: SHARE_AUDIT_ACTOR },
    'secret_link_viewed',
    { detail: `${describeLink(link)} · ${link.sourceName}` },
    await linkOrganization(c, link),
  );
  return await onceAnswer(c, 'Your login', revealedBody(login), HTTP_STATUS.OK);
});
