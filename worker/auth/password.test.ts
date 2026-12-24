// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { AUTH_PBKDF2_ITERATIONS, AUTH_PASSWORD_HASH_PREFIX } from '../../shared/constants.ts';
import {
  hashPassword,
  parsePasswordHash,
  timingSafeEqualBytes,
  verifyPassword,
} from './password.ts';

type HashFields = [prefix: string, iterations: string, salt: string, hash: string];

function missingField(): never {
  throw new Error('stored hash has fewer than four fields');
}

/** Split a stored hash into its four fields, failing loudly if any is absent. */
function fields(stored: string): HashFields {
  const [
    prefix = missingField(),
    iterations = missingField(),
    salt = missingField(),
    hash = missingField(),
  ] = stored.split('$');
  return [prefix, iterations, salt, hash];
}

describe('password hashing', () => {
  it('produces the documented format with the configured iteration count', async () => {
    const stored = await hashPassword('correct horse');
    const [prefix, iterations, salt, hash] = fields(stored);
    expect(prefix).toBe(AUTH_PASSWORD_HASH_PREFIX);
    expect(iterations).toBe(String(AUTH_PBKDF2_ITERATIONS));
    expect(salt).toMatch(/^[A-Za-z0-9_-]{22}$/u);
    expect(hash).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const parsed = parsePasswordHash(await hashPassword('correct horse'));
    expect(await verifyPassword('correct horse', parsed)).toBe(true);
    expect(await verifyPassword('correct horsE', parsed)).toBe(false);
    expect(await verifyPassword('', parsed)).toBe(false);
  });

  it('salts: hashing the same password twice gives different strings', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('rejects malformed stored hashes at parse time', async () => {
    const good = await hashPassword('x');
    const [, iterations, salt, hash] = fields(good);
    expect(() => parsePasswordHash('')).toThrow('four');
    expect(() => parsePasswordHash(`${AUTH_PASSWORD_HASH_PREFIX}$${iterations}`)).toThrow('four');
    expect(() => parsePasswordHash(`${AUTH_PASSWORD_HASH_PREFIX}$${iterations}$${salt}`)).toThrow(
      'four',
    );
    expect(() => parsePasswordHash(`${good}$extra`)).toThrow('four');
    expect(() => parsePasswordHash(`bcrypt$${iterations}$${salt}$${hash}`)).toThrow(
      'must start with',
    );
    expect(() => parsePasswordHash(`${AUTH_PASSWORD_HASH_PREFIX}$0$${salt}$${hash}`)).toThrow(
      'iteration count',
    );
    expect(() =>
      parsePasswordHash(
        `${AUTH_PASSWORD_HASH_PREFIX}$${String(AUTH_PBKDF2_ITERATIONS + 1)}$${salt}$${hash}`,
      ),
    ).toThrow('iteration count');
    expect(() =>
      parsePasswordHash(`${AUTH_PASSWORD_HASH_PREFIX}$${iterations}$abc$${hash}`),
    ).toThrow('salt');
    expect(() =>
      parsePasswordHash(`${AUTH_PASSWORD_HASH_PREFIX}$${iterations}$${salt}$abc`),
    ).toThrow('digest');
  });

  it('a tampered digest never verifies', async () => {
    const good = await hashPassword('x');
    const [prefix, iterations, salt, hash] = fields(good);
    const flipped = hash.startsWith('A') ? `B${hash.slice(1)}` : `A${hash.slice(1)}`;
    const parsed = parsePasswordHash(`${prefix}$${iterations}$${salt}$${flipped}`);
    expect(await verifyPassword('x', parsed)).toBe(false);
  });
});

describe('timingSafeEqualBytes', () => {
  it('compares equal, unequal, and different-length inputs', () => {
    expect(timingSafeEqualBytes(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 3))).toBe(true);
    expect(timingSafeEqualBytes(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 4))).toBe(false);
    expect(timingSafeEqualBytes(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2))).toBe(false);
    expect(timingSafeEqualBytes(new Uint8Array(0), new Uint8Array(0))).toBe(true);
  });
});
