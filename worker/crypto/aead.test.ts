// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { SECRET_KEY_BYTES } from '../../shared/constants.ts';
import {
  orgEnvelopeContext,
  orgKeyContext,
  parseEnvelope,
  seal,
  sealEnvelope,
  unseal,
  UnsealError,
} from './aead.ts';

function key(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SECRET_KEY_BYTES));
}

const ITEM = '0b1d6a4e-6f3b-4a0c-9f2b-1e7c2f4d9a10';
const PLAINTEXT = JSON.stringify({ username: 'admin', password: 'hunter2 ünïcödé' });

describe('seal and unseal', () => {
  it('round-trips under the same key and context, with a fresh IV each time', async () => {
    const k = key();
    const first = await seal(k, PLAINTEXT, ITEM);
    const second = await seal(k, PLAINTEXT, ITEM);
    expect(first).not.toBe(second);
    expect(first.startsWith('v1.')).toBe(true);
    expect(first).not.toContain('admin');
    expect(await unseal(k, first, ITEM)).toBe(PLAINTEXT);
    expect(await unseal(k, second, ITEM)).toBe(PLAINTEXT);
  });

  it('fails closed on a wrong key, a foreign item, or a tampered byte', async () => {
    const k = key();
    const sealed = await seal(k, PLAINTEXT, ITEM);
    await expect(unseal(key(), sealed, ITEM)).rejects.toThrow(UnsealError);
    await expect(unseal(k, sealed, 'another-item')).rejects.toThrow(UnsealError);
    const [version, iv, body] = sealed.split('.');
    const flipped = `${String(version)}.${String(iv)}.${body?.startsWith('A') ? 'B' : 'A'}${String(body?.slice(1))}`;
    await expect(unseal(k, flipped, ITEM)).rejects.toThrow(UnsealError);
  });

  it('rejects values that are not in the sealed format', async () => {
    const k = key();
    await expect(unseal(k, 'plain', ITEM)).rejects.toThrow('not in a known format');
    await expect(unseal(k, 'v2.a.b', ITEM)).rejects.toThrow('not in a known format');
    await expect(unseal(k, 'v1.***.b', ITEM)).rejects.toThrow('not base64url');
    await expect(unseal(k, 'v1.AAAA.AAAA', ITEM)).rejects.toThrow('malformed IV');
  });
});

describe('sealEnvelope and parseEnvelope', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';

  it('wraps sealed values with e1.<version> and binds both organization and record id', async () => {
    const dek = key();
    const wrapped = await sealEnvelope(dek, 3, ORG, PLAINTEXT, ITEM);
    expect(wrapped.startsWith('e1.3.v1.')).toBe(true);
    const parsed = parseEnvelope(wrapped);
    expect(parsed?.version).toBe(3);
    expect(await unseal(dek, parsed?.inner ?? '', orgEnvelopeContext(ORG, ITEM))).toBe(PLAINTEXT);
    await expect(
      unseal(dek, parsed?.inner ?? '', orgEnvelopeContext('other-org', ITEM)),
    ).rejects.toThrow(UnsealError);
    await expect(unseal(dek, parsed?.inner ?? '', ITEM)).rejects.toThrow(UnsealError);
    expect(orgKeyContext(ORG)).toBe(`org-key:${ORG}`);
  });

  it('returns null for legacy direct v1 values and rejects malformed e1 values', () => {
    expect(parseEnvelope('v1.abc.def')).toBeNull();
    expect(() => parseEnvelope('e1.0.v1.abc.def')).toThrow(UnsealError);
    expect(() => parseEnvelope('e1.abc.v1.abc.def')).toThrow(UnsealError);
    expect(() => parseEnvelope('e1.1.v2.abc.def')).toThrow(UnsealError);
    expect(() => parseEnvelope('e1.1.v1.abc')).toThrow(UnsealError);
  });
});
