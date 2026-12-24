// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { PHOTO_CONTENT_TYPES } from '../../../shared/constants.ts';
import { invitationListSchema } from '../../../shared/schemas/invitation.ts';
import { organizationEnvelopeSchema } from '../../../shared/schemas/organization.ts';
import { userEnvelopeSchema, userListSchema } from '../../../shared/schemas/user.ts';
import { tOpenApi } from '../i18n.ts';
import { file, json, type RouteDocs } from '../route-doc.ts';

// worker/routes/users.ts and worker/routes/avatar.ts, both mounted at
// /api/users; worker/routes/invitations.ts and worker/routes/organizations.ts.
// Only the reads: a token never changes an account or an invitation
// (worker/auth/api-token.ts).

export const accountDocs: RouteDocs = {
  'GET /api/users': {
    tag: 'Accounts',
    summary: tOpenApi('openapi.accounts.list_accounts'),
    description: tOpenApi('openapi.accounts.admin_or_owner_only_every_account'),
    reply: json('UserList', userListSchema),
  },
  'GET /api/organization': {
    tag: 'Accounts',
    summary: tOpenApi('openapi.accounts.get_your_organisation'),
    description: tOpenApi('openapi.accounts.the_organisation_the_token_or_session'),
    reply: json('OrganizationEnvelope', organizationEnvelopeSchema),
  },
  'GET /api/invitations': {
    tag: 'Accounts',
    summary: tOpenApi('openapi.accounts.list_invitations'),
    description: tOpenApi('openapi.accounts.admin_or_owner_only_the_organisation'),
    reply: json('InvitationList', invitationListSchema),
  },
  'GET /api/users/me': {
    tag: 'Accounts',
    summary: tOpenApi('openapi.accounts.get_your_own_account'),
    reply: json('UserEnvelope', userEnvelopeSchema),
  },
  'GET /api/users/:id/avatar': {
    tag: 'Accounts',
    summary: tOpenApi('openapi.accounts.get_an_account_s_picture'),
    description: tOpenApi('openapi.accounts.the_picture_s_bytes_cached_for'),
    reply: file([...PHOTO_CONTENT_TYPES], 'The picture'),
  },
};
