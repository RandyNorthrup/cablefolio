// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { PASSWORD_ALPHABET, PASSWORD_LENGTH } from './constants.ts';
import { randomPassword } from './password.ts';

describe('randomPassword', () => {
  it('draws the right number of symbols from the alphabet, freshly each time', () => {
    const first = randomPassword();
    const second = randomPassword();
    expect(first).toHaveLength(PASSWORD_LENGTH);
    expect(first).toMatch(new RegExp(`^[${PASSWORD_ALPHABET}]+$`, 'u'));
    expect(first).not.toBe(second);
  });
});
