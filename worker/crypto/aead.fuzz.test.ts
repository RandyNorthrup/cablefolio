// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SECRET_KEY_BYTES } from '../../shared/constants.ts';
import { parseEnvelope, seal, sealEnvelope, unseal, UnsealError } from './aead.ts';
import { base64UrlDecode, base64UrlEncode } from './base64url.ts';

// What a stored secret rests on: it opens under its own key and record, and
// nothing else opens it, whatever the text and however the value was changed.

const key = fc.uint8Array({ minLength: SECRET_KEY_BYTES, maxLength: SECRET_KEY_BYTES });
const text = fc.string({ unit: 'grapheme', maxLength: 200 });
const context = fc.string({ minLength: 1, maxLength: 40 });

describe('sealed values, fuzzed', () => {
  it('open under their own key and record', async () => {
    await fc.assert(
      fc.property(key, text, context, async (secret, plain, record) => {
        expect(await unseal(secret, await seal(secret, plain, record), record)).toBe(plain);
      }),
    );
  });

  it('do not open under another key', async () => {
    const twoKeys = fc
      .tuple(key, key)
      .filter(([a, b]) => base64UrlEncode(a) !== base64UrlEncode(b));
    await fc.assert(
      fc.property(twoKeys, text, context, async ([mine, other], plain, record) => {
        const sealed = await seal(mine, plain, record);
        await expect(unseal(other, sealed, record)).rejects.toBeInstanceOf(UnsealError);
      }),
    );
  });

  it('do not open as another record', async () => {
    const twoRecords = fc.tuple(context, context).filter(([a, b]) => a !== b);
    await fc.assert(
      fc.property(key, text, twoRecords, async (secret, plain, [mine, other]) => {
        const sealed = await seal(secret, plain, mine);
        await expect(unseal(secret, sealed, other)).rejects.toBeInstanceOf(UnsealError);
      }),
    );
  });

  it('do not open once a bit of them has changed', async () => {
    await fc.assert(
      fc.property(key, text, fc.nat(), fc.nat(7), async (secret, plain, at, bit) => {
        const sealed = await seal(secret, plain, 'record');
        const [version = '', iv = '', body = ''] = sealed.split('.');
        const bytes = base64UrlDecode(body);
        const place = at % bytes.length;
        bytes[place] = (bytes[place] ?? 0) ^ (1 << bit);
        const changed = `${version}.${iv}.${base64UrlEncode(bytes)}`;
        await expect(unseal(secret, changed, 'record')).rejects.toBeInstanceOf(UnsealError);
      }),
    );
  });

  it('fail with an UnsealError on any text that is not one', async () => {
    const secret = new Uint8Array(SECRET_KEY_BYTES);
    const nearly = fc
      .array(fc.oneof(fc.constantFrom('v1', 'e1', '1', '', 'AAAA'), fc.string({ maxLength: 20 })), {
        maxLength: 6,
      })
      .map((parts) => parts.join('.'));
    await fc.assert(
      fc.property(nearly, async (sealed) => {
        await expect(unseal(secret, sealed, 'record')).rejects.toBeInstanceOf(UnsealError);
      }),
    );
  });

  it('carry their key version through the envelope', async () => {
    await fc.assert(
      fc.property(
        key,
        fc.integer({ min: 1, max: 10_000 }),
        text,
        async (secret, version, plain) => {
          const parsed = parseEnvelope(await sealEnvelope(secret, version, 'org', plain, 'record'));
          expect(parsed?.version).toBe(version);
          expect(await unseal(secret, parsed?.inner ?? '', 'org:org:record')).toBe(plain);
        },
      ),
    );
  });
});

describe('base64url, fuzzed', () => {
  it('gives every byte back, in letters a cookie and an address can hold', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 200 }), (bytes) => {
        const encoded = base64UrlEncode(bytes);
        expect(encoded).toMatch(/^[A-Za-z0-9_-]*$/u);
        expect([...base64UrlDecode(encoded)]).toEqual([...bytes]);
      }),
    );
  });
});
