// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as z from 'zod/mini';
import {
  CREDENTIAL_NOTES_MAX_LENGTH,
  CREDENTIAL_REQUEST_MESSAGE_MAX_LENGTH,
  SECRET_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
} from '../constants.ts';
import { commonRecord } from '../i18n/index.ts';
import { idSchema, timestampSchema } from './common.ts';
import { vaultCategorySchema, vaultMetaSchema } from './vault.ts';

// A credential request (migration 0102): a manager asks a client's own portal
// account for one login — "ISP admin login" — instead of having it read out
// over the phone or sent by email. The client types it into the portal; it is
// sealed under CREDENTIAL_KEY the moment it arrives and filed in the vault as
// an entry awaiting review, which a manager accepts (an ordinary vault entry
// from then on) or rejects (the entry is deleted). Nothing in this shape ever
// carries the login itself.

/** Where a request stands: asked, answered and waiting for review, or closed one of three ways. */
export const CREDENTIAL_REQUEST_STATES = [
  'open',
  'submitted',
  'accepted',
  'rejected',
  'cancelled',
] as const;
export type CredentialRequestState = (typeof CREDENTIAL_REQUEST_STATES)[number];

/** How the staff pages name each state. */
export const CREDENTIAL_REQUEST_STATE_LABELS: Readonly<Record<CredentialRequestState, string>> =
  commonRecord({
    open: 'label.credential_request_state.open',
    submitted: 'label.credential_request_state.submitted',
    accepted: 'label.credential_request_state.accepted',
    rejected: 'label.credential_request_state.rejected',
    cancelled: 'label.credential_request_state.cancelled',
  });

/** How the portal names each state to the client who was asked. */
export const CREDENTIAL_REQUEST_PORTAL_LABELS: Readonly<Record<CredentialRequestState, string>> =
  commonRecord({
    open: 'label.credential_request_portal.open',
    submitted: 'label.credential_request_portal.submitted',
    accepted: 'label.credential_request_portal.accepted',
    rejected: 'label.credential_request_portal.rejected',
    cancelled: 'label.credential_request_portal.cancelled',
  });

export const credentialRequestSchema = z.object({
  id: idSchema,
  clientId: idSchema,
  /** What is asked for; the answer is filed in the vault under this label. */
  label: z.string(),
  category: vaultCategorySchema,
  /** The manager's note to the client; may be empty. */
  message: z.string(),
  state: z.enum(CREDENTIAL_REQUEST_STATES),
  /** The vault entry the answer was filed as, while there is one. */
  vaultEntryId: z.nullable(idSchema),
  requestedByUsername: z.string(),
  requestedAt: timestampSchema,
  submittedByUsername: z.string(),
  submittedAt: z.nullable(timestampSchema),
  decidedByUsername: z.string(),
  decidedAt: z.nullable(timestampSchema),
  /**
   * The asking, answering, and deciding accounts' display names as they are
   * now ('' when none, nobody yet, or the account is gone): name each person
   * with `shownName` beside the username above. Defaulted so a reply kept
   * from before they existed still reads.
   */
  requestedByDisplayName: z._default(z.string(), ''),
  submittedByDisplayName: z._default(z.string(), ''),
  decidedByDisplayName: z._default(z.string(), ''),
});
export type CredentialRequest = z.infer<typeof credentialRequestSchema>;

/** What a manager asks with: the label and category the answer is filed under, and a note. */
export const credentialRequestInputSchema = z.object({
  label: vaultMetaSchema.shape.label,
  category: vaultCategorySchema,
  message: z.string().check(z.trim(), z.maxLength(CREDENTIAL_REQUEST_MESSAGE_MAX_LENGTH)),
});
export type CredentialRequestInput = z.infer<typeof credentialRequestInputSchema>;

/** The client's answer: sealed as it arrives and never sent back. */
export const credentialSubmissionSchema = z.object({
  username: z.string().check(z.trim(), z.maxLength(SHORT_TEXT_MAX_LENGTH)),
  password: z.string().check(z.minLength(1, 'Enter the password'), z.maxLength(SECRET_MAX_LENGTH)),
  notes: z.string().check(z.maxLength(CREDENTIAL_NOTES_MAX_LENGTH)),
});
export type CredentialSubmission = z.infer<typeof credentialSubmissionSchema>;

export const credentialRequestListSchema = z.object({
  requests: z.array(credentialRequestSchema),
});

export const credentialRequestEnvelopeSchema = z.object({ request: credentialRequestSchema });
