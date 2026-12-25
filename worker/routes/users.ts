// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Hono } from 'hono';
import { HTTP_STATUS } from '../../shared/constants.ts';
import { passwordProblem } from '../../shared/password-policy.ts';
import {
  canDeleteUser,
  canEditUser,
  canManageUsers,
  canSetPassword,
  canTransferOwnership,
  isFieldAccount,
  isPortalAccount,
  ownershipRefusal,
} from '../../shared/roles.ts';
import {
  profilePatchSchema,
  passwordChangeSchema,
  passwordSetSchema,
  transferSchema,
  userInputSchema,
  userPatchSchema,
} from '../../shared/schemas/user.ts';
import { hashPassword } from '../auth/password.ts';
import { createSessionToken, sessionCookie } from '../auth/session.ts';
import { organizationOfClient } from '../db/clients.ts';
import { memberElsewhere, transferOwnership } from '../db/memberships.ts';
import { deleteMfa } from '../db/mfa.ts';
import { getOrganization } from '../db/organizations.ts';
import {
  deleteMemberSessions,
  deleteSession,
  deleteUserSessions,
  listSessions,
} from '../db/sessions.ts';
import { nowSeconds } from '../db/time.ts';
import { emailHolder, foldEmail, hasVerifiedEmail } from '../db/user-emails.ts';
import {
  createUser,
  getAccountByUsername,
  getUser,
  hasPassword,
  listUsers,
  removeUser,
  setPassword,
  toUser,
  updateUser,
  type UserPatchFields,
  type UserRecord,
} from '../db/users.ts';
import { trySendMail } from '../email/send.ts';
import { addressChangedMail } from '../email/templates.ts';
import { conflict, forbidden, invalid, notFound } from '../http/errors.ts';
import { isSecureRequest } from '../http/middleware.ts';
import { assertRoleIncluded, seatKindOf } from '../http/plan.ts';
import { parseJsonBody } from '../http/validate.ts';
import { audit, fieldsInWords } from './audit.ts';
import { deleteAvatarObject } from './avatar.ts';
import { releaseSeats, takeSeat } from './billing.ts';
import { isOwnPassword } from './sign-in-attempts.ts';
import { sendAddressLink } from './signup.ts';
import type { AddSeat } from '../../shared/schemas/common.ts';
import type { Role } from '../../shared/schemas/user.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

// Accounts, for admins and the owner (shared/roles.ts decides):
//   GET    /api/users                 everyone's username, email, and role
//   POST   /api/users                 add an admin, a user, or a client account (limited to a client)
//   PATCH  /api/users/:id             email or role (never the owner's)
//   DELETE /api/users/:id             never the owner, never oneself
//   POST   /api/users/:id/password    set a password for someone else
//   POST   /api/users/me/password     change one's own (needs the current one)
//   PATCH  /api/users/me              one's own profile (email, with the current password; name, title, phone)
//   POST   /api/users/transfer        the owner hands ownership to someone
//   GET    /api/users/me/sessions     one's own signed-in devices
//   DELETE /api/users/me/sessions/:id end one of them
//   DELETE /api/users/me/sessions     end every one but this
//   DELETE /api/users/:id/sessions    a manager signs someone out everywhere
//   DELETE /api/users/:id/mfa         a manager removes someone's second factor
//
// "Accounts" here are the members of the session's organization (0106): a
// manager lists, adds, changes, and removes only those, and another
// organization's member answers the 404 a missing one does. The role and the
// scope are the membership's. What belongs to the person rather than the
// organization — the password, the second factor, the email a reset is sent to
// — a manager may change only for someone who belongs to no other organization,
// so one organization's admin can never take over an account another
// organization relies on; removing such a person takes them out of this
// organization and leaves their account, and signing them out ends only their
// sessions here.

export const userRoutes = new Hono<AppEnv>();

function manager(c: Context<AppEnv>): UserRecord {
  const actor = c.get('user');
  if (!canManageUsers(actor.role)) {
    throw forbidden('Only an admin or the owner manages accounts');
  }
  return actor;
}

async function target(c: Context<AppEnv>): Promise<UserRecord> {
  const found = await getUser(c.env.DB, c.get('organizationId'), c.req.param('id') ?? '');
  if (found === null) {
    throw notFound('User');
  }
  return found;
}

/** 403 when the person also belongs to another organization: their account is not this one's to change. */
async function assertOnlyHere(c: Context<AppEnv>, found: UserRecord, what: string): Promise<void> {
  if (await memberElsewhere(c.env.DB, c.get('organizationId'), found.id)) {
    throw forbidden(
      `This person belongs to another organization too; only they can change their ${what}`,
    );
  }
}

userRoutes.get('/', async (c) => {
  manager(c);
  const users = await listUsers(c.env.DB, c.get('organizationId'));
  return c.json({ users: users.map((user) => toUser(user)) });
});

const PORTAL_NEEDS_SCOPE = 'A client account must be limited to a client';

/**
 * 409 when another account signs in with the address (0108: one address, one
 * account). `self` is the account being changed, which may keep its own.
 */
async function assertEmailFree(
  c: Context<AppEnv>,
  email: string | undefined,
  self: string | null,
): Promise<void> {
  if (email === undefined || foldEmail(email) === '') {
    return;
  }
  const holder = await emailHolder(c.env.DB, email);
  if (holder !== null && holder.userId !== self) {
    throw conflict('That address belongs to another account');
  }
}

/**
 * The plan's say on an account made, or moved to another kind of seat: a
 * client's portal sign-in needs the tier's client portal and takes no seat; a
 * field account needs the tier's field seats and a field seat; a staff account
 * a staff seat. A seat beyond the paid ones is bought once its price has been
 * shown and confirmed (`addSeat`), so this comes last of the checks.
 */
async function takePlace(
  c: Context<AppEnv>,
  role: Role,
  addSeat: AddSeat | undefined,
): Promise<void> {
  const organization = await getOrganization(c.env.DB, c.get('organizationId'));
  if (organization !== null) {
    assertRoleIncluded(organization, c.get('config').tiers, role);
    await takeSeat(c, organization, seatKindOf(role), addSeat);
  }
}

const GRANT_FOR_FIELD_ONLY =
  'Only a field seat carries a grant to reveal stored secrets: an owner or admin reveals by role, and a user never does';

/**
 * A scope names a client of the organization (another organization's client is
 * as absent as one that does not exist); the scope middleware then limits every
 * request of that account to it. A client account must have one: unscoped, it
 * would read every client. The database's own trigger (0063) refuses the same
 * row, so this is the readable answer, not the only guard.
 */
async function assertScopeAllowed(
  c: Context<AppEnv>,
  role: Role,
  clientScope: string | null | undefined,
  after: string | null,
): Promise<void> {
  if (
    clientScope !== undefined &&
    clientScope !== null &&
    (await organizationOfClient(c.env.DB, clientScope)) !== c.get('organizationId')
  ) {
    throw invalid('The client to limit this account to does not exist');
  }
  if (isPortalAccount(role) && after === null) {
    throw invalid(PORTAL_NEEDS_SCOPE);
  }
}

userRoutes.post('/', async (c) => {
  const actor = manager(c);
  const input = await parseJsonBody(c, userInputSchema);
  if ((await getAccountByUsername(c.env.DB, input.username)) !== null) {
    throw conflict('That username is taken');
  }
  await assertEmailFree(c, input.email, null);
  assertPasswordAllowed(input.password, input.username);
  await assertScopeAllowed(c, input.role, input.clientScope, input.clientScope);
  await takePlace(c, input.role, input.addSeat);
  const created = await createUser(c.env.DB, c.get('organizationId'), {
    username: input.username,
    email: input.email,
    role: input.role,
    passwordHash: await hashPassword(input.password),
    mustChangePassword: input.mustChangePassword,
    clientScope: input.clientScope,
    invitedBy: actor.id,
  });
  await audit(c, 'user_created', {
    target: created,
    detail: input.mustChangePassword
      ? `as ${input.role}, password to be replaced`
      : `as ${input.role}`,
  });
  return c.json({ user: toUser(created) }, HTTP_STATUS.CREATED);
});

// One's own password: the current one proves it is really them. The new
// password ends every other session (their rows go, and the epoch in their
// tokens stops matching); this session keeps its row and gets a fresh
// cookie carrying the new epoch.
userRoutes.post('/me/password', async (c) => {
  const actor = c.get('user');
  const current = c.get('session');
  const { currentPassword, newPassword } = await parseJsonBody(c, passwordChangeSchema);
  if (!(await isOwnPassword(c, currentPassword))) {
    throw invalid('The current password is not right');
  }
  assertPasswordAllowed(newPassword, actor.username);
  if (newPassword === currentPassword) {
    throw invalid('The new password is the same as the current one');
  }
  const updated = await setPassword(c.env.DB, actor.id, await hashPassword(newPassword), false);
  if (updated === null) {
    throw notFound('User');
  }
  const ended = await deleteUserSessions(c.env.DB, actor.id, current.sid);
  const token = await createSessionToken(c.get('config').sessionSecret, nowSeconds(), {
    sub: updated.id,
    epoch: updated.sessionEpoch,
    sid: current.sid,
  });
  await audit(c, 'password_changed', { detail: endedSessions(ended) });
  c.header('Set-Cookie', sessionCookie(token, isSecureRequest(c.req.url)));
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

userRoutes.get('/me', (c) => {
  return c.json({ user: toUser(c.get('user')) });
});

userRoutes.get('/me/sessions', async (c) => {
  const actor = c.get('user');
  const sessions = await listSessions(c.env.DB, actor.id, c.get('session').sid, nowSeconds());
  return c.json({ sessions });
});

// Ending the current session this way is refused: that is what sign-out
// is for, and it clears the cookie as well.
userRoutes.delete('/me/sessions/:id', async (c) => {
  const actor = c.get('user');
  const id = c.req.param('id');
  if (id === c.get('session').sid) {
    throw invalid('Use sign out to end this session');
  }
  if (!(await deleteSession(c.env.DB, actor.id, id))) {
    throw notFound('Session');
  }
  await audit(c, 'session_revoked');
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

userRoutes.delete('/me/sessions', async (c) => {
  const actor = c.get('user');
  const revoked = await deleteUserSessions(c.env.DB, actor.id, c.get('session').sid);
  await audit(c, 'sessions_revoked', { detail: endedSessions(revoked) });
  return c.json({ revoked });
});

// One's own profile: email, display name, title, phone; the picture has
// routes of its own (worker/routes/avatar.ts). A password reset goes to the
// email address, so a new one needs the current password, and the address it
// replaces is told: an open session alone never moves the account elsewhere.
userRoutes.patch('/me', async (c) => {
  const actor = c.get('user');
  const { currentPassword, ...patch } = await parseJsonBody(c, profilePatchSchema);
  const moves = patch.email !== undefined && foldEmail(patch.email) !== foldEmail(actor.email);
  if (moves) {
    await assertMayMove(c, actor, currentPassword);
  }
  const answer = await applyPatch(c, actor.id, patch);
  const { mail, appName } = c.get('config');
  if (moves && mail !== null && actor.email !== '') {
    await trySendMail(
      mail,
      addressChangedMail('en', { to: actor.email, app: appName, account: actor.username }),
      c.get('requestId'),
    );
  }
  return answer;
});

/**
 * Refuse a new address without the account's current password. An account
 * made with Google or Microsoft may have none: with a confirmed address a
 * reset sets its first one, and without one there is nothing yet for the
 * address to take over, so it may be added as it is.
 */
async function assertMayMove(
  c: Context<AppEnv>,
  actor: UserRecord,
  currentPassword: string | undefined,
): Promise<void> {
  if (!hasPassword(actor)) {
    if (await hasVerifiedEmail(c.env.DB, actor.id)) {
      throw invalid(
        'This account has no password yet. Set one with Forgot password on the sign-in page, then change the address',
      );
    }
    return;
  }
  if (currentPassword === undefined) {
    throw invalid('Enter your current password to change your email address');
  }
  if (!(await isOwnPassword(c, currentPassword))) {
    throw invalid('The current password is not right');
  }
}

userRoutes.post('/transfer', async (c) => {
  const actor = c.get('user');
  if (!canTransferOwnership(actor.role)) {
    throw forbidden('Only the owner can transfer ownership');
  }
  const { userId } = await parseJsonBody(c, transferSchema);
  const next = await getUser(c.env.DB, c.get('organizationId'), userId);
  if (next === null) {
    throw notFound('User');
  }
  if (next.id === actor.id) {
    throw invalid('You are already the owner');
  }
  const refusal = ownershipRefusal(next);
  if (refusal !== null) {
    throw invalid(refusal);
  }
  await transferOwnership(c.env.DB, c.get('organizationId'), actor.id, next.id);
  await audit(c, 'ownership_transferred', { target: next });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

userRoutes.patch('/:id', async (c) => {
  const actor = manager(c);
  const found = await target(c);
  if (!canEditUser(actor, found)) {
    throw forbidden("The owner's account is changed only by the owner");
  }
  const { addSeat, ...patch } = await parseJsonBody(c, userPatchSchema);
  if (patch.email !== undefined && patch.email !== found.email) {
    // A reset link goes to this address: changing it is taking the account.
    await assertOnlyHere(c, found, 'email address');
    await assertEmailFree(c, patch.email, found.id);
  }
  if (patch.revealGranted !== undefined && !isFieldAccount(patch.role ?? found.role)) {
    throw invalid(GRANT_FOR_FIELD_ONLY);
  }
  // The owner is never scoped, which canEditUser already guarantees by
  // refusing owner edits.
  await assertScopeAllowed(
    c,
    patch.role ?? found.role,
    patch.clientScope,
    patch.clientScope === undefined ? found.clientScope : patch.clientScope,
  );
  // A role that moves the account to another kind of seat takes one of that
  // kind (a portal sign-in takes none, and needs the tier's client portal; a
  // field seat needs the tier's field seats); the seat it leaves is given
  // back once the change is made.
  const moves = patch.role !== undefined && seatKindOf(found.role) !== seatKindOf(patch.role);
  if (patch.role !== undefined && moves) {
    await takePlace(c, patch.role, addSeat);
  }
  const answer = await applyPatch(c, found.id, patch);
  if (moves) {
    await releaseSeats(c);
  }
  return answer;
});

/**
 * Write a patch to an account, audit which fields, and answer with the
 * account. A new address is the account's new sign-in, unproven until the
 * link sent to it (where mail is set up) is opened.
 */
async function applyPatch(
  c: Context<AppEnv>,
  id: string,
  patch: UserPatchFields,
): Promise<Response> {
  await assertEmailFree(c, patch.email, id);
  const before = await getUser(c.env.DB, c.get('organizationId'), id);
  const updated = await updateUser(c.env.DB, c.get('organizationId'), id, patch);
  if (updated === null) {
    throw notFound('User');
  }
  // A reveal grant is said in words: who may read stored secrets is what an
  // auditor looks for.
  const grant =
    before !== null && updated.revealGranted !== before.revealGranted
      ? [
          updated.revealGranted
            ? 'may reveal stored secrets'
            : 'may no longer reveal stored secrets',
        ]
      : [];
  const fields = Object.keys(patch).filter((field) => field !== 'revealGranted');
  await audit(c, 'user_updated', { target: updated, detail: fieldsInWords([...fields, ...grant]) });
  const mail = c.get('config').mail;
  if (mail !== null && updated.email !== '' && updated.email !== before?.email) {
    await sendAddressLink(c, mail, id);
  }
  return c.json({ user: toUser(updated) });
}

userRoutes.delete('/:id', async (c) => {
  const actor = manager(c);
  const found = await target(c);
  if (!canDeleteUser(actor, found)) {
    throw forbidden(
      found.role === 'owner'
        ? 'The owner cannot be removed; transfer ownership first'
        : 'You cannot remove your own account',
    );
  }
  const removal = await removeUser(c.env.DB, c.get('organizationId'), found.id);
  if (removal === 'account') {
    await deleteAvatarObject(c.env.PHOTOS, found.avatarKey);
  }
  await audit(c, 'user_deleted', {
    target: found,
    ...(removal === 'membership'
      ? { detail: 'taken out of this organization; their account stays for the others' }
      : {}),
  });
  // A staff member gone gives their paid seat back from the next renewal.
  await releaseSeats(c);
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

userRoutes.post('/:id/password', async (c) => {
  const actor = manager(c);
  const found = await target(c);
  if (!canSetPassword(actor, found)) {
    throw forbidden("The owner's password is changed only by the owner");
  }
  const { password } = await parseJsonBody(c, passwordSetSchema);
  await assertOnlyHere(c, found, 'password');
  assertPasswordAllowed(password, found.username);
  await setPassword(c.env.DB, found.id, await hashPassword(password), true);
  const ended = await deleteUserSessions(c.env.DB, found.id, null);
  await audit(c, 'password_set', { target: found, detail: endedSessions(ended) });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

// A manager ends someone's every session in this organization (a lost phone, a
// leaver whose account is kept for its history). The owner's sessions are the
// owner's; a session the person has in another organization is theirs.
userRoutes.delete('/:id/sessions', async (c) => {
  const actor = manager(c);
  const found = await target(c);
  if (!canEditUser(actor, found)) {
    throw forbidden("The owner's sessions are ended only by the owner");
  }
  const revoked = await deleteMemberSessions(c.env.DB, c.get('organizationId'), found.id);
  await audit(c, 'sessions_revoked', { target: found, detail: endedSessions(revoked) });
  return c.json({ revoked });
});

/** The shared policy, refused here whatever the form checked. */
function assertPasswordAllowed(password: string, username: string): void {
  const problem = passwordProblem(password, username);
  if (problem !== null) {
    throw invalid(problem);
  }
}

// Someone who lost their phone and their recovery codes needs a manager to
// take the second factor off; the audit row says who did. The owner's
// factor is the owner's to remove.
userRoutes.delete('/:id/mfa', async (c) => {
  const actor = manager(c);
  const found = await target(c);
  if (!canEditUser(actor, found)) {
    throw forbidden("The owner's second factor is removed only by the owner");
  }
  await assertOnlyHere(c, found, 'second factor');
  if (!(await deleteMfa(c.env.DB, found.id))) {
    throw notFound('Second factor');
  }
  await audit(c, 'mfa_reset', { target: found });
  return c.body(null, HTTP_STATUS.NO_CONTENT);
});

function endedSessions(count: number): string {
  return count === 1 ? 'ended 1 session' : `ended ${String(count)} sessions`;
}
