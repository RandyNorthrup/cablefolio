// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { passwordProblem } from './password-policy.ts';

describe('passwordProblem', () => {
  it('passes a long, varied password that has nothing to do with the username', () => {
    expect(passwordProblem('correct horse battery staple', 'randy')).toBeNull();
    expect(passwordProblem('Kx9#vL2mQp8!zR', 'kx')).toBeNull();
  });

  it('refuses the username inside the password, whatever the case, once it is long enough', () => {
    expect(passwordProblem('RandyNorthrup2026!', 'randy')).toBe('Must not contain the username');
    // A two-letter username would refuse too many honest passwords.
    expect(passwordProblem('abandon-all-hope-2026', 'ab')).toBeNull();
  });

  it('refuses too little variety and digits alone', () => {
    expect(passwordProblem('aaaaaaaaaaaaaaab', 'x')).toBe('Needs at least 4 different characters');
    expect(passwordProblem('abababababababab', 'x')).toBe('Needs at least 4 different characters');
    expect(passwordProblem('1234567890123', 'x')).toBe('Digits alone are too easy to guess');
  });

  it('refuses the fragments every guessing list starts with', () => {
    expect(passwordProblem('MyPassword2026!!', 'x')).toBe('Too common: contains "password"');
    expect(passwordProblem('QWERTYuiopasdf', 'x')).toBe('Too common: contains "qwerty"');
    expect(passwordProblem('welcome-to-the-jungle', 'x')).toBe('Too common: contains "welcome"');
  });
});
