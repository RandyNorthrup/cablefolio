// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import {
  canChangePreset,
  canDeleteNode,
  canDeleteUser,
  canEditUser,
  canManageUsers,
  canReachClient,
  canReadDraft,
  canRemoveChecklist,
  canRemoveNote,
  canRevealSecrets,
  canSetPassword,
  canTransferOwnership,
  isFieldAccount,
  isPortalAccount,
  ownershipRefusal,
} from './roles.ts';

const owner = { id: 'o', role: 'owner' as const };
const admin = { id: 'a', role: 'admin' as const };
const otherAdmin = { id: 'a2', role: 'admin' as const };
const user = { id: 'u', role: 'user' as const };
const portal = { id: 'c', role: 'client' as const };

describe('roles', () => {
  it('keeps a client account to reading and raising requests', () => {
    expect(isPortalAccount('client')).toBe(true);
    expect(isPortalAccount('user')).toBe(false);
    expect(canDeleteNode('client', 'room')).toBe(false);
    expect(canDeleteNode('client', 'item')).toBe(false);
    expect(canManageUsers('client')).toBe(false);
    expect(canRevealSecrets({ role: 'client', revealGranted: false })).toBe(false);
    expect(canRemoveNote(portal, user.id)).toBe(false);
    expect(canRemoveChecklist(portal, null)).toBe(false);
    expect(canChangePreset(portal, null)).toBe(false);
    expect(canDeleteUser(portal, user)).toBe(false);
    expect(canEditUser(admin, portal)).toBe(true);
  });

  it('lets a user delete anything but a client or a property', () => {
    expect(canDeleteNode('user', 'client')).toBe(false);
    expect(canDeleteNode('user', 'property')).toBe(false);
    expect(canDeleteNode('user', 'room')).toBe(true);
    expect(canDeleteNode('user', 'item')).toBe(true);
    expect(canDeleteNode('admin', 'client')).toBe(true);
    expect(canDeleteNode('owner', 'property')).toBe(true);
  });

  it('reserves account management for admins and the owner', () => {
    expect(canManageUsers('user')).toBe(false);
    expect(canManageUsers('admin')).toBe(true);
    expect(canManageUsers('owner')).toBe(true);
  });

  it('never removes the owner or oneself, and lets admins remove admins', () => {
    expect(canDeleteUser(admin, otherAdmin)).toBe(true);
    expect(canDeleteUser(admin, user)).toBe(true);
    expect(canDeleteUser(owner, admin)).toBe(true);
    expect(canDeleteUser(admin, owner)).toBe(false);
    expect(canDeleteUser(admin, admin)).toBe(false);
    expect(canDeleteUser(user, otherAdmin)).toBe(false);
  });

  it('keeps the owner account out of reach of admins', () => {
    expect(canEditUser(admin, user)).toBe(true);
    expect(canEditUser(admin, owner)).toBe(false);
    expect(canSetPassword(admin, otherAdmin)).toBe(true);
    expect(canSetPassword(admin, owner)).toBe(false);
    expect(canSetPassword(user, user)).toBe(false);
  });

  it('lets only the owner transfer ownership', () => {
    expect(canTransferOwnership('owner')).toBe(true);
    expect(canTransferOwnership('admin')).toBe(false);
  });

  it('hands ownership only to a staff account that sees every client', () => {
    expect(ownershipRefusal({ role: 'admin', clientScope: null })).toBeNull();
    expect(ownershipRefusal({ role: 'user', clientScope: null })).toBeNull();
    expect(ownershipRefusal({ role: 'admin', clientScope: 'c1' })).toContain(
      'limited to one client',
    );
    expect(ownershipRefusal({ role: 'client', clientScope: 'c1' })).toContain('staff account');
  });

  it('lets a note go by its author or a manager, and an imported note only by a manager', () => {
    expect(canRemoveNote(user, user.id)).toBe(true);
    expect(canRemoveNote(user, admin.id)).toBe(false);
    expect(canRemoveNote(user, null)).toBe(false);
    expect(canRemoveNote(admin, user.id)).toBe(true);
    expect(canRemoveNote(owner, null)).toBe(true);
  });

  it('lets a checklist go by whoever made it or a manager, and an orphaned one only by a manager', () => {
    expect(canRemoveChecklist(user, user.id)).toBe(true);
    expect(canRemoveChecklist(user, admin.id)).toBe(false);
    expect(canRemoveChecklist(user, null)).toBe(false);
    expect(canRemoveChecklist(admin, user.id)).toBe(true);
    expect(canRemoveChecklist(owner, null)).toBe(true);
  });

  it('lets a preset be changed by whoever saved it or a manager, but not by anyone else', () => {
    expect(canChangePreset(user, user.id)).toBe(true);
    expect(canChangePreset(user, admin.id)).toBe(false);
    // A preset whose maker's account is gone needs a manager.
    expect(canChangePreset(user, null)).toBe(false);
    expect(canChangePreset(admin, user.id)).toBe(true);
    expect(canChangePreset(owner, null)).toBe(true);
  });

  it('reserves revealing a secret for a manager', () => {
    expect(canRevealSecrets({ role: 'user', revealGranted: false })).toBe(false);
    expect(canRevealSecrets({ role: 'admin', revealGranted: false })).toBe(true);
    expect(canRevealSecrets({ role: 'owner', revealGranted: false })).toBe(true);
  });

  it('lets a field seat reveal a secret only once a manager has granted it', () => {
    expect(canRevealSecrets({ role: 'field', revealGranted: false })).toBe(false);
    expect(canRevealSecrets({ role: 'field', revealGranted: true })).toBe(true);
    // The grant belongs to a field seat: a user or a client carrying it still reveals nothing.
    expect(canRevealSecrets({ role: 'user', revealGranted: true })).toBe(false);
    expect(canRevealSecrets({ role: 'client', revealGranted: true })).toBe(false);
  });

  it('keeps a field seat to capture: no deletes, no accounts, never the owner', () => {
    expect(isFieldAccount('field')).toBe(true);
    expect(isFieldAccount('user')).toBe(false);
    expect(canDeleteNode('field', 'room')).toBe(false);
    expect(canDeleteNode('field', 'item')).toBe(false);
    expect(canManageUsers('field')).toBe(false);
    expect(ownershipRefusal({ role: 'field', clientScope: null })).toContain('not a field seat');
  });

  it('limits a scoped account to its own client, and leaves an unscoped one everywhere', () => {
    expect(canReachClient({ clientScope: null }, 'c1')).toBe(true);
    expect(canReachClient({ clientScope: 'c1' }, 'c1')).toBe(true);
    expect(canReachClient({ clientScope: 'c1' }, 'c2')).toBe(false);
  });
});

describe('draft articles', () => {
  it('lets the author and the managers read a draft, and nobody else', () => {
    expect(canReadDraft(user, user.id)).toBe(true);
    expect(canReadDraft(owner, user.id)).toBe(true);
    expect(canReadDraft(admin, user.id)).toBe(true);
    expect(canReadDraft({ id: 'u2', role: 'user' }, user.id)).toBe(false);
    expect(canReadDraft(portal, user.id)).toBe(false);
  });

  it('leaves a draft whose author is gone to the managers', () => {
    expect(canReadDraft(user, null)).toBe(false);
    expect(canReadDraft(admin, null)).toBe(true);
  });
});
