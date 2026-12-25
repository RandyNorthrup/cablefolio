// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { DEFAULT_ORGANIZATION_ID } from '../../shared/constants.ts';
import { hasMembers } from '../db/memberships.ts';
import { createUser } from '../db/users.ts';
import { logEvent } from '../log.ts';
import type { AppEnv } from '../app-env.ts';
import type { Context } from 'hono';

/**
 * Turn the configured login (AUTH_USERNAME, AUTH_PASSWORD_HASH) into the owner
 * of the installation's own organization (0106) while that has nobody: on a
 * fresh install, and in a test database. It runs before a sign-in, and before a
 * sign-up makes its account, so that whoever runs the installation has their
 * account, and their username, however many people sign up first. A username
 * somebody already has is not taken from them: the log says what to change, and
 * everybody else goes on signing in.
 */
export async function ensureOwner(c: Context<AppEnv>): Promise<void> {
  const db = c.env.DB;
  if (await hasMembers(db, DEFAULT_ORGANIZATION_ID)) {
    return;
  }
  const { username, passwordHashText } = c.get('config');
  try {
    await createUser(db, DEFAULT_ORGANIZATION_ID, {
      username,
      email: '',
      role: 'owner',
      passwordHash: passwordHashText,
      mustChangePassword: false,
      clientScope: null,
      invitedBy: null,
    });
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('UNIQUE constraint failed'))) {
      throw error;
    }
    logEvent({
      level: 'error',
      event: 'config',
      requestId: c.get('requestId'),
      name: 'OwnerUsernameTaken',
      message:
        'The owner’s account could not be made, because its username is somebody else’s: set AUTH_USERNAME to one nobody has, then sign in with it',
    });
  }
}
