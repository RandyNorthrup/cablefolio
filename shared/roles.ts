// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { NodeType } from './schemas/common.ts';
import type { Role } from './schemas/user.ts';

// Who may do what. The same rules gate the buttons in the app and the
// routes on the Worker, so a hidden button is never the only defense.
//
//   owner  everything an admin can do; the one account that cannot be
//          deleted, and the only one that can hand ownership on
//   admin  manages accounts: creates admins and users, deletes admins and
//          users, sets their passwords
//   user   creates and edits anything, but cannot delete a client or a
//          property (the two nodes whose loss takes the most with them)
//   client the portal: a customer's own sign-in, limited to
//          their client, reading it and raising service requests; never
//          a change to the map, an account, or a secret
//   field  a technician's capture-only seat: reads the
//          map and captures photos, runs and their test results, device
//          facts, checklists and their sign-off, offline; never settings,
//          billing, API tokens, the organization's export, or accounts
//          (shared/field-seat.ts holds its routes); reveals a stored secret
//          only when a manager has granted it

export interface Actor {
  readonly id: string;
  readonly role: Role;
}

/** A customer's portal sign-in: reads one client, raises service requests, changes nothing else. */
export function isPortalAccount(role: Role): boolean {
  return role === 'client';
}

/** A technician's capture-only field seat. */
export function isFieldAccount(role: Role): boolean {
  return role === 'field';
}

/** Deleting a node of this type. */
export function canDeleteNode(role: Role, type: NodeType): boolean {
  if (isPortalAccount(role) || isFieldAccount(role)) {
    return false;
  }
  return role !== 'user' || (type !== 'client' && type !== 'property');
}

/** Seeing and changing the accounts. */
export function canManageUsers(role: Role): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * Revealing a stored secret — a device's credentials, a property's access
 * codes, or a client vault entry. Only a manager (owner or admin) may; a plain
 * user sees that a secret exists but the reveal route answers 403. This reuses
 * the existing manager boundary rather than adding a per-account "may reveal
 * secrets" flag and its column: the roadmap's named role is "manager", one
 * boundary is easier to reason about than two, and a finer per-user grant can
 * be layered on later without moving this call site. The same rule gates the
 * three reveal routes on the Worker and hides the reveal buttons in the app.
 *
 * A field seat is the one finer grant: a manager may let one field account
 * reveal (a technician on a ladder needs the switch's login), and the reveal
 * routes write every reveal to the audit log as they do a manager's. A plain
 * user still never reveals.
 */
export function canRevealSecrets(actor: {
  readonly role: Role;
  readonly revealGranted: boolean;
}): boolean {
  return canManageUsers(actor.role) || (isFieldAccount(actor.role) && actor.revealGranted);
}

/**
 * Whether `user` may reach a given client. An account with no `clientScope`
 * reaches every client, as owner, admin, and user accounts do by default; a
 * scoped account reaches only the one client it is limited to. The read+write
 * middleware and the vault routes use this to answer 404 for anything outside a
 * scoped account's client.
 */
export function canReachClient(
  user: { readonly clientScope: string | null },
  clientId: string,
): boolean {
  return user.clientScope === null || user.clientScope === clientId;
}

/** Removing `target`: never the owner, never oneself, and only for managers. */
export function canDeleteUser(actor: Actor, target: Actor): boolean {
  return canManageUsers(actor.role) && target.role !== 'owner' && actor.id !== target.id;
}

/** Changing `target`'s email or role: managers, for anyone but the owner. */
export function canEditUser(actor: Actor, target: Actor): boolean {
  return canManageUsers(actor.role) && target.role !== 'owner';
}

/** Setting `target`'s password without knowing the old one: managers, for anyone but the owner. */
export function canSetPassword(actor: Actor, target: Actor): boolean {
  return canManageUsers(actor.role) && target.role !== 'owner';
}

/** Making someone else the owner: the owner alone. */
export function canTransferOwnership(role: Role): boolean {
  return role === 'owner';
}

/**
 * Why `target` cannot be made the owner, or null when it can. The owner sees
 * and manages every client and is never limited to one, so ownership goes
 * only to a staff account that already sees every client: never a client's
 * portal sign-in, and a limited account only once its limit is lifted. The
 * transfer refuses rather than lifting the limit itself: widening an account
 * from one client to all of them is a decision of its own, recorded in the
 * audit log as its own change, not a side effect of another.
 */
export function ownershipRefusal(target: {
  readonly role: Role;
  readonly clientScope: string | null;
}): string | null {
  if (isPortalAccount(target.role)) {
    return "Ownership goes to a staff account, not a client's portal sign-in";
  }
  if (isFieldAccount(target.role)) {
    return 'Ownership goes to a staff account, not a field seat: make it a user or an admin first, then the owner';
  }
  if (target.clientScope !== null) {
    return 'This account is limited to one client, and the owner sees every client: set its "Limited to" to Every client first, then make it the owner';
  }
  return null;
}

/**
 * Archiving a client or a property, and bringing it back: a manager. Archiving
 * takes a record out of every list and makes it read-only, which is the same
 * weight of decision as removing an account.
 */
export function canArchive(role: Role): boolean {
  return canManageUsers(role);
}

/**
 * Reading a draft article: its author, or a manager. Everyone else is answered
 * as if it did not exist — the Docs list, the article routes, search, and
 * relationships alike — so a draft is not half-hidden. An author whose account
 * is gone leaves a draft only the managers can read.
 */
export function canReadDraft(actor: Actor, authorId: string | null): boolean {
  return canManageUsers(actor.role) || (authorId !== null && actor.id === authorId);
}

/** Removing a note: its author, or a manager (an imported note has no author). */
export function canRemoveNote(actor: Actor, authorId: string | null): boolean {
  return canManageUsers(actor.role) || (authorId !== null && actor.id === authorId);
}

/** Removing a checklist: whoever made it, or a manager (a list whose maker's account is gone needs a manager). */
export function canRemoveChecklist(actor: Actor, makerId: string | null): boolean {
  return canManageUsers(actor.role) || (makerId !== null && actor.id === makerId);
}

/**
 * Changing or removing a device preset: whoever saved it, or a manager.
 * Anyone may add one — a preset is the typing a technician keeps repeating
 * — but a shared list is only usable if one careless edit cannot rewrite
 * everyone else's entries.
 */
export function canChangePreset(actor: Actor, makerId: string | null): boolean {
  return canManageUsers(actor.role) || (makerId !== null && actor.id === makerId);
}
