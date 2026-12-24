// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { API_ERROR, HTTP_STATUS, INVITATION_TTL_DAYS } from '../../shared/constants.ts';
import { passwordProblem } from '../../shared/password-policy.ts';
import { canManageUsers, isPortalAccount } from '../../shared/roles.ts';
import {
  invitationAcceptSchema,
  invitationInputSchema,
  invitationLookupSchema,
  type InvitationPreview,
} from '../../shared/schemas/invitation.ts';
import { shownName } from '../../shared/schemas/user.ts';
import { hashPassword } from '../auth/password.ts';
import { organizationOfClient } from '../db/clients.ts';
import {
  acceptInvitationStatement,
  createInvitation,
  findInvitationByToken,
  getInvitation,
  type InvitationRecord,
  listInvitations,
  openInvitationFor,
  reissueInvitation,
  revokeInvitation,
  toInvitation,
} from '../db/invitations.ts';
import { checkEmailTokenAllowed, recordAttempt } from '../db/login-attempts.ts';
import { addMembershipStatement, getMembership } from '../db/memberships.ts';
import { getOrganization, type OrganizationRecord } from '../db/organizations.ts';
import { setSessionOrganization } from '../db/sessions.ts';
import { nowSeconds } from '../db/time.ts';
import { describeRemoved, emailHolder, markEmailVerified } from '../db/user-emails.ts';
import { availableUsername, createUser, getAccount, type UserRecord } from '../db/users.ts';
import { sendMail } from '../email/send.ts';
import { invitationMail } from '../email/templates.ts';
import { AppError, conflict, forbidden, invalid, notFound } from '../http/errors.ts';
import { resolveSession } from '../http/middleware.ts';
import { requestOrigin } from '../http/origin.ts';
import { assertRoleIncluded, assertSeatAvailable, seatCheck, seatKindOf } from '../http/plan.ts';
import { ACCOUNT_MAIL_QUOTA, perAccountQuota } from '../http/quota.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit, auditAs } from './audit.ts';
import { openSession } from './auth.ts';
import { buySeats, releaseSeats } from './billing.ts';
import { assertAllowed } from './sign-in-attempts.ts';
import { assertVerifiedForOutbound } from './signup.ts';
import type { AppEnv } from '../app-env.ts';
import type { MailConfig } from '../email/send.ts';
import type { Context } from 'hono';

// Invitations. For the organization's owner and admins:
//   GET    /api/invitations             the open ones, live and expired
//   POST   /api/invitations             invite an address with a role and a scope
//   POST   /api/invitations/:id/resend  a fresh link and date; the old link stops working
//   DELETE /api/invitations/:id         revoke
// And for whoever holds a link (mounted with sign-in, before the session):
//   POST   /api/auth/invitations/lookup  what the link invites to
//   POST   /api/auth/invitations/accept  join, making the account when the address has none
//
// An invitation chooses a staff seat or a field seat and takes it from the
// moment it is sent until it is accepted, revoked, or expires (a client's
// portal sign-in takes none), so the seat check is made when it is sent and
// again when it is accepted. On a subscription, inviting beyond the seats of
// that kind it pays for answers 402 `seat_purchase_required` with the price of
// one more from Stripe's preview; sending the invitation again with `addSeat`
// buys it, then invites (worker/routes/billing.ts). Revoking one gives its seat
// back from the next renewal. A portal sign-in needs the tier's client portal,
// and a field seat the tier's field seats. The link proves the mailbox:
// accepting it confirms the address. An address that already has an account is
// accepted by that account, signed in; one that has none chooses a password and
// is signed in as the new account.

export const invitationRoutes = new Hono<AppEnv>();
export const invitationPublicRoutes = new Hono<AppEnv>();

const LINK_SPENT = 'This invitation has expired, was revoked, or was already accepted';

function manager(c: Context<AppEnv>): UserRecord {
  const actor = c.get('user');
  if (!canManageUsers(actor.role)) {
    throw forbidden('Only an admin or the owner invites people');
  }
  return actor;
}

/** 503 without mail, as a reset by email answers: an invitation is a mail. */
function mailOf(c: Context<AppEnv>): MailConfig {
  const mail = c.get('config').mail;
  if (mail === null) {
    throw new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      API_ERROR.MAIL_UNAVAILABLE,
      'Invitations are sent by email, which is not set up here; add the account on this page instead',
    );
  }
  return mail;
}

async function organizationOf(c: Context<AppEnv>): Promise<OrganizationRecord> {
  const organization = await getOrganization(c.env.DB, c.get('organizationId'));
  if (organization === null) {
    throw new Error(`The session's organization ${c.get('organizationId')} is gone`);
  }
  return organization;
}

/** Send an invitation's mail; a refusal from the provider is the request's failure, said plainly. */
async function mailInvitation(
  c: Context<AppEnv>,
  mail: MailConfig,
  organization: OrganizationRecord,
  invitation: InvitationRecord,
  token: string,
): Promise<void> {
  try {
    await sendMail(
      mail,
      invitationMail('en', {
        to: invitation.email,
        app: c.get('config').appName,
        organization: organization.name,
        inviter: shownName(c.get('user')),
        role: invitation.role,
        link: `${new URL(c.req.url).origin}/invite?token=${token}`,
        days: INVITATION_TTL_DAYS,
      }),
    );
  } catch {
    await revokeInvitation(c.env.DB, organization.id, invitation.id);
    throw new AppError(
      HTTP_STATUS.BAD_GATEWAY,
      API_ERROR.MAIL_UNAVAILABLE,
      'The invitation could not be sent; check the address and try again',
    );
  }
}

invitationRoutes.get('/invitations', async (c) => {
  manager(c);
  const invitations = await listInvitations(c.env.DB, c.get('organizationId'), nowSeconds());
  return c.json({ invitations: invitations.map((invitation) => toInvitation(invitation)) });
});

invitationRoutes.post('/invitations', perAccountQuota(ACCOUNT_MAIL_QUOTA), async (c) => {
  const actor = manager(c);
  await assertVerifiedForOutbound(c, 'inviting people');
  const input = await parseJsonBody(c, invitationInputSchema);
  const db = c.env.DB;
  const organizationId = c.get('organizationId');
  const now = nowSeconds();
  if (
    input.clientScope !== null &&
    (await organizationOfClient(db, input.clientScope)) !== organizationId
  ) {
    throw invalid('The client to limit this account to does not exist');
  }
  if (isPortalAccount(input.role) && input.clientScope === null) {
    throw invalid('A client account must be limited to a client');
  }
  const mail = mailOf(c);
  const holder = await emailHolder(db, input.email);
  if (holder !== null && (await getMembership(db, organizationId, holder.userId)) !== null) {
    throw conflict('This address belongs to someone already in the organization');
  }
  const open = await openInvitationFor(db, organizationId, input.email, now);
  if (open?.state === 'open') {
    throw conflict('This address is already invited; send the invitation again from the list');
  }
  if (open !== null) {
    // An expired invitation gives way to the new one.
    await revokeInvitation(db, organizationId, open.id);
  }
  const organization = await organizationOf(c);
  assertRoleIncluded(organization, c.get('config').tiers, input.role);
  // Beyond the seats a subscription pays for, one more is offered at its
  // prorated price, and bought once the manager confirms it.
  const seat = seatKindOf(input.role);
  const seats = await seatCheck(
    db,
    organization,
    c.get('config').tiers,
    now,
    seat === null ? 0 : 1,
    0,
    seat ?? 'staff',
  );
  if (seats.kind === 'purchase') {
    await buySeats(c, organization, seats.quantity, input.addSeat, seats.seat);
  }
  const { invitation, token } = await createInvitation(
    db,
    organizationId,
    {
      email: input.email,
      role: input.role,
      clientScope: input.clientScope,
      invitedBy: { id: actor.id, username: actor.username },
    },
    now,
  );
  await mailInvitation(c, mail, organization, invitation, token);
  await audit(c, 'invitation_created', {
    target: { id: holder?.userId ?? null, username: invitation.email },
    detail: `as ${invitation.role}`,
  });
  return c.json({ invitation: toInvitation(invitation) }, HTTP_STATUS.CREATED);
});

invitationRoutes.post('/invitations/:id/resend', perAccountQuota(ACCOUNT_MAIL_QUOTA), async (c) => {
  manager(c);
  await assertVerifiedForOutbound(c, 'resending an invitation');
  const mail = mailOf(c);
  const reissued = await reissueInvitation(
    c.env.DB,
    c.get('organizationId'),
    c.req.param('id'),
    nowSeconds(),
  );
  if (reissued === null) {
    throw notFound('Invitation');
  }
  await mailInvitation(c, mail, await organizationOf(c), reissued.invitation, reissued.token);
  await audit(c, 'invitation_resent', {
    target: { id: null, username: reissued.invitation.email },
  });
  return c.json({ invitation: toInvitation(reissued.invitation) });
});

invitationRoutes.delete('/invitations/:id', async (c) => {
  manager(c);
  const organizationId = c.get('organizationId');
  const found = await getInvitation(c.env.DB, organizationId, c.req.param('id'), nowSeconds());
  if (found === null || !(await revokeInvitation(c.env.DB, organizationId, found.id))) {
    throw notFound('Invitation');
  }
  await audit(c, 'invitation_revoked', { target: { id: null, username: found.email } });
  await releaseSeats(c);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

/** The live invitation behind a token, or a refusal counted against the source like a bad reset link. */
async function invitationOfToken(
  c: Context<AppEnv>,
  token: string,
): Promise<InvitationRecord & { readonly organizationName: string }> {
  const now = nowSeconds();
  const source = requestOrigin(c);
  await assertAllowed(
    c,
    await checkEmailTokenAllowed(c.env.DB, source.ip, now),
    '',
    'Too many links that did not work; try again later',
  );
  const found = await findInvitationByToken(c.env.DB, token, now);
  if (found === null) {
    await recordAttempt(
      c.env.DB,
      { kind: 'email_token', ip: source.ip, subject: '', success: false },
      now,
    );
    throw invalid(LINK_SPENT);
  }
  return found;
}

/** Who is signed in on this browser, if anyone: an invitation for their address is theirs to accept. */
async function signedInAccount(c: Context<AppEnv>): Promise<string | null> {
  const live = await resolveSession(
    c.env.DB,
    c.get('config').sessionSecret,
    c.req.header('Cookie') ?? null,
    nowSeconds(),
  );
  return live?.user.id ?? null;
}

invitationPublicRoutes.post('/invitations/lookup', async (c) => {
  const { token } = await parseJsonBody(c, invitationLookupSchema);
  const found = await invitationOfToken(c, token);
  const holder = await emailHolder(c.env.DB, found.email);
  const signedIn = await signedInAccount(c);
  const preview: InvitationPreview = {
    organizationName: found.organizationName,
    email: found.email,
    role: found.role,
    invitedBy: found.invitedByUsername,
    accountExists: holder !== null,
    signedInAsInvitee: holder !== null && signedIn === holder.userId,
  };
  return c.json(preview);
});

invitationPublicRoutes.post('/invitations/accept', async (c) => {
  const input = await parseJsonBody(c, invitationAcceptSchema);
  const db = c.env.DB;
  const now = nowSeconds();
  const found = await invitationOfToken(c, input.token);
  const organization = await getOrganization(db, found.organizationId);
  if (organization === null) {
    throw invalid(LINK_SPENT);
  }
  // The invitation already holds one of the seats it counts against.
  const seat = seatKindOf(found.role);
  await assertSeatAvailable(
    db,
    organization,
    c.get('config').tiers,
    now,
    seat === null ? 0 : 1,
    seat === null ? 0 : 1,
    seat ?? 'staff',
  );
  const holder = await emailHolder(db, found.email);
  if (holder === null) {
    if (input.password === undefined) {
      throw invalid('Choose a password for your new account');
    }
    const problem = passwordProblem(input.password, found.email);
    if (problem !== null) {
      throw invalid(problem);
    }
    const created = await createUser(db, organization.id, {
      username: await availableUsername(db, found.email),
      email: found.email,
      role: found.role,
      passwordHash: await hashPassword(input.password),
      mustChangePassword: false,
      clientScope: found.clientScope,
      invitedBy: found.invitedBy,
      emailVerified: true,
      displayName: input.displayName,
    });
    await db.batch([acceptInvitationStatement(db, found.id, created.id)]);
    await auditAs(
      c,
      { id: created.id, username: created.username },
      'invitation_accepted',
      { detail: `as ${found.role}, with a new account` },
      organization.id,
    );
    const account = await getAccount(db, created.id);
    if (account !== null) {
      await openSession(c, account, now);
    }
    return c.body(null, HTTP_STATUS.NO_CONTENT);
  }
  const live = await resolveSession(
    db,
    c.get('config').sessionSecret,
    c.req.header('Cookie') ?? null,
    now,
  );
  if (live?.user.id !== holder.userId) {
    throw forbidden(`Sign in as ${found.email} to accept this invitation`);
  }
  const statements = [acceptInvitationStatement(db, found.id, holder.userId)];
  if ((await getMembership(db, organization.id, holder.userId)) === null) {
    statements.unshift(
      addMembershipStatement(db, {
        organizationId: organization.id,
        userId: holder.userId,
        role: found.role,
        clientScope: found.clientScope,
        invitedBy: found.invitedBy,
      }),
    );
  }
  await db.batch(statements);
  const proof = await markEmailVerified(db, holder.userId, found.email);
  const removed = proof === null ? '' : describeRemoved(proof);
  // The person lands in the organization they just joined.
  await setSessionOrganization(db, holder.userId, live.session.id, organization.id);
  await auditAs(
    c,
    { id: holder.userId, username: live.user.username },
    'invitation_accepted',
    { detail: [`as ${found.role}`, removed].filter((part) => part !== '').join('; ') },
    organization.id,
  );
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});
