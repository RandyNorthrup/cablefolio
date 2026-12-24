// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { API_TOKENS_PER_ACCOUNT, HTTP_STATUS, SECONDS_PER_DAY } from '../../shared/constants.ts';
import { midSentence } from '../../shared/mid-sentence.ts';
import { canEditUser, canManageUsers } from '../../shared/roles.ts';
import {
  type ApiTokenCreated,
  API_TOKEN_SCOPE_LABELS,
  apiTokenInputSchema,
} from '../../shared/schemas/api-token.ts';
import { mintApiToken } from '../auth/api-token.ts';
import {
  type ApiTokenRecord,
  countLiveApiTokens,
  createApiToken,
  listApiTokens,
  revokeApiToken,
  toApiToken,
} from '../db/api-tokens.ts';
import { nowSeconds } from '../db/time.ts';
import { getUser, type UserRecord } from '../db/users.ts';
import { forbidden, invalid, notFound } from '../http/errors.ts';
import { parseJsonBody } from '../http/validate.ts';
import { formatGeneratedAt } from '../report/html.ts';
import { audit } from './audit.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Personal API tokens, for scripts (README "Authentication for scripts"):
//   GET    /api/users/me/tokens              one's own, newest first, revoked ones marked
//   POST   /api/users/me/tokens              mint one: the secret comes back this once
//   DELETE /api/users/me/tokens/:id          revoke one of one's own (the row stays)
//   GET    /api/users/:id/tokens             a manager sees someone's (never the owner's)
//   DELETE /api/users/:id/tokens/:tokenId    a manager revokes someone's
// None of these takes a token itself (worker/auth/api-token.ts): a token
// cannot mint or revoke tokens, so a leaked one cannot dig itself in.

export const apiTokenRoutes = new Hono<AppEnv>();

/** How the audit log names a token: its name, scope, and first characters. */
function describeToken(token: ApiTokenRecord): string {
  return `${token.name} (${token.prefix}…, ${midSentence(API_TOKEN_SCOPE_LABELS[token.scope])})`;
}

/** The account a manager is looking at: managers only, never the owner's. */
async function managedTarget(c: Context<AppEnv>): Promise<UserRecord> {
  const actor = c.get('user');
  if (!canManageUsers(actor.role)) {
    throw forbidden('Only an admin or the owner manages tokens of other accounts');
  }
  const found = await getUser(c.env.DB, c.get('organizationId'), c.req.param('id') ?? '');
  if (found === null) {
    throw notFound('User');
  }
  if (!canEditUser(actor, found)) {
    throw forbidden("The owner's tokens are the owner's to manage");
  }
  return found;
}

async function listFor(c: Context<AppEnv>, userId: string): Promise<Response> {
  const tokens = await listApiTokens(c.env.DB, c.get('organizationId'), userId);
  return c.json({ tokens: tokens.map((token) => toApiToken(token)) });
}

/** Revoke a token of `owner`; a manager's revocation names the owner as the target. */
async function revokeFor(
  c: Context<AppEnv>,
  owner: UserRecord,
  tokenId: string,
  byManager: boolean,
): Promise<Response> {
  const revoked = await revokeApiToken(
    c.env.DB,
    c.get('organizationId'),
    owner.id,
    tokenId,
    nowSeconds(),
  );
  if (revoked === null) {
    throw notFound('Token');
  }
  await audit(c, 'token_revoked', {
    detail: describeToken(revoked),
    ...(byManager ? { target: { id: owner.id, username: owner.username } } : {}),
  });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
}

apiTokenRoutes.get('/me/tokens', async (c) => {
  return await listFor(c, c.get('user').id);
});

apiTokenRoutes.post('/me/tokens', async (c) => {
  const actor = c.get('user');
  const input = await parseJsonBody(c, apiTokenInputSchema);
  const now = nowSeconds();
  if ((await countLiveApiTokens(c.env.DB, actor.id, now)) >= API_TOKENS_PER_ACCOUNT) {
    throw invalid(
      `You already have ${String(API_TOKENS_PER_ACCOUNT)} live tokens; revoke one first`,
    );
  }
  const minted = await mintApiToken();
  const token = await createApiToken(
    c.env.DB,
    {
      userId: actor.id,
      organizationId: c.get('organizationId'),
      name: input.name,
      hash: minted.hash,
      prefix: minted.prefix,
      scope: input.scope,
      expiresInSeconds: input.expiresInDays === null ? null : input.expiresInDays * SECONDS_PER_DAY,
    },
    now,
  );
  await audit(c, 'token_created', {
    detail: `${describeToken(token)}${token.expiresAt === null ? ', never expires' : `, expires ${formatGeneratedAt(token.expiresAt)}`}`,
  });
  const body: ApiTokenCreated = { token: toApiToken(token), secret: minted.secret };
  return c.json(body, HTTP_STATUS.CREATED);
});

apiTokenRoutes.delete('/me/tokens/:id', async (c) => {
  return await revokeFor(c, c.get('user'), c.req.param('id'), false);
});

apiTokenRoutes.get('/:id/tokens', async (c) => {
  const found = await managedTarget(c);
  return await listFor(c, found.id);
});

apiTokenRoutes.delete('/:id/tokens/:tokenId', async (c) => {
  const found = await managedTarget(c);
  return await revokeFor(c, found, c.req.param('tokenId'), true);
});
