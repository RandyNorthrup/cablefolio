// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  API_TOKEN_MAX_EXPIRY_DAYS,
  API_TOKEN_NAME_MAX_LENGTH,
  API_TOKEN_SCOPES,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';

// Personal API tokens (migration 0033): a script signs in with
// `Authorization: Bearer pm_…` instead of a cookie. The secret is shown
// once, at creation, and only its hash is stored; a list carries the name,
// the first characters, the scope, and the dates, never the secret.

export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];
export const apiTokenScopeSchema = z.enum(API_TOKEN_SCOPES);
export const API_TOKEN_SCOPE_LABELS: Readonly<Record<ApiTokenScope, string>> = commonRecord({
  read: 'label.api_token_scope.read',
  write: 'label.api_token_scope.write',
});

export const apiTokenSchema = z.object({
  id: idSchema,
  /** What the token is for ("CI", "Grafana"), as the person named it. */
  name: z.string(),
  /** The first characters of the secret, for telling tokens apart. */
  prefix: z.string(),
  scope: apiTokenScopeSchema,
  /** Null for a token that never expires. */
  expiresAt: z.nullable(z.string()),
  /** Null until the token is first presented. */
  lastUsedAt: z.nullable(z.string()),
  createdAt: timestampSchema,
  /** Set when the token was revoked; the row is kept for the record. */
  revokedAt: z.nullable(z.string()),
});
export type ApiToken = z.infer<typeof apiTokenSchema>;

export const apiTokenInputSchema = z.strictObject({
  name: z
    .string()
    .check(z.trim(), z.minLength(1, 'Required'), z.maxLength(API_TOKEN_NAME_MAX_LENGTH)),
  scope: apiTokenScopeSchema,
  /** Days until the token expires, or null for never. */
  expiresInDays: z._default(
    z.nullable(z.int().check(z.minimum(1), z.maximum(API_TOKEN_MAX_EXPIRY_DAYS))),
    null,
  ),
});
export type ApiTokenInput = z.infer<typeof apiTokenInputSchema>;

export const apiTokenListSchema = z.object({ tokens: z.array(apiTokenSchema) });
/** The create reply: the token as listed, and the secret this once. */
export const apiTokenCreatedSchema = z.object({ token: apiTokenSchema, secret: z.string() });
export type ApiTokenCreated = z.infer<typeof apiTokenCreatedSchema>;
