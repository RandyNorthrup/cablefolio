// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  SECRET_LINK_MAX_DAYS,
  SECRET_LINK_MIN_DAYS,
  SHARE_LABEL_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';

// A one-time secret link (migration 0102): one stored login — a client vault
// entry or a device's admin login — shown once to whoever opens the link, and
// never again. Like a share link, the secret itself is never in this shape: it
// exists once, in the URL the create route answers with. What a manager sees
// afterwards is the prefix, the label, what it reveals, and how it ended —
// opened, revoked, or expired unopened.

/** What a link reveals: a client vault entry, or a device's stored admin login. */
export const SECRET_LINK_SOURCES = ['vault', 'item'] as const;
export type SecretLinkSource = (typeof SECRET_LINK_SOURCES)[number];

export const secretLinkSchema = z.object({
  id: idSchema,
  clientId: idSchema,
  sourceType: z.enum(SECRET_LINK_SOURCES),
  sourceId: idSchema,
  /** The vault entry's label or the device's name, so the list says what was sent. */
  sourceName: z.string(),
  /** The first characters of the secret, so a link can be recognized in a list. */
  prefix: z.string(),
  /** Who it is for, in the manager's words; may be empty. */
  label: z.string(),
  /** The account that made it, or null once that account is gone. */
  createdBy: z.nullable(idSchema),
  createdByUsername: z.string(),
  /**
   * The making account's display name as it is now ('' when none, or the account is gone):
   * name the person with `shownName`. Defaulted so a reply kept from before it
   * existed still reads.
   */
  createdByDisplayName: z._default(z.string(), ''),
  createdAt: timestampSchema,
  /** Always set, and at most SECRET_LINK_MAX_DAYS after creation. */
  expiresAt: timestampSchema,
  /** When it was opened and the login shown: the link is spent from then on. */
  viewedAt: z.nullable(timestampSchema),
  revokedAt: z.nullable(timestampSchema),
  /** When the scheduled sweep found it past its date unopened. */
  expiredAt: z.nullable(timestampSchema),
});
export type SecretLink = z.infer<typeof secretLinkSchema>;

export const secretLinkInputSchema = z.object({
  label: z.string().check(z.trim(), z.maxLength(SHARE_LABEL_MAX_LENGTH)),
  expiresInDays: z
    .int()
    .check(
      z.gte(SECRET_LINK_MIN_DAYS),
      z.lte(SECRET_LINK_MAX_DAYS, `At most ${String(SECRET_LINK_MAX_DAYS)} days`),
    ),
});
export type SecretLinkInput = z.infer<typeof secretLinkInputSchema>;

export const secretLinkListSchema = z.object({ links: z.array(secretLinkSchema) });

/** What a create answers: the row, and the full URL with the secret in it, shown this once. */
export const secretLinkCreatedSchema = z.object({ link: secretLinkSchema, url: z.string() });

/** How a link stands: still waiting to be opened, or which of the three ends it came to. */
export const SECRET_LINK_STATES = ['live', 'viewed', 'revoked', 'expired'] as const;
export type SecretLinkState = (typeof SECRET_LINK_STATES)[number];

export const SECRET_LINK_STATE_LABELS: Readonly<Record<SecretLinkState, string>> = commonRecord({
  live: 'label.secret_link_state.live',
  viewed: 'label.secret_link_state.viewed',
  revoked: 'label.secret_link_state.revoked',
  expired: 'label.secret_link_state.expired',
});

/**
 * The state of a link at `now` (milliseconds). Opening wins over everything
 * (the login was shown, whatever happened after); a revocation wins over the
 * date. The Worker decides with this and so does the page, so a link the list
 * calls live is exactly one the reveal will still open.
 */
export function secretLinkState(link: SecretLink, now: number): SecretLinkState {
  if (link.viewedAt !== null) {
    return 'viewed';
  }
  if (link.revokedAt !== null) {
    return 'revoked';
  }
  return link.expiredAt !== null || Date.parse(link.expiresAt) <= now ? 'expired' : 'live';
}
