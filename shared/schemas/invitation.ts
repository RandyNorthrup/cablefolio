// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';
import { emailAddressSchema, emailTokenSchema } from './identity.ts';
import { assignableRoleSchema, displayNameSchema, passwordSchema, roleSchema } from './user.ts';

// Invitations (migration 0109): an owner or admin asks an address to join the
// organization with a role and, for a limited account or a client's portal
// sign-in, the client it is limited to. The link in the mail lasts
// INVITATION_TTL_DAYS; opening it joins the organization, creating the account
// when the address has none.

export const INVITATION_STATES = ['open', 'expired', 'accepted', 'revoked'] as const;
export type InvitationState = (typeof INVITATION_STATES)[number];
export const INVITATION_STATE_LABELS: Readonly<Record<InvitationState, string>> = commonRecord({
  open: 'label.invitation_state.open',
  expired: 'label.invitation_state.expired',
  accepted: 'label.invitation_state.accepted',
  revoked: 'label.invitation_state.revoked',
});

export const invitationSchema = z.object({
  id: idSchema,
  email: z.string(),
  role: roleSchema,
  clientScope: z.nullable(idSchema),
  invitedByUsername: z.string(),
  state: z.enum(INVITATION_STATES),
  expiresAt: timestampSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Invitation = z.infer<typeof invitationSchema>;
export const invitationListSchema = z.object({ invitations: z.array(invitationSchema) });
export const invitationEnvelopeSchema = z.object({ invitation: invitationSchema });

/** POST /api/invitations. */
export const invitationInputSchema = z.strictObject({
  email: emailAddressSchema,
  role: assignableRoleSchema,
  /** The one client to limit the account to; a client's portal sign-in must have one. */
  clientScope: z._default(z.nullable(idSchema), null),
  /**
   * Buy the seat the invitation needs: sent after a 402
   * `seat_purchase_required` was shown and confirmed, with the moment its price
   * was previewed at, so the charge is the one the manager saw.
   */
  addSeat: z.optional(z.strictObject({ prorationDate: z.int().check(z.positive()) })),
});
export type InvitationInput = z.infer<typeof invitationInputSchema>;

/** POST /api/auth/invitations/lookup: what a link invites to, before it is accepted. */
export const invitationLookupSchema = z.strictObject({ token: emailTokenSchema });
export const invitationPreviewSchema = z.object({
  organizationName: z.string(),
  email: z.string(),
  role: roleSchema,
  invitedBy: z.string(),
  /**
   * Whether the address already has an account: then the person signs in as
   * it and accepts; otherwise accepting makes the account.
   */
  accountExists: z.boolean(),
  /** Whether the person is signed in as the account the invitation is for. */
  signedInAsInvitee: z.boolean(),
});
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;

/** POST /api/auth/invitations/accept: the token, and a password when the account is new. */
export const invitationAcceptSchema = z.strictObject({
  token: emailTokenSchema,
  password: z.optional(passwordSchema),
  displayName: z._default(displayNameSchema, ''),
});
export type InvitationAccept = z.infer<typeof invitationAcceptSchema>;
