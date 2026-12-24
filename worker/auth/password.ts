// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import {
  AUTH_PBKDF2_HASH_BITS,
  AUTH_PBKDF2_ITERATIONS,
  AUTH_PBKDF2_SALT_BYTES,
  AUTH_PASSWORD_HASH_PREFIX,
} from '../../shared/constants.ts';
import { base64UrlDecode, base64UrlEncode } from '../crypto/base64url.ts';

// Password hashing for the single login. Pure WebCrypto so the same code runs
// in workerd (login verification) and in Node 24 (scripts/generate-secrets.ts).
//
// Stored format:  pbkdf2-sha256$<iterations>$<salt b64url>$<hash b64url>
// The iteration count travels with the hash so it can be tuned later without
// invalidating existing hashes.

const HASH_FIELD_COUNT = 4;
// Positions of the $-separated fields in the stored format.
const FIELD = { prefix: 0, iterations: 1, salt: 2, hash: 3 } as const;
const BITS_PER_BYTE = 8;

export interface ParsedPasswordHash {
  readonly iterations: number;
  readonly salt: Uint8Array;
  readonly hash: Uint8Array;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', utf8(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    AUTH_PBKDF2_HASH_BITS,
  );
  return new Uint8Array(bits);
}

/** Hash a password with a fresh random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(AUTH_PBKDF2_SALT_BYTES));
  const hash = await derive(password, salt, AUTH_PBKDF2_ITERATIONS);
  return [
    AUTH_PASSWORD_HASH_PREFIX,
    String(AUTH_PBKDF2_ITERATIONS),
    base64UrlEncode(salt),
    base64UrlEncode(hash),
  ].join('$');
}

/**
 * Parse a stored hash. Throws on any malformed input so a misconfigured
 * secret fails at startup validation rather than at the first login.
 */
export function parsePasswordHash(stored: string): ParsedPasswordHash {
  const parts = stored.split('$');
  if (parts.length > HASH_FIELD_COUNT) {
    throw new Error('AUTH_PASSWORD_HASH must have four $-separated fields');
  }
  const prefix = field(parts, FIELD.prefix);
  const iterationsText = field(parts, FIELD.iterations);
  const saltText = field(parts, FIELD.salt);
  const hashText = field(parts, FIELD.hash);
  if (prefix !== AUTH_PASSWORD_HASH_PREFIX) {
    throw new Error(`AUTH_PASSWORD_HASH must start with ${AUTH_PASSWORD_HASH_PREFIX}`);
  }
  const iterations = Number(iterationsText);
  if (!Number.isInteger(iterations) || iterations <= 0 || iterations > AUTH_PBKDF2_ITERATIONS) {
    throw new Error(
      `AUTH_PASSWORD_HASH iteration count must be an integer in 1..${String(AUTH_PBKDF2_ITERATIONS)}`,
    );
  }
  const salt = base64UrlDecode(saltText);
  const hash = base64UrlDecode(hashText);
  if (salt.length !== AUTH_PBKDF2_SALT_BYTES) {
    throw new Error('AUTH_PASSWORD_HASH salt has the wrong length');
  }
  if (hash.length !== AUTH_PBKDF2_HASH_BITS / BITS_PER_BYTE) {
    throw new Error('AUTH_PASSWORD_HASH digest has the wrong length');
  }
  return { iterations, salt, hash };
}

function field(parts: readonly string[], index: number): string {
  const value = parts[index];
  if (value === undefined) {
    throw new Error('AUTH_PASSWORD_HASH must have four $-separated fields');
  }
  return value;
}

/**
 * Constant-time comparison. Runs over the longer input and folds the length
 * difference into the result, so neither the length nor the first differing
 * byte changes the time taken.
 */
export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let index = 0; index < length; index += 1) {
    diff |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return diff === 0;
}

/** Verify a candidate password against a parsed stored hash. */
export async function verifyPassword(
  password: string,
  parsed: ParsedPasswordHash,
): Promise<boolean> {
  const candidate = await derive(password, parsed.salt, parsed.iterations);
  return timingSafeEqualBytes(candidate, parsed.hash);
}
