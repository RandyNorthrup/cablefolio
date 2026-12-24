// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { shownCreator, shownName, shownNameWithUsername } from './user.ts';

// How pages name people: the display name, else the username; a
// record's maker the same way; and, where an account must be told apart
// beyond doubt, the username beside a display name.

describe('shownName', () => {
  it('names a person by their display name, else by their username', () => {
    expect(shownName({ username: 'hana', displayName: 'Hana Tech' })).toBe('Hana Tech');
    expect(shownName({ username: 'hana', displayName: '' })).toBe('hana');
  });
});

describe('shownCreator', () => {
  it('names a record’s maker by display name, else by the username the record kept', () => {
    expect(shownCreator({ createdByUsername: 'hana', createdByDisplayName: 'Hana Tech' })).toBe(
      'Hana Tech',
    );
    expect(shownCreator({ createdByUsername: 'hana', createdByDisplayName: '' })).toBe('hana');
  });
});

describe('shownNameWithUsername', () => {
  it('puts the username beside a display name, and adds nothing without one', () => {
    expect(shownNameWithUsername({ username: 'hana', displayName: 'Hana Tech' })).toBe(
      'Hana Tech (hana)',
    );
    expect(shownNameWithUsername({ username: 'hana', displayName: '' })).toBe('hana');
    // A display name that is the username says it once.
    expect(shownNameWithUsername({ username: 'hana', displayName: 'hana' })).toBe('hana');
  });
});
